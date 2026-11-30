import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { User } from '../users/schemas/user.schema.js';

const CACHE_TTL_MS = 30_000;

interface CacheEntry {
  isActive: boolean;
  expiresAt: number;
}

/**
 * Answers "is this account allowed to use the API right now?" for
 * `JwtAuthGuard`. The JWT only carries `sub`/`role`, so the guard needs the
 * current `isActive` flag — cached in memory for ~30 s to avoid a DB hit on
 * every request.
 *
 * Single-instance assumption: the cache lives in this process. On a
 * multi-instance deploy each instance has its own cache, so a disabled user
 * can keep access for up to the TTL there; `invalidate()` only clears the
 * local entry. Treat missing `isActive` (legacy documents) as active.
 */
@Injectable()
export class AccountStatusService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly ttlMs = CACHE_TTL_MS;

  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
  ) {}

  async isActive(userId: string): Promise<boolean> {
    const cached = this.cache.get(userId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.isActive;
    }

    const user = Types.ObjectId.isValid(userId)
      ? await this.users
          .findById(userId)
          .select('isActive')
          .lean()
          .exec()
      : null;

    // Missing user or missing field (pre-isActive documents) counts as
    // active; downstream lookups handle truly deleted accounts.
    const isActive = user?.isActive !== false;
    this.cache.set(userId, {
      isActive,
      expiresAt: Date.now() + this.ttlMs,
    });
    return isActive;
  }

  /** Call after disabling/enabling a user so the change applies immediately. */
  invalidate(userId: Types.ObjectId | string): void {
    this.cache.delete(userId.toString());
  }
}
