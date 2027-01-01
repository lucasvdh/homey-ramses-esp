/**
 * The fan modes this app speaks of, independent of brand. How a brand numbers
 * them on the bus is up to its `FanScheme`.
 */
export const FanMode = Object.freeze({
  OFF: 'off',
  AWAY: 'away',
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  AUTO: 'auto',
  HOLIDAY: 'holiday',
  PARTY: 'party',
});

/** @returns {string[]} the modes brands share, in the order of a remote */
export function fanModes() {
  return [FanMode.LOW, FanMode.MEDIUM, FanMode.HIGH, FanMode.AUTO, FanMode.AWAY, FanMode.OFF];
}
