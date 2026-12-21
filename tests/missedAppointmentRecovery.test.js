import { jest } from '@jest/globals';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { NoShowDetectionService } from '../src/appointments/noShowDetection.service.js';
import { RecoveryTrackingService } from '../src/appointments/recoveryTracking.service.js';
import { Appointment } from '../src/appointments/appointment.model.js';
import { AppointmentRepository } from '../src/appointments/appointment.repository.js';

const clinicId = '507f1f77bcf86cd799439001';
const patientA = '507f1f77bcf86cd799439002';
const patientB = '507f1f77bcf86cd799439003';
const noShowId = '507f1f77bcf86cd799439004';
const rebookedId = '507f1f77bcf86cd799439005';
const scanTime = new Date('2026-12-21T12:00:00.000Z');

/**
 * Builds a NoShowDetectionService with mocked repositories, notifiers, and clock for scan tests.
 * @param {object} [options] Test options.
 * @param {object[]} [options.candidates=[]] Overdue appointments the first batch returns; one entry per candidate.
 * @param {number} [options.noShowCount=1] No-show count returned for the patient's rolling 90-day window.
 * @returns {{service: NoShowDetectionService, appointmentRepository: object, scanStateRepository: object, coordinatorNotifier: object}} The service and its mocked dependencies.
 */
function createScanService({ candidates = [], noShowCount = 1 } = {}) {
  const appointment = {
    _id: noShowId,
    patientId: patientA,
    clinicId,
    scheduledEnd: new Date('2026-12-21T11:00:00.000Z'),
    status: 'scheduled',
    recoveryStatus: 'pending',
    version: 2,
  };
  const appointmentRepository = {
    findScheduledBatch: jest.fn()
      .mockResolvedValueOnce(candidates.map(() => appointment))
      .mockResolvedValue([]),
    findPendingOutreach: jest.fn().mockResolvedValue([]),
    findPendingCareGapAlerts: jest.fn().mockResolvedValue([]),
    markNoShow: jest.fn().mockResolvedValue({
      ...appointment,
      status: 'no-show',
      noShowAt: scanTime,
      recoveryStatus: 'pending',
      version: 3,
    }),
    countNoShowsSince: jest.fn().mockResolvedValue(noShowCount),
    setCareGapAlertStatus: jest.fn().mockResolvedValue({
      ...appointment,
      status: 'no-show',
      recoveryStatus: 'pending',
      careGapAlertStatus: noShowCount > 2 ? 'alerted' : 'not-required',
      version: 4,
    }),
    markOutreached: jest.fn().mockResolvedValue({
      ...appointment,
      status: 'no-show',
      recoveryStatus: 'outreached',
      version: 5,
    }),
  };
  const scanStateRepository = {
    getOrCreate: jest.fn().mockResolvedValue({ scanTime, lastCursor: null }),
    acquireLease: jest.fn().mockResolvedValue({}),
    saveCheckpoint: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    renewLease: jest.fn().mockResolvedValue({ matchedCount: 1 }),
    complete: jest.fn().mockResolvedValue({ matchedCount: 1 }),
    fail: jest.fn().mockResolvedValue({ matchedCount: 1 }),
  };
  const coordinatorNotifier = { emitCareGapAlert: jest.fn().mockResolvedValue({ accepted: true }) };
  const notificationProvider = { sendRecoveryOutreach: jest.fn().mockResolvedValue({ accepted: true }) };
  const service = new NoShowDetectionService({
    appointmentRepository,
    scanStateRepository,
    notificationProvider,
    coordinatorNotifier,
    auditLog: jest.fn(),
    logger: { error: jest.fn() },
    clock: () => scanTime,
  });

  return {
    service,
    appointmentRepository,
    scanStateRepository,
    coordinatorNotifier,
  };
}

/**
 * Builds a RecoveryTrackingService backed by an in-memory appointment map, so that
 * link, complete, and expire updates are visible to later reads.
 * @param {object} [options] Test options.
 * @param {object} [options.original] No-show appointment stored under noShowId.
 * @param {object} [options.rebooked] Rebooked appointment stored under rebookedId.
 * @returns {{service: RecoveryTrackingService, appointmentRepository: object, appointments: Map<string, object>}} The service, its repository mock, and the backing map.
 */
