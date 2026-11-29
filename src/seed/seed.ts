import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { DemoSeeder } from './demo.seeder.js';

/** Entry point for `npm run seed`. See DemoSeeder for what it does. */
const app = await NestFactory.createApplicationContext(AppModule);
try {
  await app.get(DemoSeeder).run();
} finally {
  await app.close();
}
