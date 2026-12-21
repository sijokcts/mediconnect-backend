import { writeRecoveryAuditEvent } from './recovery.audit.js';

const RECOVERY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const CLINICAL_ROLES = new Set(['clinician', 'staff', 'admin']);

export class RecoveryTrackingError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'RecoveryTrackingError';
    this.code = code;
    this.status = status;
  }
}

export class RecoveryTrackingService {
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

  sameId(left, right) {
    return left !== undefined && right !== undefined && String(left) === String(right);
  }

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

export function createRecoveryTrackingHandlers(dependencies) {
  const service = new RecoveryTrackingService(dependencies);
  return {
    getRecovery: service.getRecovery.bind(service),
    onRebook: service.onRebook.bind(service),
    onAttend: service.onAttend.bind(service),
    expireRecovery: service.expireRecovery.bind(service),
  };
}
