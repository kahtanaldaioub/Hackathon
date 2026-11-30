import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IDEMPOTENCY_POLL_INTERVAL_MS,
  IdempotencyService,
} from './idempotency.service.js';
import { IdempotencyState } from '../../database/schemas/idempotency-key.schema.js';

function query(result: unknown) {
  return {
    lean: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(result),
  };
}

function makeModel() {
  return {
    create: vi.fn(),
    findOne: vi.fn(),
    findById: vi.fn(),
    findOneAndUpdate: vi.fn(),
    deleteOne: vi.fn(),
  };
}

const input = {
  userId: new Types.ObjectId().toString(),
  key: 'key-12345678',
  method: 'POST',
  path: '/api/loads',
  requestHash: 'hash-a',
};

describe('IdempotencyService', () => {
  let model: ReturnType<typeof makeModel>;
  let service: IdempotencyService;

  beforeEach(() => {
    model = makeModel();
    service = new IdempotencyService(model as never);
  });

  it('reserves the key with state in_progress on first use', async () => {
    const id = new Types.ObjectId();
    model.create.mockResolvedValue({ _id: id });

    const result = await service.begin(input);

    expect(result).toEqual({ kind: 'acquired', id });
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: expect.any(Types.ObjectId),
        key: input.key,
        state: IdempotencyState.IN_PROGRESS,
      }),
    );
  });

  it('replays the stored response for the same key and body', async () => {
    model.create.mockRejectedValue({ code: 11000 });
    model.findOne.mockReturnValue(
      query({
        requestHash: 'hash-a',
        state: IdempotencyState.COMPLETED,
        statusCode: 201,
        responseBody: { id: 'load-1' },
      }),
    );

    const result = await service.begin(input);

    expect(result).toEqual({
      kind: 'replay',
      statusCode: 201,
      body: { id: 'load-1' },
    });
  });

  it('reports conflict when the same key has a different body hash', async () => {
    model.create.mockRejectedValue({ code: 11000 });
    model.findOne.mockReturnValue(
      query({
        requestHash: 'hash-other',
        state: IdempotencyState.COMPLETED,
        statusCode: 201,
        responseBody: {},
      }),
    );

    const result = await service.begin(input);

    expect(result).toEqual({ kind: 'conflict' });
  });

  it('reports in_progress while another request holds the key', async () => {
    const id = new Types.ObjectId();
    model.create.mockRejectedValue({ code: 11000 });
    model.findOne.mockReturnValue(
      query({
        _id: id,
        requestHash: 'hash-a',
        state: IdempotencyState.IN_PROGRESS,
      }),
    );

    const result = await service.begin(input);

    expect(result).toEqual({ kind: 'in_progress', id });
  });

  it('retries the insert when the record vanished after the duplicate error', async () => {
    const id = new Types.ObjectId();
    model.create
      .mockRejectedValueOnce({ code: 11000 })
      .mockResolvedValueOnce({ _id: id });
    model.findOne.mockReturnValue(query(null));

    const result = await service.begin(input);

    expect(result).toEqual({ kind: 'acquired', id });
    expect(model.create).toHaveBeenCalledTimes(2);
  });

  it('rethrows non-duplicate create errors', async () => {
    model.create.mockRejectedValue(new Error('db down'));

    await expect(service.begin(input)).rejects.toThrow('db down');
  });

  it('stores the response on complete, guarded on in_progress', async () => {
    const id = new Types.ObjectId();
    model.findOneAndUpdate.mockReturnValue(query({}));

    await service.complete(id, 201, { id: 'x' });

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: id, state: IdempotencyState.IN_PROGRESS },
      {
        $set: {
          state: IdempotencyState.COMPLETED,
          statusCode: 201,
          responseBody: { id: 'x' },
        },
      },
    );
  });

  it('releases only in_progress reservations', async () => {
    const id = new Types.ObjectId();
    model.deleteOne.mockReturnValue(query({ deletedCount: 1 }));

    await service.release(id);

    expect(model.deleteOne).toHaveBeenCalledWith({
      _id: id,
      state: IdempotencyState.IN_PROGRESS,
    });
  });

  it('awaitCompletion returns the stored response once completed', async () => {
    const id = new Types.ObjectId();
    model.findById
      .mockReturnValueOnce(
        query({ state: IdempotencyState.IN_PROGRESS }),
      )
      .mockReturnValueOnce(
        query({
          state: IdempotencyState.COMPLETED,
          statusCode: 201,
          responseBody: { ok: true },
        }),
      );

    const result = await service.awaitCompletion(id, 5_000, 1);

    expect(result).toEqual({
      kind: 'completed',
      statusCode: 201,
      body: { ok: true },
    });
    expect(model.findById).toHaveBeenCalledTimes(2);
  });

  it('awaitCompletion reports gone when the reservation was deleted', async () => {
    model.findById.mockReturnValue(query(null));

    const result = await service.awaitCompletion(
      new Types.ObjectId(),
      5_000,
      IDEMPOTENCY_POLL_INTERVAL_MS,
    );

    expect(result).toEqual({ kind: 'gone' });
  });

  it('awaitCompletion times out while still in_progress', async () => {
    model.findById.mockReturnValue(
      query({ state: IdempotencyState.IN_PROGRESS }),
    );

    const result = await service.awaitCompletion(
      new Types.ObjectId(),
      30,
      5,
    );

    expect(result).toEqual({ kind: 'timeout' });
  });
});
