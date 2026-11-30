import 'reflect-metadata';
import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { UserRole } from '../users/schemas/user.schema.js';
import { AccountStatusService } from './account-status.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

const secret = 'test-secret-that-is-at-least-32-characters-long';

function createGuard(isActiveResult: boolean) {
  const jwtService = new JwtService({ secret });
  const config = {
    getOrThrow: vi.fn(() => secret),
  } as unknown as ConfigService;
  const isActive = vi.fn().mockResolvedValue(isActiveResult);
  const accountStatus = { isActive } as unknown as AccountStatusService;
  return {
    guard: new JwtAuthGuard(jwtService, config, accountStatus),
    isActive,
  };
}

async function signToken(sub = new Types.ObjectId().toString()) {
  return new JwtService({ secret }).signAsync(
    {
      sub,
      email: 'user@example.com',
      role: UserRole.SHIPPER,
      tokenType: 'access',
    },
    {
      expiresIn: 900,
      issuer: 'nest-setup',
      audience: 'nest-setup-api',
      algorithm: 'HS256',
    },
  );
}

function contextWith(token?: string) {
  const request: { headers: Record<string, string>; user?: unknown } = {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  };
  return {
    request,
    context: {
      switchToHttp: () => ({ getRequest: () => request }),
    } as never,
  };
}

describe('JwtAuthGuard account status', () => {
  it('lets an active user through', async () => {
    const { guard, isActive } = createGuard(true);
    const token = await signToken();
    const { context, request } = contextWith(token);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(isActive).toHaveBeenCalledWith(expect.any(String));
    expect(request.user).toMatchObject({ tokenType: 'access' });
  });

  it('rejects a disabled user with 403 ACCOUNT_DISABLED', async () => {
    const { guard } = createGuard(false);
    const token = await signToken();
    const { context } = contextWith(token);

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: HttpStatus.FORBIDDEN,
      response: expect.objectContaining({ code: 'ACCOUNT_DISABLED' }),
    });
  });
});
