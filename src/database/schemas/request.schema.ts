import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { RequestStatus } from '../enums.js';
import { toJsonPlugin } from '../to-json.plugin.js';

/**
 * A shipper's request to put a load on a trip. Named `TransportRequest` in
 * code so it doesn't clash with Express's `Request`; the collection is
 * `requests`.
 */
@Schema({ timestamps: true, collection: 'requests' })
export class TransportRequest {
  @Prop({ type: Types.ObjectId, ref: 'Load', required: true, index: true })
  loadId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Trip', required: true, index: true })
  tripId!: Types.ObjectId;

  /** Denormalized so `/requests/mine` and `/requests/incoming` are one query. */
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  shipperId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  driverId!: Types.ObjectId;

  /** `_id` of the stop inside `trip.stops`. */
  @Prop({ type: Types.ObjectId, required: true })
  pickupStopId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true })
  dropoffStopId!: Types.ObjectId;

  /** Copies of the stops' `order`, so capacity is computed without the trip. */
  @Prop({ required: true, min: 0 })
  pickupOrder!: number;

  @Prop({ required: true, min: 1 })
  dropoffOrder!: number;

  /** Copied from the load. */
  @Prop({ required: true, trim: true })
  productType!: string;

  @Prop({ required: true, min: 1 })
  weightKg!: number;

  /** Price stored when the request is created (contract section 3.3). */
  @Prop({ required: true, min: 1 })
  pricePerKg!: number;

  @Prop({ required: true, min: 1 })
  totalPrice!: number;

  @Prop({
    type: String,
    required: true,
    enum: RequestStatus,
    default: RequestStatus.PENDING,
  })
  status!: RequestStatus;

  /** 6 digits, set on accept. Never sent to the driver (contract 3.4). */
  @Prop({ type: String, default: null, select: false })
  deliveryCode!: string | null;

  /** Wrong delivery-code attempts in the current 15-minute window. */
  @Prop({ type: Number, default: 0, select: false })
  deliveryAttempts!: number;

  @Prop({ type: Date, default: null, select: false })
  deliveryAttemptsWindowStart!: Date | null;

  @Prop({ type: Date, default: null })
  acceptedAt!: Date | null;

  @Prop({ type: Date, default: null })
  deliveredAt!: Date | null;

  /** Who cancelled the request. Internal only — not in the contract's JSON. */
  @Prop({
    type: String,
    enum: ['shipper', 'driver', 'admin'],
    default: null,
  })
  cancelledBy!: 'shipper' | 'driver' | 'admin' | null;

  @Prop({ type: Date, default: null })
  cancelledAt!: Date | null;
}

export type TransportRequestDocument = HydratedDocument<TransportRequest>;
export const TransportRequestSchema =
  SchemaFactory.createForClass(TransportRequest);
TransportRequestSchema.plugin(toJsonPlugin);
// `cancelledBy`/`cancelledAt` are internal audit fields; the contract's
// Request shape (section 4) does not expose them.
const baseTransform = (
  TransportRequestSchema.get('toJSON') as {
    transform?: (
      doc: never,
      ret: never,
      options?: never,
    ) => Record<string, unknown>;
  } | null
)?.transform;
TransportRequestSchema.set('toJSON', {
  virtuals: false,
  versionKey: false,
  transform(doc, ret) {
    const result = (
      baseTransform ? baseTransform(doc as never, ret as never) : ret
    ) as Record<string, unknown>;
    delete result.cancelledBy;
    delete result.cancelledAt;
    return result;
  },
});
TransportRequestSchema.index({ tripId: 1, status: 1 });
