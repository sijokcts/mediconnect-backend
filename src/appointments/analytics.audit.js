import pino from 'pino';
import { createOpaqueAuditReference } from './noShow.audit.js';

const auditLogger = pino({ name: 'mediconnect-analytics-audit' });

/**
 * Writes an audit log entry for a no-show analytics read. Uses opaque references
 * for the actor and clinic so no raw identifiers are logged.
 * @param {object} event Audit context.
 * @param {{id?: string, userId?: string, role?: string}} [event.actor] Authenticated actor.
 * @param {string} event.clinicId Clinic whose analytics were accessed.
 * @param {string} event.outcome Result of the access, such as 'success', 'denied', or 'error'.
 * @param {string} [event.requestId] Request correlation ID.
 * @returns {void}
 */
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
