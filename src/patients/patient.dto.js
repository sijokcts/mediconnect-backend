import { z } from 'zod';

export const createPatientDtoSchema = z
  .object({
    // PHI: name and date of birth are patient-protected fields.
    name: z.string().trim().min(1).max(200),
    dateOfBirth: z.coerce.date(),
    email: z.string().trim().email().max(254).optional(),
    phone: z.string().trim().max(32).optional(),
  })
  .strict();

export const updatePatientDtoSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    dateOfBirth: z.coerce.date().optional(),
    email: z.string().trim().email().max(254).optional(),
    phone: z.string().trim().max(32).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one patient field is required',
  });
