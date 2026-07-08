import { generateSyntheticSnapshot } from "../core/synthetic.ts";
import type { MarketSnapshot, OptionPoint } from "../core/types";

const BINANCE_EAPI_BASE = "/api/binance";
const DEFAULT_UNDERLYING = "BTCUSDT";

interface ContractRecord {
  symbol: string;
  underlying: string;
  expirationDate: string;
  expirationMs: number;
  expirationDays: number;
  strike: number;
  type: "C" | "P";
}

interface TickerRecord {
  symbol: string;
  premium: number;
  premiumSource: NonNullable<OptionPoint["callPremiumSource"]>;
  bid?: number;
  ask?: number;
  spread?: number;
  spreadPct?: number;
  gamma?: number;
  openInterest: number;
  volume: number;
  underlyingPrice?: number;
}

export interface LoadMarketSnapshotOptions {
  underlying?: string;
  fetchImpl?: typeof fetch;
  apiBase?: string;
}

export interface BinanceSnapshotPayload {
  exchangeInfo: unknown;
  ticker: unknown;
  mark?: unknown;
  underlying?: string;
  now?: Date;
}

interface MarkRecord {
  markPrice?: number;
  gamma?: number;
}

export async function loadBinanceOptionsSnapshot(options: LoadMarketSnapshotOptions = {}): Promise<MarketSnapshot> {
  const requestedUnderlying = options.underlying ?? DEFAULT_UNDERLYING;
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBase = options.apiBase ?? BINANCE_EAPI_BASE;

  try {
    const [exchangeInfo, ticker, mark] = await Promise.all([
      fetchJson(fetchImpl, `${apiBase}/eapi/v1/exchangeInfo`),
      fetchJson(fetchImpl, `${apiBase}/eapi/v1/ticker?underlying=${encodeURIComponent(requestedUnderlying)}`),
      fetchJson(fetchImpl, `${apiBase}/eapi/v1/mark?underlying=${encodeURIComponent(requestedUnderlying)}`).catch(() => undefined)
    ]);

    const snapshot = buildBinanceOptionsSnapshot({
      exchangeInfo,
      ticker,
      mark,
      underlying: requestedUnderlying
    });

    if (snapshot.points.length === 0) {
      throw new Error("Binance returned no option points.");
    }

    return snapshot;
  } catch (error) {
    const fallback = generateSyntheticSnapshot({
      underlying: requestedUnderlying.startsWith("BTC") ? 68000 : 4200,
      id: `synthetic-fallback-${requestedUnderlying}`
    });

    return {
      ...fallback,
      requestedUnderlying,
      dataMode: "fallback",
      statusText: `Synthetic fallback: ${error instanceof Error ? error.message : "Binance unavailable"}`,
      source: "synthetic"
    };
  }
}

