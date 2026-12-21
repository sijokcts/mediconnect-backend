import pino from 'pino';
import { createOpaqueAuditReference } from './noShow.audit.js';

const auditLogger = pino({ name: 'mediconnect-analytics-audit' });

export function writeNoShowAnalyticsAudit({ actor, clinicId, outcome, requestId }) {
  auditLogger.info({
    event: 'no_show_analytics_access',
    actorRef: createOpaqueAuditReference(actor?.userId ?? actor?.id ?? 'unknown'),
    actorRole: actor?.role ?? 'unknown',
    clinicRef: createOpaqueAuditReference(clinicId),
    action: 'analytics.no_shows.read',
    outcome,
    requestId,
    timestamp: new Date().toISOString(),
  });
}
