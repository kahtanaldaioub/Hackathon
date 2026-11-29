import type { Request } from 'express';
import type { AccessTokenPayload } from './auth.types.js';

/** A request that passed JwtAuthGuard: `user` holds the access token payload. */
export interface AuthenticatedRequest extends Request {
  user: AccessTokenPayload;
}
