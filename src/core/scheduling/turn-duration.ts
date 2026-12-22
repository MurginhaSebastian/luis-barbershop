/** Minimum operational time reserved for one person. */
export const MIN_TURN_DURATION_MINUTES = 45;

export function turnDurationMinutes(duration?: number | null): number {
  return Math.max(MIN_TURN_DURATION_MINUTES, duration ?? MIN_TURN_DURATION_MINUTES);
}
