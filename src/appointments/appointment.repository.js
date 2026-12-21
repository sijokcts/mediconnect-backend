import mongoose from 'mongoose';
import { Appointment } from './appointment.model.js';

/**
 * Normalizes clinicId for aggregation $match (no automatic string→ObjectId cast).
 * @param {string|import('mongoose').Types.ObjectId} clinicId Clinic identifier.
 * @returns {import('mongoose').Types.ObjectId|string} ObjectId when valid hex id.
 */
function toClinicObjectId(clinicId) {
  if (clinicId instanceof mongoose.Types.ObjectId) {
    return clinicId;
  }
  if (typeof clinicId === 'string' && mongoose.Types.ObjectId.isValid(clinicId)) {
    return new mongoose.Types.ObjectId(clinicId);
  }
  return clinicId;
}

/**
 * Data-access layer for appointments. Every query is scoped to a clinic, and
 * state changes use conditional updates so that stale writes are rejected.
 */
export class AppointmentRepository {
  /**
   * Finds scheduled appointments whose end time has passed, in stable
   * (scheduledEnd, _id) order, starting after the given cursor.
   * @param {object} options Query options.
   * @param {string} options.clinicId Clinic to search within.
   * @param {Date} options.scanTime Scan reference time; only appointments that ended before it qualify.
   * @param {{scheduledEnd: Date, appointmentId: string}|null} options.lastCursor Position after the previous batch.
   * @param {number} options.limit Maximum number of appointments to return.
   * @returns {Promise<object[]>} Matching appointment documents.
   */
  async findScheduledBatch({ clinicId, scanTime, lastCursor, limit }) {
    const filter = {
      clinicId,
      status: 'scheduled',
      scheduledEnd: { $lt: scanTime },
      cancelledAt: null,
    };

    if (lastCursor) {
      filter.$or = [
        { scheduledEnd: { $gt: lastCursor.scheduledEnd, $lt: scanTime } },
        {
          scheduledEnd: lastCursor.scheduledEnd,
          _id: { $gt: lastCursor.appointmentId },
        },
      ];
    }

    return Appointment.find(filter)
      .sort({ scheduledEnd: 1, _id: 1 })
      .limit(limit)
      .exec();
  }

  /**
   * Marks one scheduled appointment as a no-show. The write only succeeds if the
   * appointment is still scheduled, not cancelled, and at the expected version.
   * @param {object} options Update options.
   * @param {object} options.appointment Appointment snapshot, including its current version.
   * @param {string} options.clinicId Clinic the appointment must belong to.
   * @param {Date} options.scanTime Time recorded as the no-show time.
   * @returns {Promise<object|null>} The updated appointment, or null if the conditional write did not match.
   */
  async markNoShow({ appointment, clinicId, scanTime }) {
    return Appointment.findOneAndUpdate(
      {
        _id: appointment._id,
        clinicId,
        status: 'scheduled',
        scheduledEnd: { $lt: scanTime },
        cancelledAt: null,
        version: appointment.version,
      },
      {
        $set: {
          status: 'no-show',
          noShowAt: scanTime,
          recoveryStatus: 'pending',
          careGapAlertStatus: 'pending',
        },
        $inc: { version: 1 },
      },
      { new: true, runValidators: true },
    ).exec();
  }

  /**
   * Finds no-show appointments that still need recovery outreach, in stable
   * (noShowAt, _id) order.
   * @param {object} options Query options.
   * @param {string} options.clinicId Clinic to search within.
   * @param {{noShowAt: Date, appointmentId: string}|null} options.lastCursor Position after the previous page.
   * @param {number} options.limit Maximum number of appointments to return.
   * @returns {Promise<object[]>} Appointments awaiting outreach.
   */
  async findPendingOutreach({ clinicId, lastCursor, limit }) {
    const filter = {
      clinicId,
      status: 'no-show',
      recoveryStatus: 'pending',
      recoveryOutreachAt: null,
    };

    if (lastCursor) {
      filter.$or = [
        { noShowAt: { $gt: lastCursor.noShowAt } },
        { noShowAt: lastCursor.noShowAt, _id: { $gt: lastCursor.appointmentId } },
      ];
    }

    return Appointment.find(filter)
      .sort({ noShowAt: 1, _id: 1 })
      .limit(limit)
      .exec();
  }

