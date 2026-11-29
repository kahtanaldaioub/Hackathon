import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { hashPassword } from '../auth/password-hasher.js';
import { generateDeliveryCode } from '../common/delivery-code.js';
import { LoadStatus, RequestStatus, TruckType } from '../database/enums.js';
import { City } from '../database/schemas/city.schema.js';
import { Load } from '../database/schemas/load.schema.js';
import { Rating } from '../database/schemas/rating.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { Trip } from '../database/schemas/trip.schema.js';
import { Truck } from '../database/schemas/truck.schema.js';
import { User, UserRole } from '../users/schemas/user.schema.js';
import { CORRIDOR_CITIES, type CorridorCityName } from '../cities/corridor.js';

const DEMO_USERS = [
  {
    key: 'driver1',
    email: 'driver1@demo.test',
    name: 'أبو خالد',
    phone: '+963900000001',
    role: UserRole.DRIVER,
  },
  {
    key: 'driver2',
    email: 'driver2@demo.test',
    name: 'أبو سامر',
    phone: '+963900000002',
    role: UserRole.DRIVER,
  },
  {
    key: 'shipper1',
    email: 'shipper1@demo.test',
    name: 'أم أحمد',
    phone: '+963900000003',
    role: UserRole.SHIPPER,
  },
  {
    key: 'shipper2',
    email: 'shipper2@demo.test',
    name: 'أبو محمد',
    phone: '+963900000004',
    role: UserRole.SHIPPER,
  },
] as const;

type DemoUserKey = (typeof DEMO_USERS)[number]['key'];

/**
 * Demo data for local testing and the pitch. Run with `npm run seed`.
 *
 * WARNING: it deletes ALL trucks, trips, loads, requests and ratings, and the
 * demo users, before inserting fresh data. Never point it at a database with
 * data you want to keep.
 *
 * Demo users sign in with the password in DEMO_USER_PASSWORD (.env).
 */
@Injectable()
export class DemoSeeder {
  private readonly logger = new Logger(DemoSeeder.name);

  constructor(
    private readonly config: ConfigService,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(City.name) private readonly cities: Model<City>,
    @InjectModel(Truck.name) private readonly trucks: Model<Truck>,
    @InjectModel(Trip.name) private readonly trips: Model<Trip>,
    @InjectModel(Load.name) private readonly loads: Model<Load>,
    @InjectModel(TransportRequest.name)
    private readonly requests: Model<TransportRequest>,
    @InjectModel(Rating.name) private readonly ratings: Model<Rating>,
  ) {}

