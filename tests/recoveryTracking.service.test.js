import { jest } from '@jest/globals';
import { RecoveryTrackingService } from '../src/appointments/recoveryTracking.service.js';

const clinicId = '507f1f77bcf86cd799439001';
const patientId = '507f1f77bcf86cd799439002';
const originalId = '507f1f77bcf86cd799439003';
const rebookedId = '507f1f77bcf86cd799439004';
const now = new Date('2026-12-03T12:00:00.000Z');

/**
 * Builds a RecoveryTrackingService with an in-memory appointment repository for tests.
 * @param {object} [options] Test options.
 * @param {string} [options.otherPatientId] Patient ID set on the rebooked appointment; a different value simulates a cross-patient rebook.
 * @returns {{service: RecoveryTrackingService, appointmentRepository: object, auditLog: Function, original: object, rebooked: object}} The service, its mocks, and the test appointments.
 */
function createService({ otherPatientId = patientId } = {}) {
  const original = {
    _id: originalId,
    patientId,
    clinicId,
    noShowAt: new Date('2026-12-01T12:00:00.000Z'),
    status: 'no-show',
    recoveryStatus: 'outreached',
    rebookedAppointmentId: null,
    version: 3,
  };
  const rebooked = {
    _id: rebookedId,
    patientId: otherPatientId,
    clinicId,
    scheduledStart: new Date('2026-12-05T12:00:00.000Z'),
    status: 'scheduled',
    version: 1,
  };
  const appointments = new Map([
    [originalId, original],
    [rebookedId, rebooked],
  ]);
  const appointmentRepository = {
    findByIdForClinic: jest.fn(async (id) => appointments.get(String(id)) ?? null),
    linkRebookedAppointment: jest.fn(async () => ({
      ...original,
      recoveryStatus: 'rebooked',
      rebookedAppointmentId: rebookedId,
      version: 4,
    })),
    completeRecovery: jest.fn(async () => ({
      ...original,
      status: 'recovered',
      recoveryStatus: 'attended',
      rebookedAppointmentId: rebookedId,
      version: 5,
    })),
    expireRecovery: jest.fn(async () => ({
      ...original,
      recoveryStatus: 'expired',
      version: 4,
    })),
  };
  const auditLog = jest.fn();
  const service = new RecoveryTrackingService({
    appointmentRepository,
    auditLog,
    clock: () => now,
  });

  return { service, appointmentRepository, auditLog, original, rebooked };
}

describe('RecoveryTrackingService', () => {
  const actor = { id: 'admin-1', role: 'admin', clinicId };

  test('links a same-patient rebooked appointment and audits the transition', async () => {
    const { service, appointmentRepository, auditLog } = createService();

    const result = await service.onRebook({
      noShowAppointmentId: originalId,
      rebookedAppointmentId: rebookedId,
      clinicId,
      actor,
      now,
    });

    expect(result.recoveryStatus).toBe('rebooked');
    expect(appointmentRepository.linkRebookedAppointment).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 3,
        rebookedAppointmentId: rebookedId,
      }),
    );
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({
      action: 'recovery.rebook',
      outcome: 'success',
    }));
  });

  test('rejects rebooking for a different patient before updating', async () => {
    const { service, appointmentRepository, auditLog } = createService({
      otherPatientId: '507f1f77bcf86cd799439099',
    });

    await expect(
      service.onRebook({
        noShowAppointmentId: originalId,
        rebookedAppointmentId: rebookedId,
        clinicId,
        actor,
        now,
      }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_RESOURCE' });

    expect(appointmentRepository.linkRebookedAppointment).not.toHaveBeenCalled();
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'denied' }));
  });

  test('completes recovery only after the linked appointment is attended', async () => {
    const { service, appointmentRepository, original } = createService();
    original.recoveryStatus = 'rebooked';
    original.rebookedAppointmentId = rebookedId;
    const rebooked = {
      _id: rebookedId,
      patientId,
      clinicId,
      status: 'attended',
    };
    appointmentRepository.findByIdForClinic.mockImplementation(async (id) => (
      String(id) === originalId ? original : rebooked
    ));

    const result = await service.onAttend({
      noShowAppointmentId: originalId,
      rebookedAppointmentId: rebookedId,
      clinicId,
      actor,
      now,
    });

    expect(result.recoveryStatus).toBe('attended');
    expect(appointmentRepository.completeRecovery).toHaveBeenCalled();
  });

  test('expires pending recovery after the seven-day window', async () => {
    const { service, appointmentRepository, auditLog, original } = createService();
    original.recoveryStatus = 'pending';
    const afterWindow = new Date('2026-12-09T12:00:00.000Z');

    const result = await service.expireRecovery({
      noShowAppointmentId: originalId,
      clinicId,
      actor,
      now: afterWindow,
    });

    expect(result.expired).toBe(true);
    expect(appointmentRepository.expireRecovery).toHaveBeenCalled();
    expect(auditLog).toHaveBeenCalledWith(expect.objectContaining({
      action: 'recovery.expire',
      outcome: 'success',
    }));
  });
});
