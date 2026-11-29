import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateLoadDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  productType!: string;

  @IsInt()
  @Min(1)
  @Max(40000)
  weightKg!: number;

  @IsMongoId()
  pickupCityId!: string;

  @IsMongoId()
  dropoffCityId!: string;

  @IsDateString()
  readyTime!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  notes?: string;
}
