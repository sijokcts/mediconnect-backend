/**
 * Error with a stable machine-readable code and HTTP status, used for patient operations.
 */
export class PatientError extends Error {
  /**
   * @param {string} code Stable error code returned to clients.
   * @param {number} status HTTP status code to return.
   * @param {string} message Human-readable description.
   */
  constructor(code, status, message) {
    super(message);
    this.name = 'PatientError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Factory functions for the standard patient errors.
 */
export const patientErrors = {
  /**
   * Creates the error returned when the actor is not allowed to access the patient.
   * @returns {PatientError} A 403 FORBIDDEN_RESOURCE error.
   */
  forbidden: () => new PatientError('FORBIDDEN_RESOURCE', 403, 'Patient access forbidden'),
  /**
   * Creates the error returned when the patient does not exist in the clinic.
   * @returns {PatientError} A 404 PATIENT_NOT_FOUND error.
   */
  notFound: () => new PatientError('PATIENT_NOT_FOUND', 404, 'Patient not found'),
  /**
   * Creates the error returned when the actor has no clinic context.
   * @returns {PatientError} A 401 CLINIC_CONTEXT_REQUIRED error.
   */
  missingClinic: () => new PatientError('CLINIC_CONTEXT_REQUIRED', 401, 'Clinic context required'),
};
