import { createDecipheriv, createCipheriv, randomBytes } from 'node:crypto';

/**
 * Reads the cursor encryption key from the APPOINTMENT_CURSOR_KEY environment variable.
 * The key can be 64 hex characters or base64, and must decode to exactly 32 bytes for AES-256.
 * @returns {Buffer} The 32-byte encryption key.
 * @throws {Error} When the key is missing or does not decode to 32 bytes.
 */
function getEncryptionKey() {
  const configuredKey = process.env.APPOINTMENT_CURSOR_KEY;
  if (!configuredKey) {
    throw new Error('APPOINTMENT_CURSOR_KEY must be configured');
  }

  const key = /^[a-f\d]{64}$/i.test(configuredKey)
    ? Buffer.from(configuredKey, 'hex')
    : Buffer.from(configuredKey, 'base64');
  if (key.length !== 32) {
    throw new Error('APPOINTMENT_CURSOR_KEY must encode exactly 32 bytes');
  }
  return key;
}

/**
 * Encrypts a cursor object into an opaque token using AES-256-GCM with a random IV.
 * The token is `iv.authTag.ciphertext`, each part base64url-encoded, so clients cannot
 * read or change the cursor contents.
 * @param {object} value Cursor fields to encode, for example day and recoveryStatus.
 * @returns {string} Opaque cursor token.
 */
export function encodeAppointmentCursor(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  return [
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

/**
 * Decrypts and verifies an opaque cursor token. Malformed, tampered, or wrongly keyed
 * tokens are all rejected with the same error, so the details are not revealed.
 * @param {string} token Opaque cursor token from a previous response.
 * @returns {object} The decoded cursor object.
 * @throws {Error} With code INVALID_CURSOR and status 400 when the token is invalid.
 */
export function decodeAppointmentCursor(token) {
  if (typeof token !== 'string' || token.length > 2048) {
    throw invalidCursor();
  }

  const key = getEncryptionKey();
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z\d_-]+$/.test(part))) {
    throw invalidCursor();
  }

  try {
    const [ivPart, tagPart, encryptedPart] = parts;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivPart, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encryptedPart, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
    const value = JSON.parse(decrypted);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw invalidCursor();
    }
    return value;
  } catch {
    throw invalidCursor();
  }
}

/**
 * Creates the standard error for an invalid cursor.
 * @returns {Error} Error with code INVALID_CURSOR and status 400.
 */
function invalidCursor() {
  const error = new Error('Invalid cursor');
  error.code = 'INVALID_CURSOR';
  error.status = 400;
  return error;
}
