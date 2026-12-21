import mongoose from 'mongoose';

const { Schema, model, models } = mongoose;

const notificationLogSchema = new Schema(
  {
    clinicId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    type: {
      type: String,
      enum: ['recovery_outreach', 'care_gap_alert'],
      required: true,
    },
    appointmentId: { type: Schema.Types.ObjectId, required: true },
    patientId: { type: Schema.Types.ObjectId, required: true },
    idempotencyKey: { type: String, required: true, maxlength: 512 },
    accepted: { type: Boolean, required: true },
    reasonCode: { type: String, maxlength: 128, default: null },
    noShowCount: { type: Number, min: 0, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Compound B-tree: list notification attempts for a clinic by type and time.
notificationLogSchema.index({ clinicId: 1, type: 1, createdAt: -1 });

// Compound B-tree: lookup attempts for an appointment within a clinic.
notificationLogSchema.index({ clinicId: 1, appointmentId: 1, createdAt: -1 });

// Unique idempotency key per delivery attempt reference (dedupe log rows).
notificationLogSchema.index({ idempotencyKey: 1 }, { unique: true });

export const NotificationLog =
  models.NotificationLog || model('NotificationLog', notificationLogSchema);