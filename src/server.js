import 'dotenv/config';
import pino from 'pino';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';

const logger = pino({ name: 'mediconnect-server' });
const port = Number.parseInt(process.env.PORT ?? '3000', 10);
let server;

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

/**
 * Connects to MongoDB, builds the Express app, and starts listening on the configured port.
 * On failure, logs a fatal event, closes any partial database connection, and sets a non-zero exit code.
 * @returns {Promise<void>} Resolves once startup succeeds or the failure has been handled.
 */
async function start() {
  try {
    await connectDatabase();
    const app = createApp();
    server = app.listen(port, () => {
      logger.info({ event: 'server_started', port });
    });
  } catch (error) {
    logger.fatal({
      event: 'server_start_failed',
      errorCode: error?.code ?? 'STARTUP_FAILED',
    });
    await disconnectDatabase();
    process.exitCode = 1;
  }
}

/**
 * Shuts the server down gracefully: stops accepting connections, waits for in-flight
 * requests to finish, and then closes the database connection.
 * @param {string} signal Name of the OS signal that triggered shutdown, for logging (for example, 'SIGINT').
 * @returns {Promise<void>} Resolves once the server and database are closed.
 * @throws {Error} When the HTTP server fails to close.
 */
async function shutdown(signal) {
  logger.info({ event: 'server_shutdown_started', signal });

  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  await disconnectDatabase();
}

process.once('SIGINT', () => {
  shutdown('SIGINT').catch((error) => {
    logger.error({ event: 'server_shutdown_failed', errorCode: error?.code ?? 'SHUTDOWN_FAILED' });
    process.exitCode = 1;
  });
});

process.once('SIGTERM', () => {
  shutdown('SIGTERM').catch((error) => {
    logger.error({ event: 'server_shutdown_failed', errorCode: error?.code ?? 'SHUTDOWN_FAILED' });
    process.exitCode = 1;
  });
});

await start();