export function buildBinanceOptionsSnapshot(payload: BinanceSnapshotPayload): MarketSnapshot {
  const requestedUnderlying = payload.underlying ?? DEFAULT_UNDERLYING;
  const now = payload.now ?? new Date();
  const contracts = parseContracts(payload.exchangeInfo, requestedUnderlying, now);
  const tickers = parseTickers(payload.ticker, parseMarks(payload.mark));
  const tickerBySymbol = new Map(tickers.map((ticker) => [ticker.symbol, ticker]));
  const pairedContracts = new Map<string, { call?: ContractRecord; put?: ContractRecord }>();
  const liveUnderlying = estimateUnderlying(contracts, tickerBySymbol);

  contracts.forEach((contract) => {
    const key = `${contract.expirationMs}:${contract.strike}`;
    const pair = pairedContracts.get(key) ?? {};
    if (contract.type === "C") pair.call = contract;
    else pair.put = contract;
    pairedContracts.set(key, pair);
  });

  const expirations = uniqueSorted(contracts.map((contract) => contract.expirationDays));
  const prices = uniqueSorted(contracts.map((contract) => contract.strike));
  const expirationIndex = new Map(expirations.map((expirationDays, index) => [expirationDays, index]));
  const points: OptionPoint[] = [];

  pairedContracts.forEach((pair) => {
    const base = pair.call ?? pair.put;
    if (!base) return;

    const callTicker = pair.call ? tickerBySymbol.get(pair.call.symbol) : undefined;
    const putTicker = pair.put ? tickerBySymbol.get(pair.put.symbol) : undefined;
    const tau = Math.max(base.expirationDays / 365, 1 / 365);
    const gamma = firstFinite(callTicker?.gamma, putTicker?.gamma) ?? deriveGamma(base.strike, liveUnderlying, tau);
    const gammaSource = firstFinite(callTicker?.gamma, putTicker?.gamma) === undefined ? "derived" : "live";

    const callPremium = callTicker?.premium ?? 0;
    const putPremium = putTicker?.premium ?? 0;
    const hasRenderablePremium = callPremium > 0 || putPremium > 0;
    const hasContractData = Boolean(pair.call || pair.put);
    if (!hasContractData || !hasRenderablePremium) return;

    points.push({
      symbol: pair.call?.symbol ?? pair.put?.symbol,
      callSymbol: pair.call?.symbol,
      putSymbol: pair.put?.symbol,
      expirationDate: base.expirationDate,
      expirationDays: base.expirationDays,
      timeIndex: expirationIndex.get(base.expirationDays) ?? 0,
      price: base.strike,
      callPremium,
      putPremium,
      callBid: callTicker?.bid,
      callAsk: callTicker?.ask,
      putBid: putTicker?.bid,
      putAsk: putTicker?.ask,
      callPremiumSource: callTicker?.premiumSource,
      putPremiumSource: putTicker?.premiumSource,
      callSpread: callTicker?.spread,
      putSpread: putTicker?.spread,
      callSpreadPct: callTicker?.spreadPct,
      putSpreadPct: putTicker?.spreadPct,
      maxSpreadPct: Math.max(callTicker?.spreadPct ?? 0, putTicker?.spreadPct ?? 0),
      gamma: round(gamma, 6),
      gammaSource,
      openInterest: Math.round((callTicker?.openInterest ?? 0) + (putTicker?.openInterest ?? 0)),
      volume: Math.round((callTicker?.volume ?? 0) + (putTicker?.volume ?? 0)),
      source: "Binance EAPI"
    });
  });

  return {
    id: `binance-${requestedUnderlying}-${now.getTime()}`,
    dataMode: "live",
    statusText: "Live Binance",
    source: "Binance EAPI",
    requestedUnderlying,
    underlying: round(liveUnderlying, 2),
    generatedAt: now.toISOString(),
    expirations,
    prices,
    points: points.sort((a, b) => a.expirationDays - b.expirationDays || a.price - b.price)
  };
}

function parseContracts(exchangeInfo: unknown, requestedUnderlying: string, now: Date): ContractRecord[] {
  const root = asRecord(exchangeInfo);
  const candidates = [
    ...asArray(root.optionSymbols),
    ...asArray(root.optionContracts),
    ...asArray(root.symbols),
    ...asArray(root.data)
  ];

  return candidates
    .map((raw) => parseContract(raw, requestedUnderlying, now))
    .filter((contract): contract is ContractRecord => Boolean(contract));
}

function parseContract(raw: unknown, requestedUnderlying: string, now: Date): ContractRecord | undefined {
  const record = asRecord(raw);
  const symbol = stringValue(record.symbol);
  if (!symbol) return undefined;

  const parsed = parseOptionSymbol(symbol);
  const underlying = stringValue(record.underlying, record.underlyingAsset, record.baseAsset, parsed?.underlying) ?? "";
  const normalizedUnderlying = normalizeUnderlying(underlying);
  const normalizedRequested = normalizeUnderlying(requestedUnderlying);
  if (normalizedUnderlying && normalizedRequested && normalizedUnderlying !== normalizedRequested) return undefined;

  const strike = numberValue(record.strikePrice, record.strike, parsed?.strike);
  const type = optionTypeValue(record.side, record.type, record.optionType, parsed?.type);
  const expirationMs = expirationValue(record.expiryDate, record.expiration, record.expirationTime, record.deliveryDate, parsed?.expirationMs);
  if (!Number.isFinite(strike) || !type || !Number.isFinite(expirationMs)) return undefined;

  const expirationDate = new Date(expirationMs).toISOString().slice(0, 10);
  const expirationDays = Math.max(1, Math.ceil((expirationMs - now.getTime()) / 86_400_000));

  return {
    symbol,
    underlying: normalizedUnderlying || normalizedRequested || underlying,
    expirationDate,
    expirationMs,
    expirationDays,
    strike,
    type
  };
}

