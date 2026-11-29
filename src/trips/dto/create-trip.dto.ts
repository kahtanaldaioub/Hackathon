import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsInt,
  IsMongoId,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class StopInputDto {
  @IsMongoId()
  cityId!: string;

  @IsDateString()
  expectedTime!: string;
}

/** POST /trips (contract 5.4). Stops come in travel order; the server assigns `order`. */
export class CreateTripDto {
  @IsMongoId()
  truckId!: string;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  pricePerKg!: number;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => StopInputDto)
  stops!: StopInputDto[];

  @IsOptional()
  @IsMongoId()
  returnOfTripId?: string | null;
}
