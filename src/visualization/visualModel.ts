import type { MarketSnapshot, OptionPoint } from "../core/types";
import { calculatePointMass } from "../gravity/gravity.ts";

export type PremiumKey = "callPremium" | "putPremium";
export type VisualValueSource = "live" | "interpolated" | "derived" | "synthetic";

export interface VisualCell {
  expirationDays: number;
  expirationDate?: string;
  timeIndex: number;
  price: number;
  callPremium?: number;
  putPremium?: number;
  callSource?: VisualValueSource;
  putSource?: VisualValueSource;
  gamma?: number;
  mass?: number;
  callPremiumNorm?: number;
  putPremiumNorm?: number;
  callAnomaly?: number;
  putAnomaly?: number;
  anomalyScore?: number;
  anomalySide?: "call" | "put" | "both";
  callSpread?: number;
  putSpread?: number;
  callSpreadPct?: number;
  putSpreadPct?: number;
  maxSpreadPct?: number;
  impliedVolatility?: number;
  blackScholesCall?: number;
  blackScholesPut?: number;
  callBlackScholesDeviationPct?: number;
  putBlackScholesDeviationPct?: number;
  maxBlackScholesDeviationPct?: number;
  blackScholesDeviationSide?: "call" | "put" | "both";
  point?: OptionPoint;
}

export interface VisualModel {
  snapshot: MarketSnapshot;
  expirations: number[];
  prices: number[];
  cells: VisualCell[];
  cellsByKey: Map<string, VisualCell>;
  maxCompressedPremium: number;
  maxPremium: number;
  maxMass: number;
  maxGamma: number;
  maxAnomalyScore: number;
  maxSpreadPct: number;
  maxBlackScholesDeviationPct: number;
  strikeMin: number;
  strikeMax: number;
}

export interface VisualModelOptions {
  strikeWindowPct?: number;
  maxExpirations?: number;
  maxExpirationDays?: number;
  strikeSteps?: number;
}

export interface AnomalyBand {
  id: "warm" | "hot" | "extreme";
  label: string;
  minScore: number;
  colorHex: number;
  cssColor: string;
}

// Absolute score bands so anomaly colors mean the same thing across refreshes and coins.
export const ANOMALY_BANDS: AnomalyBand[] = [
  { id: "warm", label: "+35-50%", minScore: 0.35, colorHex: 0x8f6bff, cssColor: "#8f6bff" },
  { id: "hot", label: "+50-100%", minScore: 0.5, colorHex: 0xff4fd8, cssColor: "#ff4fd8" },
  { id: "extreme", label: "+100%+", minScore: 1, colorHex: 0xff3355, cssColor: "#ff3355" }
];

export function anomalyBandFor(score: number | undefined): AnomalyBand | undefined {
  if (score === undefined || !Number.isFinite(score) || score < ANOMALY_BANDS[0].minScore) return undefined;
  return [...ANOMALY_BANDS].reverse().find((band) => score >= band.minScore);
}

const DEFAULT_STRIKE_WINDOW_PCT = 0.22;
const DEFAULT_MAX_EXPIRATIONS = 12;
const DEFAULT_MAX_EXPIRATION_DAYS = 30;
const DEFAULT_STRIKE_STEPS = 61;