  /**
   * Finds no-show appointments whose care-gap alert is still pending, in stable
   * (noShowAt, _id) order.
   * @param {object} options Query options.
   * @param {string} options.clinicId Clinic to search within.
   * @param {{noShowAt: Date, appointmentId: string}|null} options.lastCursor Position after the previous page.
   * @param {number} options.limit Maximum number of appointments to return.
   * @returns {Promise<object[]>} Appointments whose care-gap alert is pending.
   */
  async findPendingCareGapAlerts({ clinicId, lastCursor, limit }) {
    const filter = {
      clinicId,
      status: 'no-show',
      careGapAlertStatus: 'pending',
    };

    if (lastCursor) {
      filter.$or = [
        { noShowAt: { $gt: lastCursor.noShowAt } },
        { noShowAt: lastCursor.noShowAt, _id: { $gt: lastCursor.appointmentId } },
      ];
    }

    return Appointment.find(filter)
      .sort({ noShowAt: 1, _id: 1 })
      .limit(limit)
      .exec();
  }

  /**
   * Sets the care-gap alert status on a no-show appointment, but only if the
   * alert is still pending and the version matches. Increments the version on success.
   * @param {object} options Update options.
   * @param {string} options.appointmentId Appointment to update.
   * @param {string} options.clinicId Clinic the appointment must belong to.
   * @param {number} options.expectedVersion Version the caller last read.
   * @param {string} options.status New care-gap status (for example, 'alerted' or 'not-required').
   * @returns {Promise<object|null>} The updated appointment, or null if the conditional write did not match.
   */
  async setCareGapAlertStatus({
    appointmentId,
    clinicId,
    expectedVersion,
    status,
  }) {
    return Appointment.findOneAndUpdate(
      {
        _id: appointmentId,
        clinicId,
        status: 'no-show',
        careGapAlertStatus: 'pending',
        version: expectedVersion,
      },
      {
        $set: { careGapAlertStatus: status },
        $inc: { version: 1 },
      },
      { new: true, runValidators: true },
    ).exec();
  }

  /**
   * Records that recovery outreach was sent, but only if the appointment is still
   * pending outreach and the version matches. Increments the version on success.
   * @param {object} options Update options.
   * @param {string} options.appointmentId Appointment to update.
   * @param {string} options.clinicId Clinic the appointment must belong to.
   * @param {number} options.expectedVersion Version the caller last read.
   * @param {Date} options.outreachAt Time the outreach was sent.
   * @returns {Promise<object|null>} The updated appointment, or null if the conditional write did not match.
   */
  async markOutreached({ appointmentId, clinicId, expectedVersion, outreachAt }) {
    return Appointment.findOneAndUpdate(
      {
        _id: appointmentId,
        clinicId,
        status: 'no-show',
        recoveryStatus: 'pending',
        recoveryOutreachAt: null,
        version: expectedVersion,
      },
      {
        $set: {
          recoveryStatus: 'outreached',
          recoveryOutreachAt: outreachAt,
        },
        $inc: { version: 1 },
      },
      { new: true, runValidators: true },
    ).exec();
  }

  /**
   * Counts a patient's no-show appointments within a time range. Used for the
   * rolling care-gap threshold.
   * @param {object} options Query options.
   * @param {string} options.clinicId Clinic to search within.
   * @param {string} options.patientId Patient whose no-shows are counted.
   * @param {Date} options.since Start of the range (inclusive).
   * @param {Date} options.until End of the range (inclusive).
   * @returns {Promise<number>} Number of matching no-show appointments.
   */
  async countNoShowsSince({ clinicId, patientId, since, until }) {
    return Appointment.countDocuments({
      clinicId,
      patientId,
      status: 'no-show',
      noShowAt: { $gte: since, $lte: until },
    }).exec();
  }

