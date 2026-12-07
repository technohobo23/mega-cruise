/** Dock time is deliberately slower than the short, compressed starter voyages. */
export const DOCK_DAY_SECONDS = 240;
export const DEPARTURE_HOUR = 8;
export const ARRIVAL_HOUR = 18;

export function wrapHour(hour: number): number {
  return ((hour % 24) + 24) % 24;
}

/** Finite voyages include only the nights between their advertised days. */
export function voyageHour(days: number | null, progress: number): number {
  return DEPARTURE_HOUR + (days === null ? 24 * Math.max(0, progress)
    : ((days - 1) * 24 + ARRIVAL_HOUR - DEPARTURE_HOUR) * Math.max(0, Math.min(1, progress)));
}

export interface DayNightState {
  hour: number;
  daylight: number;
  twilight: number;
  night: number;
  sunDirection: [number, number, number];
}

const smoothstep = (low: number, high: number, value: number): number => {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
};

export function sampleDayNight(timeOfDay: number): DayNightState {
  const hour = wrapHour(timeOfDay);
  const angle = (hour - 6) / 24 * Math.PI * 2;
  const elevation = Math.sin(angle);
  const daylight = smoothstep(-0.16, 0.3, elevation);
  const twilight = (1 - smoothstep(0, 0.42, Math.abs(elevation))) * smoothstep(-0.22, 0, elevation);
  return { hour, daylight, twilight, night: 1 - smoothstep(-0.2, 0.02, elevation),
    sunDirection: [Math.cos(angle) * 0.8, elevation, Math.cos(angle) * 0.6] };
}