export function createVisualModel(snapshot: MarketSnapshot, options: VisualModelOptions = {}): VisualModel {
  const strikeWindowPct = options.strikeWindowPct ?? DEFAULT_STRIKE_WINDOW_PCT;
  const maxExpirations = options.maxExpirations ?? DEFAULT_MAX_EXPIRATIONS;
  const maxExpirationDays = options.maxExpirationDays ?? DEFAULT_MAX_EXPIRATION_DAYS;
  const strikeSteps = Math.max(9, options.strikeSteps ?? DEFAULT_STRIKE_STEPS);
  const strikeMin = snapshot.underlying * (1 - strikeWindowPct);
  const strikeMax = snapshot.underlying * (1 + strikeWindowPct);
  const clippedPoints = snapshot.points.filter((point) => point.price >= strikeMin && point.price <= strikeMax && point.expirationDays <= maxExpirationDays);
  const sourcePoints = clippedPoints.length ? clippedPoints : snapshot.points;
  const expirations = chooseExpirations(sourcePoints, maxExpirations);
  const prices = createStrikeGrid(sourcePoints, snapshot.underlying, strikeMin, strikeMax, strikeSteps);
  const cells: VisualCell[] = [];
  const visualPoints: OptionPoint[] = [];
  const cellsByKey = new Map<string, VisualCell>();
  const sourceByExpiration = groupByExpiration(sourcePoints);
  const volatilityByExpiration = estimateVolatilityByExpiration(sourcePoints, expirations, snapshot.underlying);

  expirations.forEach((expirationDays, timeIndex) => {
    const expirationSourcePoints = sourceByExpiration.get(expirationDays) ?? [];
    const expirationDate = expirationSourcePoints[0]?.expirationDate;

    prices.forEach((price) => {
      const call = resolvePremium(sourcePoints, expirations, prices, expirationDays, price, "callPremium");
      const put = resolvePremium(sourcePoints, expirations, prices, expirationDays, price, "putPremium");
      const anchor = findNearestPoint(sourcePoints, expirationDays, price);
      const gamma = anchor?.gamma && anchor.gamma > 0 ? anchor.gamma : deriveVisualGamma(price, snapshot.underlying, expirationDays);
      const impliedVolatility = volatilityByExpiration.get(expirationDays) ?? 0.75;
      const blackScholes = blackScholesPair(snapshot.underlying, price, expirationDays, impliedVolatility);
      const cell: VisualCell = {
        expirationDays,
        expirationDate,
        timeIndex,
        price,
        callPremium: call?.value,
        putPremium: put?.value,
        callSource: call?.source,
        putSource: put?.source,
        gamma,
        callSpread: anchor?.callSpread,
        putSpread: anchor?.putSpread,
        callSpreadPct: anchor?.callSpreadPct,
        putSpreadPct: anchor?.putSpreadPct,
        maxSpreadPct: anchor?.maxSpreadPct,
        impliedVolatility,
        blackScholesCall: blackScholes.call,
        blackScholesPut: blackScholes.put
      };

      if (isPositive(cell.callPremium) && isPositive(cell.putPremium)) {
        const callBlackScholesDeviationPct = deviationPct(cell.callPremium, blackScholes.call);
        const putBlackScholesDeviationPct = deviationPct(cell.putPremium, blackScholes.put);
        const maxBlackScholesDeviationPct = Math.max(Math.abs(callBlackScholesDeviationPct ?? 0), Math.abs(putBlackScholesDeviationPct ?? 0));
        const blackScholesDeviationSide = deviationSide(callBlackScholesDeviationPct, putBlackScholesDeviationPct);
        cell.callBlackScholesDeviationPct = callBlackScholesDeviationPct;
        cell.putBlackScholesDeviationPct = putBlackScholesDeviationPct;
        cell.maxBlackScholesDeviationPct = maxBlackScholesDeviationPct;
        cell.blackScholesDeviationSide = blackScholesDeviationSide;
        const point: OptionPoint = {
          symbol: anchor?.symbol,
          callSymbol: anchor?.callSymbol,
          putSymbol: anchor?.putSymbol,
          expirationDate: anchor?.expirationDate ?? expirationDate,
          expirationDays,
          timeIndex,
          price: round(price, 2),
          callPremium: round(cell.callPremium, 4),
          putPremium: round(cell.putPremium, 4),
          callBid: anchor?.callBid,
          callAsk: anchor?.callAsk,
          putBid: anchor?.putBid,
          putAsk: anchor?.putAsk,
          callPremiumSource: cell.callSource === "interpolated" ? "interpolated" : anchor?.callPremiumSource ?? (snapshot.source === "synthetic" ? "synthetic" : undefined),
          putPremiumSource: cell.putSource === "interpolated" ? "interpolated" : anchor?.putPremiumSource ?? (snapshot.source === "synthetic" ? "synthetic" : undefined),
          callSpread: anchor?.callSpread,
          putSpread: anchor?.putSpread,
          callSpreadPct: anchor?.callSpreadPct,
          putSpreadPct: anchor?.putSpreadPct,
          maxSpreadPct: anchor?.maxSpreadPct,
          impliedVolatility,
          blackScholesCall: blackScholes.call,
          blackScholesPut: blackScholes.put,
          callBlackScholesDeviationPct,
          putBlackScholesDeviationPct,
          maxBlackScholesDeviationPct,
          blackScholesDeviationSide,
          gamma,
          gammaSource: anchor?.gammaSource ?? "derived",
          openInterest: Math.max(0, Math.round(anchor?.openInterest ?? 0)),
          volume: Math.max(0, Math.round(anchor?.volume ?? 0)),
          source: describeSource(snapshot, cell.callSource, cell.putSource)
        };
        cell.mass = calculatePointMass(point);
        cell.point = point;
        visualPoints.push(point);
      }

      cells.push(cell);
      cellsByKey.set(cellKey(expirationDays, price), cell);
    });
  });

  assignPremiumAnomalies(cells, expirations, prices);
  assignSpreadDeviationMetrics(cells);

  const maxPremium = Math.max(1, ...cells.flatMap((cell) => [cell.callPremium ?? Number.NaN, cell.putPremium ?? Number.NaN]).filter(isPositive));
  const maxCompressedPremium = compressPremium(maxPremium, snapshot.underlying);
  const maxMass = Math.max(1, ...cells.map((cell) => cell.mass ?? Number.NaN).filter(isPositive));
  const maxGamma = Math.max(0.000001, ...cells.map((cell) => cell.gamma ?? Number.NaN).filter(isPositive));
  const maxAnomalyScore = Math.max(0, ...cells.map((cell) => cell.anomalyScore ?? 0));
  const maxSpreadPct = Math.max(0, ...cells.map((cell) => cell.maxSpreadPct ?? 0));
  const maxBlackScholesDeviationPct = Math.max(0, ...cells.map((cell) => cell.maxBlackScholesDeviationPct ?? 0));

  return {
    snapshot: {
      ...snapshot,
      id: `${snapshot.id}-visual`,
      source: snapshot.source ? `${snapshot.source} visual terrain` : "visual terrain",
      expirations,
      prices,
      points: visualPoints
    },
    expirations,
    prices,
    cells,
    cellsByKey,
    maxCompressedPremium,
    maxPremium,
    maxMass,
    maxGamma,
    maxAnomalyScore,
    maxSpreadPct,
    maxBlackScholesDeviationPct,
    strikeMin,
    strikeMax
  };
}

