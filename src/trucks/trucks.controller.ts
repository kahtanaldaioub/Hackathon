import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { CreateTruckDto } from './dto/create-truck.dto.js';
import { TrucksService } from './trucks.service.js';

/** Contract 5.3. */
@Controller('trucks')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.DRIVER)
export class TrucksController {
  constructor(private readonly trucksService: TrucksService) {}

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() dto: CreateTruckDto) {
    return this.trucksService.create(request.user.sub, dto);
  }

  @Get('mine')
  findMine(@Req() request: AuthenticatedRequest) {
    return this.trucksService.findMine(request.user.sub);
  }
}
