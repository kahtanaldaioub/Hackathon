import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { Idempotent } from '../common/idempotency/idempotency.decorator.js';
import { CreateLoadDto } from './dto/create-load.dto.js';
import { ListLoadsQueryDto } from './dto/list-loads-query.dto.js';
import { LoadsService } from './loads.service.js';

@ApiTags('loads')
@ApiBearerAuth()
@Controller('loads')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SHIPPER)
export class LoadsController {
  constructor(private readonly loadsService: LoadsService) {}

  @Post()
  @Idempotent()
  create(
    @CurrentUser('sub') userId: string,
    @Body() createLoadDto: CreateLoadDto,
  ) {
    return this.loadsService.create(userId, createLoadDto);
  }

  @Get('mine')
  findMine(
    @CurrentUser('sub') userId: string,
    @Query() query: ListLoadsQueryDto,
  ) {
    return this.loadsService.findMine(userId, query.status);
  }

  @Get(':id/matches')
  findMatches(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.loadsService.findMatches(userId, id);
  }

  @Get(':id')
  findOne(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.loadsService.findOne(userId, id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.loadsService.cancelLoad(id, { id: user.sub, role: user.role });
  }
}
