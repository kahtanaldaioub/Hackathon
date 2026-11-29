/**
 * The MVP's single corridor, in travel order (contract section 5.2):
 * Latakia → Jableh → Baniyas → Tartus → Homs → Damascus.
 */
export const CORRIDOR_CITIES = [
  { name: 'اللاذقية', nameEn: 'Latakia', corridorOrder: 0 },
  { name: 'جبلة', nameEn: 'Jableh', corridorOrder: 1 },
  { name: 'بانياس', nameEn: 'Baniyas', corridorOrder: 2 },
  { name: 'طرطوس', nameEn: 'Tartus', corridorOrder: 3 },
  { name: 'حمص', nameEn: 'Homs', corridorOrder: 4 },
  { name: 'دمشق', nameEn: 'Damascus', corridorOrder: 5 },
] as const;

export type CorridorCityName = (typeof CORRIDOR_CITIES)[number]['nameEn'];