function parseTickers(tickerPayload: unknown, marks: Map<string, MarkRecord> = new Map()): TickerRecord[] {
  const root = asRecord(tickerPayload);
  const candidates = Array.isArray(tickerPayload) ? tickerPayload : [...asArray(root.data), ...asArray(root.tickers)];

  return candidates
    .map((raw): TickerRecord | undefined => {
      const record = asRecord(raw);
      const symbol = stringValue(record.symbol);
      if (!symbol) return undefined;

      const markInfo = marks.get(symbol);
      const bid = numberValue(record.bidPrice, record.bid);
      const ask = numberValue(record.askPrice, record.ask);
      const bidAskMid = Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0 ? (bid + ask) / 2 : undefined;
      // Order-book mid first, then mark: last trade prices go stale and misprice the whole surface.
      const premium = premiumValue([
        ["bid-ask-mid", bidAskMid],
        ["mark", markInfo?.markPrice],
        ["mark", record.markPrice],
        ["mark", record.mark],
        ["bid", bid],
        ["ask", ask],
        ["last", record.lastPrice],
        ["price", record.price],
        ["index", record.indexPrice]
      ]);
      const spread = Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0 ? ask - bid : undefined;
      const spreadBasis = premium?.value && premium.value > 0 ? premium.value : bidAskMid;

      return {
        symbol,
        premium: round(premium?.value ?? 0, 4),
        premiumSource: premium?.source ?? "mark",
        bid: Number.isFinite(bid) && bid > 0 ? round(bid, 4) : undefined,
        ask: Number.isFinite(ask) && ask > 0 ? round(ask, 4) : undefined,
        spread: spread && spread > 0 ? round(spread, 4) : undefined,
        spreadPct: spread && spread > 0 && spreadBasis && spreadBasis > 0 ? round(spread / spreadBasis, 4) : undefined,
        gamma: firstFinite(record.gamma, record.Gamma, markInfo?.gamma),
        openInterest: firstFinite(record.openInterest, record.openInterestAmount, record.OI, record.oi) ?? 0,
        volume: firstFinite(record.volume, record.amount, record.tradeVolume) ?? 0,
        underlyingPrice: firstPositive(record.underlyingPrice)
      };
    })
    .filter((ticker): ticker is TickerRecord => Boolean(ticker));
}

function parseMarks(markPayload: unknown): Map<string, MarkRecord> {
  const root = asRecord(markPayload);
  const candidates = Array.isArray(markPayload) ? markPayload : [...asArray(root.data)];
  const marks = new Map<string, MarkRecord>();

  candidates.forEach((raw) => {
    const record = asRecord(raw);
    const symbol = stringValue(record.symbol);
    if (!symbol) return;
    marks.set(symbol, {
      markPrice: firstPositive(record.markPrice, record.markValue),
      gamma: firstFinite(record.gamma, record.Gamma)
    });
  });

  return marks;
}

function parseOptionSymbol(symbol: string): Partial<ContractRecord> | undefined {
  const parts = symbol.split("-");
  if (parts.length < 4) return undefined;

  const [underlying, expiryPart, strikePart, typePart] = parts;
  const expirationMs = parseCompactExpiry(expiryPart);
  const strike = Number(strikePart);
  const type = optionTypeValue(typePart);

  return {
    underlying,
    expirationMs,
    strike,
    type
  };
}