  async run(): Promise<void> {
    const password = this.config.get<string>('DEMO_USER_PASSWORD');
    if (!password || password.length < 12) {
      throw new Error(
        'Set DEMO_USER_PASSWORD in .env (at least 12 characters) before seeding',
      );
    }

    await this.reset();
    const city = await this.loadCities();
    const user = await this.createUsers(password);

    // Times are relative to tomorrow 05:00 UTC (08:00 Syria time).
    const base = new Date();
    base.setUTCDate(base.getUTCDate() + 1);
    base.setUTCHours(5, 0, 0, 0);
    const at = (hours: number) => new Date(base.getTime() + hours * 3_600_000);

    const [truck1, truck2] = await this.trucks.create([
      {
        driverId: user.driver1,
        type: TruckType.COVERED,
        capacityKg: 1500,
        plateNumber: 'اللاذقية 123456',
      },
      {
        driverId: user.driver2,
        type: TruckType.REFRIGERATED,
        capacityKg: 3000,
        plateNumber: 'طرطوس 654321',
      },
    ]);

    // Trip A: the whole corridor, Latakia → Damascus.
    const tripA = await this.createTrip({
      driverId: user.driver1,
      truck: truck1!,
      pricePerKg: 150,
      stops: [
        [city.Latakia, at(0)],
        [city.Jableh, at(0.5)],
        [city.Baniyas, at(1)],
        [city.Tartus, at(1.5)],
        [city.Homs, at(3)],
        [city.Damascus, at(5)],
      ],
    });

    // Trip B: refrigerated truck, Tartus → Damascus.
    await this.createTrip({
      driverId: user.driver2,
      truck: truck2!,
      pricePerKg: 130,
      stops: [
        [city.Tartus, at(1)],
        [city.Homs, at(2.5)],
        [city.Damascus, at(4.5)],
      ],
    });

    // Return of trip A: the empty way back, now available for loads.
    await this.createTrip({
      driverId: user.driver1,
      truck: truck1!,
      pricePerKg: 120,
      returnOfTripId: tripA._id,
      stops: [
        [city.Damascus, at(8)],
        [city.Homs, at(10)],
        [city.Tartus, at(11.5)],
        [city.Baniyas, at(12)],
        [city.Jableh, at(12.5)],
        [city.Latakia, at(13)],
      ],
    });

    // Open load that matches trips A and B (Tartus → Homs).
    await this.loads.create({
      ownerId: user.shipper1,
      productType: 'tomatoes',
      weightKg: 800,
      pickupCityId: city.Tartus,
      dropoffCityId: city.Homs,
      readyTime: at(1),
      notes: 'صناديق، بعيداً عن الشمس',
    });

    // Open load that only the return trip matches (Homs → Jableh).
    await this.loads.create({
      ownerId: user.shipper1,
      productType: 'potatoes',
      weightKg: 1200,
      pickupCityId: city.Homs,
      dropoffCityId: city.Jableh,
      readyTime: at(9),
      notes: null,
    });

    // Matched load with an accepted request on trip A, Baniyas → Homs, so the
    // Baniyas→Tartus and Tartus→Homs segments of trip A show 500 kg used.
    const matchedLoad = await this.loads.create({
      ownerId: user.shipper2,
      productType: 'citrus',
      weightKg: 500,
      pickupCityId: city.Baniyas,
      dropoffCityId: city.Homs,
      readyTime: at(0.5),
      status: LoadStatus.MATCHED,
    });
    const pickup = tripA.stops[2]!; // Baniyas
    const dropoff = tripA.stops[4]!; // Homs
    const accepted = await this.requests.create({
      loadId: matchedLoad._id,
      tripId: tripA._id,
      shipperId: user.shipper2,
      driverId: user.driver1,
      pickupStopId: pickup._id,
      dropoffStopId: dropoff._id,
      pickupOrder: pickup.order,
      dropoffOrder: dropoff.order,
      productType: matchedLoad.productType,
      weightKg: matchedLoad.weightKg,
      pricePerKg: tripA.pricePerKg,
      totalPrice: tripA.pricePerKg * matchedLoad.weightKg,
      status: RequestStatus.ACCEPTED,
      deliveryCode: generateDeliveryCode(),
      acceptedAt: new Date(),
    });
    matchedLoad.activeRequestId = accepted._id;
    await matchedLoad.save();

    this.logger.log(
      `Demo data ready: ${DEMO_USERS.length} users, 2 trucks, 3 trips, 3 loads, 1 accepted request`,
    );
  }

  private async reset(): Promise<void> {
    await Promise.all([
      this.ratings.deleteMany({}).exec(),
      this.requests.deleteMany({}).exec(),
      this.loads.deleteMany({}).exec(),
      this.trips.deleteMany({}).exec(),
      this.trucks.deleteMany({}).exec(),
    ]);
    await this.users
      .deleteMany({ email: { $in: DEMO_USERS.map((u) => u.email) } })
      .exec();
  }

  private async loadCities(): Promise<
    Record<CorridorCityName, Types.ObjectId>
  > {
    const docs = await this.cities.find().exec();
    const byName = new Map(docs.map((doc) => [doc.nameEn, doc._id]));
    return Object.fromEntries(
      CORRIDOR_CITIES.map(({ nameEn }) => {
        const id = byName.get(nameEn);
        if (!id) {
          throw new Error(
            `City ${nameEn} is missing. Start the app once first.`,
          );
        }
        return [nameEn, id];
      }),
    ) as Record<CorridorCityName, Types.ObjectId>;
  }

  private async createUsers(
    password: string,
  ): Promise<Record<DemoUserKey, Types.ObjectId>> {
    const passwordHash = await hashPassword(password);
    const created = await this.users.create(
      DEMO_USERS.map(({ key: _key, ...user }) => ({ ...user, passwordHash })),
    );
    return Object.fromEntries(
      DEMO_USERS.map((u, i) => [u.key, created[i]!._id]),
    ) as Record<DemoUserKey, Types.ObjectId>;
  }

  private createTrip(input: {
    driverId: Types.ObjectId;
    truck: { _id: Types.ObjectId; capacityKg: number };
    pricePerKg: number;
    returnOfTripId?: Types.ObjectId;
    stops: [Types.ObjectId, Date][];
  }) {
    const first = input.stops[0]!;
    const last = input.stops[input.stops.length - 1]!;
    return this.trips.create({
      driverId: input.driverId,
      truckId: input.truck._id,
      capacityKg: input.truck.capacityKg,
      pricePerKg: input.pricePerKg,
      returnOfTripId: input.returnOfTripId ?? null,
      stops: input.stops.map(([cityId, expectedTime], order) => ({
        order,
        cityId,
        expectedTime,
      })),
      originCityId: first[0],
      destinationCityId: last[0],
      departureTime: first[1],
    });
  }
}
