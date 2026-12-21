import { randomUUID } from 'node:crypto';
import pino from 'pino';
import {
  createOpaqueAuditReference,
  writeNoShowAuditEvent,
} from './noShow.audit.js';

const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCH_SIZE = 500;
const LEASE_DURATION_MS = 5 * 60 * 1000;
const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Error with a stable machine-readable code and HTTP status, used for no-show scan failures.
 */
export class NoShowScanError extends Error {
  /**
   * @param {string} code Stable error code, such as 'SCAN_ALREADY_RUNNING'.
   * @param {number} status HTTP status code to return.
   * @param {string} message Human-readable description.
   */
  constructor(code, status, message) {
    super(message);
    this.name = 'NoShowScanError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Detects overdue scheduled appointments and marks them as no-shows. Work is done in
 * batches with a persisted cursor and lease, so a scan can resume after a restart.
 * It also sends recovery outreach and emits care-gap alerts for chronic no-shows.
 */
export class NoShowDetectionService {
  /**
   * @param {object} dependencies Service dependencies.
   * @param {object} dependencies.appointmentRepository Repository for appointment data access.
   * @param {object} dependencies.scanStateRepository Repository for scan checkpoints and leases.
   * @param {object} dependencies.notificationProvider Sends recovery outreach messages.
   * @param {object} dependencies.coordinatorNotifier Emits care-gap alerts to care coordinators.
   * @param {object} [dependencies.notificationLogRepository] Persists notification attempt outcomes.
   * @param {Function} [dependencies.auditLog] Function that writes no-show audit entries.
   * @param {object} [dependencies.logger] Pino logger for operational events.
   * @param {() => Date} [dependencies.clock] Returns the current time; overridable in tests.
   * @throws {Error} When a required repository or notifier is not provided.
   */
  constructor({
    appointmentRepository,
    scanStateRepository,
    notificationProvider,
    coordinatorNotifier,
    notificationLogRepository = null,
    auditLog = writeNoShowAuditEvent,
    logger = pino({ name: 'mediconnect-no-show-scan' }),
    clock = () => new Date(),
  }) {
    if (
      !appointmentRepository
      || !scanStateRepository
      || !notificationProvider
      || !coordinatorNotifier
    ) {
      throw new Error(
        'appointmentRepository, scanStateRepository, notificationProvider, and coordinatorNotifier are required',
      );
    }

    this.appointmentRepository = appointmentRepository;
    this.scanStateRepository = scanStateRepository;
    this.notificationProvider = notificationProvider;
    this.coordinatorNotifier = coordinatorNotifier;
    this.notificationLogRepository = notificationLogRepository;
    this.auditLog = auditLog;
    this.logger = logger;
    this.clock = clock;
  }

  /**
   * Finds and marks overdue scheduled appointments as no-shows in independently
   * committed, cursor-checkpointed batches.
   * @param {object} options Scan options and authorized context.
   * @param {string} options.scanId Stable job ID used to resume a persisted scan.
   * @param {string} options.clinicId Clinic scope from verified authorization.
   * @param {{ id?: string, userId?: string, role?: string }} options.actor Authenticated admin or system actor.
   * @param {number} [options.batchSize] Maximum records processed per committed batch.
   * @param {{ scheduledEnd: Date|string, appointmentId: string }} [options.lastCursor] Initial cursor; a persisted checkpoint takes precedence.
   * @param {string} [options.requestId] Request or correlation ID.
   * @returns {Promise<{scanId: string, processed: number, noShows: number, notified: number, careGaps: number, status: string}>} Scan result.
   * @throws {NoShowScanError} For invalid scope, authorization, lease, or cursor errors.
   */
  async runScan({
    scanId,
    clinicId,
    actor,
    batchSize = DEFAULT_BATCH_SIZE,
    lastCursor,
    requestId,
  }) {
    this.validateOptions({ scanId, clinicId, actor, batchSize, lastCursor });

    const now = this.clock();
    const normalizedCursor = this.normalizeCursor(lastCursor);
    const state = await this.scanStateRepository.getOrCreate({
      scanId,
      clinicId,
      scanTime: now,
      lastCursor: normalizedCursor,
    });

    if (lastCursor && !this.sameCursor(state.lastCursor, normalizedCursor)) {
      throw new NoShowScanError(
        'SCAN_CURSOR_MISMATCH',
        409,
        'Provided cursor does not match the persisted scan checkpoint',
      );
    }

    if (
      actor.type !== 'system'
      && String(actor.clinicId ?? '') !== String(clinicId)
    ) {
      throw new NoShowScanError('CLINIC_SCOPE_FORBIDDEN', 403, 'Clinic access forbidden');
    }

    const lockToken = randomUUID();
    const acquired = await this.scanStateRepository.acquireLease({
      scanId,
      clinicId,
      lockToken,
      now,
      leaseUntil: new Date(now.getTime() + LEASE_DURATION_MS),
    });

    if (!acquired) {
      throw new NoShowScanError('SCAN_ALREADY_RUNNING', 409, 'Scan is already running');
    }

    const scanTime = state.scanTime;
    let cursor = state.lastCursor;
    let processed = 0;
    let noShows = 0;
    let notified = 0;
    let careGaps = 0;

    try {
      const pendingCareGaps = await this.processPendingCareGapAlerts({
        clinicId,
        actor,
        limit: batchSize,
        requestId,
      });
      careGaps += pendingCareGaps.careGaps;

      const pendingResults = await this.processPendingOutreach({
        clinicId,
        actor,
        limit: batchSize,
        requestId,
      });
      notified += pendingResults.notified;

      while (true) {
        const batch = await this.appointmentRepository.findScheduledBatch({
          clinicId,
          scanTime,
          lastCursor: cursor,
          limit: batchSize,
        });

        if (batch.length === 0) {
          break;
        }

        let batchNoShows = 0;
        let batchNotified = 0;
        let batchCareGaps = 0;

        for (const appointment of batch) {
          const transitioned = await this.appointmentRepository.markNoShow({
            appointment,
            clinicId,
            scanTime,
          });
          processed += 1;

          if (!transitioned) {
            continue;
          }

          batchNoShows += 1;
          this.audit({
            actor,
            clinicId,
            appointmentId: transitioned._id,
            action: 'appointment.no_show',
            outcome: 'success',
            requestId,
            timestamp: scanTime,
          });

          const careGapResult = await this.evaluateCareGap({
            appointment: transitioned,
            clinicId,
            actor,
            requestId,
            scanTime,
          });
          if (careGapResult.alerted) {
            batchCareGaps += 1;
          }

          const outreachResult = await this.sendRecoveryOutreach({
            appointment: careGapResult.appointment,
            clinicId,
            actor,
            requestId,
            timestamp: scanTime,
          });
          if (outreachResult) {
            batchNotified += 1;
          }

          const heartbeat = await this.scanStateRepository.renewLease({
            scanId,
            clinicId,
            lockToken,
            leaseUntil: new Date(this.clock().getTime() + LEASE_DURATION_MS),
          });
          if (heartbeat?.matchedCount !== 1) {
            throw new NoShowScanError('SCAN_LEASE_LOST', 409, 'Scan lease was lost');
          }
        }

        const lastAppointment = batch[batch.length - 1];
        const nextCursor = {
          scheduledEnd: lastAppointment.scheduledEnd,
          appointmentId: lastAppointment._id,
        };

        const checkpointResult = await this.scanStateRepository.saveCheckpoint({
          scanId,
          clinicId,
          lockToken,
          lastCursor: nextCursor,
        });
        if (checkpointResult?.modifiedCount !== 1) {
          throw new NoShowScanError('SCAN_LEASE_LOST', 409, 'Scan lease was lost');
        }
        cursor = nextCursor;
        noShows += batchNoShows;
        notified += batchNotified;
        careGaps += batchCareGaps;

        const leaseResult = await this.scanStateRepository.renewLease({
          scanId,
          clinicId,
          lockToken,
          leaseUntil: new Date(this.clock().getTime() + LEASE_DURATION_MS),
        });
        if (leaseResult?.matchedCount !== 1) {
          throw new NoShowScanError('SCAN_LEASE_LOST', 409, 'Scan lease was lost');
        }
      }

      const completionResult = await this.scanStateRepository.complete({
        scanId,
        clinicId,
        lockToken,
        completedAt: this.clock(),
      });
      if (completionResult?.matchedCount !== 1) {
        throw new NoShowScanError('SCAN_LEASE_LOST', 409, 'Scan lease was lost');
      }
      return {
        scanId,
        processed,
        noShows,
        notified,
        careGaps,
        status: 'completed',
      };
    } catch (error) {
      const errorCode =
        typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)
          ? error.code
          : 'NO_SHOW_SCAN_FAILED';
      await this.scanStateRepository.fail({
        scanId,
        clinicId,
        lockToken,
        errorCode,
      });
      this.logger.error({
        event: 'no_show_scan_failed',
        scanRef: this.opaqueKey(scanId),
        errorCode,
      });
      throw error;
    }
  }

  /**
   * Retries bounded, uncompleted recovery outreach using stable cursor pages.
   * @param {object} options Clinic, actor, page limit, and correlation ID.
   * @returns {Promise<{notified: number}>} Count of newly initiated notifications.
   */
  async processPendingOutreach({ clinicId, actor, limit, requestId }) {
    let notified = 0;
    let lastCursor = null;

    while (true) {
      const pending = await this.appointmentRepository.findPendingOutreach({
        clinicId,
        lastCursor,
        limit,
      });

      if (pending.length === 0) {
        break;
      }

      for (const appointment of pending) {
        const sent = await this.sendRecoveryOutreach({
          appointment,
          clinicId,
          actor,
          requestId,
          timestamp: this.clock(),
        });
        if (sent) {
          notified += 1;
        }
      }

      const lastAppointment = pending[pending.length - 1];
      lastCursor = {
        noShowAt: lastAppointment.noShowAt,
        appointmentId: lastAppointment._id,
      };
    }

    return { notified };
  }

  /**
   * Retries persisted care-gap evaluations that have not completed.
   * @param {object} options Clinic, actor, page limit, and correlation ID.
   * @returns {Promise<{careGaps: number}>} Count of care-gap alerts emitted.
   */
  async processPendingCareGapAlerts({ clinicId, actor, limit, requestId }) {
    let careGaps = 0;
    let lastCursor = null;

    while (true) {
      const pending = await this.appointmentRepository.findPendingCareGapAlerts({
        clinicId,
        lastCursor,
        limit,
      });

      if (pending.length === 0) {
        break;
      }

      for (const appointment of pending) {
        const result = await this.evaluateCareGap({
          appointment,
          clinicId,
          actor,
          requestId,
          scanTime: this.clock(),
        });
        if (result.alerted) {
          careGaps += 1;
        }
      }

      const lastAppointment = pending[pending.length - 1];
      lastCursor = {
        noShowAt: lastAppointment.noShowAt,
        appointmentId: lastAppointment._id,
      };
    }

    return { careGaps };
  }

  /**
   * Evaluates the rolling 90-day threshold and durably resolves the alert state.
   * @param {object} options Appointment, clinic, actor, correlation ID, and evaluation time.
   * @returns {Promise<{appointment: object, alerted: boolean}>} Updated appointment and alert outcome.
   */
  async evaluateCareGap({ appointment, clinicId, actor, requestId, scanTime }) {
    const recentNoShowCount = await this.appointmentRepository.countNoShowsSince({
      clinicId,
      patientId: appointment.patientId,
      since: new Date(scanTime.getTime() - NINETY_DAYS_MS),
      until: scanTime,
    });
    const status = recentNoShowCount > 2 ? 'alerted' : 'not-required';

    if (status === 'alerted') {
      const careGapIdempotencyKey = `care-gap:${this.opaqueKey(
        clinicId,
        appointment.patientId,
        'chronic-no-show',
      )}`;
      const alertResult = await this.coordinatorNotifier.emitCareGapAlert({
        clinicId,
        patientId: appointment.patientId,
        appointmentId: appointment._id,
        noShowCount: recentNoShowCount,
        idempotencyKey: careGapIdempotencyKey,
      });
      await this.recordNotificationLog({
        clinicId,
        type: 'care_gap_alert',
        appointmentId: appointment._id,
        patientId: appointment.patientId,
        idempotencyKey: careGapIdempotencyKey,
        accepted: alertResult?.accepted === true,
        reasonCode: alertResult?.reasonCode ?? null,
        noShowCount: recentNoShowCount,
      });
      if (alertResult?.accepted !== true) {
        throw new NoShowScanError(
          'CARE_GAP_ALERT_UNAVAILABLE',
          503,
          'Care-gap alert was not accepted',
        );
      }
    }

    const updated = await this.appointmentRepository.setCareGapAlertStatus({
      appointmentId: appointment._id,
      clinicId,
      expectedVersion: appointment.version,
      status,
    });
    if (!updated) {
      throw new NoShowScanError(
        'APPOINTMENT_VERSION_CONFLICT',
        409,
        'Appointment changed during care-gap evaluation',
      );
    }

    this.audit({
      actor,
      clinicId,
      appointmentId: appointment._id,
      action: status === 'alerted' ? 'patient.care_gap_alert' : 'patient.care_gap_evaluated',
      outcome: 'success',
      requestId,
      timestamp: scanTime,
    });
    return { appointment: updated, alerted: status === 'alerted' };
  }

  /**
   * Starts consent-aware recovery outreach with a stable idempotency key.
   * @param {object} options Appointment, clinic, actor, correlation ID, and event time.
   * @returns {Promise<boolean>} Whether outreach was accepted and persisted.
   */
  async sendRecoveryOutreach({ appointment, clinicId, actor, requestId, timestamp }) {
    const idempotencyKey = `recovery-outreach:${this.opaqueKey(
      clinicId,
      appointment._id,
      appointment.noShowAt,
    )}`;
    const result = await this.notificationProvider.sendRecoveryOutreach({
      clinicId,
      patientId: appointment.patientId,
      appointmentId: appointment._id,
      idempotencyKey,
    });

    await this.recordNotificationLog({
      clinicId,
      type: 'recovery_outreach',
      appointmentId: appointment._id,
      patientId: appointment.patientId,
      idempotencyKey,
      accepted: result?.accepted === true,
      reasonCode: result?.reasonCode ?? null,
    });

    if (!result?.accepted) {
      return false;
    }

    const outreached = await this.appointmentRepository.markOutreached({
      appointmentId: appointment._id,
      clinicId,
      expectedVersion: appointment.version,
      outreachAt: timestamp,
    });

    if (!outreached) {
      return false;
    }

    this.audit({
      actor,
      clinicId,
      appointmentId: appointment._id,
      action: 'appointment.recovery_outreach',
      outcome: 'success',
      requestId,
      timestamp,
    });
    return true;
  }

  /**
   * Validates scan scope, privilege, batch bounds, and an optional restart cursor.
   * @param {object} options Scan options to validate.
   * @returns {void}
   * @throws {NoShowScanError} When scan input or authorization is invalid.
   */
  validateOptions({ scanId, clinicId, actor, batchSize, lastCursor }) {
    if (typeof scanId !== 'string' || scanId.trim().length === 0) {
      throw new NoShowScanError('SCAN_ID_REQUIRED', 400, 'A stable scanId is required');
    }
    if (!clinicId) {
      throw new NoShowScanError('CLINIC_CONTEXT_REQUIRED', 401, 'Clinic context required');
    }
    if (
      !actor
      || (actor.role !== 'admin' && actor.role !== 'scheduler' && actor.type !== 'system')
    ) {
      throw new NoShowScanError('ADMIN_REQUIRED', 403, 'Administrator access required');
    }
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) {
      throw new NoShowScanError('INVALID_BATCH_SIZE', 400, 'Invalid batchSize');
    }
    if (lastCursor !== undefined) {
      this.normalizeCursor(lastCursor);
    }
  }

