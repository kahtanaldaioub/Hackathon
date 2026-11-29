import { IsIn } from 'class-validator';
import { RequestStatus } from '../../database/enums.js';

export class UpdateRequestDto {
  @IsIn([RequestStatus.ACCEPTED, RequestStatus.REJECTED])
  status!: RequestStatus.ACCEPTED | RequestStatus.REJECTED;
}
