import { Module } from '@nestjs/common';
import { RequestsController } from './requests.controller.js';
import { RequestsService } from './requests.service.js';
import { StaleRequestsJob } from './stale-requests.job.js';

@Module({
  controllers: [RequestsController],
  providers: [RequestsService, StaleRequestsJob],
})
export class RequestsModule {}
