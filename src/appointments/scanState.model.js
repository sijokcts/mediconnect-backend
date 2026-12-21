import mongoose from 'mongoose';

const { Schema, model, models } = mongoose;

const cursorSchema = new Schema(
  {
    scheduledEnd: { type: Date, required: true },
    appointmentId: { type: Schema.Types.ObjectId, required: true },
  },
  { _id: false },
);

const scanStateSchema = new Schema(
  {
    scanId: { type: String, required: true },
    clinicId: { type: Schema.Types.ObjectId, required: true },
    scanTime: { type: Date, required: true },
    lastCursor: { type: cursorSchema, default: null },
    status: {
      type: String,
      enum: ['running', 'completed', 'failed'],
      required: true,
      default: 'running',
    },
    leaseUntil: { type: Date, default: null },
    lockToken: { type: String, default: null },
    lastErrorCode: { type: String, default: null },
    completedAt: { type: Date, default: null },
    version: { type: Number, required: true, default: 0 },
  },
  {
    timestamps: true,
    versionKey: 'version',
    optimisticConcurrency: true,
  },
);

// Unique compound index: retrieve and prevent duplicate scan state per clinic and scan ID.
scanStateSchema.index({ clinicId: 1, scanId: 1 }, { unique: true });

// Compound B-tree: find expired/running scan leases for safe restart and recovery.
scanStateSchema.index({ status: 1, leaseUntil: 1 });

export const ScanState =
  models.ScanState || model('ScanState', scanStateSchema);
