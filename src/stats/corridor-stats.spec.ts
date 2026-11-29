import { RequestStatus } from '../database/enums.js';
import { computeCorridorStats } from './corridor-stats.js';

describe('computeCorridorStats', () => {
  it('computes cost per kg, savings, occupancy and loaded return trips', () => {
    const stats = computeCorridorStats({
      baselineCostPerKg: 250,
      delivered: [
        { tripId: 'out', weightKg: 600, totalPrice: 84_000 }, // 140/kg
        { tripId: 'back', weightKg: 400, totalPrice: 44_000 }, // 110/kg
      ],
      occupancyTrips: [
        {
          // 3 stops, 1000 kg: segment 0→1 full, segment 1→2 empty → 50%
          capacityKg: 1000,
          stopCount: 3,
          requests: [
            {
              pickupOrder: 0,
              dropoffOrder: 1,
              weightKg: 1000,
              status: RequestStatus.DELIVERED,
            },
            // pending requests reserve nothing
            {
              pickupOrder: 1,
              dropoffOrder: 2,
              weightKg: 1000,
              status: RequestStatus.PENDING,
            },
          ],
        },
        {
          // 2 stops, 1000 kg, half full → 50%
          capacityKg: 1000,
          stopCount: 2,
          requests: [
            {
              pickupOrder: 0,
              dropoffOrder: 1,
              weightKg: 500,
              status: RequestStatus.ACCEPTED,
            },
          ],
        },
      ],
      returnTripIds: new Set(['back', 'unused-return']),
    });

    expect(stats).toEqual({
      baselineCostPerKg: 250,
      platformAvgCostPerKg: 128, // 128,000 / 1,000 kg
      savingsPercent: 49, // (250 - 128) / 250
      avgOccupancyPercent: 50, // (100% + 0% + 50%) / 3 segments
      deliveredRequests: 2,
      deliveredKg: 1000,
      returnTripsWithLoad: 1,
    });
  });

  it('returns nulls instead of made-up numbers when nothing has happened yet', () => {
    expect(
      computeCorridorStats({
        baselineCostPerKg: 250,
        delivered: [],
        occupancyTrips: [],
        returnTripIds: new Set(),
      }),
    ).toEqual({
      baselineCostPerKg: 250,
      platformAvgCostPerKg: null,
      savingsPercent: null,
      avgOccupancyPercent: null,
      deliveredRequests: 0,
      deliveredKg: 0,
      returnTripsWithLoad: 0,
    });
  });
});
