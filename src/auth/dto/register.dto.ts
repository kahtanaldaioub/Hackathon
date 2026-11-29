import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  PHONE_PATTERN,
  SELF_SERVICE_ROLES,
  UserRole,
} from '../../users/schemas/user.schema.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class RegisterDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({ require_tld: false })
  email!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(1024)
  password!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @Transform(trim)
  @Matches(PHONE_PATTERN, {
    message: 'phone must be in E.164 format, e.g. +963912345678',
  })
  phone!: string;

  @IsIn(SELF_SERVICE_ROLES)
  role!: UserRole.SHIPPER | UserRole.DRIVER;
}
