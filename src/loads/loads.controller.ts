import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { CreateLoadDto } from './dto/create-load.dto.js';
import { ListLoadsQueryDto } from './dto/list-loads-query.dto.js';
import { LoadsService } from './loads.service.js';

interface AuthenticatedRequest extends Request {
  user: AccessTokenPayload;
}

@Controller('loads')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SHIPPER)
export class LoadsController {
  constructor(private readonly loadsService: LoadsService) {}

  @Post()
  create(
    @Req() request: AuthenticatedRequest,
    @Body() createLoadDto: CreateLoadDto,
  ) {
    return this.loadsService.create(request.user.sub, createLoadDto);
  }

  @Get('mine')
  findMine(
    @Req() request: AuthenticatedRequest,
    @Query() query: ListLoadsQueryDto,
  ) {
    return this.loadsService.findMine(request.user.sub, query.status);
  }

  @Get(':id/matches')
  findMatches(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.loadsService.findMatches(request.user.sub, id);
  }

  @Get(':id')
  findOne(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.loadsService.findOne(request.user.sub, id);
  }
}
