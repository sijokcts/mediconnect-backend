import { jest } from '@jest/globals';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { authenticate } from '../src/middleware/auth.js';

/**
 * Creates a minimal Express app with one route protected by the authenticate middleware.
 * @returns {import('express').Express} Test application.
 */
function createApp() {
  const app = express();
  app.get('/protected', authenticate, (req, res) => {
    res.json({ user: req.user });
  });
  return app;
}

describe('authenticate middleware', () => {
  const originalEnvironment = {
    JWT_ALGORITHM: process.env.JWT_ALGORITHM,
    JWT_SECRET: process.env.JWT_SECRET,
  };

  beforeEach(() => {
    process.env.JWT_ALGORITHM = 'HS256';
    process.env.JWT_SECRET = 'test-secret';
  });

  afterAll(() => {
    process.env.JWT_ALGORITHM = originalEnvironment.JWT_ALGORITHM;
    process.env.JWT_SECRET = originalEnvironment.JWT_SECRET;
  });

  test('sets req.user from verified claims', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = jwt.sign(
      {
        sub: 'user-1',
        clinicId: 'clinic-1',
        role: 'clinician',
        iat: now,
        nbf: now,
        exp: now + 300,
      },
      process.env.JWT_SECRET,
      { algorithm: 'HS256' },
    );

    const response = await request(createApp())
      .get('/protected')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual({
      userId: 'user-1',
      clinicId: 'clinic-1',
      role: 'clinician',
    });
  });

  test('rejects an expired token', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = jwt.sign(
      {
        sub: 'user-1',
        clinicId: 'clinic-1',
        role: 'clinician',
        iat: now - 300,
        nbf: now - 300,
        exp: now - 1,
      },
      process.env.JWT_SECRET,
      { algorithm: 'HS256' },
    );

    const response = await request(createApp())
      .get('/protected')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('TOKEN_EXPIRED');
  });

  test('rejects alg none', async () => {
    const token = jwt.sign(
      {
        sub: 'user-1',
        clinicId: 'clinic-1',
        role: 'clinician',
        iat: 1,
        nbf: 1,
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      '',
      { algorithm: 'none' },
    );

    const response = await request(createApp())
      .get('/protected')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_TOKEN');
  });

  test('rejects an unexpected configured algorithm', async () => {
    process.env.JWT_ALGORITHM = 'ES256';

    const response = await request(createApp())
      .get('/protected')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_ALGORITHM');
  });
});
