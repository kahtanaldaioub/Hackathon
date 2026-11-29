/** Shared enums from docs/API_CONTRACT.md, section 2. */

export enum TruckType {
  OPEN = 'open',
  COVERED = 'covered',
  REFRIGERATED = 'refrigerated',
}

export enum TripStatus {
  SCHEDULED = 'scheduled',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

export enum LoadStatus {
  OPEN = 'open',
  MATCHED = 'matched',
  DELIVERED = 'delivered',
  CANCELLED = 'cancelled',
}

export enum RequestStatus {
  PENDING = 'pending',
  ACCEPTED = 'accepted',
  REJECTED = 'rejected',
  DELIVERED = 'delivered',
  CANCELLED = 'cancelled',
}

/** Requests that reserve truck capacity (contract section 3.1). */
export const CAPACITY_RESERVING_STATUSES: readonly RequestStatus[] = [
  RequestStatus.ACCEPTED,
  RequestStatus.DELIVERED,
];

/** A load can have at most one request in these statuses at a time. */
export const ACTIVE_REQUEST_STATUSES: readonly RequestStatus[] = [
  RequestStatus.PENDING,
  RequestStatus.ACCEPTED,
];