function createRecoveryService({ original, rebooked } = {}) {
  const appointments = new Map([
    [noShowId, original],
    [rebookedId, rebooked],
  ]);
  const appointmentRepository = {
    findByIdForClinic: jest.fn(async (id) => appointments.get(String(id)) ?? null),
    linkRebookedAppointment: jest.fn(async (input) => {
      const current = appointments.get(String(input.noShowAppointmentId));
      const updated = {
        ...current,
        recoveryStatus: 'rebooked',
        rebookedAppointmentId: input.rebookedAppointmentId,
        version: current.version + 1,
      };
      appointments.set(String(input.noShowAppointmentId), updated);
      return updated;
    }),
    completeRecovery: jest.fn(async (input) => {
      const current = appointments.get(String(input.noShowAppointmentId));
      const updated = {
        ...current,
        status: 'recovered',
        recoveryStatus: 'attended',
        version: current.version + 1,
      };
      appointments.set(String(input.noShowAppointmentId), updated);
      return updated;
    }),
    expireRecovery: jest.fn(async (input) => {
      const current = appointments.get(String(input.noShowAppointmentId));
      const updated = { ...current, recoveryStatus: 'expired', version: current.version + 1 };
      appointments.set(String(input.noShowAppointmentId), updated);
      return updated;
    }),
  };
  const service = new RecoveryTrackingService({
    appointmentRepository,
    auditLog: jest.fn(),
    clock: () => scanTime,
  });

  return { service, appointmentRepository, appointments };
}

/**
 * Signs a valid HS256 JWT for the test clinic.
 * @param {string} role Role to put in the token, for example 'admin' or 'patient'.
 * @param {string} [patientIdClaim] Patient ID claim, included only when provided.
 * @param {string} secret HMAC secret used to sign the token.
 * @returns {string} Signed JWT that expires in 5 minutes.
 */
function signToken(role, patientIdClaim, secret) {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    {
      sub: `user-${role}`,
      clinicId,
      role,
      ...(patientIdClaim ? { patientId: patientIdClaim } : {}),
      iat: now,
      nbf: now,
      exp: now + 300,
    },
    secret,
    { algorithm: 'HS256' },
  );
}

