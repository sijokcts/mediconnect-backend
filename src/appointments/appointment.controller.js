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

export class AppointmentController {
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
