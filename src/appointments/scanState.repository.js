import { ScanState } from './scanState.model.js';

/**
 * Data-access layer for no-show scan state. Stores each scan's checkpoint, lease,
 * and status. Lease-protected writes only apply when the caller holds the current lock token.
 */
export class ScanStateRepository {
  /**
   * Returns the state of a scan, creating it on first use.
   * @param {object} options Lookup options.
   * @param {string} options.scanId Stable scan ID.
   * @param {string} options.clinicId Clinic the scan belongs to.
   * @param {Date} options.scanTime Scan reference time, used only when creating the state.
   * @param {{scheduledEnd: Date, appointmentId: string}|null} [options.lastCursor] Initial checkpoint, used only when creating.
   * @returns {Promise<object>} The existing or newly created scan state.
   */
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

  /**
   * Takes the scan lock if no other worker holds an unexpired lease and the scan is not completed.
   * @param {object} options Lease options.
   * @param {string} options.scanId Stable scan ID.
   * @param {string} options.clinicId Clinic the scan belongs to.
   * @param {string} options.lockToken Unique token identifying this worker's lease.
   * @param {Date} options.now Current time, used to check whether an existing lease has expired.
   * @param {Date} options.leaseUntil When the new lease expires.
   * @returns {Promise<object|null>} The updated scan state, or null if the lease could not be acquired.
   */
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

  /**
   * Extends the lease for a running scan, but only if the caller still holds the lock token.
   * @param {object} options Renewal options.
   * @param {string} options.scanId Stable scan ID.
   * @param {string} options.clinicId Clinic the scan belongs to.
   * @param {string} options.lockToken Token of the lease being renewed.
   * @param {Date} options.leaseUntil New lease expiry time.
   * @returns {Promise<object>} Update result; `matchedCount` is 0 if the lease was lost.
   */
  async renewLease({ scanId, clinicId, lockToken, leaseUntil }) {
    return ScanState.updateOne(
      { scanId, clinicId, lockToken, status: 'running' },
      { $set: { leaseUntil } },
    ).exec();
  }

  /**
   * Saves the scan's progress cursor after a batch commits, but only if the caller still holds the lock token.
   * @param {object} options Checkpoint options.
   * @param {string} options.scanId Stable scan ID.
   * @param {string} options.clinicId Clinic the scan belongs to.
   * @param {string} options.lockToken Token of the lease being used.
   * @param {{scheduledEnd: Date, appointmentId: string}} options.lastCursor Position of the last processed appointment.
   * @returns {Promise<object>} Update result; `modifiedCount` is 0 if the lease was lost.
   */
  async saveCheckpoint({ scanId, clinicId, lockToken, lastCursor }) {
    return ScanState.updateOne(
      { scanId, clinicId, lockToken, status: 'running' },
      { $set: { lastCursor } },
    ).exec();
  }

  /**
   * Marks a scan as completed and releases its lock, but only if the caller still holds the lock token.
   * @param {object} options Completion options.
   * @param {string} options.scanId Stable scan ID.
   * @param {string} options.clinicId Clinic the scan belongs to.
   * @param {string} options.lockToken Token of the lease being released.
   * @param {Date} options.completedAt Time the scan finished.
   * @returns {Promise<object>} Update result; `matchedCount` is 0 if the lease was lost.
   */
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

  /**
   * Marks a running scan as failed, records the error code, and releases its lock.
   * Only applies if the caller still holds the lock token.
   * @param {object} options Failure options.
   * @param {string} options.scanId Stable scan ID.
   * @param {string} options.clinicId Clinic the scan belongs to.
   * @param {string} options.lockToken Token of the lease being released.
   * @param {string} options.errorCode Machine-readable error code to store.
   * @returns {Promise<object>} Update result.
   */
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
