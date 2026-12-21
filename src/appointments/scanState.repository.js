import { ScanState } from './scanState.model.js';

export class ScanStateRepository {
  async getOrCreate({ scanId, clinicId, scanTime, lastCursor }) {
    return ScanState.findOneAndUpdate(
      { scanId, clinicId },
      {
        $setOnInsert: {
          scanId,
          clinicId,
          scanTime,
          lastCursor: lastCursor ?? null,
          status: 'running',
          leaseUntil: null,
          lockToken: null,
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true },
    ).exec();
  }

  async acquireLease({ scanId, clinicId, lockToken, now, leaseUntil }) {
    return ScanState.findOneAndUpdate(
      {
        scanId,
        clinicId,
        status: { $ne: 'completed' },
        $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
      },
      {
        $set: {
          status: 'running',
          lockToken,
          leaseUntil,
          lastErrorCode: null,
        },
      },
      { new: true, runValidators: true },
    ).exec();
  }

  async renewLease({ scanId, clinicId, lockToken, leaseUntil }) {
    return ScanState.updateOne(
      { scanId, clinicId, lockToken, status: 'running' },
      { $set: { leaseUntil } },
    ).exec();
  }

  async saveCheckpoint({ scanId, clinicId, lockToken, lastCursor }) {
    return ScanState.updateOne(
      { scanId, clinicId, lockToken, status: 'running' },
      { $set: { lastCursor } },
    ).exec();
  }

  async complete({ scanId, clinicId, lockToken, completedAt }) {
    return ScanState.updateOne(
      { scanId, clinicId, lockToken, status: 'running' },
      {
        $set: {
          status: 'completed',
          completedAt,
          leaseUntil: null,
          lockToken: null,
        },
      },
    ).exec();
  }

  async fail({ scanId, clinicId, lockToken, errorCode }) {
    return ScanState.updateOne(
      { scanId, clinicId, lockToken, status: 'running' },
      {
        $set: {
          status: 'failed',
          lastErrorCode: errorCode,
          leaseUntil: null,
          lockToken: null,
        },
      },
    ).exec();
  }
}
