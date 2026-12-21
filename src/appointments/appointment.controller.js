import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { z } from 'zod';
import { decodeAppointmentCursor } from './appointment.cursor.js';

const appointmentIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const scanBodySchema = z
  .object({
    batchSize: z.coerce.number().int().min(1).max(500).optional(),
    cursor: z.string().min(1).max(2048).optional(),
  })
  .strict();
const analyticsQuerySchema = z
  .object({
    cursor: z.string().min(1).max(2048).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
const idempotencyKeySchema = z.string().uuid();

/**
 * HTTP controller for appointment routes. Validates input with Zod, checks the caller's
 * role, and delegates the work to services. Errors go to the central error handler.
 */
export class AppointmentController {
  /**
   * @param {object} dependencies Controller dependencies.
   * @param {object} dependencies.noShowDetectionService Service that runs no-show scans.
   * @param {object} dependencies.recoveryTrackingHandlers Handlers for recovery reads and updates.
   * @param {object} dependencies.noShowAnalyticsService Service that provides no-show analytics.
   * @param {object} [dependencies.logger] Pino logger for operational events.
   */
  constructor({
    noShowDetectionService,
    recoveryTrackingHandlers,
    noShowAnalyticsService,
    logger = pino({ name: 'mediconnect-appointment-controller' }),
  }) {
    this.noShowDetectionService = noShowDetectionService;
    this.recoveryTrackingHandlers = recoveryTrackingHandlers;
    this.noShowAnalyticsService = noShowAnalyticsService;
    this.logger = logger;
  }

  /**
   * Handles POST /scan/no-shows. Only admins and schedulers may start a scan. The scan runs
   * in the background, and the response returns 202 with the scan ID right away.
   * An optional Idempotency-Key header (a UUID) becomes the scan ID, so retries reuse the same scan.
   * @param {import('express').Request} req Request with optional batchSize, cursor, and Idempotency-Key header.
   * @param {import('express').Response} res Response used to send 202 or a 403.
   * @param {import('express').NextFunction} next Passes validation errors to the error handler.
   * @returns {Promise<void>}
   */
  scanNoShows = async (req, res, next) => {
    if (!['admin', 'scheduler'].includes(req.user?.role)) {
      return res.status(403).json({ code: 'ADMIN_REQUIRED' });
    }

    try {
      const body = scanBodySchema.parse(req.body ?? {});
      const idempotencyKey = req.get('Idempotency-Key');
      const scanId = idempotencyKey
        ? idempotencyKeySchema.parse(idempotencyKey)
        : randomUUID();
      const lastCursor = body.cursor
        ? decodeAppointmentCursor(body.cursor)
        : undefined;
      const actor = {
        id: req.user.userId,
        userId: req.user.userId,
        role: req.user.role,
        clinicId: req.user.clinicId,
      };

      setImmediate(() => {
        this.noShowDetectionService.runScan({
          scanId,
          clinicId: req.user.clinicId,
          actor,
          batchSize: body.batchSize,
          lastCursor,
          requestId: req.id,
        }).catch((error) => {
          const errorCode =
            typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)
              ? error.code
              : 'NO_SHOW_SCAN_FAILED';
          this.logger.error({
            event: 'no_show_scan_async_failure',
            scanId,
            errorCode,
          });
        });
      });

      return res.status(202).json({ scanId, status: 'accepted' });
    } catch (error) {
      return next(error);
    }
  };

  /**
   * Handles GET /appointments/:id/recovery. Validates the appointment ID, delegates the
   * access check to the recovery service, and responds with 200 and the recovery details.
   * @param {import('express').Request} req Request with the appointment ID and authenticated user.
   * @param {import('express').Response} res Response used to send the result.
   * @param {import('express').NextFunction} next Passes errors to the error handler.
   * @returns {Promise<void>}
   */
  getRecovery = async (req, res, next) => {
    try {
      const appointmentId = appointmentIdSchema.parse(req.params.id);
      const recovery = await this.recoveryTrackingHandlers.getRecovery({
        appointmentId,
        clinicId: req.user.clinicId,
        actor: req.user,
        requestId: req.id,
      });
      return res.status(200).json(recovery);
    } catch (error) {
      return next(error);
    }
  };

  /**
   * Handles GET /analytics/no-shows. Only admins may read analytics. Validates the query
   * (limit and opaque cursor) and responds with 200, the items, nextCursor, and hasMore.
   * @param {import('express').Request} req Request with optional limit and cursor query parameters.
   * @param {import('express').Response} res Response used to send the result.
   * @param {import('express').NextFunction} next Passes errors to the error handler.
   * @returns {Promise<void>}
   */
  getNoShowAnalytics = async (req, res, next) => {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ code: 'ADMIN_REQUIRED' });
    }

    try {
      const query = analyticsQuerySchema.parse(req.query);
      const cursor = query.cursor
        ? decodeAppointmentCursor(query.cursor)
        : undefined;
      const result = await this.noShowAnalyticsService.getNoShowAnalytics({
        actor: req.user,
        clinicId: req.user.clinicId,
        limit: query.limit,
        cursor,
        requestId: req.id,
      });
      return res.status(200).json({
        items: result.items,
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      });
    } catch (error) {
      return next(error);
    }
  };
}
