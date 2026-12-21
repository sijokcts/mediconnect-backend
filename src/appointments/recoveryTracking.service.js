import { writeRecoveryAuditEvent } from './recovery.audit.js';

const RECOVERY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const CLINICAL_ROLES = new Set(['clinician', 'staff', 'admin']);

/**
 * Error with a stable machine-readable code and HTTP status, used for recovery tracking failures.
 */
export class RecoveryTrackingError extends Error {
  /**
   * @param {string} code Stable error code, such as 'RECOVERY_STATE_CONFLICT'.
   * @param {number} status HTTP status code to return.
   * @param {string} message Human-readable description.
   */
  constructor(code, status, message) {
    super(message);
    this.name = 'RecoveryTrackingError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Handles post-no-show recovery: reading recovery status, linking a rebooked visit,
 * completing recovery after attendance, and expiring recovery after 7 days.
 * Every operation checks clinic context and object-level access, and writes an audit event.
 */
export class RecoveryTrackingService {
  /**
   * @param {object} dependencies Service dependencies.
   * @param {object} dependencies.appointmentRepository Repository used for appointment data access.
   * @param {Function} [dependencies.auditLog] Function that writes recovery audit entries.
   * @param {() => Date} [dependencies.clock] Returns the current time; overridable in tests.
   * @throws {Error} When appointmentRepository is not provided.
   */
  constructor({ appointmentRepository, auditLog = writeRecoveryAuditEvent, clock = () => new Date() }) {
    if (!appointmentRepository) {
      throw new Error('appointmentRepository is required');
    }

    this.appointmentRepository = appointmentRepository;
    this.auditLog = auditLog;
    this.clock = clock;
  }

  /**
   * Returns minimum-necessary recovery details after object-level authorization.
   * @param {object} options Appointment ID, clinic, actor, and optional correlation ID.
   * @returns {Promise<object>} Authorized recovery state and timestamps.
   * @throws {RecoveryTrackingError} For missing or unauthorized appointments.
   */
  async getRecovery({ appointmentId, clinicId, actor, requestId }) {
    this.assertClinicContext(actor, clinicId);
    const appointment = await this.findOriginal(appointmentId, clinicId, actor, requestId);
    this.assertCanAccess(actor, appointment, clinicId, requestId, 'recovery.read');

    return {
      status: appointment.status,
      recoveryStatus: appointment.recoveryStatus,
      noShowAt: appointment.noShowAt,
      recoveryOutreachAt: appointment.recoveryOutreachAt,
      rebookedAppointmentId: appointment.rebookedAppointmentId,
    };
  }

  /**
   * Links a valid same-patient rebooked appointment during the seven-day recovery window.
   * @param {object} options Original/rebooked appointment IDs, clinic, actor, and optional timestamp.
   * @returns {Promise<object>} Updated original appointment.
   * @throws {RecoveryTrackingError} For authorization, validation, expiry, or version conflicts.
   */
  async onRebook({
    noShowAppointmentId,
    rebookedAppointmentId,
    clinicId,
    actor,
    requestId,
    now = this.clock(),
  }) {
    this.assertClinicContext(actor, clinicId);
    const original = await this.findOriginal(noShowAppointmentId, clinicId, actor, requestId);
    this.assertCanAccess(actor, original, clinicId, requestId, 'recovery.rebook');

    if (original.status !== 'no-show' || original.recoveryStatus !== 'outreached') {
      throw new RecoveryTrackingError(
        'RECOVERY_STATE_CONFLICT',
        409,
        'Appointment is not eligible for rebooking',
      );
    }

    const noShowAt = this.requireNoShowTime(original);
    const recoveryDeadline = new Date(noShowAt.getTime() + RECOVERY_WINDOW_MS);
    if (now.getTime() >= recoveryDeadline.getTime()) {
      await this.expireAtDeadline({ original, clinicId, actor, requestId, now });
      throw new RecoveryTrackingError(
        'RECOVERY_WINDOW_EXPIRED',
        409,
        'The recovery window has expired',
      );
    }

    const rebooked = await this.findAppointment(
      rebookedAppointmentId,
      clinicId,
      actor,
      requestId,
      'recovery.rebook',
    );
    this.assertCanAccess(actor, rebooked, clinicId, requestId, 'recovery.rebook');

    if (
      !this.sameId(original.patientId, rebooked.patientId)
      || !this.sameId(original.clinicId, rebooked.clinicId)
    ) {
      this.audit({
        actor,
        clinicId,
        appointmentId: noShowAppointmentId,
        action: 'recovery.rebook',
        outcome: 'denied',
        requestId,
        timestamp: now,
      });
      throw new RecoveryTrackingError(
        'FORBIDDEN_RESOURCE',
        403,
        'Appointment access forbidden',
      );
    }

    if (
      this.sameId(original._id, rebooked._id)
      || rebooked.status !== 'scheduled'
      || new Date(rebooked.scheduledStart).getTime() <= now.getTime()
    ) {
      throw new RecoveryTrackingError(
        'INVALID_REBOOKED_APPOINTMENT',
        400,
        'Rebooked appointment must be a different future scheduled appointment',
      );
    }

    let linked;
    try {
      linked = await this.appointmentRepository.linkRebookedAppointment({
        noShowAppointmentId: original._id,
        rebookedAppointmentId: rebooked._id,
        clinicId,
        expectedVersion: original.version,
        recoveryCutoff: new Date(now.getTime() - RECOVERY_WINDOW_MS),
      });
    } catch (error) {
      this.audit({
        actor,
        clinicId,
        appointmentId: original._id,
        action: 'recovery.rebook',
        outcome: 'error',
        requestId,
        timestamp: now,
      });
      throw error;
    }

    if (!linked) {
      this.audit({
        actor,
        clinicId,
        appointmentId: original._id,
        action: 'recovery.rebook',
        outcome: 'conflict',
        requestId,
        timestamp: now,
      });
      throw new RecoveryTrackingError(
        'RECOVERY_STATE_CONFLICT',
        409,
        'Appointment changed during rebooking',
      );
    }

    this.audit({
      actor,
      clinicId,
      appointmentId: original._id,
      action: 'recovery.rebook',
      outcome: 'success',
      requestId,
      timestamp: now,
    });
    return linked;
  }

  /**
   * Completes recovery after the linked appointment is confirmed attended.
   * @param {object} options Original/rebooked appointment IDs, clinic, actor, and optional timestamp.
   * @returns {Promise<object>} Updated original appointment.
   * @throws {RecoveryTrackingError} For authorization, invalid attendance, or version conflicts.
   */
  async onAttend({
    noShowAppointmentId,
    rebookedAppointmentId,
    clinicId,
    actor,
    requestId,
    now = this.clock(),
  }) {
    this.assertClinicContext(actor, clinicId);
    const original = await this.findOriginal(noShowAppointmentId, clinicId, actor, requestId);
    this.assertCanAccess(actor, original, clinicId, requestId, 'recovery.attend');

    if (
      original.recoveryStatus !== 'rebooked'
      || !this.sameId(original.rebookedAppointmentId, rebookedAppointmentId)
    ) {
      throw new RecoveryTrackingError(
        'RECOVERY_STATE_CONFLICT',
        409,
        'Appointment is not linked to this recovery booking',
      );
    }

    const rebooked = await this.findAppointment(
      rebookedAppointmentId,
      clinicId,
      actor,
      requestId,
      'recovery.attend',
    );
    this.assertCanAccess(actor, rebooked, clinicId, requestId, 'recovery.attend');

    if (
      !this.sameId(original.patientId, rebooked.patientId)
      || !this.sameId(original.clinicId, rebooked.clinicId)
    ) {
      this.audit({
        actor,
        clinicId,
        appointmentId: noShowAppointmentId,
        action: 'recovery.attend',
        outcome: 'denied',
        requestId,
        timestamp: now,
      });
      throw new RecoveryTrackingError(
        'FORBIDDEN_RESOURCE',
        403,
        'Appointment access forbidden',
      );
    }

    if (rebooked.status !== 'attended') {
      throw new RecoveryTrackingError(
        'REBOOKED_APPOINTMENT_NOT_ATTENDED',
        409,
        'Rebooked appointment is not confirmed attended',
      );
    }

    let completed;
    try {
      completed = await this.appointmentRepository.completeRecovery({
        noShowAppointmentId: original._id,
        rebookedAppointmentId: rebooked._id,
        clinicId,
        expectedVersion: original.version,
      });
    } catch (error) {
      this.audit({
        actor,
        clinicId,
        appointmentId: original._id,
        action: 'recovery.attend',
        outcome: 'error',
        requestId,
        timestamp: now,
      });
      throw error;
    }

    if (!completed) {
      this.audit({
        actor,
        clinicId,
        appointmentId: original._id,
        action: 'recovery.attend',
        outcome: 'conflict',
        requestId,
        timestamp: now,
      });
      throw new RecoveryTrackingError(
        'RECOVERY_STATE_CONFLICT',
        409,
        'Appointment changed during recovery completion',
      );
    }

    this.audit({
      actor,
      clinicId,
      appointmentId: original._id,
      action: 'recovery.attend',
      outcome: 'success',
      requestId,
      timestamp: now,
    });
    return completed;
  }

  /**
   * Expires a pending or outreached recovery after its seven-day UTC window.
   * @param {object} options No-show appointment ID, clinic, actor, and optional timestamp.
   * @returns {Promise<{expired: boolean, appointment?: object}>} Expiry result.
   * @throws {RecoveryTrackingError} For authorization or concurrent state changes.
   */
  async expireRecovery({ noShowAppointmentId, clinicId, actor, requestId, now = this.clock() }) {
    this.assertClinicContext(actor, clinicId);
    const original = await this.findOriginal(noShowAppointmentId, clinicId, actor, requestId);
    this.assertCanAccess(actor, original, clinicId, requestId, 'recovery.expire');

    if (
      original.status !== 'no-show'
      || !['pending', 'outreached'].includes(original.recoveryStatus)
    ) {
      return { expired: original.recoveryStatus === 'expired', appointment: original };
    }

    const noShowAt = this.requireNoShowTime(original);
    const recoveryDeadline = new Date(noShowAt.getTime() + RECOVERY_WINDOW_MS);
    if (now.getTime() < recoveryDeadline.getTime()) {
      return { expired: false, appointment: original };
    }

    return this.expireAtDeadline({ original, clinicId, actor, requestId, now });
  }

  /**
   * Expires a recovery whose window has closed and records the outcome in the audit log.
   * @param {object} options Original appointment, clinic, actor, correlation ID, and current time.
   * @returns {Promise<{expired: boolean, appointment: object}>} Expiry result with the updated appointment.
   * @throws {RecoveryTrackingError} With RECOVERY_STATE_CONFLICT when the appointment changed concurrently.
   */
  async expireAtDeadline({ original, clinicId, actor, requestId, now }) {
    let expired;
    try {
      expired = await this.appointmentRepository.expireRecovery({
        noShowAppointmentId: original._id,
        clinicId,
        expectedVersion: original.version,
        recoveryCutoff: new Date(now.getTime() - RECOVERY_WINDOW_MS),
      });
    } catch (error) {
      this.audit({
        actor,
        clinicId,
        appointmentId: original._id,
        action: 'recovery.expire',
        outcome: 'error',
        requestId,
        timestamp: now,
      });
      throw error;
    }

    if (!expired) {
      this.audit({
        actor,
        clinicId,
        appointmentId: original._id,
        action: 'recovery.expire',
        outcome: 'conflict',
        requestId,
        timestamp: now,
      });
      throw new RecoveryTrackingError(
        'RECOVERY_STATE_CONFLICT',
        409,
        'Appointment changed during recovery expiry',
      );
    }

    this.audit({
      actor,
      clinicId,
      appointmentId: original._id,
      action: 'recovery.expire',
      outcome: 'success',
      requestId,
      timestamp: now,
    });
    return { expired: true, appointment: expired };
  }

  /**
   * Loads the no-show (original) appointment for a clinic. Logs an audit event on
   * database errors and on not-found results.
   * @param {string} appointmentId Appointment ID.
   * @param {string} clinicId Clinic the appointment must belong to.
   * @param {object} actor Authenticated actor, used for auditing.
   * @param {string} [requestId] Request correlation ID.
   * @returns {Promise<object>} The appointment.
   * @throws {RecoveryTrackingError} With APPOINTMENT_NOT_FOUND when the appointment does not exist in the clinic.
   */
  async findOriginal(appointmentId, clinicId, actor, requestId) {
    let appointment;
    try {
      appointment = await this.appointmentRepository.findByIdForClinic(
        appointmentId,
        clinicId,
      );
    } catch (error) {
      this.audit({
        actor,
        clinicId,
        appointmentId,
        action: 'recovery.read',
        outcome: 'error',
        requestId,
        timestamp: this.clock(),
      });
      throw error;
    }
    if (!appointment) {
      this.audit({
        actor,
        clinicId,
        appointmentId,
        action: 'recovery.read',
        outcome: 'not_found',
        requestId,
        timestamp: this.clock(),
      });
      throw new RecoveryTrackingError('APPOINTMENT_NOT_FOUND', 404, 'Appointment not found');
    }
    return appointment;
  }

  /**
   * Loads a related (rebooked) appointment for a clinic. Access problems are reported
   * as forbidden, so the response does not reveal whether the appointment exists.
   * @param {string} appointmentId Appointment ID.
   * @param {string} clinicId Clinic the appointment must belong to.
   * @param {object} actor Authenticated actor, used for auditing.
   * @param {string} [requestId] Request correlation ID.
   * @param {string} action Action name recorded in the audit event.
   * @returns {Promise<object>} The appointment.
   * @throws {RecoveryTrackingError} With FORBIDDEN_RESOURCE when the appointment is not visible in the clinic.
   */
  async findAppointment(appointmentId, clinicId, actor, requestId, action) {
    let appointment;
    try {
      appointment = await this.appointmentRepository.findByIdForClinic(
        appointmentId,
        clinicId,
      );
    } catch (error) {
      this.audit({
        actor,
        clinicId,
        appointmentId,
        action,
        outcome: 'error',
        requestId,
        timestamp: this.clock(),
      });
      throw error;
    }
    if (!appointment) {
      this.audit({
        actor,
        clinicId,
        appointmentId,
        action,
        outcome: 'denied',
        requestId,
        timestamp: this.clock(),
      });
      throw new RecoveryTrackingError('FORBIDDEN_RESOURCE', 403, 'Appointment access forbidden');
    }
    return appointment;
  }

  /**
   * Confirms the actor has a clinic context and that it matches the requested clinic.
   * @param {object} actor Authenticated actor.
   * @param {string} clinicId Clinic the request is scoped to.
   * @returns {void}
   * @throws {RecoveryTrackingError} With CLINIC_CONTEXT_REQUIRED if context is missing, or FORBIDDEN_RESOURCE if it does not match.
   */
  assertClinicContext(actor, clinicId) {
    if (!clinicId || !actor?.clinicId) {
      throw new RecoveryTrackingError(
        'CLINIC_CONTEXT_REQUIRED',
        401,
        'Clinic context required',
      );
    }
    if (!this.sameId(actor.clinicId, clinicId)) {
      throw new RecoveryTrackingError('FORBIDDEN_RESOURCE', 403, 'Appointment access forbidden');
    }
  }

  /**
   * Checks object-level access. Allowed when the appointment is in the actor's clinic and
   * the actor is either the linked patient or clinical staff. Every decision is audited.
   * @param {object} actor Authenticated actor.
   * @param {object} appointment Appointment being accessed.
   * @param {string} clinicId Clinic the request is scoped to.
   * @param {string} [requestId] Request correlation ID.
   * @param {string} action Action name recorded when access is denied.
   * @returns {void}
   * @throws {RecoveryTrackingError} With FORBIDDEN_RESOURCE when access is not allowed.
   */
  assertCanAccess(actor, appointment, clinicId, requestId, action) {
    const clinicMatches = this.sameId(appointment.clinicId, clinicId);
    const isPatient = actor.role === 'patient'
      && this.sameId(actor.patientId, appointment.patientId);
    const isClinicalStaff = CLINICAL_ROLES.has(actor.role);

    if (clinicMatches && (isPatient || isClinicalStaff)) {
      this.audit({
        actor,
        clinicId,
        appointmentId: appointment._id,
        action: 'recovery.read',
        outcome: 'success',
        requestId,
        timestamp: this.clock(),
      });
      return;
    }

    this.audit({
      actor,
      clinicId,
      appointmentId: appointment._id,
      action,
      outcome: 'denied',
      requestId,
      timestamp: this.clock(),
    });
    throw new RecoveryTrackingError('FORBIDDEN_RESOURCE', 403, 'Appointment access forbidden');
  }

  /**
   * Reads the no-show timestamp as a Date, which is needed to calculate the recovery deadline.
   * @param {object} appointment Appointment with a noShowAt value.
   * @returns {Date} The no-show time.
   * @throws {RecoveryTrackingError} With INVALID_NO_SHOW_TIMESTAMP when the value is missing or invalid.
   */
  requireNoShowTime(appointment) {
    const noShowAt = new Date(appointment.noShowAt);
    if (Number.isNaN(noShowAt.getTime())) {
      throw new RecoveryTrackingError(
        'INVALID_NO_SHOW_TIMESTAMP',
        409,
        'No-show timestamp is unavailable',
      );
    }
    return noShowAt;
  }

  /**
   * Compares two IDs as strings. Returns false if either value is missing.
   * @param {unknown} left First ID.
   * @param {unknown} right Second ID.
   * @returns {boolean} Whether both IDs are defined and equal.
   */
  sameId(left, right) {
    return left !== undefined && right !== undefined && String(left) === String(right);
  }

  /**
   * Writes a recovery audit event. The caller's details are passed to the audit writer,
   * which stores only opaque references.
   * @param {object} event Audit context.
   * @param {object} event.actor Authenticated actor.
   * @param {string} event.clinicId Clinic the action was scoped to.
   * @param {string} event.appointmentId Appointment the action applied to.
   * @param {string} event.action Action name, for example 'recovery.attend'.
   * @param {string} event.outcome Result, such as 'success', 'denied', 'conflict', or 'error'.
   * @param {string} [event.requestId] Request correlation ID.
   * @param {Date} event.timestamp Event time.
   * @returns {void}
   */
  audit({ actor, clinicId, appointmentId, action, outcome, requestId, timestamp }) {
    this.auditLog({
      actorId: actor?.id ?? actor?.userId ?? 'system:recovery',
      actorRole: actor?.role ?? 'system',
      clinicId,
      appointmentId,
      action,
      outcome,
      requestId,
      timestamp,
    });
  }
}

/**
 * Creates route-ready handlers for recovery tracking. Each handler is bound to a single
 * service instance, so it can be passed directly to a controller.
 * @param {object} dependencies Dependencies passed to RecoveryTrackingService.
 * @returns {{getRecovery: Function, onRebook: Function, onAttend: Function, expireRecovery: Function}} Bound handler functions.
 */
export function createRecoveryTrackingHandlers(dependencies) {
  const service = new RecoveryTrackingService(dependencies);
  return {
    getRecovery: service.getRecovery.bind(service),
    onRebook: service.onRebook.bind(service),
    onAttend: service.onAttend.bind(service),
    expireRecovery: service.expireRecovery.bind(service),
  };
}
