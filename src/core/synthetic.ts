import type { MarketSnapshot, OptionPoint } from "./types";

const DEFAULT_EXPIRATIONS = [7, 14, 30, 60, 90];

export interface SyntheticOptionsConfig {
  underlying?: number;
  expirations?: number[];
  priceSteps?: number;
  drift?: number;
  id?: string;
}

export function generateSyntheticSnapshot(config: SyntheticOptionsConfig = {}): MarketSnapshot {
  const underlying = config.underlying ?? 4200;
  const expirations = config.expirations ?? DEFAULT_EXPIRATIONS;
  const priceSteps = config.priceSteps ?? 35;
  const drift = config.drift ?? 0;
  const minPrice = underlying * 0.82;
  const maxPrice = underlying * 1.18;
  const priceStep = (maxPrice - minPrice) / (priceSteps - 1);
  const prices = Array.from({ length: priceSteps }, (_, index) => round(minPrice + index * priceStep, 2));

  const points: OptionPoint[] = [];

  expirations.forEach((expirationDays, timeIndex) => {
    const tau = Math.max(expirationDays / 365, 0.01);
    const equilibriumShift = drift + Math.sin(timeIndex * 0.8 + drift / 40) * underlying * 0.018;
    const gravityRidge = underlying + drift * 0.75 + Math.cos(timeIndex * 0.65) * underlying * 0.035;

    prices.forEach((price) => {
      const moneyness = (price - underlying - equilibriumShift) / underlying;
      const timeValue = underlying * (0.018 + Math.sqrt(tau) * 0.055);
      const skew = moneyness * underlying * 0.34;
      const intrinsicCall = Math.max(underlying - price, 0);
      const intrinsicPut = Math.max(price - underlying, 0);
      const callPremium = Math.max(1, intrinsicCall + timeValue - skew);
      const putPremium = Math.max(1, intrinsicPut + timeValue + skew);
      const gammaPeak = gaussian(price, gravityRidge, underlying * (0.045 + tau * 0.08));
      const secondaryPeak = gaussian(price, underlying * 0.96 + drift * 0.35, underlying * 0.08);
      const gamma = round(0.015 + gammaPeak * (0.45 + tau * 0.3), 5);
      const openInterest = Math.round(250 + 4300 * gammaPeak + 1400 * secondaryPeak + timeIndex * 120);
      const volume = Math.round(35 + 850 * gaussian(price, underlying + drift, underlying * 0.07) + 18 * timeIndex);

      points.push({
        expirationDays,
        timeIndex,
        price,
        callPremium: round(callPremium, 2),
        putPremium: round(putPremium, 2),
        callPremiumSource: "synthetic",
        putPremiumSource: "synthetic",
        gamma,
        gammaSource: "synthetic",
        openInterest,
        volume,
        source: "synthetic"
      });
    });
  });

  return {
    id: config.id ?? `synthetic-${Math.round(underlying)}-${Math.round(drift)}`,
    dataMode: "fallback",
    statusText: "Synthetic fallback",
    source: "synthetic",
    underlying,
    generatedAt: new Date().toISOString(),
    expirations,
    prices,
    points
  };
}

export function generateSyntheticSequence(count = 3, underlying = 4200): MarketSnapshot[] {
  return Array.from({ length: count }, (_, index) =>
    generateSyntheticSnapshot({
      underlying,
      drift: (index - Math.floor(count / 2)) * 28,
      id: `synthetic-t${index}`
    })
  );
}

function gaussian(value: number, mean: number, sigma: number): number {
  const z = (value - mean) / sigma;
  return Math.exp(-0.5 * z * z);
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
