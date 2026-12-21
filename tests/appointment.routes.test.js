import { jest } from '@jest/globals';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('appointment routes', () => {
  const originalEnvironment = {
    JWT_ALGORITHM: process.env.JWT_ALGORITHM,
    JWT_SECRET: process.env.JWT_SECRET,
  };
  const clinicId = '507f1f77bcf86cd799439001';
  const scanService = { runScan: jest.fn().mockResolvedValue({ status: 'completed' }) };
  const recoveryHandlers = {
    getRecovery: jest.fn().mockResolvedValue({
      status: 'no-show',
      recoveryStatus: 'outreached',
      noShowAt: '2026-12-01T10:00:00.000Z',
    }),
  };
  const analyticsService = {
    getNoShowAnalytics: jest.fn().mockResolvedValue({
      items: [{ day: '2026-12-01', recoveryStatus: 'pending', count: 6 }],
      nextCursor: 'opaque-cursor',
      hasMore: true,
    }),
  };
  let app;

  /**
   * Signs a valid HS256 JWT for the test clinic with the given role.
   * @param {string} role Role to put in the token, for example 'admin' or 'patient'.
   * @param {object} [extraClaims={}] Additional claims merged into the payload.
   * @returns {string} Signed JWT.
   */
  function token(role, extraClaims = {}) {
    const now = Math.floor(Date.now() / 1000);
    return jwt.sign(
      {
        sub: 'user-1',
        clinicId,
        role,
        iat: now,
        nbf: now,
        exp: now + 300,
        ...extraClaims,
      },
      process.env.JWT_SECRET,
      { algorithm: 'HS256' },
    );
  }

  beforeAll(() => {
    process.env.JWT_ALGORITHM = 'HS256';
    process.env.JWT_SECRET = 'test-secret';
    app = createApp({
      noShowDetectionService: scanService,
      recoveryTrackingHandlers: recoveryHandlers,
      noShowAnalyticsService: analyticsService,
    });
  });

  afterAll(() => {
    process.env.JWT_ALGORITHM = originalEnvironment.JWT_ALGORITHM;
    process.env.JWT_SECRET = originalEnvironment.JWT_SECRET;
  });

  test('returns machine-readable 403 for non-admin scan requests', async () => {
    const response = await request(app)
      .post('/scan/no-shows')
      .set('Authorization', `Bearer ${token('clinician')}`)
      .send({ batchSize: 10 });

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ code: 'ADMIN_REQUIRED' });
    expect(scanService.runScan).not.toHaveBeenCalled();
  });

  test('accepts admin scans asynchronously with a job ID', async () => {
    const response = await request(app)
      .post('/scan/no-shows')
      .set('Authorization', `Bearer ${token('admin')}`)
      .send({ batchSize: 10 });

    await new Promise((resolve) => setImmediate(resolve));

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({ status: 'accepted' });
    expect(scanService.runScan).toHaveBeenCalledWith(
      expect.objectContaining({ batchSize: 10, clinicId }),
    );
  });

  test('returns recovery details through the BOLA-aware service', async () => {
    const response = await request(app)
      .get('/appointments/507f1f77bcf86cd799439099/recovery')
      .set('Authorization', `Bearer ${token('patient', { patientId: 'patient-1' })}`);

    expect(response.status).toBe(200);
    expect(response.body.recoveryStatus).toBe('outreached');
    expect(recoveryHandlers.getRecovery).toHaveBeenCalledWith(
      expect.objectContaining({
        appointmentId: '507f1f77bcf86cd799439099',
        clinicId,
        actor: expect.objectContaining({ patientId: 'patient-1' }),
      }),
    );
  });

  test('maps recovery BOLA denial to machine-readable 403', async () => {
    recoveryHandlers.getRecovery.mockRejectedValueOnce(
      Object.assign(new Error('Forbidden'), {
        status: 403,
        code: 'FORBIDDEN_RESOURCE',
      }),
    );

    const response = await request(app)
      .get('/appointments/507f1f77bcf86cd799439099/recovery')
      .set('Authorization', `Bearer ${token('patient', { patientId: 'patient-2' })}`);

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ code: 'FORBIDDEN_RESOURCE' });
  });

  test('returns the cursor analytics response shape and rejects page pagination', async () => {
    const response = await request(app)
      .get('/analytics/no-shows?limit=20')
      .set('Authorization', `Bearer ${token('admin')}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      items: [{ day: '2026-12-01', recoveryStatus: 'pending', count: 6 }],
      nextCursor: 'opaque-cursor',
      hasMore: true,
    });

    const invalidPagination = await request(app)
      .get('/analytics/no-shows?page=2')
      .set('Authorization', `Bearer ${token('admin')}`);

    expect(invalidPagination.status).toBe(400);
    expect(invalidPagination.body.code).toBe('VALIDATION_ERROR');
  });

  test('rejects scheduler access to admin-only analytics', async () => {
    analyticsService.getNoShowAnalytics.mockClear();
    const response = await request(app)
      .get('/analytics/no-shows')
      .set('Authorization', `Bearer ${token('scheduler')}`);

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ code: 'ADMIN_REQUIRED' });
    expect(analyticsService.getNoShowAnalytics).not.toHaveBeenCalled();
  });
});
