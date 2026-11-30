import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { toJsonPlugin } from '../to-json.plugin.js';

/**
 * One entry per mutating admin action (contract 5.11). Written inside the
 * same transaction as the change it describes when possible.
 */
@Schema({ timestamps: true })
export class AuditLog {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  adminId!: Types.ObjectId;

  /** Denormalized so the log stays readable if the admin is deleted. */
  @Prop({ required: true, trim: true })
  adminEmail!: string;

  /** Mirrors the endpoint, e.g. `request.cancel` (contract 5.11). */
  @Prop({ required: true, trim: true })
  action!: string;

  @Prop({ required: true, trim: true })
  targetType!: string;

  @Prop({ type: Types.ObjectId, required: true })
  targetId!: Types.ObjectId;

  @Prop({ required: true, trim: true })
  reason!: string;
}

export type AuditLogDocument = HydratedDocument<AuditLog>;
export const AuditLogSchema = SchemaFactory.createForClass(AuditLog);
AuditLogSchema.plugin(toJsonPlugin);
AuditLogSchema.index({ createdAt: -1 });
