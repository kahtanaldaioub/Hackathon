import { IsEnum, IsIn, IsMongoId, IsOptional, IsString, MaxLength } from 'class-validator';
import { LoadStatus, RequestStatus, TripStatus } from '../../database/enums.js';
import { UserRole } from '../../users/schemas/user.schema.js';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';

/** GET /admin/users (contract 5.11). */
export class AdminUsersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  /** `true` = only active accounts, `false` = only disabled ones. */
  @IsOptional()
  @IsIn(['true', 'false'])
  isActive?: 'true' | 'false';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

/** GET /admin/trips (contract 5.11). */
export class AdminTripsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(TripStatus)
  status?: TripStatus;

  @IsOptional()
  @IsMongoId()
  driverId?: string;

  /** Case-insensitive match on stop city names. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

/** GET /admin/loads (contract 5.11). */
export class AdminLoadsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(LoadStatus)
  status?: LoadStatus;

  @IsOptional()
  @IsMongoId()
  ownerId?: string;

  /** Case-insensitive match on productType or notes. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

/** GET /admin/requests (contract 5.11). */
export class AdminRequestsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(RequestStatus)
  status?: RequestStatus;

  @IsOptional()
  @IsMongoId()
  tripId?: string;

  @IsOptional()
  @IsMongoId()
  loadId?: string;

  /** `true` = only requests inside the delivery-code lock. */
  @IsOptional()
  @IsIn(['true', 'false'])
  locked?: 'true' | 'false';
}

/** GET /admin/audit-log (contract 5.11). */
export class AdminAuditLogQueryDto extends PaginationQueryDto {
  /** e.g. `request.cancel`, `user.disable` — see the audit-log docs. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  action?: string;

  @IsOptional()
  @IsMongoId()
  adminId?: string;
}

/** GET /admin/ratings (contract 5.11). */
export class AdminRatingsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsMongoId()
  requestId?: string;

  @IsOptional()
  @IsMongoId()
  fromUserId?: string;

  @IsOptional()
  @IsMongoId()
  toUserId?: string;
}
