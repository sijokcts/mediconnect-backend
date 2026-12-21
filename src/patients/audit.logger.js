import { createHash } from 'node:crypto';
import pino from 'pino';

const auditLogger = pino({ name: 'mediconnect-audit' });

function opaqueResourceReference(resourceId) {
  if (!resourceId) {
    return 'none';
  }

  return createHash('sha256').update(String(resourceId)).digest('hex');
}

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
