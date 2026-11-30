import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { toJsonPlugin } from '../../database/to-json.plugin.js';

export enum UserRole {
  ADMIN = 'admin',
  SHIPPER = 'shipper',
  DRIVER = 'driver',
}

/** Roles a person can pick when signing up. `admin` is seeded only. */
export const SELF_SERVICE_ROLES = [UserRole.SHIPPER, UserRole.DRIVER] as const;

/** E.164, e.g. +963912345678 */
export const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email!: string;

  @Prop({ required: true, select: false })
  passwordHash!: string;

  @Prop({ type: String, required: true, enum: UserRole })
  role!: UserRole;

  @Prop({ required: true, trim: true })
  name!: string;

  /** Required for shippers and drivers; the seeded admin has none. */
  @Prop({
    type: String,
    trim: true,
    match: PHONE_PATTERN,
    required(this: User) {
      return this.role !== UserRole.ADMIN;
    },
  })
  phone?: string;

  /** Disabled accounts get 403 ACCOUNT_DISABLED everywhere (contract 1.1). */
  @Prop({ type: Boolean, default: true })
  isActive!: boolean;

  @Prop({ type: Number, default: null, min: 1, max: 5 })
  ratingAvg!: number | null;

  @Prop({ type: Number, default: 0, min: 0 })
  ratingCount!: number;
}

export type UserDocument = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.plugin(toJsonPlugin);
