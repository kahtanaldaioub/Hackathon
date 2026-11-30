import type { PaginationQueryDto } from './dto/pagination-query.dto.js';

/** Response envelope for paginated `/admin/*` lists (contract 1 conventions). */
export interface PaginatedResult<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export function paginate<T>(
  items: T[],
  total: number,
  query: PaginationQueryDto,
): PaginatedResult<T> {
  return { items, page: query.page, limit: query.limit, total };
}
