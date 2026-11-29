import { BadRequestException, HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { delay, firstValueFrom, of, throwError } from 'rxjs';
import { TimeoutInterceptor } from './timeout.interceptor.js';

describe('TimeoutInterceptor', () => {
  const config = {
    getOrThrow: () => 20,
  } as unknown as ConfigService;
  const interceptor = new TimeoutInterceptor(config);
  const context = {} as never;

  it('passes fast responses through', async () => {
    const result = interceptor.intercept(context, {
      handle: () => of('ok'),
    });

    await expect(firstValueFrom(result)).resolves.toBe('ok');
  });

  it('answers 408 REQUEST_TIMEOUT when the handler is too slow', async () => {
    const result = interceptor.intercept(context, {
      handle: () => of('late').pipe(delay(200)),
    });

    const error = await firstValueFrom(result).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(408);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'REQUEST_TIMEOUT',
    });
  });

  it('does not change other errors', async () => {
    const original = new BadRequestException('bad');
    const result = interceptor.intercept(context, {
      handle: () => throwError(() => original),
    });

    await expect(firstValueFrom(result)).rejects.toBe(original);
  });
});
