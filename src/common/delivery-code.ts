import { randomInt } from 'node:crypto';

/** A random 6-digit delivery code, e.g. "048213" (contract section 3.4). */
export function generateDeliveryCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}
