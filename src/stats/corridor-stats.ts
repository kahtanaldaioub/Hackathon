import { computeSegments, type CapacityRequest } from '../common/capacity.js';

/** GET /stats/corridor (contract 5.8). */
export interface CorridorStats {
  baselineCostPerKg: number;
  /** null until something has been delivered */
  platformAvgCostPerKg: number | null;
  savingsPercent: number | null;
  /** null until a trip has started */
  avgOccupancyPercent: number | null;
  deliveredRequests: number;
  deliveredKg: number;
  returnTripsWithLoad: number;
}

export interface DeliveredRequestInput {
  tripId: string;
  weightKg: number;
  totalPrice: number;
}

export interface OccupancyTripInput {
  capacityKg: number;
  stopCount: number;
  requests: CapacityRequest[];
}

/**
 * The pitch numbers, as a pure function:
 * - platform cost per kg = sum of prices paid ÷ sum of kg delivered;
 * - savings = how much lower that is than the field baseline;
 * - occupancy = average of usedKg ÷ capacityKg over every segment of every
 *   started or finished trip, each segment counting the same.
 */
export function computeCorridorStats(input: {
  baselineCostPerKg: number;
  delivered: readonly DeliveredRequestInput[];
  occupancyTrips: readonly OccupancyTripInput[];
  returnTripIds: ReadonlySet<string>;
}): CorridorStats {
  const deliveredKg = input.delivered.reduce((sum, r) => sum + r.weightKg, 0);
  const paid = input.delivered.reduce((sum, r) => sum + r.totalPrice, 0);
  const platformAvgCostPerKg =
    deliveredKg > 0 ? Math.round(paid / deliveredKg) : null;
  const savingsPercent =
    platformAvgCostPerKg !== null && input.baselineCostPerKg > 0
      ? Math.round(
          ((input.baselineCostPerKg - platformAvgCostPerKg) /
            input.baselineCostPerKg) *
            100,
        )
      : null;

  const ratios: number[] = [];
  for (const trip of input.occupancyTrips) {
    for (const segment of computeSegments(
      trip.capacityKg,
      trip.stopCount,
      trip.requests,
    )) {
      ratios.push(Math.min(1, segment.usedKg / trip.capacityKg));
    }
  }
  const avgOccupancyPercent =
    ratios.length > 0
      ? Math.round(
          (ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length) * 100,
        )
      : null;

  const loadedReturnTrips = new Set(
    input.delivered
      .map((r) => r.tripId)
      .filter((tripId) => input.returnTripIds.has(tripId)),
  );

  return {
    baselineCostPerKg: input.baselineCostPerKg,
    platformAvgCostPerKg,
    savingsPercent,
    avgOccupancyPercent,
    deliveredRequests: input.delivered.length,
    deliveredKg,
    returnTripsWithLoad: loadedReturnTrips.size,
  };
}
