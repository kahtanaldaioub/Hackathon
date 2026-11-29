import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { CreateRatingDto } from './dto/create-rating.dto.js';
import { RatingsService } from './ratings.service.js';

/** Contract 5.7. Lives under /requests but in its own module, so it never touches Qahtan's files. */
@ApiTags('ratings')
@ApiBearerAuth()
@Controller('requests')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RatingsController {
  constructor(private readonly ratingsService: RatingsService) {}

  @Post(':id/rating')
  @Roles(UserRole.SHIPPER, UserRole.DRIVER)
  rate(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
    @Body() dto: CreateRatingDto,
  ) {
    return this.ratingsService.rate(userId, id, dto);
  }
}
