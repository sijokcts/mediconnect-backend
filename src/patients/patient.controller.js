import { z } from 'zod';
import { createPatientDtoSchema, updatePatientDtoSchema } from './patient.dto.js';

const patientIdSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid patient ID'),
});

/**
 * HTTP controller for patient routes. Validates input with Zod, calls the patient service,
 * and sends the response. Errors go to the central error handler.
 */
export class PatientController {
  /**
   * @param {object} patientService Service that enforces patient business rules and authorization.
   */
  constructor(patientService) {
    this.patientService = patientService;
  }

  /**
   * Handles POST create. Validates the body, creates the patient for the caller's clinic,
   * and responds with 201 and the new record.
   * @param {import('express').Request} req Request with the patient body and authenticated user.
   * @param {import('express').Response} res Response used to send the result.
   * @param {import('express').NextFunction} next Passes errors to the error handler.
   * @returns {Promise<void>}
   */
  create = async (req, res, next) => {
    try {
      const dto = createPatientDtoSchema.parse(req.body);
      const patient = await this.patientService.create(req.user ?? req.actor, dto, req.id);
      return res.status(201).json(patient);
    } catch (error) {
      return next(error);
    }
  };

  /**
   * Handles PATCH update. Validates the patient ID and body, applies the allowed changes,
   * and responds with 200 and the updated record.
   * @param {import('express').Request} req Request with the patient ID, body, and authenticated user.
   * @param {import('express').Response} res Response used to send the result.
   * @param {import('express').NextFunction} next Passes errors to the error handler.
   * @returns {Promise<void>}
   */
  update = async (req, res, next) => {
    try {
      const { id } = patientIdSchema.parse({ id: req.params.id });
      const dto = updatePatientDtoSchema.parse(req.body);
      const patient = await this.patientService.update(req.user ?? req.actor, id, dto, req.id);
      return res.status(200).json(patient);
    } catch (error) {
      return next(error);
    }
  };

  /**
   * Handles GET by ID. Validates the patient ID and responds with 200 and the record.
   * @param {import('express').Request} req Request with the patient ID and authenticated user.
   * @param {import('express').Response} res Response used to send the result.
   * @param {import('express').NextFunction} next Passes errors to the error handler.
   * @returns {Promise<void>}
   */
  getById = async (req, res, next) => {
    try {
      const { id } = patientIdSchema.parse({ id: req.params.id });
      const patient = await this.patientService.getById(req.user ?? req.actor, id, req.id);
      return res.status(200).json(patient);
    } catch (error) {
      return next(error);
    }
  };

  /**
   * Handles soft delete. Validates the patient ID and deactivates the record
   * (it is not removed), then responds with 200 and the deactivated record.
   * @param {import('express').Request} req Request with the patient ID and authenticated user.
   * @param {import('express').Response} res Response used to send the result.
   * @param {import('express').NextFunction} next Passes errors to the error handler.
   * @returns {Promise<void>}
   */
  softDelete = async (req, res, next) => {
    try {
      const { id } = patientIdSchema.parse({ id: req.params.id });
      const patient = await this.patientService.softDelete(req.user ?? req.actor, id, req.id);
      return res.status(200).json(patient);
    } catch (error) {
      return next(error);
    }
  };
}
