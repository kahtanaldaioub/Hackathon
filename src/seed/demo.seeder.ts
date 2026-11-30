import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { hashPassword } from '../auth/password-hasher.js';
import { generateDeliveryCode } from '../common/delivery-code.js';
import {
  LoadStatus,
  RequestStatus,
  TripStatus,
  TruckType,
} from '../database/enums.js';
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
  {
    key: 'shipper3',
    email: 'shipper3@demo.test',
    name: 'أم سامر',
    phone: '+963900000005',
    role: UserRole.SHIPPER,
    // Disabled account for the admin demo (contract 5.11, Task: admin).
    isActive: false,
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
    // The seed wipes trips, loads and requests: never let it touch production by accident.
    if (
      this.config.get<string>('NODE_ENV') === 'production' &&
      this.config.get<string>('ALLOW_SEED') !== 'true'
    ) {
      throw new Error(
        'Refusing to seed: NODE_ENV is production. Set ALLOW_SEED=true only if you really mean to wipe this database.',
      );
    }

    const password = this.config.get<string>('DEMO_USER_PASSWORD');
    if (!password || password.length < 12) {
      throw new Error(
        'Set DEMO_USER_PASSWORD in .env (at least 12 characters) before seeding',
      );
    }

    await this.reset();
    const city = await this.loadCities();
    const user = await this.createUsers(password);
    await this.ensureAdmin();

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

    const history = await this.seedHistory(user, city, truck1!, truck2!);
    const stuck = await this.seedStuckCases(user, city, truck1!);

    this.logger.log(
      `Demo data ready: ${DEMO_USERS.length} users, 2 trucks, 3 upcoming trips, ` +
        `${stuck.loads} loads, 1 accepted request, ` +
        `plus ${history.trips} completed trips with ${history.delivered} delivered requests and ${history.ratings} ratings, ` +
        `and ${stuck.requests} stuck request(s) for the admin demo`,
    );
  }

  /**
   * The admin account from DEFAULT_ADMIN_EMAIL. `DefaultAdminSeeder` already
   * creates it on bootstrap; this is a safety net so `npm run seed` still
   * leaves a working admin even if the account was deleted by hand.
   */
  private async ensureAdmin(): Promise<void> {
    const email = this.config.get<string>('admin.email')?.trim().toLowerCase();
    if (!email) {
      return;
    }
    const existing = await this.users.findOne({ email }).exec();
    if (existing) {
      return;
    }
    const password = this.config.get<string>('admin.password');
    if (!password) {
      this.logger.warn(
        `Admin ${email} does not exist and DEFAULT_ADMIN_PASSWORD is not set; skipping`,
      );
      return;
    }
    await this.users.create({
      email,
      name: 'Admin',
      role: UserRole.ADMIN,
      passwordHash: await hashPassword(password),
    });
    this.logger.log(`Created admin account ${email}`);
  }

  /**
   * Stuck cases for the admin dashboard demo (contract 6.8). Careful with
   * /stats/corridor: only DELIVERED requests move the price numbers, and the
   * in-progress trip below carries ~52% occupancy so the pitch numbers
   * (≈128 vs 250 SYP/kg, ≈52%) stay where they were.
   *
   * One in-progress trip covers three stuck metrics at once: it departed
   * more than 24 h ago (tripsInProgressOver24h), still has an accepted
   * request (acceptedOnDepartedTrips) and that request is inside the
   * 5-wrong-code lock (lockedDeliveries, window starts at seed time).
   */
  private async seedStuckCases(
    user: Record<DemoUserKey, Types.ObjectId>,
    city: Record<CorridorCityName, Types.ObjectId>,
    truck: { _id: Types.ObjectId; capacityKg: number },
  ): Promise<{ loads: number; requests: number }> {
    // Trip S: driver 1's truck left Latakia for Damascus ~30 h ago and never
    // arrived. 6 stops → 5 segments; the accepted request below covers all
    // of them at 780/1500 kg ≈ 52% occupancy, matching the corridor average.
    const departed = new Date(Date.now() - 30 * 3_600_000);
    const hours = (h: number) => new Date(departed.getTime() + h * 3_600_000);
    const stuckTrip = await this.createTrip({
      driverId: user.driver1,
      truck,
      pricePerKg: 140,
      status: TripStatus.IN_PROGRESS,
      stops: [
        [city.Latakia, hours(0)],
        [city.Jableh, hours(0.5)],
        [city.Baniyas, hours(1)],
        [city.Tartus, hours(1.5)],
        [city.Homs, hours(3)],
        [city.Damascus, hours(5)],
      ],
    });

    const stuckLoad = await this.loads.create({
      ownerId: user.shipper2,
      productType: 'olive oil',
      weightKg: 780,
      pickupCityId: city.Latakia,
      dropoffCityId: city.Damascus,
      readyTime: hours(-1),
      status: LoadStatus.MATCHED,
    });
    const stuckPickup = stuckTrip.stops[0]!;
    const stuckDropoff = stuckTrip.stops[5]!;
    const stuckRequest = await this.requests.create({
      loadId: stuckLoad._id,
      tripId: stuckTrip._id,
      shipperId: user.shipper2,
      driverId: user.driver1,
      pickupStopId: stuckPickup._id,
      dropoffStopId: stuckDropoff._id,
      pickupOrder: stuckPickup.order,
      dropoffOrder: stuckDropoff.order,
      productType: stuckLoad.productType,
      weightKg: stuckLoad.weightKg,
      pricePerKg: stuckTrip.pricePerKg,
      totalPrice: stuckTrip.pricePerKg * stuckLoad.weightKg,
      status: RequestStatus.ACCEPTED,
      deliveryCode: generateDeliveryCode(),
      acceptedAt: hours(0.2),
      // Locked: 5 wrong codes inside the current 15-minute window.
      deliveryAttempts: 5,
      deliveryAttemptsWindowStart: new Date(),
    });
    stuckLoad.activeRequestId = stuckRequest._id;
    await stuckLoad.save();

    // A duplicated open load (same shipper, same corridor, same goods) —
    // the classic "shipper submitted the form twice" case for admins.
    const duplicate = {
      ownerId: user.shipper1,
      productType: 'onions',
      weightKg: 400,
      pickupCityId: city.Tartus,
      dropoffCityId: city.Homs,
      readyTime: hours(20),
      notes: 'same shipment entered twice',
    };
    await this.loads.create([duplicate, { ...duplicate }]);

    // An open load nobody has touched for over a week.
    const oldLoad = await this.loads.create({
      ownerId: user.shipper2,
      productType: 'barley',
      weightKg: 600,
      pickupCityId: city.Latakia,
      dropoffCityId: city.Tartus,
      readyTime: hours(20),
      notes: null,
    });
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 3_600_000);
    await this.loads
      .updateOne(
        { _id: oldLoad._id },
        { $set: { createdAt: eightDaysAgo, updatedAt: eightDaysAgo } },
      )
      .exec();

    return { loads: 4, requests: 1 };
  }

  /**
   * Finished trips from two days ago, with delivered requests and ratings, so
   * GET /stats/corridor and the drivers' ratings show real numbers in the demo.
   */
  private async seedHistory(
    user: Record<DemoUserKey, Types.ObjectId>,
    city: Record<CorridorCityName, Types.ObjectId>,
    truck1: { _id: Types.ObjectId; capacityKg: number },
    truck2: { _id: Types.ObjectId; capacityKg: number },
  ): Promise<{ trips: number; delivered: number; ratings: number }> {
    const base = new Date();
    base.setUTCDate(base.getUTCDate() - 2);
    base.setUTCHours(5, 0, 0, 0);
    const at = (hours: number) => new Date(base.getTime() + hours * 3_600_000);

    // Driver 1: the whole corridor and back, loaded both ways.
    const out = await this.createTrip({
      driverId: user.driver1,
      truck: truck1,
      pricePerKg: 140,
      status: TripStatus.COMPLETED,
      stops: [
        [city.Latakia, at(0)],
        [city.Jableh, at(0.5)],
        [city.Baniyas, at(1)],
        [city.Tartus, at(1.5)],
        [city.Homs, at(3)],
        [city.Damascus, at(5)],
      ],
    });
    const back = await this.createTrip({
      driverId: user.driver1,
      truck: truck1,
      pricePerKg: 110,
      status: TripStatus.COMPLETED,
      returnOfTripId: out._id,
      stops: [
        [city.Damascus, at(8)],
        [city.Homs, at(10)],
        [city.Tartus, at(11.5)],
        [city.Baniyas, at(12)],
        [city.Jableh, at(12.5)],
        [city.Latakia, at(13)],
      ],
    });
    // Driver 2: refrigerated, Tartus → Damascus.
    const cold = await this.createTrip({
      driverId: user.driver2,
      truck: truck2,
      pricePerKg: 130,
      status: TripStatus.COMPLETED,
      stops: [
        [city.Tartus, at(2)],
        [city.Homs, at(3.5)],
        [city.Damascus, at(5.5)],
      ],
    });

    // [trip, shipper, product, kg, pickup order, dropoff order]
    const shipments: [
      typeof out,
      DemoUserKey,
      string,
      number,
      number,
      number,
    ][] = [
      [out, 'shipper1', 'citrus', 600, 0, 4],
      [out, 'shipper2', 'tomatoes', 700, 3, 5],
      [out, 'shipper1', 'cucumbers', 500, 2, 3],
      [back, 'shipper2', 'wheat', 900, 0, 2],
      [back, 'shipper1', 'potatoes', 500, 1, 4],
      [cold, 'shipper2', 'citrus', 1800, 0, 2],
    ];
    const delivered: Types.ObjectId[] = [];
    for (const [trip, shipper, productType, weightKg, from, to] of shipments) {
      const pickup = trip.stops[from]!;
      const dropoff = trip.stops[to]!;
      const load = await this.loads.create({
        ownerId: user[shipper],
        productType,
        weightKg,
        pickupCityId: pickup.cityId,
        dropoffCityId: dropoff.cityId,
        readyTime: new Date(pickup.expectedTime.getTime() - 3_600_000),
        status: LoadStatus.DELIVERED,
      });
      const request = await this.requests.create({
        loadId: load._id,
        tripId: trip._id,
        shipperId: user[shipper],
        driverId: trip.driverId,
        pickupStopId: pickup._id,
        dropoffStopId: dropoff._id,
        pickupOrder: pickup.order,
        dropoffOrder: dropoff.order,
        productType,
        weightKg,
        pricePerKg: trip.pricePerKg,
        totalPrice: trip.pricePerKg * weightKg,
        status: RequestStatus.DELIVERED,
        deliveryCode: generateDeliveryCode(),
        acceptedAt: new Date(pickup.expectedTime.getTime() - 6 * 3_600_000),
        deliveredAt: dropoff.expectedTime,
      });
      load.activeRequestId = request._id;
      await load.save();
      delivered.push(request._id);
    }

    // [shipment index, from, to, score, comment]
    const reviews: [number, DemoUserKey, DemoUserKey, number, string | null][] =
      [
        [0, 'shipper1', 'driver1', 5, 'وصلت الحمضيات بوقتها'],
        [1, 'shipper2', 'driver1', 4, null],
        [5, 'shipper2', 'driver2', 5, 'البراد ممتاز'],
        // Extra rating on shipment 4 so the admin demo has one it can delete
        // (DELETE /admin/ratings/:id recomputes ratingAvg/ratingCount).
        [4, 'shipper1', 'driver1', 4, 'تسليم سريع'],
        [0, 'driver1', 'shipper1', 5, null],
        [1, 'driver1', 'shipper2', 5, null],
      ];
    await this.ratings.create(
      reviews.map(([shipment, from, to, score, comment]) => ({
        requestId: delivered[shipment],
        fromUserId: user[from],
        toUserId: user[to],
        score,
        comment,
      })),
    );
    const scoresByUser = new Map<DemoUserKey, number[]>();
    for (const [, , to, score] of reviews) {
      scoresByUser.set(to, [...(scoresByUser.get(to) ?? []), score]);
    }
    for (const [key, scores] of scoresByUser) {
      const avg = scores.reduce((sum, s) => sum + s, 0) / scores.length;
      await this.users
        .updateOne(
          { _id: user[key] },
          {
            $set: {
              ratingAvg: Math.round(avg * 10) / 10,
              ratingCount: scores.length,
            },
          },
        )
        .exec();
    }

    return { trips: 3, delivered: delivered.length, ratings: reviews.length };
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
    status?: TripStatus;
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
      status: input.status ?? TripStatus.SCHEDULED,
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
