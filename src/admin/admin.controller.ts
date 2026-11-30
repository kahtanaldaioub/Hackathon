import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { AdminService } from './admin.service.js';
import {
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

  @Get('trips')
  listTrips(@Query() query: AdminTripsQueryDto) {
    return this.adminService.listTrips(query);
  }

  @Get('trips/:id')
  getTrip(@Param('id') id: string) {
    return this.adminService.getTrip(id);
  }

  @Get('loads')
  listLoads(@Query() query: AdminLoadsQueryDto) {
    return this.adminService.listLoads(query);
  }

  @Get('loads/:id')
  getLoad(@Param('id') id: string) {
    return this.adminService.getLoad(id);
  }

  @Get('requests')
  listRequests(@Query() query: AdminRequestsQueryDto) {
    return this.adminService.listRequests(query);
  }

  @Get('requests/:id')
  getRequest(@Param('id') id: string) {
    return this.adminService.getRequest(id);
  }

  @Get('ratings')
  listRatings(@Query() query: AdminRatingsQueryDto) {
    return this.adminService.listRatings(query);
  }
}
