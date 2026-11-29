import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { TruckType } from '../../database/enums.js';

export class CreateTruckDto {
  @IsEnum(TruckType)
  type!: TruckType;

  @IsInt()
  @Min(100)
  @Max(40000)
  capacityKg!: number;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(30)
  plateNumber!: string;
}
