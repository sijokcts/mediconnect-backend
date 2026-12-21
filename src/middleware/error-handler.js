import pino from 'pino';
import { z } from 'zod';

const logger = pino({ name: 'mediconnect-http-errors' });

/**
 * Central Express error handler. Converts errors into a JSON body containing only a stable code.
 * Validation errors become 400 VALIDATION_ERROR; unknown errors become 500 INTERNAL_SERVER_ERROR.
 * Stack traces and internal details are never sent to the client.
 * @param {unknown} error The error passed along by a route or middleware.
 * @param {import('express').Request} req The incoming request, used for logging.
 * @param {import('express').Response} res The response used to send the error.
 * @param {import('express').NextFunction} next Passes the error on if headers were already sent.
 * @returns {void}
 */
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
