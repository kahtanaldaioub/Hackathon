import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { CreateTripDto } from './dto/create-trip.dto.js';
import {
  ListTripsQueryDto,
  UpdateTripStatusDto,
} from './dto/trip-status.dto.js';
import { TripsService } from './trips.service.js';

/** Contract 5.4. */
@Controller('trips')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TripsController {
  constructor(private readonly tripsService: TripsService) {}

  @Post()
  @Roles(UserRole.DRIVER)
  create(@Req() request: AuthenticatedRequest, @Body() dto: CreateTripDto) {
    return this.tripsService.create(request.user.sub, dto);
  }

  @Get('mine')
  @Roles(UserRole.DRIVER)
  findMine(
    @Req() request: AuthenticatedRequest,
    @Query() query: ListTripsQueryDto,
  ) {
    return this.tripsService.findMine(request.user.sub, query.status);
  }

  @Get(':id')
  @Roles(UserRole.DRIVER, UserRole.SHIPPER)
  findOne(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.tripsService.findOne(request.user.sub, request.user.role, id);
  }

  @Patch(':id/status')
  @Roles(UserRole.DRIVER)
  updateStatus(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateTripStatusDto,
  ) {
    return this.tripsService.updateStatus(request.user.sub, id, dto.status);
  }
}
