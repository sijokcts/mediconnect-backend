import mongoose from 'mongoose';

/**
 * Opens the Mongoose connection to MongoDB.
 * @param {string} [uri=process.env.MONGODB_URI] MongoDB connection string.
 * @returns {Promise<import('mongoose').Connection>} The active Mongoose connection.
 * @throws {Error} When no URI is provided or the connection fails.
 */
export async function connectDatabase(uri = process.env.MONGODB_URI) {
  if (!uri) {
    throw new Error('MONGODB_URI is required');
  }

  await mongoose.connect(uri);
  return mongoose.connection;
}

/**
 * Closes the Mongoose connection to MongoDB.
 * @returns {Promise<void>} Resolves once the connection is closed.
 */
export async function disconnectDatabase() {
  await mongoose.disconnect();
}
