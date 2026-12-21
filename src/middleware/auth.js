import jwt from 'jsonwebtoken';

const SUPPORTED_ALGORITHMS = ['HS256', 'RS256'];

/**
 * Sends a 401 response with a stable error code and no other details.
 * @param {import('express').Response} res Response to send.
 * @param {string} code Machine-readable error code, such as 'INVALID_TOKEN'.
 * @returns {import('express').Response} The result of sending the response.
 */
function unauthorized(res, code) {
  return res.status(401).json({
    error: {
      code,
    },
  });
}

/**
 * Express middleware that verifies the bearer JWT and attaches the caller's identity.
 * Pins the algorithm from configuration, verifies the signature, and checks the
 * exp, iat, and nbf claims. On success, sets req.user and req.actor, then calls next().
 * @param {import('express').Request} req Incoming request with an Authorization header.
 * @param {import('express').Response} res Response used to send a 401 on failure.
 * @param {import('express').NextFunction} next Called when the token is valid.
 * @returns {void}
 */
export function authenticate(req, res, next) {
  const authorization = req.headers.authorization;
  if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
    return unauthorized(res, 'INVALID_TOKEN');
  }

  const token = authorization.slice('Bearer '.length).trim();
  if (!token) {
    return unauthorized(res, 'INVALID_TOKEN');
  }

  const configuredAlgorithm = process.env.JWT_ALGORITHM || 'HS256';
  if (
    configuredAlgorithm === 'none'
    || !SUPPORTED_ALGORITHMS.includes(configuredAlgorithm)
  ) {
    return unauthorized(res, 'INVALID_ALGORITHM');
  }

  const key =
    configuredAlgorithm === 'HS256'
      ? process.env.JWT_SECRET
      : process.env.JWT_PUBLIC_KEY?.replace(/\\n/g, '\n');

  if (!key) {
    return unauthorized(res, 'INVALID_TOKEN');
  }

  try {
    const payload = jwt.verify(token, key, {
      algorithms: [configuredAlgorithm],
    });

    if (
      typeof payload.exp !== 'number'
      || typeof payload.iat !== 'number'
      || typeof payload.nbf !== 'number'
    ) {
      return unauthorized(res, 'INVALID_TOKEN');
    }

    const now = Math.floor(Date.now() / 1000);
    if (payload.exp <= now) {
      return unauthorized(res, 'TOKEN_EXPIRED');
    }
    if (payload.iat > now || payload.nbf > now) {
      return unauthorized(res, 'INVALID_TOKEN');
    }

    if (!payload.sub || (!payload.clinicId && !payload.clinic_id) || !payload.role) {
      return unauthorized(res, 'INVALID_TOKEN');
    }

    req.user = {
      userId: payload.sub,
      clinicId: payload.clinicId ?? payload.clinic_id,
      role: payload.role,
      ...(payload.patientId ? { patientId: payload.patientId } : {}),
    };
    req.actor = {
      id: req.user.userId,
      clinicId: req.user.clinicId,
      role: req.user.role,
      ...(req.user.patientId ? { patientId: req.user.patientId } : {}),
    };
    return next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      return unauthorized(res, 'TOKEN_EXPIRED');
    }
    if (
      error instanceof jwt.NotBeforeError
      || error instanceof jwt.JsonWebTokenError
    ) {
      return unauthorized(res, 'INVALID_TOKEN');
    }
    return unauthorized(res, 'INVALID_TOKEN');
  }
}