function parseCompactExpiry(value: string): number {
  if (!/^\d{6}$/.test(value)) return Number.NaN;
  const year = 2000 + Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4)) - 1;
  const day = Number(value.slice(4, 6));
  return Date.UTC(year, month, day, 8, 0, 0);
}

function expirationValue(...values: unknown[]): number {
  for (const value of values) {
    const numeric = numberValue(value);
    if (Number.isFinite(numeric)) {
      return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
    }

    if (typeof value === "string") {
      const parsedDate = Date.parse(value);
      if (Number.isFinite(parsedDate)) return parsedDate;
    }
  }

  return Number.NaN;
}

function estimateUnderlying(contracts: ContractRecord[], tickerBySymbol: Map<string, TickerRecord>): number {
  const tickerUnderlyings = [...tickerBySymbol.values()]
    .map((ticker) => ticker.underlyingPrice)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
  if (tickerUnderlyings.length > 0) return median(tickerUnderlyings);

  const parityEstimates: number[] = [];
  const byPair = new Map<string, { call?: TickerRecord; put?: TickerRecord; strike: number }>();
  contracts.forEach((contract) => {
    const ticker = tickerBySymbol.get(contract.symbol);
    if (!ticker) return;
    const key = `${contract.expirationMs}:${contract.strike}`;
    const pair = byPair.get(key) ?? { strike: contract.strike };
    if (contract.type === "C") pair.call = ticker;
    else pair.put = ticker;
    byPair.set(key, pair);
  });

  byPair.forEach((pair) => {
    if (pair.call && pair.put) {
      parityEstimates.push(pair.strike + pair.call.premium - pair.put.premium);
    }
  });

  if (parityEstimates.length > 0) return median(parityEstimates);
  return median(contracts.map((contract) => contract.strike).filter((strike) => strike > 0));
}

function deriveGamma(strike: number, underlying: number, tau: number): number {
  const width = Math.max(underlying * (0.035 + Math.sqrt(tau) * 0.08), 1);
  const z = (strike - underlying) / width;
  return 0.01 + Math.exp(-0.5 * z * z) * (0.32 / Math.sqrt(Math.max(tau, 0.01)));
}

async function fetchJson(fetchImpl: typeof fetch, url: string): Promise<unknown> {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Binance request failed: ${response.status}`);
  }
  return response.json();
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringValue(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function numberValue(...values: unknown[]): number {
  for (const value of values) {
    const numeric = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
    if (Number.isFinite(numeric)) return numeric;
  }
  return Number.NaN;
}

function firstFinite(...values: unknown[]): number | undefined {
  const numeric = numberValue(...values);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function firstPositive(...values: unknown[]): number | undefined {
  for (const value of values) {
    const numeric = numberValue(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return undefined;
}

function premiumValue(candidates: Array<[TickerRecord["premiumSource"], unknown]>): { value: number; source: TickerRecord["premiumSource"] } | undefined {
  for (const [source, value] of candidates) {
    const numeric = numberValue(value);
    if (Number.isFinite(numeric) && numeric > 0) return { value: numeric, source };
  }
  return undefined;
}

function optionTypeValue(...values: unknown[]): "C" | "P" | undefined {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const normalized = value.toUpperCase();
    if (normalized === "C" || normalized === "CALL") return "C";
    if (normalized === "P" || normalized === "PUT") return "P";
  }
  return undefined;
}

function normalizeUnderlying(value: string): string {
  return value.replace(/[-_]/g, "").toUpperCase();
}

function uniqueSorted(values: number[]): number[] {
  return [...new Set(values.filter((value) => Number.isFinite(value)))].sort((a, b) => a - b);
}

function median(values: number[]): number {
  const sorted = [...values].filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  const middleValue = sorted[middle] ?? 0;
  const previousValue = sorted[middle - 1] ?? middleValue;
  return sorted.length % 2 === 0 ? (previousValue + middleValue) / 2 : middleValue;
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
