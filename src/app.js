import express from 'express';
import { AppointmentController } from './appointments/appointment.controller.js';
import { createAppointmentRouter } from './appointments/appointment.routes.js';
import { AppointmentRepository } from './appointments/appointment.repository.js';
import { ScanStateRepository } from './appointments/scanState.repository.js';
import { NoShowDetectionService } from './appointments/noShowDetection.service.js';
import { NoShowAnalyticsService } from './appointments/noShowAnalytics.service.js';
import { createRecoveryTrackingHandlers } from './appointments/recoveryTracking.service.js';
import { patientRouter } from './patients/patient.routes.js';
import { errorHandler } from './middleware/error-handler.js';

export function createApp({
  appointmentRepository = new AppointmentRepository(),
  scanStateRepository = new ScanStateRepository(),
  notificationProvider,
  coordinatorNotifier,
  noShowDetectionService,
  recoveryTrackingHandlers,
  noShowAnalyticsService,
} = {}) {
  const scanService = noShowDetectionService ?? new NoShowDetectionService({
    appointmentRepository,
    scanStateRepository,
    notificationProvider,
    coordinatorNotifier,
  });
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
