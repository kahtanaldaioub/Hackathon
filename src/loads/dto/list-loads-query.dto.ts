import { IsEnum, IsOptional } from 'class-validator';
import { LoadStatus } from '../../database/enums.js';

export class ListLoadsQueryDto {
  @IsOptional()
  @IsEnum(LoadStatus)
  status?: LoadStatus;
}
