/** The middle value (the mean of the two middle values for an even count). NaN for none. */
export function median(values: readonly number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export const mean = (values: readonly number[]): number =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;

export interface TimedSample {
  at: number;
  value: number;
}

/** Mean of the samples taken in [from, to). NaN when there are none. */
export function meanBetween(samples: readonly TimedSample[], from: number, to: number): number {
  return mean(samples.filter((s) => s.at >= from && s.at < to).map((s) => s.value));
}