  /**
   * Runs an aggregation that groups no-shows by UTC day and recovery status.
   * Groups smaller than the minimum size are removed to protect small cells.
   * @param {object} options Query options.
   * @param {string} options.clinicId Clinic to aggregate within.
   * @param {{day: string, recoveryStatus: string}|null} options.lastCursor Position after the previous page.
   * @param {number} options.limit Maximum number of groups to return; one extra is fetched to detect more pages.
   * @param {number} [options.minimumGroupSize=5] Smallest group size that is returned.
   * @returns {Promise<object[]>} Grouped rows with day, recoveryStatus, and count.
   */
  async findNoShowAnalyticsBatch({ clinicId, lastCursor, limit, minimumGroupSize = 5 }) {
    const clinicObjectId = toClinicObjectId(clinicId);
    const pipeline = [
      {
        $match: {
          clinicId: clinicObjectId,
          status: 'no-show',
          noShowAt: { $type: 'date' },
        },
      },
      {
        $group: {
          _id: {
            day: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$noShowAt',
                timezone: 'UTC',
              },
            },
            recoveryStatus: '$recoveryStatus',
          },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gte: minimumGroupSize } } },
    ];

    if (lastCursor) {
      pipeline.push({
        $match: {
          $or: [
            { '_id.day': { $lt: lastCursor.day } },
            {
              '_id.day': lastCursor.day,
              '_id.recoveryStatus': { $gt: lastCursor.recoveryStatus },
            },
          ],
        },
      });
    }

    pipeline.push(
      { $sort: { '_id.day': -1, '_id.recoveryStatus': 1 } },
      { $limit: limit + 1 },
      {
        $project: {
          _id: 0,
          day: '$_id.day',
          recoveryStatus: '$_id.recoveryStatus',
          count: 1,
        },
      },
    );

    return Appointment.aggregate(pipeline).exec();
  }

  /**
   * Finds one appointment by ID, but only if it belongs to the given clinic.
   * @param {string} appointmentId Appointment ID.
   * @param {string} clinicId Clinic the appointment must belong to.
   * @returns {Promise<object|null>} The appointment, or null if it is not found in that clinic.
   */
  async findByIdForClinic(appointmentId, clinicId) {
    return Appointment.findOne({ _id: appointmentId, clinicId }).exec();
  }

  /**
   * Links a rebooked appointment to a no-show appointment. Only succeeds while
   * the recovery is outreached, not yet linked, inside the recovery window, and
   * at the expected version. Increments the version on success.
   * @param {object} options Link options.
   * @param {string} options.noShowAppointmentId No-show appointment to update.
   * @param {string} options.rebookedAppointmentId New appointment to link.
   * @param {string} options.clinicId Clinic both appointments belong to.
   * @param {number} options.expectedVersion Version the caller last read.
   * @param {Date} options.recoveryCutoff Earliest no-show time still inside the recovery window.
   * @returns {Promise<object|null>} The updated appointment, or null if the conditional write did not match.
   */
  async linkRebookedAppointment({
    noShowAppointmentId,
    rebookedAppointmentId,
    clinicId,
    expectedVersion,
    recoveryCutoff,
  }) {
    return Appointment.findOneAndUpdate(
      {
        _id: noShowAppointmentId,
        clinicId,
        status: 'no-show',
        recoveryStatus: 'outreached',
        rebookedAppointmentId: null,
        noShowAt: { $gte: recoveryCutoff },
        version: expectedVersion,
      },
      {
        $set: {
          recoveryStatus: 'rebooked',
          rebookedAppointmentId,
        },
        $inc: { version: 1 },
      },
      { new: true, runValidators: true },
    ).exec();
  }

  /**
   * Marks a no-show appointment as recovered once its rebooked visit is attended.
   * Only succeeds if the linked rebooked appointment matches and the version is current.
   * @param {object} options Completion options.
   * @param {string} options.noShowAppointmentId No-show appointment to update.
   * @param {string} options.rebookedAppointmentId Linked rebooked appointment.
   * @param {string} options.clinicId Clinic the appointment must belong to.
   * @param {number} options.expectedVersion Version the caller last read.
   * @returns {Promise<object|null>} The updated appointment, or null if the conditional write did not match.
   */
  async completeRecovery({
    noShowAppointmentId,
    rebookedAppointmentId,
    clinicId,
    expectedVersion,
  }) {
    return Appointment.findOneAndUpdate(
      {
        _id: noShowAppointmentId,
        clinicId,
        status: 'no-show',
        recoveryStatus: 'rebooked',
        rebookedAppointmentId,
        version: expectedVersion,
      },
      {
        $set: {
          status: 'recovered',
          recoveryStatus: 'attended',
        },
        $inc: { version: 1 },
      },
      { new: true, runValidators: true },
    ).exec();
  }

  /**
   * Marks a pending or outreached recovery as expired once its window has closed.
   * Only succeeds if the no-show is older than the cutoff and the version matches.
   * @param {object} options Expiry options.
   * @param {string} options.noShowAppointmentId No-show appointment to update.
   * @param {string} options.clinicId Clinic the appointment must belong to.
   * @param {number} options.expectedVersion Version the caller last read.
   * @param {Date} options.recoveryCutoff No-show time at or before which recovery has expired.
   * @returns {Promise<object|null>} The updated appointment, or null if the conditional write did not match.
   */
  async expireRecovery({
    noShowAppointmentId,
    clinicId,
    expectedVersion,
    recoveryCutoff,
  }) {
    return Appointment.findOneAndUpdate(
      {
        _id: noShowAppointmentId,
        clinicId,
        status: 'no-show',
        recoveryStatus: { $in: ['pending', 'outreached'] },
        noShowAt: { $lte: recoveryCutoff },
        version: expectedVersion,
      },
      {
        $set: { recoveryStatus: 'expired' },
        $inc: { version: 1 },
      },
      { new: true, runValidators: true },
    ).exec();
  }
}
