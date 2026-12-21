import pino from 'pino';

const logger = pino({ name: 'mediconnect-notification-mock' });

export const mockNotificationProvider = {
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
