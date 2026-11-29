import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { TripStatus } from '../enums.js';
import { toJsonPlugin } from '../to-json.plugin.js';

/** A stop on the trip, embedded in the trip document. */
@Schema({ _id: true })
export class Stop {
  _id!: Types.ObjectId;

  /** 0, 1, 2… in travel order. Assigned by the server. */
  @Prop({ required: true, min: 0 })
  order!: number;

  @Prop({ type: Types.ObjectId, ref: 'City', required: true })
  cityId!: Types.ObjectId;

  @Prop({ type: Date, required: true })
  expectedTime!: Date;
}

export const StopSchema = SchemaFactory.createForClass(Stop);
StopSchema.plugin(toJsonPlugin);

@Schema({ timestamps: true })
export class Trip {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  driverId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Truck', required: true })
  truckId!: Types.ObjectId;

  /** Copied from the truck when the trip is created. */
  @Prop({ required: true, min: 1 })
  capacityKg!: number;

  @Prop({ required: true, min: 1 })
  pricePerKg!: number;

  /** Sorted by `order`. At least 2 stops. */
  @Prop({ type: [StopSchema], required: true })
  stops!: Types.DocumentArray<Stop>;

  @Prop({
    type: String,
    required: true,
    enum: TripStatus,
    default: TripStatus.SCHEDULED,
  })
  status!: TripStatus;

  @Prop({ type: Types.ObjectId, ref: 'Trip', default: null })
  returnOfTripId!: Types.ObjectId | null;

  /** Denormalized from the first and last stop, so they can be queried. */
  @Prop({ type: Types.ObjectId, ref: 'City', required: true })
  originCityId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'City', required: true })
  destinationCityId!: Types.ObjectId;

  @Prop({ type: Date, required: true })
  departureTime!: Date;
}

export type TripDocument = HydratedDocument<Trip>;
export const TripSchema = SchemaFactory.createForClass(Trip);
TripSchema.plugin(toJsonPlugin);
TripSchema.index({ status: 1, departureTime: 1 });
TripSchema.index({ 'stops.cityId': 1 });
