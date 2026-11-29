import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { PHONE_PATTERN, UserRole } from '../schemas/user.schema.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateUserDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({ require_tld: false })
  email!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(1024)
  password!: string;

  @IsEnum(UserRole)
  role!: UserRole;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  /** Required unless the role is admin. */
  @ValidateIf(
    (dto: CreateUserDto) =>
      dto.role !== UserRole.ADMIN || dto.phone !== undefined,
  )
  @Transform(trim)
  @Matches(PHONE_PATTERN, {
    message: 'phone must be in E.164 format, e.g. +963912345678',
  })
  phone?: string;
}
