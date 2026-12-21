import { Appointment } from './appointment.model.js';

export class AppointmentRepository {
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

  async countNoShowsSince({ clinicId, patientId, since, until }) {
    return Appointment.countDocuments({
      clinicId,
      patientId,
      status: 'no-show',
      noShowAt: { $gte: since, $lte: until },
    }).exec();
  }

  async findNoShowAnalyticsBatch({ clinicId, lastCursor, limit, minimumGroupSize = 5 }) {
    const pipeline = [
      {
        $match: {
          clinicId,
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

  async findByIdForClinic(appointmentId, clinicId) {
    return Appointment.findOne({ _id: appointmentId, clinicId }).exec();
  }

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
