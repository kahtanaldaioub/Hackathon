import { TripStatus } from '../database/enums.js';
import { isPendingRequestStale } from './stale-requests.js';

const now = new Date('2026-12-01T06:00:00.000Z');
const minutes = (n: number) => new Date(now.getTime() + n * 60_000);

describe('isPendingRequestStale', () => {
  it('keeps requests on a scheduled trip that has not left yet', () => {
    expect(
      isPendingRequestStale(
        { status: TripStatus.SCHEDULED, departureTime: minutes(30) },
        now,
      ),
    ).toBe(false);
  });

  it('closes requests once the departure time is reached', () => {
    expect(
      isPendingRequestStale(
        { status: TripStatus.SCHEDULED, departureTime: now },
        now,
      ),
    ).toBe(true);
    expect(
      isPendingRequestStale(
        { status: TripStatus.SCHEDULED, departureTime: minutes(-1) },
        now,
      ),
    ).toBe(true);
  });

  it.each([TripStatus.IN_PROGRESS, TripStatus.COMPLETED, TripStatus.CANCELLED])(
    'closes requests on a %s trip, even before its departure time',
    (status) => {
      expect(
        isPendingRequestStale({ status, departureTime: minutes(60) }, now),
      ).toBe(true);
    },
  );

  it('closes requests whose trip no longer exists', () => {
    expect(isPendingRequestStale(undefined, now)).toBe(true);
    expect(isPendingRequestStale(null, now)).toBe(true);
  });
});
