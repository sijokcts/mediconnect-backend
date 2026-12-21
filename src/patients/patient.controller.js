import { z } from 'zod';
import { createPatientDtoSchema, updatePatientDtoSchema } from './patient.dto.js';

const patientIdSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid patient ID'),
});

export class PatientController {
  constructor(patientService) {
    this.patientService = patientService;
  }

  create = async (req, res, next) => {
    try {
      const dto = createPatientDtoSchema.parse(req.body);
      const patient = await this.patientService.create(req.user ?? req.actor, dto, req.id);
      return res.status(201).json(patient);
    } catch (error) {
      return next(error);
    }
  };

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

  getById = async (req, res, next) => {
    try {
      const { id } = patientIdSchema.parse({ id: req.params.id });
      const patient = await this.patientService.getById(req.user ?? req.actor, id, req.id);
      return res.status(200).json(patient);
    } catch (error) {
      return next(error);
    }
  };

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