export function cellKey(expirationDays: number, price: number): string {
  return `${expirationDays}:${round(price, 2)}`;
}

export function compressPremium(premium: number, underlying: number): number {
  if (!isPositive(premium) || !isPositive(underlying)) return 0;
  return Math.sqrt(premium / underlying) * 100;
}

export function formatValueSource(source?: VisualValueSource): string {
  if (!source) return "absent";
  if (source === "synthetic") return "synthetic";
  return source;
}

function chooseExpirations(points: OptionPoint[], maxExpirations: number): number[] {
  const expirations = [...new Set(points.map((point) => point.expirationDays).filter(Number.isFinite))].sort((a, b) => a - b);
  return expirations.slice(0, maxExpirations);
}

function createStrikeGrid(points: OptionPoint[], underlying: number, strikeMin: number, strikeMax: number, strikeSteps: number): number[] {
  const clipped = points.map((point) => point.price).filter((price) => price >= strikeMin && price <= strikeMax);
  const min = clipped.length ? Math.max(strikeMin, Math.min(...clipped)) : strikeMin;
  const max = clipped.length ? Math.min(strikeMax, Math.max(...clipped)) : strikeMax;
  const low = Number.isFinite(min) && min < max ? min : underlying * 0.9;
  const high = Number.isFinite(max) && max > low ? max : underlying * 1.1;
  const step = (high - low) / (strikeSteps - 1);

  const regular = Array.from({ length: strikeSteps }, (_, index) => round(low + step * index, 2));
  const rawStrikes = points.map((point) => point.price).filter((price) => price >= low && price <= high).map((price) => round(price, 2));
  return [...new Set([...regular, ...rawStrikes])].sort((a, b) => a - b);
}

function resolvePremium(
  points: OptionPoint[],
  expirations: number[],
  prices: number[],
  expirationDays: number,
  price: number,
  key: PremiumKey
): { value: number; source: VisualValueSource } | undefined {
  const exact = points.find((point) => point.expirationDays === expirationDays && nearlyEqual(point.price, price) && isPositive(point[key]));
  if (exact) {
    return {
      value: exact[key],
      source: exact.source === "synthetic" ? "synthetic" : "live"
    };
  }

  const strikeStep = medianStep(prices);
  const expirationStep = medianStep(expirations);
  const candidates = points
    .filter((point) => isPositive(point[key]))
    .map((point) => {
      const strikeDistance = Math.abs(point.price - price) / Math.max(strikeStep, 1);
      const expirationDistance = Math.abs(point.expirationDays - expirationDays) / Math.max(expirationStep, 1);
      return {
        point,
        distance: Math.hypot(strikeDistance, expirationDistance * 1.6),
        sameExpiration: point.expirationDays === expirationDays
      };
    })
    .filter((candidate) => candidate.distance <= 2.75 || (candidate.sameExpiration && candidate.distance <= 4.2))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 6);

  if (!candidates.length) return undefined;

  const weighted = candidates.reduce(
    (acc, candidate) => {
      const weight = 1 / Math.max(candidate.distance, 0.35);
      return {
        value: acc.value + candidate.point[key] * weight,
        weight: acc.weight + weight
      };
    },
    { value: 0, weight: 0 }
  );

  if (weighted.weight <= 0) return undefined;
  return { value: weighted.value / weighted.weight, source: "interpolated" };
}

