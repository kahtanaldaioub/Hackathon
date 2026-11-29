import { TripStatus } from '../database/enums.js';
import {
  canTransition,
  returnTripProblem,
  stopsProblem,
} from './trip-rules.js';

const now = new Date('2026-12-01T00:00:00.000Z');
const at = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

describe('canTransition', () => {
  it('allows only the moves in the contract', () => {
    expect(canTransition(TripStatus.SCHEDULED, TripStatus.IN_PROGRESS)).toBe(
      true,
    );
    expect(canTransition(TripStatus.SCHEDULED, TripStatus.CANCELLED)).toBe(
      true,
    );
    expect(canTransition(TripStatus.IN_PROGRESS, TripStatus.COMPLETED)).toBe(
      true,
    );

    expect(canTransition(TripStatus.SCHEDULED, TripStatus.COMPLETED)).toBe(
      false,
    );
    expect(canTransition(TripStatus.IN_PROGRESS, TripStatus.CANCELLED)).toBe(
      false,
    );
    expect(canTransition(TripStatus.COMPLETED, TripStatus.SCHEDULED)).toBe(
      false,
    );
    expect(canTransition(TripStatus.CANCELLED, TripStatus.SCHEDULED)).toBe(
      false,
    );
  });
});

describe('stopsProblem', () => {
  it('accepts distinct cities with increasing future times', () => {
    expect(
      stopsProblem(
        [
          { cityId: 'latakia', expectedTime: at(1) },
          { cityId: 'tartus', expectedTime: at(2) },
          { cityId: 'homs', expectedTime: at(3) },
        ],
        now,
      ),
    ).toBeNull();
  });

  it('rejects a city that appears twice', () => {
    expect(
      stopsProblem(
        [
          { cityId: 'homs', expectedTime: at(1) },
          { cityId: 'tartus', expectedTime: at(2) },
          { cityId: 'homs', expectedTime: at(3) },
        ],
        now,
      ),
    ).toMatch(/only once/);
  });

  it('rejects times that do not increase', () => {
    expect(
      stopsProblem(
        [
          { cityId: 'latakia', expectedTime: at(2) },
          { cityId: 'tartus', expectedTime: at(2) },
        ],
        now,
      ),
    ).toMatch(/later than the stop before/);
  });

  it('rejects a first stop in the past', () => {
    expect(
      stopsProblem(
        [
          { cityId: 'latakia', expectedTime: at(-1) },
          { cityId: 'tartus', expectedTime: at(1) },
        ],
        now,
      ),
    ).toMatch(/future/);
  });
});

describe('returnTripProblem', () => {
  const original = {
    driverId: 'driver-1',
    status: TripStatus.SCHEDULED,
    destinationCityId: 'damascus',
    arrivalTime: at(5),
  };

  it('accepts a trip by the same driver leaving the destination after arrival', () => {
    expect(
      returnTripProblem(original, 'driver-1', {
        cityId: 'damascus',
        expectedTime: at(6),
      }),
    ).toBeNull();
  });

  it('rejects another driver, a cancelled original, a wrong start city or an early departure', () => {
    expect(
      returnTripProblem(original, 'driver-2', {
        cityId: 'damascus',
        expectedTime: at(6),
      }),
    ).toMatch(/another driver/);
    expect(
      returnTripProblem(
        { ...original, status: TripStatus.CANCELLED },
        'driver-1',
        {
          cityId: 'damascus',
          expectedTime: at(6),
        },
      ),
    ).toMatch(/cancelled/);
    expect(
      returnTripProblem(original, 'driver-1', {
        cityId: 'homs',
        expectedTime: at(6),
      }),
    ).toMatch(/start where/);
    expect(
      returnTripProblem(original, 'driver-1', {
        cityId: 'damascus',
        expectedTime: at(4),
      }),
    ).toMatch(/after the original trip arrives/);
  });
});
