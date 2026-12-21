import { createHash } from 'node:crypto';
import pino from 'pino';

const auditLogger = pino({ name: 'mediconnect-audit' });

/**
 * Converts a resource ID into a SHA-256 hash so the raw ID is never logged.
 * @param {string|number|undefined|null} resourceId Resource ID to hash.
 * @returns {string} Hex-encoded hash, or 'none' when no ID is given.
 */
function opaqueResourceReference(resourceId) {
  if (!resourceId) {
    return 'none';
  }

  return createHash('sha256').update(String(resourceId)).digest('hex');
}

/**
 * Writes an audit log entry for a patient data access. The resource ID is hashed,
 * so no raw patient identifier or PHI is logged.
 * @param {object} event Audit context.
 * @param {{id?: string, userId?: string, role?: string}} [event.actor] Authenticated actor.
 * @param {string} event.clinicId Clinic the access happened in.
 * @param {string} event.action Action name, for example 'patient.read'.
 * @param {string|null} event.resourceId Patient ID; hashed before logging.
 * @param {string} event.outcome Result, such as 'success', 'denied', or 'error'.
 * @param {string} [event.requestId] Request correlation ID.
 * @returns {void}
 */
export function writePatientAuditEvent({
  actor,
  clinicId,
  action,
  resourceId,
  outcome,
  requestId,
}) {
  auditLogger.info({
    event: 'patient_data_access',
    actor: actor?.id ?? actor?.userId ?? 'unknown',
    role: actor?.role ?? 'unknown',
    clinicId,
    action,
    resourceType: 'patient',
    resourceRef: opaqueResourceReference(resourceId),
    outcome,
    requestId,
    timestamp: new Date().toISOString(),
  });
}
