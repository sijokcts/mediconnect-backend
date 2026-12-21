import { createPatientDtoSchema, updatePatientDtoSchema } from './patient.dto.js';
import { patientErrors } from './patient.errors.js';
import { writePatientAuditEvent } from './audit.logger.js';

/**
 * Business logic for patients. Enforces clinic scope and object-level access, applies
 * soft deletion, and writes an audit event for every access attempt.
 */
export class PatientService {
  /**
   * @param {object} patientRepository Repository used for patient data access.
   */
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

  /**
   * Confirms the actor belongs to a clinic before any patient operation runs.
   * @param {{clinicId?: string}} actor Authenticated actor.
   * @returns {void}
   * @throws {PatientError} With CLINIC_CONTEXT_REQUIRED when the actor has no clinic.
   */
  assertClinicContext(actor) {
    if (!actor?.clinicId) {
      throw patientErrors.missingClinic();
    }
  }

  /**
   * Decides whether the actor may access a patient record. Access requires the same clinic.
   * Patients may only access their own record; clinicians, staff, and admins may access any record in the clinic.
   * @param {object} actor Authenticated actor.
   * @param {object} patient Patient record to check.
   * @returns {boolean} True if access is allowed, otherwise false.
   */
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

  /**
   * Writes an audit event for a patient operation. The resource ID is hashed by the audit writer.
   * @param {object} actor Authenticated actor.
   * @param {string} action Action name, for example 'patient.read'.
   * @param {string|null} resourceId Patient ID, or null if no patient was created.
   * @param {string} outcome Result, such as 'success', 'denied', 'not_found', or 'error'.
   * @param {string} [requestId] Request correlation ID.
   * @returns {void}
   */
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
