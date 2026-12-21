import express from 'express';
import { AppointmentController } from './appointments/appointment.controller.js';
import { createAppointmentRouter } from './appointments/appointment.routes.js';
import { AppointmentRepository } from './appointments/appointment.repository.js';
import { ScanStateRepository } from './appointments/scanState.repository.js';
import { NotificationLogRepository } from './appointments/notificationLog.repository.js';
import { NoShowDetectionService } from './appointments/noShowDetection.service.js';
import { NoShowAnalyticsService } from './appointments/noShowAnalytics.service.js';
import { createRecoveryTrackingHandlers } from './appointments/recoveryTracking.service.js';
import {
  mockCoordinatorNotifier,
  mockNotificationProvider,
} from './appointments/notification.mock.js';
import { patientRouter } from './patients/patient.routes.js';
import { errorHandler } from './middleware/error-handler.js';

/**
 * Builds the Express application, wiring up repositories, services, routes, and the error handler.
 * Outside production, missing notification integrations fall back to mock providers.
 * @param {object} [dependencies] Optional overrides, mainly used in tests.
 * @returns {import('express').Express} The configured Express application.
 * @throws {Error} When running in production without notificationProvider and coordinatorNotifier.
 */
export function createApp({
  appointmentRepository = new AppointmentRepository(),
  scanStateRepository = new ScanStateRepository(),
  notificationProvider,
  coordinatorNotifier,
  noShowDetectionService,
  recoveryTrackingHandlers,
  noShowAnalyticsService,
} = {}) {
  let scanService = noShowDetectionService;
  if (!scanService) {
    const isProduction = process.env.NODE_ENV === 'production';
    const selectedNotificationProvider = notificationProvider
      ?? (isProduction ? undefined : mockNotificationProvider);
    const selectedCoordinatorNotifier = coordinatorNotifier
      ?? (isProduction ? undefined : mockCoordinatorNotifier);

    if (!selectedNotificationProvider || !selectedCoordinatorNotifier) {
      throw new Error(
        'Production startup requires notificationProvider and coordinatorNotifier integrations',
      );
    }

    scanService = new NoShowDetectionService({
      appointmentRepository,
      scanStateRepository,
      notificationProvider: selectedNotificationProvider,
      coordinatorNotifier: selectedCoordinatorNotifier,
      notificationLogRepository: new NotificationLogRepository(),
    });
  }
  const recoveryHandlers = recoveryTrackingHandlers
    ?? createRecoveryTrackingHandlers({ appointmentRepository });
  const analyticsService = noShowAnalyticsService
    ?? new NoShowAnalyticsService({ appointmentRepository });
  const appointmentController = new AppointmentController({
    noShowDetectionService: scanService,
    recoveryTrackingHandlers: recoveryHandlers,
    noShowAnalyticsService: analyticsService,
  });

  const app = express();
  app.use(express.json({ limit: '1mb', strict: true }));
  app.use('/patients', patientRouter);
  app.use(createAppointmentRouter(appointmentController));
  app.use(errorHandler);

  return app;
}
