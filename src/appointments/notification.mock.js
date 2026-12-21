import pino from 'pino';

const logger = pino({ name: 'mediconnect-notification-mock' });

export const mockNotificationProvider = {
  /**
   * Placeholder for sending recovery outreach. Logs a warning and reports that nothing was sent.
   * @returns {Promise<{accepted: boolean, reasonCode: string}>} Always not accepted.
   */
  async sendRecoveryOutreach() {
    logger.warn({
      event: 'recovery_outreach_not_sent',
      reasonCode: 'NOTIFICATION_PROVIDER_NOT_CONFIGURED',
    });
    return {
      accepted: false,
      reasonCode: 'NOTIFICATION_PROVIDER_NOT_CONFIGURED',
    };
  },
};

export const mockCoordinatorNotifier = {
  /**
   * Placeholder for emitting a care-gap alert. Logs a warning and reports that nothing was sent.
   * @returns {Promise<{accepted: boolean, reasonCode: string}>} Always not accepted.
   */
  async emitCareGapAlert() {
    logger.warn({
      event: 'care_gap_alert_not_sent',
      reasonCode: 'COORDINATOR_NOTIFIER_NOT_CONFIGURED',
    });
    return {
      accepted: false,
      reasonCode: 'COORDINATOR_NOTIFIER_NOT_CONFIGURED',
    };
  },
};
