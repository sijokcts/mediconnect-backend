import { Patient } from './patient.model.js';

export class PatientRepository {
  /**
   * Creates a patient. The service supplies a clinic-derived, allowlisted data object.
   */
  async create(data) {
    return Patient.create(data);
  }

  async findByIdForClinic(patientId, clinicId) {
    return Patient.findOne({
      _id: patientId,
      clinicId,
      deactivated: false,
      deletedAt: null,
    }).exec();
  }

  async updateByIdForClinic(patientId, clinicId, update) {
    return Patient.findOneAndUpdate(
      { _id: patientId, clinicId, deactivated: false, deletedAt: null },
      { $set: update },
      { new: true, runValidators: true },
    ).exec();
  }

  async softDeleteByIdForClinic(patientId, clinicId, deletedAt) {
    return Patient.findOneAndUpdate(
      { _id: patientId, clinicId, deactivated: false, deletedAt: null },
      { $set: { deactivated: true, deletedAt } },
      { new: true, runValidators: true },
    ).exec();
  }
}
