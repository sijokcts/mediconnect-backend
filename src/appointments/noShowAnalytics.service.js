import { encodeAppointmentCursor } from './appointment.cursor.js';
import { writeNoShowAnalyticsAudit } from './analytics.audit.js';

const MAX_LIMIT = 100;
const MINIMUM_GROUP_SIZE = 5;

/**
 * Provides clinic-scoped no-show analytics. Results are paginated with an opaque cursor,
 * and small groups are suppressed to protect patient privacy.
 */
export class NoShowAnalyticsService {
  /**
   * @param {object} dependencies Service dependencies.
   * @param {object} dependencies.appointmentRepository Repository used to run the analytics query.
   * @param {Function} [dependencies.auditLog] Function that writes analytics audit entries.
   * @throws {Error} When appointmentRepository is not provided.
   */
  constructor({ appointmentRepository, auditLog = writeNoShowAnalyticsAudit }) {
    if (!appointmentRepository) {
      throw new Error('appointmentRepository is required');
    }
    this.appointmentRepository = appointmentRepository;
    this.auditLog = auditLog;
  }

  /**
   * Returns clinic-scoped, small-cell-suppressed no-show analytics using an opaque cursor.
   * @param {object} options Verified actor, clinic, page limit, optional decoded cursor, and request ID.
   * @returns {Promise<{items: object[], nextCursor: string|null, hasMore: boolean}>} Analytics page.
   */
  async getNoShowAnalytics({ actor, clinicId, limit, cursor, requestId }) {
    if (actor?.role !== 'admin') {
      const error = new Error('Administrator access required');
      error.code = 'ADMIN_REQUIRED';
      error.status = 403;
      this.auditLog({ actor, clinicId, outcome: 'denied', requestId });
      throw error;
    }
    if (!clinicId || String(actor.clinicId ?? '') !== String(clinicId)) {
      const error = new Error('Clinic access forbidden');
      error.code = 'FORBIDDEN_RESOURCE';
      error.status = 403;
      this.auditLog({ actor, clinicId, outcome: 'denied', requestId });
      throw error;
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      const error = new Error('Invalid limit');
      error.code = 'INVALID_LIMIT';
      error.status = 400;
      throw error;
    }
    this.validateCursor(cursor);

    try {
      const rows = await this.appointmentRepository.findNoShowAnalyticsBatch({
        clinicId,
        lastCursor: cursor,
        limit,
        minimumGroupSize: MINIMUM_GROUP_SIZE,
      });
      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit);
      const lastItem = items[items.length - 1];
      this.auditLog({ actor, clinicId, outcome: 'success', requestId });

      return {
        items,
        nextCursor: hasMore && lastItem
          ? encodeAppointmentCursor({
            day: lastItem.day,
            recoveryStatus: lastItem.recoveryStatus,
          })
          : null,
        hasMore,
      };
    } catch (error) {
      if (error?.code !== 'ADMIN_REQUIRED' && error?.code !== 'FORBIDDEN_RESOURCE') {
        this.auditLog({ actor, clinicId, outcome: 'error', requestId });
      }
      throw error;
    }
  }

  /**
   * Validates the decoded analytics cursor fields before repository use.
   * @param {{day: string, recoveryStatus: string}|null|undefined} cursor Decoded cursor.
   * @returns {void}
   * @throws {Error} When the cursor is malformed.
   */
  validateCursor(cursor) {
    if (
      cursor === undefined
      || cursor === null
      || (
        typeof cursor.day === 'string'
        && /^\d{4}-\d{2}-\d{2}$/.test(cursor.day)
        && typeof cursor.recoveryStatus === 'string'
        && ['pending', 'outreached', 'rebooked', 'attended', 'expired'].includes(
          cursor.recoveryStatus,
        )
      )
    ) {
      return;
    }

    const error = new Error('Invalid cursor');
    error.code = 'INVALID_CURSOR';
    error.status = 400;
    throw error;
  }
}
