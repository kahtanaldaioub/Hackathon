import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Business error codes from docs/API_CONTRACT.md. The frontend switches on
 * these, so add new ones here (and to the contract) instead of inventing
 * strings inline.
 */
export const ErrorCode = {
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  INVALID_ID: 'INVALID_ID',

  TRUCK_NOT_FOUND: 'TRUCK_NOT_FOUND',
  TRUCK_NOT_YOURS: 'TRUCK_NOT_YOURS',

  TRIP_NOT_FOUND: 'TRIP_NOT_FOUND',
  TRIP_NOT_MATCHING: 'TRIP_NOT_MATCHING',
  TRIP_HAS_ACCEPTED_REQUESTS: 'TRIP_HAS_ACCEPTED_REQUESTS',
  INVALID_RETURN_TRIP: 'INVALID_RETURN_TRIP',

  LOAD_NOT_FOUND: 'LOAD_NOT_FOUND',
  LOAD_NOT_YOURS: 'LOAD_NOT_YOURS',
  LOAD_NOT_OPEN: 'LOAD_NOT_OPEN',
  LOAD_HAS_ACTIVE_REQUEST: 'LOAD_HAS_ACTIVE_REQUEST',

  REQUEST_NOT_FOUND: 'REQUEST_NOT_FOUND',
  CAPACITY_EXCEEDED: 'CAPACITY_EXCEEDED',
  INVALID_STATUS_TRANSITION: 'INVALID_STATUS_TRANSITION',
  INVALID_DELIVERY_CODE: 'INVALID_DELIVERY_CODE',
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',

  NOT_DELIVERED: 'NOT_DELIVERED',
  ALREADY_RATED: 'ALREADY_RATED',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  RATING_NOT_FOUND: 'RATING_NOT_FOUND',

  FORBIDDEN: 'FORBIDDEN',

  REQUEST_TIMEOUT: 'REQUEST_TIMEOUT',

  ACCOUNT_DISABLED: 'ACCOUNT_DISABLED',
  CANNOT_DISABLE_SELF: 'CANNOT_DISABLE_SELF',
  LAST_ADMIN: 'LAST_ADMIN',
  TRIP_HAS_UNDELIVERED_REQUESTS: 'TRIP_HAS_UNDELIVERED_REQUESTS',
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

const REASON: Partial<Record<HttpStatus, string>> = {
  [HttpStatus.BAD_REQUEST]: 'Bad Request',
  [HttpStatus.FORBIDDEN]: 'Forbidden',
  [HttpStatus.NOT_FOUND]: 'Not Found',
  [HttpStatus.REQUEST_TIMEOUT]: 'Request Timeout',
  [HttpStatus.CONFLICT]: 'Conflict',
  [HttpStatus.TOO_MANY_REQUESTS]: 'Too Many Requests',
};

/**
 * Builds an exception whose body matches the contract's error shape.
 * `HttpExceptionFilter` adds `timestamp` and `path`.
 *
 * @example
 * throw businessError(HttpStatus.CONFLICT, ErrorCode.CAPACITY_EXCEEDED,
 *   'Only 300 kg left between Tartus and Homs');
 */
export function businessError(
  status: HttpStatus,
  code: ErrorCode,
  message: string,
): HttpException {
  return new HttpException(
    { statusCode: status, error: REASON[status] ?? 'Error', code, message },
    status,
  );
}
