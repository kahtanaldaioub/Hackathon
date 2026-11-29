import { IsEnum, IsOptional } from 'class-validator';
import { TripStatus } from '../../database/enums.js';

/** PATCH /trips/:id/status */
export class UpdateTripStatusDto {
  @IsEnum(TripStatus)
  status!: TripStatus;
}

/** GET /trips/mine?status= */
export class ListTripsQueryDto {
  @IsOptional()
  @IsEnum(TripStatus)
  status?: TripStatus;
}