  /**
   * Converts a restart cursor to validated repository values.
   * @param {{ scheduledEnd: Date|string, appointmentId: string }|null|undefined} cursor Input cursor.
   * @returns {{ scheduledEnd: Date, appointmentId: string }|null} Normalized cursor.
   */
  normalizeCursor(cursor) {
    if (cursor === undefined || cursor === null) {
      return null;
    }

    const scheduledEnd = new Date(cursor.scheduledEnd);
    if (
      Number.isNaN(scheduledEnd.getTime())
      || typeof cursor.appointmentId !== 'string'
      || !/^[a-f\d]{24}$/i.test(cursor.appointmentId)
    ) {
      throw new NoShowScanError('INVALID_SCAN_CURSOR', 400, 'Invalid scan cursor');
    }

    return { scheduledEnd, appointmentId: cursor.appointmentId };
  }

  /**
   * Compares a supplied cursor with the persisted checkpoint.
   * @param {object|null} left Persisted cursor.
   * @param {object|null} right Supplied cursor.
   * @returns {boolean} Whether both cursors match.
   */
  sameCursor(left, right) {
    if (!left || !right) {
      return left === right;
    }
    return (
      new Date(left.scheduledEnd).getTime() === right.scheduledEnd.getTime()
      && String(left.appointmentId) === right.appointmentId
    );
  }

