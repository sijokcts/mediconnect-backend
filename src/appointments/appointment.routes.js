import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';

/**
 * Creates the appointment router. Every route requires an authenticated user.
 * @param {object} controller Appointment controller that provides the route handlers.
 * @returns {import('express').Router} Router with the appointment routes registered.
 */
export function createAppointmentRouter(controller) {
  const router = Router();

  router.use(authenticate);
  router.post('/scan/no-shows', controller.scanNoShows);
  router.get('/appointments/:id/recovery', controller.getRecovery);
  router.get('/analytics/no-shows', controller.getNoShowAnalytics);

  return router;
}
