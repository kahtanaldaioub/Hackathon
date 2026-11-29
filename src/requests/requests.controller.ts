import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
import {
  CreateRequestDto,
  ListIncomingRequestsQueryDto,
  ListMyRequestsQueryDto,
} from './dto/create-request.dto.js';
import { DeliverRequestDto } from './dto/deliver-request.dto.js';
import { UpdateRequestDto } from './dto/update-request.dto.js';
import { RequestsService } from './requests.service.js';

interface AuthenticatedRequest extends Request {
  user: AccessTokenPayload;
}

@Controller('requests')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RequestsController {
  constructor(private readonly requestsService: RequestsService) {}

  @Post()
  @Roles(UserRole.SHIPPER)
  create(
    @Req() request: AuthenticatedRequest,
    @Body() createRequestDto: CreateRequestDto,
  ) {
    return this.requestsService.create(request.user.sub, createRequestDto);
  }

  // `mine` and `incoming` must stay above `:id`, or Express reads them as ids.
  @Get('mine')
  @Roles(UserRole.SHIPPER)
  findMine(
    @Req() request: AuthenticatedRequest,
    @Query() query: ListMyRequestsQueryDto,
  ) {
    return this.requestsService.findMine(request.user.sub, query.status);
  }

  @Get('incoming')
  @Roles(UserRole.DRIVER)
  findIncoming(
    @Req() request: AuthenticatedRequest,
    @Query() query: ListIncomingRequestsQueryDto,
  ) {
    return this.requestsService.findIncoming(
      request.user.sub,
      query.status,
      query.tripId,
    );
  }

  @Get(':id')
  @Roles(UserRole.SHIPPER, UserRole.DRIVER)
  findOne(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.requestsService.findOne(
      request.user.sub,
      request.user.role,
      id,
    );
  }

  @Patch(':id')
  @Roles(UserRole.DRIVER)
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() updateRequestDto: UpdateRequestDto,
  ) {
    return this.requestsService.update(
      request.user.sub,
      id,
      updateRequestDto.status,
    );
  }

  @Post(':id/cancel')
  @Roles(UserRole.SHIPPER)
  @HttpCode(HttpStatus.OK)
  cancel(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.requestsService.cancel(request.user.sub, id);
  }

  @Post(':id/deliver')
  @Roles(UserRole.DRIVER)
  @HttpCode(HttpStatus.OK)
  deliver(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() deliverRequestDto: DeliverRequestDto,
  ) {
    return this.requestsService.deliver(
      request.user.sub,
      id,
      deliverRequestDto.deliveryCode,
    );
  }
}
