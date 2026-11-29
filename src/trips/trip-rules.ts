import { TripStatus } from '../database/enums.js';

/**
 * Trip rules from docs/API_CONTRACT.md section 5.4, as pure functions so they
 * are tested without a database.
 */

/** Allowed status moves. Everything else is INVALID_STATUS_TRANSITION. */
const TRANSITIONS: Readonly<Record<TripStatus, readonly TripStatus[]>> = {
  [TripStatus.SCHEDULED]: [TripStatus.IN_PROGRESS, TripStatus.CANCELLED],
  [TripStatus.IN_PROGRESS]: [TripStatus.COMPLETED],
  [TripStatus.COMPLETED]: [],
  [TripStatus.CANCELLED]: [],
};

export function canTransition(from: TripStatus, to: TripStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export interface StopInput {
  cityId: string;
  expectedTime: Date;
}

/**
 * Why a list of stops is invalid, or null when it is fine: no city twice,
 * every time later than the one before, and the first one in the future.
 */
export function stopsProblem(
  stops: readonly StopInput[],
  now: Date,
): string | null {
  const cities = new Set(stops.map((stop) => stop.cityId));
  if (cities.size !== stops.length) {
    return 'A city can appear only once in a trip';
  }
  for (let i = 1; i < stops.length; i++) {
    if (stops[i]!.expectedTime <= stops[i - 1]!.expectedTime) {
      return 'Each stop must be later than the stop before it';
    }
  }
  if (stops[0]!.expectedTime <= now) {
    return 'The first stop must be in the future';
  }
  return null;
}

export interface OriginalTrip {
  driverId: string;
  status: TripStatus;
  destinationCityId: string;
  /** Expected time at the last stop. */
  arrivalTime: Date;
}

/**
 * Why a trip can't be the return of `original`, or null when it can: same
 * driver, the original isn't cancelled, it starts where the original ends, and
 * it leaves after the original arrives.
 */
export function returnTripProblem(
  original: OriginalTrip,
  driverId: string,
  firstStop: StopInput,
): string | null {
  if (original.driverId !== driverId) {
    return 'The original trip belongs to another driver';
  }
  if (original.status === TripStatus.CANCELLED) {
    return 'The original trip was cancelled';
  }
  if (original.destinationCityId !== firstStop.cityId) {
    return 'A return trip must start where the original trip ends';
  }
  if (firstStop.expectedTime < original.arrivalTime) {
    return 'A return trip must leave after the original trip arrives';
  }
  return null;
}
