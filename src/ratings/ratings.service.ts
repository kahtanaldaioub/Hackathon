import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { businessError, ErrorCode } from '../common/errors.js';
import { RequestStatus } from '../database/enums.js';
import { Rating } from '../database/schemas/rating.schema.js';
import { TransportRequest } from '../database/schemas/request.schema.js';
import { User } from '../users/schemas/user.schema.js';
import { CreateRatingDto } from './dto/create-rating.dto.js';

export interface RatingResponse {
  id: string;
  requestId: string;
  score: number;
  comment: string | null;
  createdAt: Date;
}

@Injectable()
export class RatingsService {
  constructor(
    @InjectModel(Rating.name) private readonly ratings: Model<Rating>,
    @InjectModel(TransportRequest.name)
    private readonly requests: Model<TransportRequest>,
    @InjectModel(User.name) private readonly users: Model<User>,
  ) {}

  /**
   * The shipper rates the driver and the driver rates the shipper, once each,
   * only after delivery. The rated person's average is then recomputed.
   */
  async rate(
    userId: string,
    requestId: string,
    dto: CreateRatingDto,
  ): Promise<RatingResponse> {
    if (!Types.ObjectId.isValid(requestId)) {
      throw businessError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVALID_ID,
        'Invalid request id',
      );
    }
    const request = await this.requests.findById(requestId).exec();
    if (!request) {
      throw businessError(
        HttpStatus.NOT_FOUND,
        ErrorCode.REQUEST_NOT_FOUND,
        'Request not found',
      );
    }

    const isShipper = request.shipperId.toString() === userId;
    const isDriver = request.driverId.toString() === userId;
    if (!isShipper && !isDriver) {
      throw businessError(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'You are not part of this request',
      );
    }
    if (request.status !== RequestStatus.DELIVERED) {
      throw businessError(
        HttpStatus.CONFLICT,
        ErrorCode.NOT_DELIVERED,
        'Only delivered requests can be rated',
      );
    }

    const fromUserId = new Types.ObjectId(userId);
    const toUserId = isShipper ? request.driverId : request.shipperId;

    let rating;
    try {
      rating = await this.ratings.create({
        requestId: request._id,
        fromUserId,
        toUserId,
        score: dto.score,
        comment: dto.comment || null,
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw alreadyRated();
      }
      throw error;
    }

    await this.refreshUserRating(toUserId);

    return {
      id: rating._id.toString(),
      requestId: request._id.toString(),
      score: rating.score,
      comment: rating.comment,
      createdAt: rating.get('createdAt') as Date,
    };
  }

  /** Recomputes from all ratings, so concurrent ratings can't drift the average. */
  private async refreshUserRating(userId: Types.ObjectId): Promise<void> {
    const [summary] = await this.ratings
      .aggregate<{ avg: number; count: number }>([
        { $match: { toUserId: userId } },
        { $group: { _id: null, avg: { $avg: '$score' }, count: { $sum: 1 } } },
      ])
      .exec();
    await this.users
      .updateOne(
        { _id: userId },
        {
          $set: {
            ratingAvg: summary ? Math.round(summary.avg * 10) / 10 : null,
            ratingCount: summary?.count ?? 0,
          },
        },
      )
      .exec();
  }
}

function alreadyRated() {
  return businessError(
    HttpStatus.CONFLICT,
    ErrorCode.ALREADY_RATED,
    'You already rated this request',
  );
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  );
}
