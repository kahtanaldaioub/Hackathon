import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { AuditLog, AuditLogSchema } from './schemas/audit-log.schema.js';
import { City, CitySchema } from './schemas/city.schema.js';
import {
  IdempotencyKey,
  IdempotencyKeySchema,
} from './schemas/idempotency-key.schema.js';
import { Load, LoadSchema } from './schemas/load.schema.js';
import { Rating, RatingSchema } from './schemas/rating.schema.js';
import {
  TransportRequest,
  TransportRequestSchema,
} from './schemas/request.schema.js';
import { Trip, TripSchema } from './schemas/trip.schema.js';
import { Truck, TruckSchema } from './schemas/truck.schema.js';

const models = MongooseModule.forFeature([
  { name: User.name, schema: UserSchema },
  { name: City.name, schema: CitySchema },
  { name: Truck.name, schema: TruckSchema },
  { name: Trip.name, schema: TripSchema },
  { name: Load.name, schema: LoadSchema },
  { name: TransportRequest.name, schema: TransportRequestSchema },
  { name: Rating.name, schema: RatingSchema },
  { name: AuditLog.name, schema: AuditLogSchema },
  { name: IdempotencyKey.name, schema: IdempotencyKeySchema },
]);

/**
 * Registers every model once, globally. Any module can inject any model with
 * `@InjectModel(Trip.name)` without importing anything, so feature modules
 * never need to touch each other's files to read shared data.
 */
@Global()
@Module({
  imports: [models],
  exports: [models],
})
export class ModelsModule {}
