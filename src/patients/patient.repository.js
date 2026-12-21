import { Patient } from './patient.model.js';

/**
 * Data-access layer for patients. Reads and writes are scoped to a clinic, and
 * inactive (deactivated or deleted) patients are excluded.
 */
export class PatientRepository {
  /**
   * Creates a patient. The service supplies a clinic-derived, allowlisted data object.
   */
  async create(data) {
    return Patient.create(data);
  }

  /**
   * Finds an active (not deactivated or deleted) patient by ID within a clinic.
   * @param {string} patientId Patient ID.
   * @param {string} clinicId Clinic the patient must belong to.
   * @returns {Promise<object|null>} The patient, or null if not found or inactive.
   */
  async findByIdForClinic(patientId, clinicId) {
    return Patient.findOne({
      _id: patientId,
      clinicId,
      deactivated: false,
      deletedAt: null,
    }).exec();
  }

  /**
   * Applies a field update to an active patient in a clinic. Only the given fields are changed.
   * @param {string} patientId Patient ID.
   * @param {string} clinicId Clinic the patient must belong to.
   * @param {object} update Allowlisted fields to set.
   * @returns {Promise<object|null>} The updated patient, or null if not found or inactive.
   */
  async updateByIdForClinic(patientId, clinicId, update) {
    return Patient.findOneAndUpdate(
      { _id: patientId, clinicId, deactivated: false, deletedAt: null },
      { $set: update },
      { new: true, runValidators: true },
    ).exec();
  }

  /**
   * Soft-deletes an active patient by setting deactivated to true and recording deletedAt.
   * The document is never removed from the database.
   * @param {string} patientId Patient ID.
   * @param {string} clinicId Clinic the patient must belong to.
   * @param {Date} deletedAt Time of deletion.
   * @returns {Promise<object|null>} The deactivated patient, or null if not found or already inactive.
   */
  async softDeleteByIdForClinic(patientId, clinicId, deletedAt) {
    return Patient.findOneAndUpdate(
      { _id: patientId, clinicId, deactivated: false, deletedAt: null },
      { $set: { deactivated: true, deletedAt } },
      { new: true, runValidators: true },
    ).exec();
  }
}
