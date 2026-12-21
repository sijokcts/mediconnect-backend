import { createPatientDtoSchema, updatePatientDtoSchema } from './patient.dto.js';
import { patientErrors } from './patient.errors.js';
import { writePatientAuditEvent } from './audit.logger.js';

export class PatientService {
  constructor(patientRepository) {
    this.patientRepository = patientRepository;
  }

  /**
   * Creates a patient in the authenticated clinician's clinic.
   * @param {{ id: string, role: string, clinicId: string }} actor Authenticated actor.
   * @param {unknown} payload Parsed or unparsed create DTO input.
   * @param {string} [requestId] Optional correlation ID.
   * @returns {Promise<object>} The created patient record.
   * @throws {PatientError} For validation or clinic-context failures.
   */
  async create(actor, payload, requestId) {
    try {
      this.assertClinicContext(actor);
      const dto = createPatientDtoSchema.parse(payload);
      const authorizedData = {
        name: dto.name,
        dateOfBirth: dto.dateOfBirth,
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        clinicId: actor.clinicId,
        ownerUserId: actor.id,
      };

      const patient = await this.patientRepository.create(authorizedData);
      this.audit(actor, 'patient.create', patient.id, 'success', requestId);
      return patient;
    } catch (error) {
      this.audit(actor, 'patient.create', null, 'error', requestId);
      throw error;
    }
  }

  /**
   * Updates a patient after enforcing clinic and object-level authorization.
   * @param {{ id: string, role: string, clinicId: string }} actor Authenticated actor.
   * @param {string} patientId Patient identifier.
   * @param {unknown} payload Parsed or unparsed update DTO input.
   * @param {string} [requestId] Optional correlation ID.
   * @returns {Promise<object>} The updated patient record.
   * @throws {PatientError} For unauthorized or missing patient errors.
   */
  async update(actor, patientId, payload, requestId) {
    try {
      this.assertClinicContext(actor);
      const dto = updatePatientDtoSchema.parse(payload);
      const patient = await this.patientRepository.findByIdForClinic(patientId, actor.clinicId);

      if (!patient) {
        this.audit(actor, 'patient.update', patientId, 'not_found', requestId);
        throw patientErrors.notFound();
      }
      if (!this.canAccessPatient(actor, patient)) {
        this.audit(actor, 'patient.update', patientId, 'denied', requestId);
        throw patientErrors.forbidden();
      }

      const update = {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.dateOfBirth !== undefined ? { dateOfBirth: dto.dateOfBirth } : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
      };
      const updated = await this.patientRepository.updateByIdForClinic(
        patientId,
        actor.clinicId,
        update,
      );
      this.audit(actor, 'patient.update', patientId, 'success', requestId);
      return updated;
    } catch (error) {
      if (!error?.code) {
        this.audit(actor, 'patient.update', patientId, 'error', requestId);
      }
      throw error;
    }
  }

  /**
   * Gets a patient after verifying owner or authorised-clinician access.
   * @param {{ id: string, role: string, clinicId: string }} actor Authenticated actor.
   * @param {string} patientId Patient identifier.
   * @param {string} [requestId] Optional correlation ID.
   * @returns {Promise<object>} The matching patient record.
   * @throws {PatientError} For unauthorized or missing patient errors.
   */
  async getById(actor, patientId, requestId) {
    try {
      this.assertClinicContext(actor);
      const patient = await this.patientRepository.findByIdForClinic(patientId, actor.clinicId);

      if (!patient) {
        this.audit(actor, 'patient.read', patientId, 'not_found', requestId);
        throw patientErrors.notFound();
      }
      if (!this.canAccessPatient(actor, patient)) {
        this.audit(actor, 'patient.read', patientId, 'denied', requestId);
        throw patientErrors.forbidden();
      }

      this.audit(actor, 'patient.read', patientId, 'success', requestId);
      return patient;
    } catch (error) {
      if (!error?.code) {
        this.audit(actor, 'patient.read', patientId, 'error', requestId);
      }
      throw error;
    }
  }

  /**
   * Soft-deletes a patient by setting deactivated and deletedAt.
   * @param {{ id: string, role: string, clinicId: string }} actor Authenticated actor.
   * @param {string} patientId Patient identifier.
   * @param {string} [requestId] Optional correlation ID.
   * @returns {Promise<object>} The deactivated patient record.
   * @throws {PatientError} For unauthorized or missing patient errors.
   */
  async softDelete(actor, patientId, requestId) {
    try {
      this.assertClinicContext(actor);
      const patient = await this.patientRepository.findByIdForClinic(patientId, actor.clinicId);

      if (!patient) {
        this.audit(actor, 'patient.delete', patientId, 'not_found', requestId);
        throw patientErrors.notFound();
      }
      if (!this.canAccessPatient(actor, patient)) {
        this.audit(actor, 'patient.delete', patientId, 'denied', requestId);
        throw patientErrors.forbidden();
      }

      const deleted = await this.patientRepository.softDeleteByIdForClinic(
        patientId,
        actor.clinicId,
        new Date(),
      );
      this.audit(actor, 'patient.delete', patientId, 'success', requestId);
      return deleted;
    } catch (error) {
      if (!error?.code) {
        this.audit(actor, 'patient.delete', patientId, 'error', requestId);
      }
      throw error;
    }
  }

  assertClinicContext(actor) {
    if (!actor?.clinicId) {
      throw patientErrors.missingClinic();
    }
  }

  canAccessPatient(actor, patient) {
    const userId = String(actor.userId ?? actor.id ?? '');
    const clinicId = String(actor.clinicId ?? '');
    const patientClinicId = String(patient.clinicId ?? '');
    const ownerUserId = String(patient.ownerUserId ?? '');
    const linkedPatientId = String(patient.patientId ?? patient.id ?? '');
    const patientClaimId = String(actor.patientId ?? '');

    if (!userId || !clinicId || patientClinicId !== clinicId) {
      return false;
    }

    if (actor.role === 'patient') {
      return ownerUserId === userId || (patientClaimId && linkedPatientId === patientClaimId);
    }

    if (actor.role === 'clinician' || actor.role === 'staff' || actor.role === 'admin') {
      return true;
    }

    return false;
  }

  audit(actor, action, resourceId, outcome, requestId) {
    writePatientAuditEvent({
      actor,
      clinicId: actor.clinicId,
      action,
      resourceId,
      outcome,
      requestId,
    });
  }
}
