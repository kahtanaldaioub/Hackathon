import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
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
@ApiTags('trips')
@ApiBearerAuth()
@Controller('trips')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TripsController {
  constructor(private readonly tripsService: TripsService) {}

  @Post()
  @Roles(UserRole.DRIVER)
  create(@CurrentUser('sub') userId: string, @Body() dto: CreateTripDto) {
    return this.tripsService.create(userId, dto);
  }

  @Get('mine')
  @Roles(UserRole.DRIVER)
  findMine(
    @CurrentUser('sub') userId: string,
    @Query() query: ListTripsQueryDto,
  ) {
    return this.tripsService.findMine(userId, query.status);
  }

  @Get(':id')
  @Roles(UserRole.DRIVER, UserRole.SHIPPER)
  findOne(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.tripsService.findOne(user.sub, user.role, id);
  }

  @Patch(':id/status')
  @Roles(UserRole.DRIVER)
  updateStatus(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateTripStatusDto,
  ) {
    return this.tripsService.updateStatus(userId, id, dto.status);
  }
}