function groupByExpiration(points: OptionPoint[]): Map<number, OptionPoint[]> {
  const groups = new Map<number, OptionPoint[]>();
  points.forEach((point) => {
    const group = groups.get(point.expirationDays) ?? [];
    group.push(point);
    groups.set(point.expirationDays, group);
  });
  return groups;
}

function findNearestPoint(points: OptionPoint[], expirationDays: number, price: number): OptionPoint | undefined {
  return points
    .map((point) => ({
      point,
      distance: Math.hypot((point.price - price) / Math.max(price, 1), (point.expirationDays - expirationDays) / 365)
    }))
    .sort((a, b) => a.distance - b.distance)[0]?.point;
}

function describeSource(snapshot: MarketSnapshot, callSource: VisualValueSource | undefined, putSource: VisualValueSource | undefined): string {
  const base = snapshot.source ?? "snapshot";
  const sources = new Set([callSource, putSource]);
  if (sources.has("interpolated")) return `${base} / interpolated visual`;
  if (sources.has("derived")) return `${base} / derived visual`;
  return `${base} / displayed live`;
}

function deriveVisualGamma(price: number, underlying: number, expirationDays: number): number {
  const tau = Math.max(expirationDays / 365, 1 / 365);
  const width = Math.max(underlying * (0.05 + Math.sqrt(tau) * 0.09), 1);
  const z = (price - underlying) / width;
  return round(0.005 + Math.exp(-0.5 * z * z) * (0.18 / Math.sqrt(Math.max(tau, 0.01))), 6);
}

function estimateVolatilityByExpiration(points: OptionPoint[], expirations: number[], underlying: number): Map<number, number> {
  const volatilityByExpiration = new Map<number, number>();

  expirations.forEach((expirationDays) => {
    const candidates = points
      .filter((point) => point.expirationDays === expirationDays && isPositive(point.callPremium) && isPositive(point.putPremium))
      .sort((a, b) => Math.abs(a.price - underlying) - Math.abs(b.price - underlying));
    const atm = candidates[0];
    if (!atm) {
      volatilityByExpiration.set(expirationDays, 0.75);
      return;
    }

    const targetStraddle = atm.callPremium + atm.putPremium;
    volatilityByExpiration.set(expirationDays, impliedVolatilityFromStraddle(underlying, atm.price, expirationDays, targetStraddle));
  });

  return volatilityByExpiration;
}

function impliedVolatilityFromStraddle(underlying: number, strike: number, expirationDays: number, targetStraddle: number): number {
  if (!isPositive(underlying) || !isPositive(strike) || !isPositive(targetStraddle)) return 0.75;

  let low = 0.05;
  let high = 4.5;
  for (let index = 0; index < 36; index += 1) {
    const mid = (low + high) / 2;
    const prices = blackScholesPair(underlying, strike, expirationDays, mid);
    const straddle = prices.call + prices.put;
    if (straddle < targetStraddle) low = mid;
    else high = mid;
  }

  return round((low + high) / 2, 4);
}

function blackScholesPair(underlying: number, strike: number, expirationDays: number, volatility: number): { call: number; put: number } {
  const tau = Math.max(expirationDays / 365, 1 / 365);
  const sigma = Math.max(volatility, 0.0001);
  const sqrtTau = Math.sqrt(tau);
  const d1 = (Math.log(underlying / strike) + 0.5 * sigma * sigma * tau) / (sigma * sqrtTau);
  const d2 = d1 - sigma * sqrtTau;
  const call = underlying * normalCdf(d1) - strike * normalCdf(d2);
  const put = strike * normalCdf(-d2) - underlying * normalCdf(-d1);
  return {
    call: round(Math.max(call, 0), 4),
    put: round(Math.max(put, 0), 4)
  };
}

function normalCdf(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x));
  return 0.5 * (1 + sign * erf);
}

function deviationPct(premium: number | undefined, theoretical: number): number | undefined {
  if (!isPositive(premium) || !isPositive(theoretical)) return undefined;
  return round((premium - theoretical) / theoretical, 4);
}

function deviationSide(callDeviation: number | undefined, putDeviation: number | undefined): "call" | "put" | "both" | undefined {
  const callAbs = Math.abs(callDeviation ?? 0);
  const putAbs = Math.abs(putDeviation ?? 0);
  if (Math.max(callAbs, putAbs) < 0.25) return undefined;
  if (callAbs > 0 && putAbs > 0 && Math.abs(callAbs - putAbs) < 0.1) return "both";
  return callAbs >= putAbs ? "call" : "put";
}

