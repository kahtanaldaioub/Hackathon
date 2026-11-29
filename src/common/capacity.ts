import {
  CAPACITY_RESERVING_STATUSES,
  RequestStatus,
} from '../database/enums.js';

/**
 * Capacity rules from docs/API_CONTRACT.md, section 3.1. Pure functions with
 * no database access, so trips (segments in the response), matching and
 * accepting a request all use the exact same numbers.
 *
 * A trip with stops 0 → 1 → 2 → 3 has segments 0→1, 1→2, 2→3. A request from
 * stop `i` to stop `j` occupies segments i … j-1.
 */

export interface CapacityRequest {
  pickupOrder: number;
  dropoffOrder: number;
  weightKg: number;
  status: RequestStatus;
}

export interface SegmentLoad {
  fromOrder: number;
  toOrder: number;
  usedKg: number;
  remainingKg: number;
}

/**
 * Used and remaining kg on every segment of a trip. Only `accepted` and
 * `delivered` requests reserve capacity; `pending` ones do not.
 */
export function computeSegments(
  capacityKg: number,
  stopCount: number,
  requests: readonly CapacityRequest[],
): SegmentLoad[] {
  const segments: SegmentLoad[] = [];
  for (let from = 0; from < stopCount - 1; from++) {
    segments.push({
      fromOrder: from,
      toOrder: from + 1,
      usedKg: 0,
      remainingKg: capacityKg,
    });
  }

  for (const request of requests) {
    if (!CAPACITY_RESERVING_STATUSES.includes(request.status)) {
      continue;
    }
    for (let i = request.pickupOrder; i < request.dropoffOrder; i++) {
      const segment = segments[i];
      if (segment) {
        segment.usedKg += request.weightKg;
      }
    }
  }

  for (const segment of segments) {
    segment.remainingKg = capacityKg - segment.usedKg;
  }
  return segments;
}

/**
 * Remaining capacity for a pickup → dropoff pair: the smallest remaining kg
 * over the segments it occupies. Throws if the pair isn't a forward range on
 * this trip.
 */
export function remainingCapacityBetween(
  segments: readonly SegmentLoad[],
  pickupOrder: number,
  dropoffOrder: number,
): number {
  if (
    !Number.isInteger(pickupOrder) ||
    !Number.isInteger(dropoffOrder) ||
    pickupOrder < 0 ||
    dropoffOrder <= pickupOrder ||
    dropoffOrder > segments.length
  ) {
    throw new RangeError(
      `Invalid stop range ${pickupOrder} → ${dropoffOrder} for ${segments.length} segments`,
    );
  }

  let remaining = Infinity;
  for (let i = pickupOrder; i < dropoffOrder; i++) {
    remaining = Math.min(remaining, segments[i]!.remainingKg);
  }
  return remaining;
}
