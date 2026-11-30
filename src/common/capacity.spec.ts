import { RequestStatus } from '../database/enums.js';
import { computeSegments, remainingCapacityBetween } from './capacity.js';

describe('computeSegments', () => {
  // Latakia(0) → Tartus(1) → Homs(2) → Damascus(3), 1500 kg truck
  const capacityKg = 1500;
  const stopCount = 4;

  it('gives full capacity on every segment when there are no requests', () => {
    expect(computeSegments(capacityKg, stopCount, [])).toEqual([
      { fromOrder: 0, toOrder: 1, usedKg: 0, remainingKg: 1500 },
      { fromOrder: 1, toOrder: 2, usedKg: 0, remainingKg: 1500 },
      { fromOrder: 2, toOrder: 3, usedKg: 0, remainingKg: 1500 },
    ]);
  });

  it('only occupies the segments between pickup and dropoff', () => {
    const segments = computeSegments(capacityKg, stopCount, [
      {
        pickupOrder: 1,
        dropoffOrder: 2,
        weightKg: 500,
        status: RequestStatus.ACCEPTED,
      },
    ]);

    expect(segments.map((s) => s.remainingKg)).toEqual([1500, 1000, 1500]);
  });

  it('adds overlapping requests and lets non-overlapping ones reuse space', () => {
    const segments = computeSegments(capacityKg, stopCount, [
      // Latakia → Homs
      {
        pickupOrder: 0,
        dropoffOrder: 2,
        weightKg: 1000,
        status: RequestStatus.ACCEPTED,
      },
      // Tartus → Damascus
      {
        pickupOrder: 1,
        dropoffOrder: 3,
        weightKg: 400,
        status: RequestStatus.DELIVERED,
      },
      // Homs → Damascus reuses the space freed at Homs
      {
        pickupOrder: 2,
        dropoffOrder: 3,
        weightKg: 1000,
        status: RequestStatus.ACCEPTED,
      },
    ]);

    expect(segments.map((s) => s.usedKg)).toEqual([1000, 1400, 1400]);
    expect(segments.map((s) => s.remainingKg)).toEqual([500, 100, 100]);
  });

  it('ignores pending, rejected and cancelled requests', () => {
    const segments = computeSegments(
      capacityKg,
      stopCount,
      [
        RequestStatus.PENDING,
        RequestStatus.REJECTED,
        RequestStatus.CANCELLED,
      ].map((status) => ({
        pickupOrder: 0,
        dropoffOrder: 3,
        weightKg: 700,
        status,
      })),
    );

    expect(segments.every((s) => s.remainingKg === 1500)).toBe(true);
  });

  it('frees the reserved kg on every segment once the request is cancelled', () => {
    const reservation = {
      pickupOrder: 0,
      dropoffOrder: 3,
      weightKg: 700,
    };
    const before = computeSegments(capacityKg, stopCount, [
      { ...reservation, status: RequestStatus.ACCEPTED },
    ]);
    const after = computeSegments(capacityKg, stopCount, [
      { ...reservation, status: RequestStatus.CANCELLED },
    ]);

    expect(before.every((s) => s.remainingKg === 800)).toBe(true);
    expect(after.every((s) => s.remainingKg === capacityKg)).toBe(true);
  });
});

describe('remainingCapacityBetween', () => {
  const segments = computeSegments(1500, 4, [
    {
      pickupOrder: 1,
      dropoffOrder: 2,
      weightKg: 1200,
      status: RequestStatus.ACCEPTED,
    },
  ]);

  it('returns the smallest remaining capacity over the occupied segments', () => {
    expect(remainingCapacityBetween(segments, 0, 3)).toBe(300);
    expect(remainingCapacityBetween(segments, 0, 1)).toBe(1500);
    expect(remainingCapacityBetween(segments, 2, 3)).toBe(1500);
  });

  it('rejects ranges that are empty, backwards or off the trip', () => {
    expect(() => remainingCapacityBetween(segments, 2, 2)).toThrow(RangeError);
    expect(() => remainingCapacityBetween(segments, 2, 1)).toThrow(RangeError);
    expect(() => remainingCapacityBetween(segments, 0, 4)).toThrow(RangeError);
    expect(() => remainingCapacityBetween(segments, -1, 1)).toThrow(RangeError);
  });
});
