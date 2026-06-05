export interface OptionPoint {
  symbol?: string;
  callSymbol?: string;
  putSymbol?: string;
  expirationDate?: string;
  expirationDays: number;
  timeIndex: number;
  price: number;
  callPremium: number;
  putPremium: number;
  callBid?: number;
  callAsk?: number;
  putBid?: number;
  putAsk?: number;
  callPremiumSource?: "mark" | "last" | "price" | "index" | "bid-ask-mid" | "bid" | "ask" | "synthetic" | "interpolated";
  putPremiumSource?: "mark" | "last" | "price" | "index" | "bid-ask-mid" | "bid" | "ask" | "synthetic" | "interpolated";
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
  gamma: number;
  gammaSource?: "live" | "derived" | "synthetic";
  openInterest: number;
  volume: number;
  source?: string;
  callPremiumNorm?: number;
  putPremiumNorm?: number;
  anomalyScore?: number;
  anomalySide?: "call" | "put" | "both";
}

export interface MarketSnapshot {
  id: string;
  dataMode?: "loading" | "live" | "fallback";
  statusText?: string;
  source?: string;
  requestedUnderlying?: string;
  underlying: number;
  generatedAt: string;
  expirations: number[];
  prices: number[];
  points: OptionPoint[];
}

export type FuturesSnapshotMode = "loading" | "live" | "fallback" | "error";

export interface FuturesPricePoint {
  symbol: string;
  requestedUnderlying?: string;
  price: number;
  markPrice?: number;
  indexPrice?: number;
  lastPrice?: number;
  source: string;
  priceSource: "mark" | "index" | "last" | "fallback";
  eventTime?: string;
  generatedAt: string;
}

export interface FuturesSnapshot {
  id: string;
  dataMode: FuturesSnapshotMode;
  statusText: string;
  source: string;
  requestedUnderlying?: string;
  symbol: string;
  generatedAt: string;
  point?: FuturesPricePoint;
  errorMessage?: string;
}

export interface MarketRuntimePayload {
  id: string;
  requestedUnderlying?: string;
  generatedAt: string;
  status: "live" | "partial" | "fallback" | "error";
  statusText: string;
  underlying: number;
  options: MarketSnapshot;
  futures: FuturesSnapshot;
  refresh: {
    startedAt: string;
    completedAt: string;
    durationMs: number;
  };
}

export interface EquilibriumPoint {
  expirationDays: number;
  timeIndex: number;
  price: number;
  distance: number;
}

export interface Vector3Value {
  x: number;
  y: number;
  z: number;
}

export interface GravityResult {
  centerOfMass: Vector3Value;
  totalMass: number;
  velocity?: Vector3Value;
  acceleration?: Vector3Value;
}
