import { BadRequestException, HttpStatus } from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants.js';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorCode } from '../errors.js';
import {
  hashRequestBody,
  IdempotencyInterceptor,
} from './idempotency.interceptor.js';
import { Types } from 'mongoose';

function contextFor(request: Record<string, unknown>) {
  const handler = () => undefined;
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
    }),
    getHandler: () => handler,
    getClass: () => class {},
    getType: () => 'http',
  } as unknown as ExecutionContext;
}

const authedRequest = (overrides: Record<string, unknown> = {}) => ({
  headers: { 'idempotency-key': 'key-12345678' },
  user: { sub: new Types.ObjectId().toString(), role: 'shipper' },
  method: 'POST',
  path: '/api/loads',
  body: { productType: 'tomatoes', weightKg: 100 },
  ...overrides,
});

function handlerReturning(body: unknown): CallHandler {
  return { handle: () => of(body) };
}

describe('hashRequestBody', () => {
  it('is stable across object key order', () => {
    expect(hashRequestBody({ a: 1, b: { x: 1, y: 2 } })).toBe(
      hashRequestBody({ b: { y: 2, x: 1 }, a: 1 }),
    );
  });

  it('differs for different bodies', () => {
    expect(hashRequestBody({ a: 1 })).not.toBe(hashRequestBody({ a: 2 }));
  });
});

describe('IdempotencyInterceptor', () => {
  let service: {
    begin: ReturnType<typeof vi.fn>;
    complete: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
    awaitCompletion: ReturnType<typeof vi.fn>;
  };
  let interceptor: IdempotencyInterceptor;

  beforeEach(() => {
    service = {
      begin: vi.fn(),
      complete: vi.fn().mockResolvedValue(undefined),
      release: vi.fn().mockResolvedValue(undefined),
      awaitCompletion: vi.fn(),
    };
    interceptor = new IdempotencyInterceptor(service as never);
  });

  it('passes through untouched when no Idempotency-Key header is sent', async () => {
    const context = contextFor(
      authedRequest({ headers: {} }),
    );
    const result = await interceptor.intercept(
      context,
      handlerReturning({ id: 'load-1' }),
    );

    expect(await lastValueFrom(result)).toEqual({ id: 'load-1' });
    expect(service.begin).not.toHaveBeenCalled();
  });

  it.each(['short', 'x'.repeat(65)])(
    'rejects an out-of-range key %j with 400',
    async (key) => {
      const context = contextFor(
        authedRequest({ headers: { 'idempotency-key': key } }),
      );

      await expect(
        interceptor.intercept(context, handlerReturning({})),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(service.begin).not.toHaveBeenCalled();
    },
  );

  it('runs the handler and stores the response on acquire', async () => {
    const id = new Types.ObjectId();
    service.begin.mockResolvedValue({ kind: 'acquired', id });
    const context = contextFor(authedRequest());

    const result = await interceptor.intercept(
      context,
      handlerReturning({ id: 'load-1', status: 'open' }),
    );
    const body = await lastValueFrom(result);

    expect(body).toEqual({ id: 'load-1', status: 'open' });
    // POST without @HttpCode resolves to 201.
    expect(service.complete).toHaveBeenCalledWith(
      id,
      HttpStatus.CREATED,
      { id: 'load-1', status: 'open' },
    );
    expect(service.release).not.toHaveBeenCalled();
  });

  it('honours @HttpCode metadata when storing the status', async () => {
    const id = new Types.ObjectId();
    service.begin.mockResolvedValue({ kind: 'acquired', id });
    const handler = () => undefined;
    Reflect.defineMetadata(HTTP_CODE_METADATA, HttpStatus.OK, handler);
    const context = {
      switchToHttp: () => ({
        getRequest: () => authedRequest(),
        getResponse: () => ({}),
      }),
      getHandler: () => handler,
    } as unknown as ExecutionContext;

    const result = await interceptor.intercept(context, handlerReturning('ok'));
    await lastValueFrom(result);

    expect(service.complete).toHaveBeenCalledWith(id, HttpStatus.OK, 'ok');
  });

  it('returns 409 IDEMPOTENCY_KEY_REUSED on a body mismatch', async () => {
    service.begin.mockResolvedValue({ kind: 'conflict' });
    const context = contextFor(authedRequest());

    const error = await interceptor
      .intercept(context, handlerReturning({}))
      .catch((e: unknown) => e);

    expect(error).toMatchObject({
      status: HttpStatus.CONFLICT,
      response: expect.objectContaining({
        code: ErrorCode.IDEMPOTENCY_KEY_REUSED,
      }),
    });
  });

  it('replays the stored response without running the handler', async () => {
    service.begin.mockResolvedValue({
      kind: 'replay',
      statusCode: 201,
      body: { id: 'load-1' },
    });
    const next = handlerReturning({ id: 'should-not-run' });
    const context = contextFor(authedRequest());

    const result = await interceptor.intercept(context, next);

    expect(await lastValueFrom(result)).toEqual({ id: 'load-1' });
    expect(service.complete).not.toHaveBeenCalled();
  });

  it('polls an in-progress reservation and replays once it completes', async () => {
    const id = new Types.ObjectId();
    service.begin.mockResolvedValue({ kind: 'in_progress', id });
    service.awaitCompletion.mockResolvedValue({
      kind: 'completed',
      statusCode: 201,
      body: { id: 'load-1' },
    });
    const next = handlerReturning({ id: 'should-not-run' });
    const context = contextFor(authedRequest());

    const result = await interceptor.intercept(context, next);

    expect(await lastValueFrom(result)).toEqual({ id: 'load-1' });
    expect(service.awaitCompletion).toHaveBeenCalledWith(id, expect.any(Number));
  });

  it('returns 408 REQUEST_TIMEOUT when the reservation never completes', async () => {
    const id = new Types.ObjectId();
    service.begin.mockResolvedValue({ kind: 'in_progress', id });
    service.awaitCompletion.mockResolvedValue({ kind: 'timeout' });
    const context = contextFor(authedRequest());

    const error = await interceptor
      .intercept(context, handlerReturning({}))
      .catch((e: unknown) => e);

    expect(error).toMatchObject({
      status: HttpStatus.REQUEST_TIMEOUT,
      response: expect.objectContaining({
        code: ErrorCode.REQUEST_TIMEOUT,
      }),
    });
  });

  it('retries begin when the in-progress reservation is released', async () => {
    const id = new Types.ObjectId();
    service.begin
      .mockResolvedValueOnce({ kind: 'in_progress', id })
      .mockResolvedValueOnce({ kind: 'acquired', id });
    service.awaitCompletion.mockResolvedValue({ kind: 'gone' });
    const context = contextFor(authedRequest());

    const result = await interceptor.intercept(
      context,
      handlerReturning({ id: 'load-2' }),
    );
    await lastValueFrom(result);

    expect(service.begin).toHaveBeenCalledTimes(2);
    expect(service.complete).toHaveBeenCalled();
  });

  it('releases the reservation when the handler fails', async () => {
    const id = new Types.ObjectId();
    service.begin.mockResolvedValue({ kind: 'acquired', id });
    const context = contextFor(authedRequest());
    const failing: CallHandler = {
      handle: () => throwError(() => new Error('boom')),
    };

    const result$ = await interceptor.intercept(context, failing);
    await expect(lastValueFrom(result$)).rejects.toThrow('boom');
    // tap error runs synchronously on subscription; give the promise a tick.
    await vi.waitFor(() =>
      expect(service.release).toHaveBeenCalledWith(id),
    );
    expect(service.complete).not.toHaveBeenCalled();
  });
});