function assignPremiumAnomalies(cells: VisualCell[], expirations: number[], prices: number[]): void {
  expirations.forEach((expirationDays) => {
    prices.forEach((price, priceIndex) => {
      const cell = cells.find((candidate) => candidate.expirationDays === expirationDays && nearlyEqual(candidate.price, price));
      if (!cell) return;

      const callNorm = localPremiumNorm(cells, expirationDays, priceIndex, prices, "callPremium");
      const putNorm = localPremiumNorm(cells, expirationDays, priceIndex, prices, "putPremium");
      // Interpolated premiums are smoothed neighbor averages, so an "anomaly" there is a grid artifact.
      const callAnomaly = isQuotedSource(cell.callSource) ? anomalyRatio(cell.callPremium, callNorm) : 0;
      const putAnomaly = isQuotedSource(cell.putSource) ? anomalyRatio(cell.putPremium, putNorm) : 0;
      const anomalyScore = Math.max(callAnomaly, putAnomaly);

      cell.callPremiumNorm = callNorm;
      cell.putPremiumNorm = putNorm;
      cell.callAnomaly = callAnomaly;
      cell.putAnomaly = putAnomaly;
      cell.anomalyScore = anomalyScore;
      if (anomalyScore > 0) {
        cell.anomalySide = callAnomaly > 0 && putAnomaly > 0 ? "both" : callAnomaly >= putAnomaly ? "call" : "put";
      }

      if (cell.point) {
        cell.point.callPremiumNorm = callNorm;
        cell.point.putPremiumNorm = putNorm;
        cell.point.anomalyScore = anomalyScore;
        cell.point.anomalySide = cell.anomalySide;
      }
    });
  });
}

function assignSpreadDeviationMetrics(cells: VisualCell[]): void {
  cells.forEach((cell) => {
    if (!cell.point) return;
    cell.point.callSpread = cell.callSpread;
    cell.point.putSpread = cell.putSpread;
    cell.point.callSpreadPct = cell.callSpreadPct;
    cell.point.putSpreadPct = cell.putSpreadPct;
    cell.point.maxSpreadPct = cell.maxSpreadPct;
    cell.point.impliedVolatility = cell.impliedVolatility;
    cell.point.blackScholesCall = cell.blackScholesCall;
    cell.point.blackScholesPut = cell.blackScholesPut;
    cell.point.callBlackScholesDeviationPct = cell.callBlackScholesDeviationPct;
    cell.point.putBlackScholesDeviationPct = cell.putBlackScholesDeviationPct;
    cell.point.maxBlackScholesDeviationPct = cell.maxBlackScholesDeviationPct;
    cell.point.blackScholesDeviationSide = cell.blackScholesDeviationSide;
  });
}

function isQuotedSource(source: VisualValueSource | undefined): boolean {
  return source === "live" || source === "synthetic";
}

function localPremiumNorm(cells: VisualCell[], expirationDays: number, priceIndex: number, prices: number[], key: PremiumKey): number | undefined {
  const priceWindow = 5;
  const values: number[] = [];
  let below = 0;
  let above = 0;
  for (let index = Math.max(0, priceIndex - priceWindow); index <= Math.min(prices.length - 1, priceIndex + priceWindow); index += 1) {
    if (index === priceIndex) continue;
    const neighbor = cells.find((cell) => cell.expirationDays === expirationDays && nearlyEqual(cell.price, prices[index]));
    const premium = neighbor?.[key];
    if (!isPositive(premium)) continue;
    values.push(premium);
    if (index < priceIndex) below += 1;
    else above += 1;
  }

  // Require neighbors on both sides: a one-sided window at the grid edge always makes a steep
  // (but normal) premium slope look anomalous.
  return values.length >= 3 && below >= 1 && above >= 1 ? median(values) : undefined;
}

function anomalyRatio(premium: number | undefined, norm: number | undefined): number {
  if (!isPositive(premium) || !isPositive(norm)) return 0;
  const ratio = premium / norm;
  return ratio >= 1.35 ? round(ratio - 1, 4) : 0;
}

function medianStep(values: number[]): number {
  const steps = values.slice(1).map((value, index) => Math.abs(value - values[index])).filter((step) => step > 0);
  if (!steps.length) return 1;
  return steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)];
}

function median(values: number[]): number {
  const sorted = values.filter(isPositive).sort((a, b) => a - b);
  if (!sorted.length) return Number.NaN;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 0.000001);
}

function isPositive(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
