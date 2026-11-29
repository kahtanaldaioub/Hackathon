import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { LoadStatus } from '../enums.js';
import { toJsonPlugin } from '../to-json.plugin.js';

@Schema({ timestamps: true })
export class Load {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true, trim: true, minlength: 2, maxlength: 50 })
  productType!: string;

  @Prop({ required: true, min: 1, max: 40000 })
  weightKg!: number;

  @Prop({ type: Types.ObjectId, ref: 'City', required: true })
  pickupCityId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'City', required: true })
  dropoffCityId!: Types.ObjectId;

  @Prop({ type: Date, required: true })
  readyTime!: Date;

  @Prop({ type: String, trim: true, maxlength: 300, default: null })
  notes!: string | null;

  @Prop({
    type: String,
    required: true,
    enum: LoadStatus,
    default: LoadStatus.OPEN,
  })
  status!: LoadStatus;

  /** The request that is `pending` or `accepted` right now, if any. */
  @Prop({ type: Types.ObjectId, ref: 'TransportRequest', default: null })
  activeRequestId!: Types.ObjectId | null;
}

export type LoadDocument = HydratedDocument<Load>;
export const LoadSchema = SchemaFactory.createForClass(Load);
LoadSchema.plugin(toJsonPlugin);
