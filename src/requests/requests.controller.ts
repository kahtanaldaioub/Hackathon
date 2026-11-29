import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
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
