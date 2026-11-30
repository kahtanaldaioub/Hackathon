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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AccessTokenPayload } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { Idempotent } from '../common/idempotency/idempotency.decorator.js';
import {
  CreateRequestDto,
  ListIncomingRequestsQueryDto,
  ListMyRequestsQueryDto,
} from './dto/create-request.dto.js';
import { DeliverRequestDto } from './dto/deliver-request.dto.js';
import { UpdateRequestDto } from './dto/update-request.dto.js';
import { RequestsService } from './requests.service.js';

@ApiTags('requests')
@ApiBearerAuth()
@Controller('requests')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RequestsController {
  constructor(private readonly requestsService: RequestsService) {}

  @Post()
  @Roles(UserRole.SHIPPER)
  @Idempotent()
  create(
    @CurrentUser('sub') userId: string,
    @Body() createRequestDto: CreateRequestDto,
  ) {
    return this.requestsService.create(userId, createRequestDto);
  }

  // `mine` and `incoming` must stay above `:id`, or Express reads them as ids.
  @Get('mine')
  @Roles(UserRole.SHIPPER)
  findMine(
    @CurrentUser('sub') userId: string,
    @Query() query: ListMyRequestsQueryDto,
  ) {
    return this.requestsService.findMine(userId, query.status);
  }

  @Get('incoming')
  @Roles(UserRole.DRIVER)
  findIncoming(
    @CurrentUser('sub') userId: string,
    @Query() query: ListIncomingRequestsQueryDto,
  ) {
    return this.requestsService.findIncoming(
      userId,
      query.status,
      query.tripId,
    );
  }

  @Get(':id')
  @Roles(UserRole.SHIPPER, UserRole.DRIVER)
  findOne(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.requestsService.findOne(user.sub, user.role, id);
  }

  @Patch(':id')
  @Roles(UserRole.DRIVER)
  update(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
    @Body() updateRequestDto: UpdateRequestDto,
  ) {
    return this.requestsService.update(userId, id, updateRequestDto.status);
  }

  @Post(':id/cancel')
  @Roles(UserRole.SHIPPER, UserRole.DRIVER)
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.requestsService.cancelRequest(
      {
        role:
          user.role === UserRole.DRIVER
            ? ('driver' as const)
            : ('shipper' as const),
        userId: user.sub,
      },
      id,
    );
  }

  @Post(':id/deliver')
  @Roles(UserRole.DRIVER)
  @HttpCode(HttpStatus.OK)
  deliver(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
    @Body() deliverRequestDto: DeliverRequestDto,
  ) {
    return this.requestsService.deliver(
      userId,
      id,
      deliverRequestDto.deliveryCode,
    );
  }
}
