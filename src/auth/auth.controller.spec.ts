import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AccountStatusService } from './account-status.service.js';

describe('AuthController', () => {
  it('is defined', async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: {
            login: vi.fn(),
            refresh: vi.fn(),
            logout: vi.fn(),
            me: vi.fn(),
          },
        },
        // JwtAuthGuard (on GET /auth/me) needs these to be constructed.
        { provide: JwtService, useValue: { verifyAsync: vi.fn() } },
        { provide: ConfigService, useValue: { getOrThrow: vi.fn() } },
        {
          provide: AccountStatusService,
          useValue: { isActive: vi.fn().mockResolvedValue(true) },
        },
      ],
    }).compile();

    expect(module.get(AuthController)).toBeDefined();
    await module.close();
  });
});
