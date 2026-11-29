import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { TruckType } from '../enums.js';
import { toJsonPlugin } from '../to-json.plugin.js';

@Schema({ timestamps: true })
export class Truck {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  driverId!: Types.ObjectId;

  @Prop({ type: String, required: true, enum: TruckType })
  type!: TruckType;

  @Prop({ required: true, min: 100, max: 40000 })
  capacityKg!: number;

  @Prop({ required: true, trim: true })
  plateNumber!: string;
}

export type TruckDocument = HydratedDocument<Truck>;
export const TruckSchema = SchemaFactory.createForClass(Truck);
TruckSchema.plugin(toJsonPlugin);
