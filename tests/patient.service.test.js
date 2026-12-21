import { jest } from '@jest/globals';
import { PatientService } from '../src/patients/patient.service.js';

describe('PatientService', () => {
  /**
   * Creates a mock patient repository for service tests.
   * @param {object|undefined} patient Patient returned by findByIdForClinic; omit to simulate a missing patient.
   * @returns {object} Repository with jest mock methods.
   */
  function createRepository(patient) {
    return {
      create: jest.fn(async (data) => ({ id: 'patient-1', ...data })),
      findByIdForClinic: jest.fn(async () => patient ?? null),
      updateByIdForClinic: jest.fn(async (id, clinicId, update) => ({
        id,
        clinicId,
        ownerUserId: 'owner-1',
        ...update,
      })),
      softDeleteByIdForClinic: jest.fn(async (id, clinicId, deletedAt) => ({
        id,
        clinicId,
        ownerUserId: 'owner-1',
        deactivated: true,
        deletedAt,
      })),
    };
  }

  test('getById returns 403 BOLA_FORBIDDEN for a patient owned by another user', async () => {
    const repository = createRepository({
      id: 'patient-1',
      ownerUserId: 'owner-2',
      clinicId: 'clinic-1',
    });
    const service = new PatientService(repository);

    await expect(
      service.getById(
        { id: 'owner-1', role: 'patient', clinicId: 'clinic-1' },
        'patient-1',
        'request-1',
      ),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_RESOURCE' });

    expect(repository.findByIdForClinic).toHaveBeenCalledWith('patient-1', 'clinic-1');
  });

  test('authorised clinician can update a patient', async () => {
    const repository = createRepository({
      id: 'patient-1',
      ownerUserId: 'owner-2',
      clinicId: 'clinic-1',
    });
    const service = new PatientService(repository);

    const result = await service.update(
      { id: 'clinician-1', role: 'clinician', clinicId: 'clinic-1' },
      'patient-1',
      { name: 'Updated Name' },
      'request-2',
    );

    expect(result.name).toBe('Updated Name');
  });

  test('delete performs a soft delete rather than removing the patient', async () => {
    const repository = createRepository({
      id: 'patient-1',
      ownerUserId: 'owner-1',
      clinicId: 'clinic-1',
    });
    const service = new PatientService(repository);

    const result = await service.softDelete(
      { id: 'owner-1', role: 'patient', clinicId: 'clinic-1' },
      'patient-1',
      'request-3',
    );

    expect(result.deactivated).toBe(true);
    expect(result.deletedAt).toBeInstanceOf(Date);
  });

  test('update returns FORBIDDEN_RESOURCE for a cross-patient access attempt', async () => {
    const repository = createRepository({
      id: 'patient-1',
      ownerUserId: 'owner-2',
      clinicId: 'clinic-1',
    });
    const service = new PatientService(repository);

    await expect(
      service.update(
        { userId: 'owner-1', role: 'patient', clinicId: 'clinic-1' },
        'patient-1',
        { name: 'Unauthorized Update' },
        'request-update-denied',
      ),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_RESOURCE' });
  });

  test('patient can access an own record through the userId link', async () => {
    const repository = createRepository({
      id: 'patient-1',
      ownerUserId: 'owner-1',
      clinicId: 'clinic-1',
    });
    const service = new PatientService(repository);

    const result = await service.getById(
      { userId: 'owner-1', role: 'patient', clinicId: 'clinic-1' },
      'patient-1',
      'request-owner-read',
    );

    expect(result.ownerUserId).toBe('owner-1');
  });

  test('create derives clinic and owner from the authenticated actor', async () => {
    const repository = createRepository();
    const service = new PatientService(repository);

    await service.create(
      { id: 'owner-1', role: 'clinician', clinicId: 'clinic-1' },
      {
        name: 'Test Patient',
        dateOfBirth: '2000-01-01',
      },
      'request-4',
    );

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        clinicId: 'clinic-1',
        ownerUserId: 'owner-1',
      }),
    );
  });
});
