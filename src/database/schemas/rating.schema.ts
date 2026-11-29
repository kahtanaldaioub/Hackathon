import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { toJsonPlugin } from '../to-json.plugin.js';

@Schema({ timestamps: true })
export class Rating {
  @Prop({ type: Types.ObjectId, ref: 'TransportRequest', required: true })
  requestId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  fromUserId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  toUserId!: Types.ObjectId;

  @Prop({ required: true, min: 1, max: 5 })
  score!: number;

  @Prop({ type: String, trim: true, maxlength: 300, default: null })
  comment!: string | null;
}

export type RatingDocument = HydratedDocument<Rating>;
export const RatingSchema = SchemaFactory.createForClass(Rating);
RatingSchema.plugin(toJsonPlugin);
/** One rating per user per request. */
RatingSchema.index({ requestId: 1, fromUserId: 1 }, { unique: true });
