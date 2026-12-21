import pino from 'pino';
import { createOpaqueAuditReference } from './noShow.audit.js';

const auditLogger = pino({ name: 'mediconnect-recovery-audit' });

/**
 * Writes an audit log entry for a recovery state change. Actor, clinic, and appointment
 * are stored as opaque references, so no PHI or raw identifiers are logged.
 * @param {object} event Audit context.
 * @param {string} [event.actorId] Actor ID; hashed before logging.
 * @param {string} [event.actorRole] Actor role, or 'system' if omitted.
 * @param {string} event.clinicId Clinic ID; hashed before logging.
 * @param {string} event.appointmentId Appointment ID; hashed before logging.
 * @param {string} event.action Action name, for example 'recovery.rebook'.
 * @param {string} event.outcome Result, such as 'success', 'denied', or 'conflict'.
 * @param {string} [event.requestId] Request correlation ID.
 * @param {Date} [event.timestamp] Event time; defaults to now.
 * @returns {void}
 */
export function writeRecoveryAuditEvent({
  actorId,
  actorRole,
  clinicId,
  appointmentId,
  action,
  outcome,
  requestId,
  timestamp = new Date(),
}) {
  auditLogger.info({
    event: 'appointment_recovery_state_change',
    actorRef: actorId ? createOpaqueAuditReference(actorId) : 'system',
    actorRole: actorRole ?? 'system',
    clinicRef: createOpaqueAuditReference(clinicId),
    resourceType: 'appointment',
    resourceRef: createOpaqueAuditReference(appointmentId),
    action,
    outcome,
    requestId,
    timestamp: timestamp.toISOString(),
  });
}
