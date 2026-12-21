import pino from 'pino';
import { z } from 'zod';

const logger = pino({ name: 'mediconnect-http-errors' });

export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  const status = Number.isInteger(error?.status) ? error.status : error instanceof z.ZodError
    ? 400
    : 500;
  const code = error instanceof z.ZodError
    ? 'VALIDATION_ERROR'
    : typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)
      ? error.code
      : 'INTERNAL_SERVER_ERROR';

  if (status >= 500) {
    logger.error({
      event: 'http_request_failed',
      method: req.method,
      errorCode: code,
    });
  }

  return res.status(status).json({ code });
}
