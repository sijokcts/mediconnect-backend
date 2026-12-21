import jwt from 'jsonwebtoken';

const ALLOWED_ALGORITHMS = ['HS256', 'RS256'];

function sendUnauthorized(res, code) {
  return res.status(401).json({
    error: {
      code,
    },
  });
}

export function jwtAuthMiddleware(req, res, next) {
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith('Bearer ')) {
    return sendUnauthorized(res, 'UNAUTHENTICATED');
  }

  const token = authorization.slice('Bearer '.length).trim();
  if (!token) {
    return sendUnauthorized(res, 'UNAUTHENTICATED');
  }

  const algorithm = process.env.JWT_ALGORITHM;
  if (!ALLOWED_ALGORITHMS.includes(algorithm)) {
    return sendUnauthorized(res, 'TOKEN_ALGORITHM_NOT_ALLOWED');
  }

  const key =
    algorithm === 'HS256'
      ? process.env.JWT_SECRET
      : process.env.JWT_PUBLIC_KEY?.replace(/\\n/g, '\n');

  if (!key) {
    return sendUnauthorized(res, 'TOKEN_INVALID_SIGNATURE');
  }

  try {
    const payload = jwt.verify(token, key, {
      algorithms: [algorithm],
      issuer: process.env.JWT_ISSUER,
      audience: process.env.JWT_AUDIENCE,
    });

    if (!payload.exp || !payload.iat || !payload.nbf) {
      return sendUnauthorized(res, 'TOKEN_CLAIM_INVALID');
    }

    const now = Math.floor(Date.now() / 1000);
    if (payload.iat > now || payload.nbf > now || payload.exp <= now) {
      return sendUnauthorized(res, 'TOKEN_CLAIM_INVALID');
    }

    if (!payload.sub || !payload.role || !payload.clinic_id) {
      return sendUnauthorized(res, 'TOKEN_CLAIM_INVALID');
    }

    req.actor = {
      id: payload.sub,
      role: payload.role,
      clinicId: payload.clinic_id,
    };
    return next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      return sendUnauthorized(res, 'TOKEN_EXPIRED');
    }
    if (error instanceof jwt.NotBeforeError) {
      return sendUnauthorized(res, 'TOKEN_CLAIM_INVALID');
    }
    return sendUnauthorized(res, 'TOKEN_INVALID_SIGNATURE');
  }
}
