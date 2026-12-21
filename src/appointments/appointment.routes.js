import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';

export function createAppointmentRouter(controller) {
  const router = Router();

  router.use(authenticate);
  router.post('/scan/no-shows', controller.scanNoShows);
  router.get('/appointments/:id/recovery', controller.getRecovery);
  router.get('/analytics/no-shows', controller.getNoShowAnalytics);

  return router;
}