describe('Missed appointment recovery', () => {
  const previousEnvironment = {
    JWT_ALGORITHM: process.env.JWT_ALGORITHM,
    JWT_SECRET: process.env.JWT_SECRET,
    AUDIT_REFERENCE_KEY: process.env.AUDIT_REFERENCE_KEY,
  };

  beforeAll(() => {
    process.env.JWT_ALGORITHM = 'HS256';
    process.env.JWT_SECRET = 'missed-appointment-test-secret';
    process.env.AUDIT_REFERENCE_KEY = 'test-audit-reference-key-at-least-32-chars';
  });

  afterAll(() => {
    process.env.JWT_ALGORITHM = previousEnvironment.JWT_ALGORITHM;
    process.env.JWT_SECRET = previousEnvironment.JWT_SECRET;
    process.env.AUDIT_REFERENCE_KEY = previousEnvironment.AUDIT_REFERENCE_KEY;
  });

  test('marks a scheduled appointment as no-show after scheduledEnd', async () => {
    const dependencies = createScanService({ candidates: [{}] });
    const result = await dependencies.service.runScan({
      scanId: 'scan-after-end',
      clinicId,
      actor: { id: 'admin-1', role: 'admin', clinicId },
    });

    expect(dependencies.appointmentRepository.markNoShow).toHaveBeenCalledWith(
      expect.objectContaining({ scanTime }),
    );
    expect(result.noShows).toBe(1);
  });

  test('repository query limits detection to scheduled appointments already past scheduledEnd', async () => {
    const query = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([]),
    };
    const find = jest.spyOn(Appointment, 'find').mockReturnValue(query);

    await new AppointmentRepository().findScheduledBatch({
      clinicId,
      scanTime,
      lastCursor: null,
      limit: 25,
    });

    const filter = find.mock.calls[0][0];
    expect(filter.status).toBe('scheduled');
    expect(filter.scheduledEnd).toEqual({ $lt: scanTime });
    expect(filter.cancelledAt).toBeNull();
    find.mockRestore();
  });

  test('a cancelled appointment within its cancellation window is excluded by the conditional write', async () => {
    const query = { exec: jest.fn().mockResolvedValue(null) };
    const findOneAndUpdate = jest
      .spyOn(Appointment, 'findOneAndUpdate')
      .mockReturnValue(query);
    const cancelledAppointment = {
      _id: noShowId,
      version: 1,
      status: 'cancelled',
      cancelledAt: new Date('2026-12-21T10:00:00.000Z'),
    };

    await new AppointmentRepository().markNoShow({
      appointment: cancelledAppointment,
      clinicId,
      scanTime,
    });

    const filter = findOneAndUpdate.mock.calls[0][0];
    expect(filter.status).toBe('scheduled');
    expect(filter.cancelledAt).toBeNull();
    findOneAndUpdate.mockRestore();
  });

  test('uses the rolling 90-day interval and alerts only above two no-shows', async () => {
    const dependencies = createScanService({ candidates: [{}], noShowCount: 2 });
    await dependencies.service.runScan({
      scanId: 'scan-threshold',
      clinicId,
      actor: { id: 'admin-1', role: 'admin', clinicId },
    });

    expect(dependencies.appointmentRepository.countNoShowsSince).toHaveBeenCalledWith(
      expect.objectContaining({
        since: new Date(scanTime.getTime() - 90 * 24 * 60 * 60 * 1000),
        until: scanTime,
      }),
    );
    expect(dependencies.coordinatorNotifier.emitCareGapAlert).not.toHaveBeenCalled();
  });

  test('marks recovery attended when the rebooked visit is attended within seven days', async () => {
    const original = {
      _id: noShowId,
      patientId: patientA,
      clinicId,
      status: 'no-show',
      recoveryStatus: 'outreached',
      noShowAt: new Date('2026-12-20T12:00:00.000Z'),
      version: 1,
    };
    const rebooked = {
      _id: rebookedId,
      patientId: patientA,
      clinicId,
      status: 'scheduled',
      scheduledStart: new Date('2026-12-23T12:00:00.000Z'),
      version: 1,
    };
    const { service, appointmentRepository, appointments } = createRecoveryService({
      original,
      rebooked,
    });
    const actor = { userId: 'user-patient-a', patientId: patientA, role: 'patient', clinicId };

    await service.onRebook({
      noShowAppointmentId: noShowId,
      rebookedAppointmentId: rebookedId,
      clinicId,
      actor,
      now: scanTime,
    });
    appointments.set(rebookedId, { ...rebooked, status: 'attended' });
    const result = await service.onAttend({
      noShowAppointmentId: noShowId,
      rebookedAppointmentId: rebookedId,
      clinicId,
      actor,
      now: scanTime,
    });

    expect(result.recoveryStatus).toBe('attended');
    expect(appointmentRepository.completeRecovery).toHaveBeenCalledTimes(1);
  });

  test('expires pending recovery after seven days without a rebook', async () => {
    const original = {
      _id: noShowId,
      patientId: patientA,
      clinicId,
      status: 'no-show',
      recoveryStatus: 'pending',
      noShowAt: new Date('2026-12-10T12:00:00.000Z'),
      version: 1,
    };
    const { service, appointmentRepository } = createRecoveryService({ original });

    const result = await service.expireRecovery({
      noShowAppointmentId: noShowId,
      clinicId,
      actor: { id: 'admin-1', role: 'admin', clinicId },
      now: scanTime,
    });

    expect(result.expired).toBe(true);
    expect(appointmentRepository.expireRecovery).toHaveBeenCalledTimes(1);
  });

  test('emits a care-gap alert for a patient with more than two recent no-shows', async () => {
    const dependencies = createScanService({ candidates: [{}], noShowCount: 3 });
    await dependencies.service.runScan({
      scanId: 'scan-care-gap',
      clinicId,
      actor: { id: 'admin-1', role: 'admin', clinicId },
    });

    expect(dependencies.coordinatorNotifier.emitCareGapAlert).toHaveBeenCalledWith(
      expect.objectContaining({ noShowCount: 3 }),
    );
  });

  test('patient A cannot GET recovery for patient B appointment', async () => {
    const repository = {
      findByIdForClinic: jest.fn().mockResolvedValue({
        _id: noShowId,
        patientId: patientB,
        clinicId,
        status: 'no-show',
        recoveryStatus: 'outreached',
        noShowAt: scanTime,
      }),
    };
    const scanService = { runScan: jest.fn() };
    const analyticsService = { getNoShowAnalytics: jest.fn() };
    const { service: recoveryService } = createRecoveryService();
    recoveryService.appointmentRepository = repository;
    const app = createApp({
      appointmentRepository: repository,
      scanStateRepository: {},
      noShowDetectionService: scanService,
      recoveryTrackingHandlers: {
        getRecovery: recoveryService.getRecovery.bind(recoveryService),
      },
      noShowAnalyticsService: analyticsService,
    });

    const response = await request(app)
      .get(`/appointments/${noShowId}/recovery`)
      .set('Authorization', `Bearer ${signToken('patient', patientA, process.env.JWT_SECRET)}`);

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ code: 'FORBIDDEN_RESOURCE' });
  });

  test('patient-role JWT cannot start an admin no-show scan', async () => {
    const app = createApp({
      appointmentRepository: {},
      scanStateRepository: {},
      noShowDetectionService: { runScan: jest.fn() },
      recoveryTrackingHandlers: { getRecovery: jest.fn() },
      noShowAnalyticsService: { getNoShowAnalytics: jest.fn() },
    });

    const response = await request(app)
      .post('/scan/no-shows')
      .set('Authorization', `Bearer ${signToken('patient', patientA, process.env.JWT_SECRET)}`)
      .send({ batchSize: 10 });

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ code: 'ADMIN_REQUIRED' });
  });
});
