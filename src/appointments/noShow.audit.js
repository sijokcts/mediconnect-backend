import { createHmac } from 'node:crypto';
import pino from 'pino';

const auditLogger = pino({ name: 'mediconnect-no-show-audit' });

export function createOpaqueAuditReference(value) {
  const key = process.env.AUDIT_REFERENCE_KEY;
  if (!key || key.length < 32) {
    throw new Error('AUDIT_REFERENCE_KEY must be configured with at least 32 characters');
  }

  return createHmac('sha256', key).update(String(value)).digest('hex');
}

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
