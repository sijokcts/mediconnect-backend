import mongoose from 'mongoose';

const { Schema, model, models } = mongoose;

const appointmentSchema = new Schema(
  {
    patientId: {
      type: Schema.Types.ObjectId,
      ref: 'Patient',
      required: true,
      immutable: true,
    },
    providerId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    clinicId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    // BSON dates represent UTC instants; convert clinic-local input at the API boundary.
    scheduledStart: { type: Date, required: true },
    scheduledEnd: { type: Date, required: true },
    appointmentType: {
      type: String,
      enum: ['in-person', 'telehealth'],
      required: true,
    },
    status: {
      type: String,
      enum: ['scheduled', 'attended', 'no-show', 'cancelled', 'recovered'],
      required: true,
      default: 'scheduled',
    },
    noShowAt: { type: Date, default: null },
    recoveryOutreachAt: { type: Date, default: null },
    rebookedAppointmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Appointment',
      default: null,
    },
    recoveryStatus: {
      type: String,
      enum: ['pending', 'outreached', 'rebooked', 'attended', 'expired'],
      required: true,
      default: 'pending',
    },
    careGapAlertStatus: {
      type: String,
      enum: ['pending', 'not-required', 'alerted'],
      default: null,
    },
    cancelledAt: { type: Date, default: null },
    cancellationReasonCode: { type: String, default: null, maxlength: 64 },
    cancellationWindowMinutes: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    version: { type: Number, required: true, default: 0, min: 0 },
  },
  {
    timestamps: true,
    versionKey: 'version',
    optimisticConcurrency: true,
  },
);

// Compound B-tree: clinic-scoped scheduled appointments ordered by end time and _id for no-show cursor scans.
appointmentSchema.index({ clinicId: 1, status: 1, scheduledEnd: 1, _id: 1 });

// Compound B-tree: count and order a patient's no-shows in a clinic over a 90-day range.
appointmentSchema.index({ clinicId: 1, patientId: 1, noShowAt: -1, _id: -1 });

// Compound B-tree: clinic recovery queue and analytics filtered by recovery status.
appointmentSchema.index({ clinicId: 1, recoveryStatus: 1, noShowAt: -1, _id: -1 });

// Compound B-tree: retrieve a patient's recent/future appointments and validate rebooking in a clinic.
appointmentSchema.index({ clinicId: 1, patientId: 1, scheduledStart: -1, _id: -1 });

// Compound B-tree: retry unresolved care-gap evaluations in clinic cursor order.
appointmentSchema.index({ clinicId: 1, careGapAlertStatus: 1, noShowAt: 1, _id: 1 });

// Compound B-tree: match clinic no-shows and group analytics by no-show date and recovery status.
appointmentSchema.index({ clinicId: 1, status: 1, noShowAt: -1, recoveryStatus: 1 });

export const Appointment =
  models.Appointment || model('Appointment', appointmentSchema);
