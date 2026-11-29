import type { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js';
import { UserRole } from '../users/schemas/user.schema.js';
import type { AccessTokenPayload } from './auth.types.js';
import { CurrentUser } from './current-user.decorator.js';

type Factory = (data: unknown, context: ExecutionContext) => unknown;

/** Pulls the factory Nest stores for a param decorator, so it can be called directly. */
function factoryOf(data?: keyof AccessTokenPayload): Factory {
  class Probe {
    handler(@CurrentUser(data) _value: unknown) {}
  }
  const args = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    Probe,
    'handler',
  ) as Record<string, { factory: Factory; data: unknown }>;
  const entry = Object.values(args)[0]!;
  return (_ignored, context) => entry.factory(entry.data, context);
}

describe('CurrentUser', () => {
  const user: AccessTokenPayload = {
    sub: '6750a3000000000000000001',
    email: 'shipper1@demo.test',
    role: UserRole.SHIPPER,
    tokenType: 'access',
  };
  const context = {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;

  it('returns the whole token payload without an argument', () => {
    expect(factoryOf()(undefined, context)).toBe(user);
  });

  it('returns one field when asked', () => {
    expect(factoryOf('sub')(undefined, context)).toBe(user.sub);
    expect(factoryOf('role')(undefined, context)).toBe(UserRole.SHIPPER);
  });
});
