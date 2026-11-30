import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';
import { vi } from 'vitest';
import { User } from '../users/schemas/user.schema.js';
import { AccountStatusService } from './account-status.service.js';

describe('AccountStatusService', () => {
  let service: AccountStatusService;
  const userId = new Types.ObjectId().toString();
  const usersModel = {
    findById: vi.fn(),
  };

  function mockUser(isActive: boolean | undefined) {
    usersModel.findById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(
        isActive === undefined ? {} : { isActive },
      ),
    });
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccountStatusService,
        { provide: getModelToken(User.name), useValue: usersModel },
      ],
    }).compile();

    service = module.get<AccountStatusService>(AccountStatusService);
  });

  it('returns true for an active user', async () => {
    mockUser(true);
    await expect(service.isActive(userId)).resolves.toBe(true);
  });

  it('returns false for a disabled user', async () => {
    mockUser(false);
    await expect(service.isActive(userId)).resolves.toBe(false);
  });

  it('treats a missing isActive field as active (legacy users)', async () => {
    mockUser(undefined);
    await expect(service.isActive(userId)).resolves.toBe(true);
  });

  it('treats a deleted user as active and lets downstream handle it', async () => {
    usersModel.findById.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(null),
    });
    await expect(service.isActive(userId)).resolves.toBe(true);
  });

  it('caches the result instead of hitting the DB every request', async () => {
    mockUser(true);
    await service.isActive(userId);
    await service.isActive(userId);
    expect(usersModel.findById).toHaveBeenCalledTimes(1);
  });

  it('invalidate() forces the next check to read the DB again', async () => {
    mockUser(true);
    await service.isActive(userId);

    mockUser(false);
    service.invalidate(userId);
    await expect(service.isActive(userId)).resolves.toBe(false);
    expect(usersModel.findById).toHaveBeenCalledTimes(2);
  });
});
