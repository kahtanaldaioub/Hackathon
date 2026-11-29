import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AccessTokenPayload } from './auth.types.js';
import type { AuthenticatedRequest } from './authenticated-request.js';

/**
 * The signed-in user from the access token, as set by JwtAuthGuard.
 * Only use it on routes behind JwtAuthGuard.
 *
 * @example
 * findMine(@CurrentUser('sub') userId: string) {}
 * findOne(@CurrentUser() user: AccessTokenPayload) {}
 */
export const CurrentUser = createParamDecorator(
  (field: keyof AccessTokenPayload | undefined, context: ExecutionContext) => {
    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return field ? user[field] : user;
  },
);
