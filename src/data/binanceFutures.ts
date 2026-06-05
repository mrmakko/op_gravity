import type { FuturesPricePoint, FuturesSnapshot } from "../core/types";

const BINANCE_FAPI_BASE = "/api/binance-futures";
const DEFAULT_FUTURES_SYMBOL = "BTCUSDT";

export interface LoadBinanceFuturesSnapshotOptions {
  underlying?: string;
  symbol?: string;
  fetchImpl?: typeof fetch;
  apiBase?: string;
  now?: Date;
  fallbackPrice?: number;
}

export interface BinanceFuturesSnapshotPayload {
  premiumIndex: unknown;
  underlying?: string;
  symbol?: string;
  now?: Date;
  fallbackPrice?: number;
}

export async function loadBinanceFuturesSnapshot(options: LoadBinanceFuturesSnapshotOptions = {}): Promise<FuturesSnapshot> {
  const requestedUnderlying = normalizeSymbol(options.underlying ?? options.symbol ?? DEFAULT_FUTURES_SYMBOL);
  const symbol = normalizeSymbol(options.symbol ?? requestedUnderlying);
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBase = options.apiBase ?? BINANCE_FAPI_BASE;
  const now = options.now ?? new Date();

  try {
    const premiumIndex = await fetchJson(fetchImpl, `${apiBase}/fapi/v1/premiumIndex?symbol=${encodeURIComponent(symbol)}`);
    return buildBinanceFuturesSnapshot({
      premiumIndex,
      underlying: requestedUnderlying,
      symbol,
      now,
      fallbackPrice: options.fallbackPrice
    });
  } catch (error) {
    const fallbackPoint = buildFallbackPoint({
      symbol,
      requestedUnderlying,
      fallbackPrice: options.fallbackPrice,
      now
    });

    return {
      id: `binance-futures-${symbol}-${now.getTime()}`,
      dataMode: fallbackPoint ? "fallback" : "error",
      statusText: fallbackPoint
        ? `Futures fallback: ${error instanceof Error ? error.message : "Binance futures unavailable"}`
        : `Futures unavailable: ${error instanceof Error ? error.message : "Binance futures unavailable"}`,
      source: fallbackPoint ? "options underlying fallback" : "Binance FAPI",
      requestedUnderlying,
      symbol,
      generatedAt: now.toISOString(),
      point: fallbackPoint,
      errorMessage: error instanceof Error ? error.message : "Binance futures unavailable"
    };
  }
}

export function buildBinanceFuturesSnapshot(payload: BinanceFuturesSnapshotPayload): FuturesSnapshot {
  const now = payload.now ?? new Date();
  const requestedUnderlying = normalizeSymbol(payload.underlying ?? payload.symbol ?? DEFAULT_FUTURES_SYMBOL);
  const symbol = normalizeSymbol(payload.symbol ?? requestedUnderlying);
  const record = selectPremiumIndexRecord(payload.premiumIndex, symbol);
  const point = buildFuturesPoint(record, symbol, requestedUnderlying, now) ?? buildFallbackPoint({
    symbol,
    requestedUnderlying,
    fallbackPrice: payload.fallbackPrice,
    now
  });

  if (!point) {
    return {
      id: `binance-futures-${symbol}-${now.getTime()}`,
      dataMode: "error",
      statusText: "Futures unavailable: Binance returned no usable price.",
      source: "Binance FAPI",
      requestedUnderlying,
      symbol,
      generatedAt: now.toISOString(),
      errorMessage: "Binance returned no usable futures price."
    };
  }

  return {
    id: `binance-futures-${symbol}-${now.getTime()}`,
    dataMode: point.priceSource === "fallback" ? "fallback" : "live",
    statusText: point.priceSource === "fallback" ? "Futures fallback" : "Live Binance Futures",
    source: point.source,
    requestedUnderlying,
    symbol,
    generatedAt: now.toISOString(),
    point
  };
}

function buildFuturesPoint(
  raw: unknown,
  symbol: string,
  requestedUnderlying: string,
  now: Date
): FuturesPricePoint | undefined {
  const record = asRecord(raw);
  const markPrice = firstPositive(record.markPrice);
  const indexPrice = firstPositive(record.indexPrice);
  const lastPrice = firstPositive(record.lastPrice, record.price);
  const selected = selectPrice([
    ["mark", markPrice],
    ["index", indexPrice],
    ["last", lastPrice]
  ]);

  if (!selected) return undefined;

  const eventMs = firstFinite(record.time, record.eventTime, record.E);

  return {
    symbol: normalizeSymbol(stringValue(record.symbol) ?? symbol),
    requestedUnderlying,
    price: round(selected.price, 4),
    markPrice: markPrice ? round(markPrice, 4) : undefined,
    indexPrice: indexPrice ? round(indexPrice, 4) : undefined,
    lastPrice: lastPrice ? round(lastPrice, 4) : undefined,
    source: "Binance FAPI",
    priceSource: selected.source,
    eventTime: eventMs ? new Date(eventMs < 10_000_000_000 ? eventMs * 1000 : eventMs).toISOString() : undefined,
    generatedAt: now.toISOString()
  };
}

function buildFallbackPoint(options: {
  symbol: string;
  requestedUnderlying: string;
  fallbackPrice?: number;
  now: Date;
}): FuturesPricePoint | undefined {
  if (!Number.isFinite(options.fallbackPrice) || (options.fallbackPrice ?? 0) <= 0) return undefined;

  return {
    symbol: options.symbol,
    requestedUnderlying: options.requestedUnderlying,
    price: round(options.fallbackPrice ?? 0, 4),
    source: "options underlying fallback",
    priceSource: "fallback",
    generatedAt: options.now.toISOString()
  };
}

async function fetchJson(fetchImpl: typeof fetch, url: string): Promise<unknown> {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Binance futures request failed: ${response.status}`);
  }
  return response.json();
}

function selectPremiumIndexRecord(payload: unknown, symbol: string): unknown {
  if (!Array.isArray(payload)) return payload;
  return payload.find((candidate) => normalizeSymbol(stringValue(asRecord(candidate).symbol) ?? "") === symbol) ?? payload[0];
}

function selectPrice(candidates: Array<[FuturesPricePoint["priceSource"], number | undefined]>): { source: FuturesPricePoint["priceSource"]; price: number } | undefined {
  for (const [source, price] of candidates) {
    if (Number.isFinite(price) && (price ?? 0) > 0) return { source, price: price ?? 0 };
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function stringValue(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function firstFinite(...values: unknown[]): number | undefined {
  for (const value of values) {
    const numeric = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
    if (Number.isFinite(numeric)) return numeric;
  }
  return undefined;
}

function firstPositive(...values: unknown[]): number | undefined {
  for (const value of values) {
    const numeric = firstFinite(value);
    if (Number.isFinite(numeric) && (numeric ?? 0) > 0) return numeric;
  }
  return undefined;
}

function normalizeSymbol(value: string): string {
  return value.replace(/[-_]/g, "").toUpperCase();
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
