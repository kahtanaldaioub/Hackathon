import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { createObserveModule } from '@nestjs/observe';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import adminConfig from './config/admin.config.js';
import appConfig from './config/app.config.js';
import databaseConfig from './config/database.config.js';
import jwtConfig from './config/jwt.config.js';
import observeConfig from './config/observe.config.js';
import { CommonModule } from './common/common.module.js';
import { IdempotencyModule } from './common/idempotency/idempotency.module.js';
import { UsersModule } from './users/users.module.js';
import { AuthModule } from './auth/auth.module.js';
import { HealthModule } from './health/health.module.js';
import { ModelsModule } from './database/models.module.js';
import { CitiesModule } from './cities/cities.module.js';
import { SeedModule } from './seed/seed.module.js';
// Muhyar (driver side)
import { TrucksModule } from './trucks/trucks.module.js';
import { TripsModule } from './trips/trips.module.js';
import { RatingsModule } from './ratings/ratings.module.js';
import { StatsModule } from './stats/stats.module.js';
// Qahtan (shipper side)
import { LoadsModule } from './loads/loads.module.js';
import { RequestsModule } from './requests/requests.module.js';
import { AdminModule } from './admin/admin.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, databaseConfig, adminConfig, jwtConfig, observeConfig],
    }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.getOrThrow<string>('database.uri'),
      }),
    }),
    ObserveModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        appKey: config.get<string>('observe.appKey'),
        appSecret: config.get<string>('observe.appSecret'),
        serviceId: config.getOrThrow<string>('observe.serviceId'),
      }),
    }),
    // Runs @Cron jobs (e.g. RequestsModule's StaleRequestsJob).
    ScheduleModule.forRoot(),
    CommonModule,
    IdempotencyModule,
    HealthModule,
    UsersModule,
    AuthModule,
    ModelsModule,
    CitiesModule,
    SeedModule,
    TrucksModule,
    TripsModule,
    RatingsModule,
    StatsModule,
    LoadsModule,
    RequestsModule,
    AdminModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