  /**
   * Emits a PHI-free audit event for a state change.
   * @param {object} event Sanitized audit event context.
   * @returns {void}
   */
  audit({ actor, clinicId, appointmentId, action, outcome, requestId, timestamp }) {
    this.auditLog({
      actorId: actor?.id ?? actor?.userId ?? 'system:no-show-scan',
      actorRole: actor?.role ?? 'system',
      clinicId,
      appointmentId,
      action,
      outcome,
      requestId,
      timestamp,
    });
  }

  /**
   * Creates a non-reversible idempotency reference for an external side effect.
   * @param {...(string|Date)} parts Values to encode as an opaque reference.
   * @returns {string} HMAC reference suitable for deduplication.
   */
  opaqueKey(...parts) {
    return createOpaqueAuditReference(parts.map((part) => String(part)).join(':'));
  }

  /**
   * Persists a notification attempt when a repository is configured; failures are logged only.
   * @param {object} entry Fields passed to NotificationLogRepository.recordAttempt.
   * @returns {Promise<void>}
   */
  async recordNotificationLog(entry) {
    if (!this.notificationLogRepository) {
      return;
    }
    try {
      await this.notificationLogRepository.recordAttempt(entry);
    } catch (error) {
      this.logger.error({
        event: 'notification_log_write_failed',
        errorCode: error?.code ?? 'NOTIFICATION_LOG_FAILED',
      });
    }
  }
}

export { DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE };
