import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { PatientRepository } from './patient.repository.js';
import { PatientService } from './patient.service.js';
import { PatientController } from './patient.controller.js';

const repository = new PatientRepository();
const service = new PatientService(repository);
const controller = new PatientController(service);

export const patientRouter = Router();

patientRouter.use(authenticate);
patientRouter.post('/', controller.create);
patientRouter.get('/:id', controller.getById);
patientRouter.patch('/:id', controller.update);
patientRouter.put('/:id', controller.update);
patientRouter.delete('/:id', controller.softDelete);
