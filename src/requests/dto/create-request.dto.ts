import { IsEnum, IsMongoId, IsOptional } from 'class-validator';
import { RequestStatus } from '../../database/enums.js';

/** POST /requests (contract 5.6). Stops and price are worked out by the server. */
export class CreateRequestDto {
  @IsMongoId()
  loadId!: string;

  @IsMongoId()
  tripId!: string;
}

/** GET /requests/mine?status= */
export class ListMyRequestsQueryDto {
  @IsOptional()
  @IsEnum(RequestStatus)
  status?: RequestStatus;
}

/** GET /requests/incoming?status=&tripId= */
export class ListIncomingRequestsQueryDto {
  @IsOptional()
  @IsEnum(RequestStatus)
  status?: RequestStatus;

  @IsOptional()
  @IsMongoId()
  tripId?: string;
}
