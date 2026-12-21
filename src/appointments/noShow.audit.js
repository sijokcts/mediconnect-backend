import { createHmac } from 'node:crypto';
import pino from 'pino';

const auditLogger = pino({ name: 'mediconnect-no-show-audit' });

/**
 * Creates a non-reversible HMAC-SHA256 reference for an identifier, so audit logs
 * can be correlated without exposing the raw value.
 * @param {string|number} value Identifier to reference.
 * @returns {string} Hex-encoded HMAC.
 * @throws {Error} When AUDIT_REFERENCE_KEY is missing or shorter than 32 characters.
 */
export function createOpaqueAuditReference(value) {
  const key = process.env.AUDIT_REFERENCE_KEY;
  if (!key || key.length < 32) {
    throw new Error('AUDIT_REFERENCE_KEY must be configured with at least 32 characters');
  }

  return createHmac('sha256', key).update(String(value)).digest('hex');
}

/**
 * Writes an audit log entry for a no-show state change. Actor, clinic, and appointment
 * are stored as opaque references, so no PHI or raw identifiers are logged.
 * @param {object} event Audit context.
 * @param {string} [event.actorId] Actor ID; hashed before logging, or 'system' if omitted.
 * @param {string} [event.actorRole] Actor role, or 'system' if omitted.
 * @param {string} event.clinicId Clinic ID; hashed before logging.
 * @param {string} event.appointmentId Appointment ID; hashed before logging.
 * @param {string} event.action Action name, for example 'appointment.no_show'.
 * @param {string} event.outcome Result, such as 'success'.
 * @param {string} [event.requestId] Request correlation ID.
 * @param {Date} [event.timestamp] Event time; defaults to now.
 * @returns {void}
 */
export function writeNoShowAuditEvent({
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
    event: 'appointment_no_show_state_change',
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
