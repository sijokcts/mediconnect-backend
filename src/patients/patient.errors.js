export class PatientError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'PatientError';
    this.code = code;
    this.status = status;
  }
}

export const patientErrors = {
  forbidden: () => new PatientError('FORBIDDEN_RESOURCE', 403, 'Patient access forbidden'),
  notFound: () => new PatientError('PATIENT_NOT_FOUND', 404, 'Patient not found'),
  missingClinic: () => new PatientError('CLINIC_CONTEXT_REQUIRED', 401, 'Clinic context required'),
};
