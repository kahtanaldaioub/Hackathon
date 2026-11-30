import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/**
 * Required on every mutating admin action (contract 5.11 general rules).
 * Embed it in the endpoint's body DTO with `extends ReasonDto` or as a field.
 */
export class ReasonDto {
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  reason!: string;
}
