import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { TripStatus } from '../../database/enums.js';
import { ReasonDto } from '../../common/dto/reason.dto.js';

/** PATCH /admin/users/:id/active — `{ isActive, reason }` (contract 5.11). */
export class AdminSetActiveDto extends ReasonDto {
  @IsBoolean()
  isActive!: boolean;
}

/** PATCH /admin/trips/:id/status — `{ status, reason, forceCancelUndelivered? }`. */
export class AdminTripStatusDto extends ReasonDto {
  @IsIn([TripStatus.COMPLETED, TripStatus.CANCELLED])
  status!: TripStatus.COMPLETED | TripStatus.CANCELLED;

  /** Admin complete only: cancel undelivered accepted requests instead of 409. */
  @IsOptional()
  @IsBoolean()
  forceCancelUndelivered?: boolean;
}
