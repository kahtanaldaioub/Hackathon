import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { CreateTruckDto } from './dto/create-truck.dto.js';
import { TrucksService } from './trucks.service.js';

/** Contract 5.3. */
@ApiTags('trucks')
@ApiBearerAuth()
@Controller('trucks')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.DRIVER)
export class TrucksController {
  constructor(private readonly trucksService: TrucksService) {}

  @Post()
  create(@CurrentUser('sub') userId: string, @Body() dto: CreateTruckDto) {
    return this.trucksService.create(userId, dto);
  }

  @Get('mine')
  findMine(@CurrentUser('sub') userId: string) {
    return this.trucksService.findMine(userId);
  }
}
