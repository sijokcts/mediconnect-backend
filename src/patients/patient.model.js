import mongoose from 'mongoose';

const { Schema, model, models } = mongoose;

const patientSchema = new Schema(
  {
    clinicId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    ownerUserId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    // PHI: patient name.
    name: { type: String, required: true, trim: true, maxlength: 200 },
    // PHI: date of birth. Restrict access and never include in logs or audit payloads.
    dateOfBirth: { type: Date, required: true },
    // PHI: email address.
    email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    // PHI: telephone number.
    phone: { type: String, trim: true, maxlength: 32 },
    deactivated: { type: Boolean, required: true, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Compound index: clinic-scoped patient lookup by owner and active status.
patientSchema.index({ clinicId: 1, ownerUserId: 1, deactivated: 1 });

// Compound index: clinic-scoped cursor and soft-delete filtering by update time.
patientSchema.index({ clinicId: 1, deactivated: 1, deletedAt: 1, updatedAt: -1 });

export const Patient = models.Patient || model('Patient', patientSchema);
