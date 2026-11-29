import { Body, Controller, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { CreateRatingDto } from './dto/create-rating.dto.js';
import { RatingsService } from './ratings.service.js';

/** Contract 5.7. Lives under /requests but in its own module, so it never touches Qahtan's files. */
@Controller('requests')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RatingsController {
  constructor(private readonly ratingsService: RatingsService) {}

  @Post(':id/rating')
  @Roles(UserRole.SHIPPER, UserRole.DRIVER)
  rate(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: CreateRatingDto,
  ) {
    return this.ratingsService.rate(request.user.sub, id, dto);
  }
}
