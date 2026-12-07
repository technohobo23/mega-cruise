export interface FoodServiceSection {
  format: 'kiosk' | 'counter' | 'kitchen';
  role: 'main' | 'prep' | 'pickup' | 'wash';
  index: number;
  count: number;
}

/** One growing service line per venue; its remaining floor becomes dining space. */
export function foodServiceSize(area: number): number {
  if (area <= 3) return 1;
  if (area <= 8) return 2;
  return Math.min(6, Math.max(3, Math.ceil(Math.sqrt(area))));
}
