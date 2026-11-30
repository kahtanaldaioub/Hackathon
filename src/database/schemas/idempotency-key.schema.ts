import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  HydratedDocument,
  Schema as MongooseSchema,
  Types,
} from 'mongoose';
import { toJsonPlugin } from '../to-json.plugin.js';

export enum IdempotencyState {
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
}

const DAY_SECONDS = 24 * 60 * 60;

/**
 * Stores the original response of `POST /loads` and `POST /requests` so a
 * retry with the same `Idempotency-Key` replays it instead of creating a
 * duplicate (contract 1 conventions). Documents expire after 24 h via TTL.
 */
@Schema({
  collection: 'idempotencykeys',
  timestamps: { createdAt: true, updatedAt: false },
})
export class IdempotencyKey {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  /** The `Idempotency-Key` header value (8–64 chars). */
  @Prop({ required: true, trim: true })
  key!: string;

  @Prop({ required: true })
  method!: string;

  @Prop({ required: true })
  path!: string;

  /** Hash of the request body; a different body with the same key → 409. */
  @Prop({ required: true })
  requestHash!: string;

  @Prop({
    type: String,
    required: true,
    enum: IdempotencyState,
    default: IdempotencyState.IN_PROGRESS,
  })
  state!: IdempotencyState;

  @Prop({ type: Number, default: null })
  statusCode!: number | null;

  /** The exact JSON body returned to the first caller. */
  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  responseBody!: unknown;
}

export type IdempotencyKeyDocument = HydratedDocument<IdempotencyKey>;
export const IdempotencyKeySchema =
  SchemaFactory.createForClass(IdempotencyKey);
IdempotencyKeySchema.plugin(toJsonPlugin);
IdempotencyKeySchema.index({ userId: 1, key: 1 }, { unique: true });
IdempotencyKeySchema.index({ createdAt: 1 }, { expireAfterSeconds: DAY_SECONDS });
