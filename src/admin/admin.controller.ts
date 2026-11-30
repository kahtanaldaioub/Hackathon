import {
  Body,
  Controller,
  Delete,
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
import { ReasonDto } from '../common/dto/reason.dto.js';
import { AdminService } from './admin.service.js';
import {
  AdminSetActiveDto,
  AdminTripStatusDto,
} from './dto/admin-body.dto.js';
import {
  AdminAuditLogQueryDto,
  AdminLoadsQueryDto,
  AdminRatingsQueryDto,
  AdminRequestsQueryDto,
  AdminTripsQueryDto,
  AdminUsersQueryDto,
} from './dto/admin-query.dto.js';

/** Contract 5.11: the admin dashboard API. Shippers and drivers get 403. */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('overview')
  overview() {
    return this.adminService.overview();
  }

  @Get('users')
  listUsers(@Query() query: AdminUsersQueryDto) {
    return this.adminService.listUsers(query);
  }

  @Get('users/:id')
  getUser(@Param('id') id: string) {
    return this.adminService.getUser(id);
  }

  @Patch('users/:id/active')
  setUserActive(
    @CurrentUser() admin: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: AdminSetActiveDto,
  ) {
    return this.adminService.setUserActive(
      { id: admin.sub, email: admin.email },
      id,
      dto,
    );
  }

  @Get('trips')
  listTrips(@Query() query: AdminTripsQueryDto) {
    return this.adminService.listTrips(query);
  }

  @Get('trips/:id')
  getTrip(@Param('id') id: string) {
    return this.adminService.getTrip(id);
  }

  @Patch('trips/:id/status')
  updateTripStatus(
    @CurrentUser() admin: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: AdminTripStatusDto,
  ) {
    return this.adminService.updateTripStatus(
      { id: admin.sub, email: admin.email },
      id,
      dto,
    );
  }

  @Get('loads')
  listLoads(@Query() query: AdminLoadsQueryDto) {
    return this.adminService.listLoads(query);
  }

  @Get('loads/:id')
  getLoad(@Param('id') id: string) {
    return this.adminService.getLoad(id);
  }

  @Post('loads/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelLoad(
    @CurrentUser() admin: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.adminService.cancelLoad(
      { id: admin.sub, email: admin.email },
      id,
      dto.reason,
    );
  }

  @Get('requests')
  listRequests(@Query() query: AdminRequestsQueryDto) {
    return this.adminService.listRequests(query);
  }

  @Get('requests/:id')
  getRequest(@Param('id') id: string) {
    return this.adminService.getRequest(id);
  }

  @Post('requests/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelRequest(
    @CurrentUser() admin: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.adminService.cancelRequest(
      { id: admin.sub, email: admin.email },
      id,
      dto.reason,
    );
  }

  @Post('requests/:id/reset-delivery-attempts')
  @HttpCode(HttpStatus.OK)
  resetDeliveryAttempts(
    @CurrentUser() admin: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.adminService.resetDeliveryAttempts(
      { id: admin.sub, email: admin.email },
      id,
      dto.reason,
    );
  }

  @Get('ratings')
  listRatings(@Query() query: AdminRatingsQueryDto) {
    return this.adminService.listRatings(query);
  }

  @Delete('ratings/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteRating(
    @CurrentUser() admin: AccessTokenPayload,
    @Param('id') id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.adminService.deleteRating(
      { id: admin.sub, email: admin.email },
      id,
      dto.reason,
    );
  }

  @Get('audit-log')
  listAuditLog(@Query() query: AdminAuditLogQueryDto) {
    return this.adminService.listAuditLog(query);
  }
}
