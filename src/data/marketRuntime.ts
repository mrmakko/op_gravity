import type { FuturesSnapshot, MarketRuntimePayload, MarketSnapshot } from "../core/types";
import { loadBinanceFuturesSnapshot, type LoadBinanceFuturesSnapshotOptions } from "./binanceFutures";
import { loadBinanceOptionsSnapshot, type LoadMarketSnapshotOptions } from "./binanceOptions";

const DEFAULT_UNDERLYING = "BTCUSDT";

export interface LoadMarketRuntimeSnapshotOptions {
  underlying?: string;
  options?: Omit<LoadMarketSnapshotOptions, "underlying">;
  futures?: Omit<LoadBinanceFuturesSnapshotOptions, "underlying" | "fallbackPrice">;
  optionsLoader?: (options: LoadMarketSnapshotOptions) => Promise<MarketSnapshot>;
  futuresLoader?: (options: LoadBinanceFuturesSnapshotOptions) => Promise<FuturesSnapshot>;
  now?: Date;
}

export async function loadMarketRuntimeSnapshot(options: LoadMarketRuntimeSnapshotOptions = {}): Promise<MarketRuntimePayload> {
  const requestedUnderlying = options.underlying ?? DEFAULT_UNDERLYING;
  const startedAt = options.now ?? new Date();
  const optionsLoader = options.optionsLoader ?? loadBinanceOptionsSnapshot;
  const futuresLoader = options.futuresLoader ?? loadBinanceFuturesSnapshot;

  const [optionsSnapshot, futuresSnapshot] = await Promise.all([
    optionsLoader({
      ...options.options,
      underlying: requestedUnderlying
    }),
    futuresLoader({
      ...options.futures,
      underlying: requestedUnderlying
    })
  ]);

  const completedAt = new Date();
  const underlying = futuresSnapshot.point?.price ?? optionsSnapshot.underlying;
  const status = resolveRuntimeStatus(optionsSnapshot, futuresSnapshot);

  return {
    id: `runtime-${requestedUnderlying}-${completedAt.getTime()}`,
    requestedUnderlying,
    generatedAt: completedAt.toISOString(),
    status,
    statusText: describeRuntimeStatus(status, optionsSnapshot, futuresSnapshot),
    underlying,
    options: optionsSnapshot,
    futures: futuresSnapshot,
    refresh: {
      startedAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      durationMs: Math.max(0, completedAt.getTime() - startedAt.getTime())
    }
  };
}

function resolveRuntimeStatus(optionsSnapshot: MarketSnapshot, futuresSnapshot: FuturesSnapshot): MarketRuntimePayload["status"] {
  if (optionsSnapshot.dataMode === "live" && futuresSnapshot.dataMode === "live") return "live";
  if (optionsSnapshot.dataMode === "live" && futuresSnapshot.dataMode !== "live") return "partial";
  if (optionsSnapshot.points.length > 0) return "fallback";
  return "error";
}

function describeRuntimeStatus(
  status: MarketRuntimePayload["status"],
  optionsSnapshot: MarketSnapshot,
  futuresSnapshot: FuturesSnapshot
): string {
  if (status === "live") return "Live options and futures";
  if (status === "partial") return `${optionsSnapshot.statusText ?? "Live options"} / ${futuresSnapshot.statusText}`;
  if (status === "fallback") return `${optionsSnapshot.statusText ?? "Options fallback"} / ${futuresSnapshot.statusText}`;
  return `${optionsSnapshot.statusText ?? "Options unavailable"} / ${futuresSnapshot.statusText}`;
}
