import { Module } from '@nestjs/common';
import { RequestsController } from './requests.controller.js';
import { RequestsService } from './requests.service.js';
import { StaleRequestsJob } from './stale-requests.job.js';

@Module({
  controllers: [RequestsController],
  providers: [RequestsService, StaleRequestsJob],
  // AdminModule reuses cancelRequest (and the other actions) without copying logic.
  exports: [RequestsService],
})
export class RequestsModule {}
