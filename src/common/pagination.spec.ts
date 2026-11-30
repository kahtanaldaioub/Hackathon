import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ReasonDto } from './dto/reason.dto.js';
import { PaginationQueryDto } from './dto/pagination-query.dto.js';
import { paginate } from './pagination.js';

describe('paginate', () => {
  it('wraps items in the contract envelope', () => {
    const query = plainToInstance(PaginationQueryDto, {});
    expect(paginate(['a', 'b'], 42, query)).toEqual({
      items: ['a', 'b'],
      page: 1,
      limit: 20,
      total: 42,
    });
  });
});

describe('PaginationQueryDto', () => {
  it('defaults to page 1 and limit 20', () => {
    const dto = plainToInstance(PaginationQueryDto, {});
    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(20);
  });

  it('coerces query strings to numbers', () => {
    const dto = plainToInstance(PaginationQueryDto, {
      page: '3',
      limit: '50',
    });
    expect(dto.page).toBe(3);
    expect(dto.limit).toBe(50);
  });

  it('accepts limit up to 100', async () => {
    const dto = plainToInstance(PaginationQueryDto, { limit: '100' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it.each([
    { page: '0' },
    { page: '-1' },
    { page: 'abc' },
    { limit: '0' },
    { limit: '101' },
    { limit: '1.5' },
  ])('rejects invalid pagination %o', async (input) => {
    const dto = plainToInstance(PaginationQueryDto, input);
    expect(await validate(dto)).not.toHaveLength(0);
  });
});

describe('ReasonDto', () => {
  it('accepts a reason of 5 to 300 chars', async () => {
    const dto = plainToInstance(ReasonDto, { reason: '  valid reason  ' });
    await validate(dto);
    expect(dto.reason).toBe('valid reason');
  });

  it.each([
    { reason: 'no' },
    { reason: 'x'.repeat(301) },
    { reason: 42 },
    {},
  ])('rejects invalid reason %o', async (input) => {
    const dto = plainToInstance(ReasonDto, input);
    expect(await validate(dto)).not.toHaveLength(0);
  });
});
