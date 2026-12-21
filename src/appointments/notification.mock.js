import pino from 'pino';

const logger = pino({ name: 'mediconnect-notification-mock' });

export const mockNotificationProvider = {
  /**
   * Placeholder for sending recovery outreach. Logs a warning and reports that nothing was sent.
   * @returns {Promise<{accepted: boolean, reasonCode: string}>} Accepted in mock mode (no real send).
   */
  async sendRecoveryOutreach() {
    logger.warn({
      event: 'recovery_outreach_mock_accepted',
      reasonCode: 'NOTIFICATION_PROVIDER_MOCK',
    });
    return {
      accepted: true,
      reasonCode: 'NOTIFICATION_PROVIDER_MOCK',
    };
  },
};

export const mockCoordinatorNotifier = {
  /**
   * Placeholder for emitting a care-gap alert. Accepts in mock mode so local
   * no-show scans do not fail when the chronic (>2 in 90d) path runs.
   * @returns {Promise<{accepted: boolean, reasonCode: string}>}
   */
  async emitCareGapAlert() {
    logger.warn({
      event: 'care_gap_alert_mock_accepted',
      reasonCode: 'COORDINATOR_NOTIFIER_MOCK',
    });
    return {
      accepted: true,
      reasonCode: 'COORDINATOR_NOTIFIER_MOCK',
    };
  },
};
