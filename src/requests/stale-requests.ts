import { TripStatus } from '../database/enums.js';

/** The trip fields that decide whether its pending requests are stale. */
export interface TripForStaleCheck {
  status: TripStatus;
  departureTime: Date;
}

/**
 * A pending request is stale once the driver can no longer answer it in a
 * useful way: the trip is no longer `scheduled` (started, completed or
 * cancelled) or its departure time has passed. Only `scheduled` trips take
 * new requests (contract section 2), so leaving it pending would only keep
 * the shipper's load locked.
 *
 * A missing trip (deleted) also counts as stale.
 */
export function isPendingRequestStale(
  trip: TripForStaleCheck | null | undefined,
  now: Date,
): boolean {
  if (!trip) {
    return true;
  }
  return (
    trip.status !== TripStatus.SCHEDULED ||
    trip.departureTime.getTime() <= now.getTime()
  );
}
