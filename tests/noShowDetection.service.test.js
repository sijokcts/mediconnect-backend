import { jest } from '@jest/globals';
import { NoShowDetectionService } from '../src/appointments/noShowDetection.service.js';

describe('NoShowDetectionService', () => {
  const now = new Date('2026-12-21T07:00:00.000Z');
  const appointment = {
    _id: '507f1f77bcf86cd799439011',
    patientId: '507f1f77bcf86cd799439012',
    clinicId: '507f1f77bcf86cd799439013',
    scheduledEnd: new Date('2026-12-21T06:00:00.000Z'),
    noShowAt: now,
    status: 'no-show',
    recoveryStatus: 'pending',
    version: 1,
  };

  /**
   * Builds a NoShowDetectionService with mocked repositories, notifiers, audit log, and clock.
   * @param {object} [options] Test options.
   * @param {number} [options.noShowCount=3] No-show count returned for the patient's rolling 90-day window.
   * @param {object[]} [options.batch=[appointment]] Appointments returned by the first scan batch.
   * @returns {{service: NoShowDetectionService, appointmentRepository: object, scanStateRepository: object, notificationProvider: object, coordinatorNotifier: object, auditLog: Function}} The service and its mocked dependencies.
   */
  function createService({ noShowCount = 3, batch = [appointment] } = {}) {
    const appointmentRepository = {
      findScheduledBatch: jest.fn()
        .mockResolvedValueOnce(batch)
        .mockResolvedValue([]),
      findPendingOutreach: jest.fn().mockResolvedValue([]),
      findPendingCareGapAlerts: jest.fn().mockResolvedValue([]),
      markNoShow: jest.fn().mockResolvedValue(appointment),
      setCareGapAlertStatus: jest.fn().mockResolvedValue({
        ...appointment,
        careGapAlertStatus: 'alerted',
        version: 2,
      }),
      markOutreached: jest.fn().mockResolvedValue({ ...appointment, version: 2 }),
      countNoShowsSince: jest.fn().mockResolvedValue(noShowCount),
    };
    const scanStateRepository = {
      getOrCreate: jest.fn().mockResolvedValue({ scanTime: now, lastCursor: null }),
      acquireLease: jest.fn().mockResolvedValue({}),
      saveCheckpoint: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      renewLease: jest.fn().mockResolvedValue({ matchedCount: 1 }),
      complete: jest.fn().mockResolvedValue({ matchedCount: 1 }),
      fail: jest.fn().mockResolvedValue({ matchedCount: 1 }),
    };
    const notificationProvider = {
      sendRecoveryOutreach: jest.fn().mockResolvedValue({ accepted: true }),
    };
    const coordinatorNotifier = {
      emitCareGapAlert: jest.fn().mockResolvedValue({ accepted: true }),
    };
    const auditLog = jest.fn();
    const service = new NoShowDetectionService({
      appointmentRepository,
      scanStateRepository,
      notificationProvider,
      coordinatorNotifier,
      auditLog,
      logger: { error: jest.fn() },
      clock: () => now,
    });

    return {
      service,
      appointmentRepository,
      scanStateRepository,
      notificationProvider,
      coordinatorNotifier,
      auditLog,
    };
  }

  beforeEach(() => {
    process.env.AUDIT_REFERENCE_KEY = 'test-audit-reference-key-at-least-32-chars';
  });

  test('marks no-shows, sends recovery outreach, and emits chronic no-show care-gap alert', async () => {
    const dependencies = createService();
    const result = await dependencies.service.runScan({
      scanId: 'scan-1',
      clinicId: appointment.clinicId,
      actor: { id: 'admin-1', role: 'admin', clinicId: appointment.clinicId },
    });

    expect(result).toMatchObject({
      processed: 1,
      noShows: 1,
      notified: 1,
      careGaps: 1,
      status: 'completed',
    });
    expect(dependencies.appointmentRepository.markNoShow).toHaveBeenCalledWith(
      expect.objectContaining({ clinicId: appointment.clinicId, scanTime: now }),
    );
    expect(dependencies.notificationProvider.sendRecoveryOutreach).toHaveBeenCalledTimes(1);
    expect(dependencies.coordinatorNotifier.emitCareGapAlert).toHaveBeenCalledWith(
      expect.objectContaining({ noShowCount: 3 }),
    );
    expect(dependencies.auditLog).toHaveBeenCalledTimes(3);
    expect(dependencies.scanStateRepository.saveCheckpoint).toHaveBeenCalledTimes(1);
  });

  test('does not emit care-gap alert for two or fewer no-shows', async () => {
    const dependencies = createService({ noShowCount: 2 });
    await dependencies.service.runScan({
      scanId: 'scan-2',
      clinicId: appointment.clinicId,
      actor: { id: 'admin-1', role: 'admin', clinicId: appointment.clinicId },
    });

    expect(dependencies.coordinatorNotifier.emitCareGapAlert).not.toHaveBeenCalled();
  });

  test('rejects non-admin scan requests', async () => {
    const dependencies = createService();

    await expect(
      dependencies.service.runScan({
        scanId: 'scan-3',
        clinicId: appointment.clinicId,
        actor: { id: 'staff-1', role: 'staff', clinicId: appointment.clinicId },
      }),
    ).rejects.toMatchObject({ status: 403, code: 'ADMIN_REQUIRED' });
  });
});
