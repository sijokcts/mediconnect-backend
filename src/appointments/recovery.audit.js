import pino from 'pino';
import { createOpaqueAuditReference } from './noShow.audit.js';

const auditLogger = pino({ name: 'mediconnect-recovery-audit' });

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
