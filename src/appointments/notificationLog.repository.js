import mongoose from 'mongoose';
import { NotificationLog } from './notificationLog.model.js';

/**
 * Persists notification delivery outcomes (no message body or contact details).
 */
export class NotificationLogRepository {
  /**
   * Records one notification attempt. Duplicate idempotencyKey updates are ignored.
   * @param {object} entry Log fields.
   * @param {string|import('mongoose').Types.ObjectId} entry.clinicId Clinic scope.
   * @param {'recovery_outreach'|'care_gap_alert'} entry.type Notification kind.
   * @param {string|import('mongoose').Types.ObjectId} entry.appointmentId Related appointment.
   * @param {string|import('mongoose').Types.ObjectId} entry.patientId Related patient.
   * @param {string} entry.idempotencyKey Stable deduplication key from the scan.
   * @param {boolean} entry.accepted Whether the provider accepted the send.
   * @param {string} [entry.reasonCode] Provider reason code when present.
   * @param {number} [entry.noShowCount] Rolling no-show count for care-gap alerts.
   * @returns {Promise<object|null>} Inserted document, or null if idempotencyKey already exists.
   */
  async recordAttempt({
    clinicId,
    type,
    appointmentId,
    patientId,
    idempotencyKey,
    accepted,
    reasonCode = null,
    noShowCount = null,
  }) {
    const clinicObjectId =
      typeof clinicId === 'string' && mongoose.Types.ObjectId.isValid(clinicId)
        ? new mongoose.Types.ObjectId(clinicId)
        : clinicId;
    const appointmentObjectId =
      typeof appointmentId === 'string' && mongoose.Types.ObjectId.isValid(appointmentId)
        ? new mongoose.Types.ObjectId(appointmentId)
        : appointmentId;
    const patientObjectId =
      typeof patientId === 'string' && mongoose.Types.ObjectId.isValid(patientId)
        ? new mongoose.Types.ObjectId(patientId)
        : patientId;

    try {
      return await NotificationLog.create({
        clinicId: clinicObjectId,
        type,
        appointmentId: appointmentObjectId,
        patientId: patientObjectId,
        idempotencyKey,
        accepted,
        reasonCode,
        noShowCount,
      });
    } catch (error) {
      if (error?.code === 11000) {
        return null;
      }
      throw error;
    }
  }
}