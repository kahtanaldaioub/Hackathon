import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import {
  IdempotencyKey,
  IdempotencyState,
} from '../../database/schemas/idempotency-key.schema.js';

export const IDEMPOTENCY_KEY_MIN_LENGTH = 8;
export const IDEMPOTENCY_KEY_MAX_LENGTH = 64;

/**
 * How long a retry waits for an in-progress reservation before giving up.
 * Kept just under the global TimeoutInterceptor budget (10 s) so the replay
 * can still be sent instead of the request being cut off with 408.
 */
export const IDEMPOTENCY_POLL_TIMEOUT_MS = 9_000;
export const IDEMPOTENCY_POLL_INTERVAL_MS = 200;

export interface IdempotencyBeginInput {
  userId: string;
  key: string;
  method: string;
  path: string;
  requestHash: string;
}

export type IdempotencyBeginResult =
  | { kind: 'acquired'; id: Types.ObjectId }
  | { kind: 'replay'; statusCode: number; body: unknown }
  | { kind: 'conflict' }
  | { kind: 'in_progress'; id: Types.ObjectId };

export type IdempotencyWaitResult =
  | { kind: 'completed'; statusCode: number; body: unknown }
  | { kind: 'gone' }
  | { kind: 'timeout' };

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === 11000
  );
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Reservation store for the `Idempotency-Key` header (contract 1, 5.5, 5.6).
 * One document per (userId, key) — the unique index makes the insert itself
 * the concurrency guard, so two simultaneous requests can't both run the
 * handler. Records expire after 24 h via the schema's TTL index.
 */
@Injectable()
export class IdempotencyService {
  constructor(
    @InjectModel(IdempotencyKey.name)
    private readonly keys: Model<IdempotencyKey>,
  ) {}

  /**
   * Tries to reserve `userId + key`. On a duplicate it inspects the stored
   * record: a different body hash is a `conflict`, a finished record replays
   * its response, and a live `in_progress` record means another request is
   * still running the handler.
   */
  async begin(input: IdempotencyBeginInput): Promise<IdempotencyBeginResult> {
    const userId = new Types.ObjectId(input.userId);
    // Two attempts: the loser of a create race can find the winner's record
    // already deleted (handler failed fast) and should retry the insert.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const doc = await this.keys.create({
          userId,
          key: input.key,
          method: input.method,
          path: input.path,
          requestHash: input.requestHash,
          state: IdempotencyState.IN_PROGRESS,
        });
        return { kind: 'acquired', id: doc._id };
      } catch (error) {
        if (!isDuplicateKeyError(error)) {
          throw error;
        }
      }

      const existing = await this.keys
        .findOne({ userId, key: input.key })
        .lean()
        .exec();
      if (!existing) {
        continue;
      }
      if (existing.requestHash !== input.requestHash) {
        return { kind: 'conflict' };
      }
      if (existing.state === IdempotencyState.COMPLETED) {
        return {
          kind: 'replay',
          statusCode: existing.statusCode ?? 201,
          body: existing.responseBody,
        };
      }
      return { kind: 'in_progress', id: existing._id };
    }
    // The record kept disappearing between the duplicate error and the read;
    // treat it like a still-running reservation and let the caller poll.
    const latest = await this.keys
      .findOne({ userId, key: input.key })
      .lean()
      .exec();
    if (latest) {
      return latest.requestHash === input.requestHash
        ? { kind: 'in_progress', id: latest._id }
        : { kind: 'conflict' };
    }
    return { kind: 'in_progress', id: new Types.ObjectId() };
  }

  /**
   * Stores the handler's result on the reservation. Guarded on
   * `state: 'in_progress'` so a released record is never resurrected.
   */
  async complete(
    id: Types.ObjectId,
    statusCode: number,
    body: unknown,
  ): Promise<void> {
    await this.keys
      .findOneAndUpdate(
        { _id: id, state: IdempotencyState.IN_PROGRESS },
        {
          $set: {
            state: IdempotencyState.COMPLETED,
            statusCode,
            responseBody: body,
          },
        },
      )
      .exec();
  }

  /** Deletes the reservation after a failed handler so a retry can run. */
  async release(id: Types.ObjectId): Promise<void> {
    await this.keys
      .deleteOne({ _id: id, state: IdempotencyState.IN_PROGRESS })
      .exec();
  }

  /**
   * Polls a reservation another request is still working on (the classic
   * case: the first attempt hit the 10 s TimeoutInterceptor but its handler
   * kept running). Returns the stored response once it completes, `gone` if
   * the reservation was released (the caller should try `begin` again), or
   * `timeout` if the budget ran out.
   */
  async awaitCompletion(
    id: Types.ObjectId,
    timeoutMs = IDEMPOTENCY_POLL_TIMEOUT_MS,
    intervalMs = IDEMPOTENCY_POLL_INTERVAL_MS,
  ): Promise<IdempotencyWaitResult> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const doc = await this.keys.findById(id).lean().exec();
      if (!doc) {
        return { kind: 'gone' };
      }
      if (doc.state === IdempotencyState.COMPLETED) {
        return {
          kind: 'completed',
          statusCode: doc.statusCode ?? 201,
          body: doc.responseBody,
        };
      }
      if (Date.now() >= deadline) {
        return { kind: 'timeout' };
      }
      await sleep(Math.min(intervalMs, Math.max(deadline - Date.now(), 0)));
    }
  }
}
