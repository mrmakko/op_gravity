import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { generateSyntheticSequence, generateSyntheticSnapshot } from "../src/core/synthetic.ts";
import { buildBinanceOptionsSnapshot, loadBinanceOptionsSnapshot } from "../src/data/binanceOptions.ts";
import { calculateEquilibriumCurve } from "../src/equilibrium/equilibrium.ts";
import { calculateGravity, calculateGravityMotion } from "../src/gravity/gravity.ts";
import { ANOMALY_BANDS, anomalyBandFor, createVisualModel } from "../src/visualization/visualModel.ts";

function numericMetadata(record: unknown, key: string): number {
  const value = (record as Record<string, unknown>)[key];
  assert.equal(typeof value, "number", `${key} should be numeric metadata`);
  assert.ok(Number.isFinite(value), `${key} should be finite numeric metadata`);
  return value as number;
}

function optionalNumericMetadata(record: unknown, key: string): number | undefined {
  const value = (record as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringMetadata(record: unknown, key: string): string {
  const value = (record as Record<string, unknown>)[key];
  assert.equal(typeof value, "string", `${key} should be string metadata`);
  return value as string;
}

function optionalSource(relativePath: string): string {
  const path = new URL(relativePath, import.meta.url);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function hasExportedContract(source: string, names: string[]): boolean {
  return names.some((name) => new RegExp(`export\\s+(?:type|interface|function|class|const)\\s+${name}\\b`).test(source));
}

function interfaceBody(source: string, name: string): string {
  return new RegExp(`export\\s+interface\\s+${name}\\s*{([\\s\\S]*?)\\n}`).exec(source)?.[1] ?? "";
}

function sourceIncludesAny(source: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(source));
}

const snapshot = generateSyntheticSnapshot({
  underlying: 100,
  expirations: [7, 14],
  priceSteps: 21,
  id: "smoke"
});

const equilibrium = calculateEquilibriumCurve(snapshot);
assert.equal(equilibrium.length, 2, "one equilibrium point should be produced for each expiration");

for (const point of equilibrium) {
  const sameExpiration = snapshot.points.filter((candidate) => candidate.expirationDays === point.expirationDays);
  const minimumDistance = Math.min(...sameExpiration.map((candidate) => Math.abs(candidate.callPremium - candidate.putPremium)));
  assert.equal(point.distance, minimumDistance, "equilibrium should select the minimum call/put premium distance");
}

const gravity = calculateGravity(snapshot);
assert.ok(gravity.totalMass > 0, "synthetic snapshot should have positive gravity mass");
assert.ok(gravity.centerOfMass.y >= Math.min(...snapshot.prices), "center of mass price should be inside the price grid");
assert.ok(gravity.centerOfMass.y <= Math.max(...snapshot.prices), "center of mass price should be inside the price grid");

const motion = calculateGravityMotion(generateSyntheticSequence(3, 100));
assert.ok(motion.velocity, "three snapshots should produce velocity");
assert.ok(motion.acceleration, "three snapshots should produce acceleration");

const mockBinanceSnapshot = buildBinanceOptionsSnapshot({
  underlying: "BTCUSDT",
  now: new Date("2026-06-04T00:00:00.000Z"),
  exchangeInfo: {
    optionSymbols: [
      { symbol: "BTC-260628-68000-C", underlying: "BTCUSDT", strikePrice: "68000", side: "CALL" },
      { symbol: "BTC-260628-68000-P", underlying: "BTCUSDT", strikePrice: "68000", side: "PUT" },
      { symbol: "BTC-260628-70000-C", underlying: "BTCUSDT", strikePrice: "70000", side: "CALL" },
      { symbol: "BTC-260628-70000-P", underlying: "BTCUSDT", strikePrice: "70000", side: "PUT" },
      { symbol: "BTC-260628-100000-C", underlying: "BTCUSDT", strikePrice: "100000", side: "CALL" },
      { symbol: "BTC-260628-100000-P", underlying: "BTCUSDT", strikePrice: "100000", side: "PUT" },
      { symbol: "BTC-260801-69000-C", underlying: "BTCUSDT", strikePrice: "69000", side: "CALL" },
      { symbol: "BTC-260801-69000-P", underlying: "BTCUSDT", strikePrice: "69000", side: "PUT" }
    ],
    optionContracts: [
      { symbol: "IGNORED-260628-68000-C", underlying: "ETHUSDT", strikePrice: "68000", side: "CALL" }
    ]
  },
  ticker: [
    { symbol: "BTC-260628-68000-C", markPrice: "1550", gamma: "0.0012", openInterest: "110", volume: "22", underlyingPrice: "69000" },
    { symbol: "BTC-260628-68000-P", lastPrice: "650", openInterest: "80", volume: "14", underlyingPrice: "69000" },
    { symbol: "BTC-260628-70000-C", bidPrice: "900", askPrice: "940", openInterest: "70", volume: "11", underlyingPrice: "69000" },
    { symbol: "BTC-260628-70000-P", bidPrice: "1170", askPrice: "1190", price: "1180", openInterest: "95", volume: "18", underlyingPrice: "69000" },
    { symbol: "BTC-260628-100000-C", markPrice: "55", openInterest: "0", volume: "0", underlyingPrice: "69000" },
    { symbol: "BTC-260628-100000-P", markPrice: "28000", openInterest: "0", volume: "0", underlyingPrice: "69000" },
    { symbol: "BTC-260801-69000-C", markPrice: "2400", openInterest: "40", volume: "6", underlyingPrice: "69000" },
    { symbol: "BTC-260801-69000-P", markPrice: "2300", openInterest: "45", volume: "7", underlyingPrice: "69000" }
  ]
});

assert.equal(mockBinanceSnapshot.dataMode, "live", "mock Binance parser should produce live mode");
assert.equal(mockBinanceSnapshot.requestedUnderlying, "BTCUSDT", "mock Binance parser should preserve requested underlying");
assert.equal(mockBinanceSnapshot.underlying, 69000, "mock Binance parser should read underlying price from ticker");
assert.equal(mockBinanceSnapshot.points.length, 4, "mock Binance parser should pair call and put contracts by strike/expiration");
assert.equal(mockBinanceSnapshot.points[0].callPremium, 1550, "mock Binance parser should use mark price for premium");
assert.equal(mockBinanceSnapshot.points[0].putPremium, 650, "mock Binance parser should fall back to last price for premium");
assert.equal(mockBinanceSnapshot.points[0].callSymbol, "BTC-260628-68000-C", "mock Binance parser should expose call symbols for node info");
assert.equal(mockBinanceSnapshot.points[0].putSymbol, "BTC-260628-68000-P", "mock Binance parser should expose put symbols for node info");
assert.equal(mockBinanceSnapshot.points[0].source, "Binance EAPI", "mock Binance parser should tag live source for node info");
assert.equal(mockBinanceSnapshot.points[1].callPremium, 920, "mock Binance parser should fall back to bid/ask midpoint");
assert.equal(numericMetadata(mockBinanceSnapshot.points[1], "callBid"), 900, "mock Binance parser should preserve call bid metadata");
assert.equal(numericMetadata(mockBinanceSnapshot.points[1], "callAsk"), 940, "mock Binance parser should preserve call ask metadata");
assert.equal(numericMetadata(mockBinanceSnapshot.points[1], "callSpread"), 40, "mock Binance parser should calculate call spread metadata");
assert.ok(numericMetadata(mockBinanceSnapshot.points[1], "callSpreadPct") > 0, "mock Binance parser should calculate call spread percentage metadata");
assert.equal(numericMetadata(mockBinanceSnapshot.points[1], "putBid"), 1170, "mock Binance parser should preserve put bid metadata");
assert.equal(numericMetadata(mockBinanceSnapshot.points[1], "putAsk"), 1190, "mock Binance parser should preserve put ask metadata");
assert.equal(numericMetadata(mockBinanceSnapshot.points[1], "putSpread"), 20, "mock Binance parser should calculate put spread metadata");
assert.ok(numericMetadata(mockBinanceSnapshot.points[1], "putSpreadPct") > 0, "mock Binance parser should calculate put spread percentage metadata");
assert.equal(mockBinanceSnapshot.points[1].gammaSource, "derived", "mock Binance parser should derive gamma when greeks are absent");
assert.ok(mockBinanceSnapshot.points[1].gamma > 0, "derived gamma should be positive");
assert.ok(mockBinanceSnapshot.points.every((point) => point.callPremium > 0 || point.putPremium > 0), "mock Binance parser should skip zero-filled live points");
assert.ok(calculateGravity(mockBinanceSnapshot).totalMass > 0, "mock Binance snapshot should have positive gravity mass");

const staleTradeSnapshot = buildBinanceOptionsSnapshot({
  underlying: "BTCUSDT",
  now: new Date("2026-06-04T00:00:00.000Z"),
  exchangeInfo: {
    optionSymbols: [
      { symbol: "BTC-260628-72000-C", underlying: "BTCUSDT", strikePrice: "72000", side: "CALL" },
      { symbol: "BTC-260628-72000-P", underlying: "BTCUSDT", strikePrice: "72000", side: "PUT" }
    ]
  },
  ticker: [
    { symbol: "BTC-260628-72000-C", lastPrice: "8890", bidPrice: "10", askPrice: "15", openInterest: "5", volume: "3", underlyingPrice: "69000" },
    { symbol: "BTC-260628-72000-P", lastPrice: "9000", openInterest: "5", volume: "1", underlyingPrice: "69000" }
  ],
  mark: [{ symbol: "BTC-260628-72000-P", markPrice: "8300", gamma: "0.001" }]
});
assert.equal(staleTradeSnapshot.points[0].callPremium, 12.5, "order-book mid should outrank a stale last-trade price");
assert.equal(staleTradeSnapshot.points[0].callPremiumSource, "bid-ask-mid", "premium source should report the order-book mid");
assert.equal(staleTradeSnapshot.points[0].putPremium, 8300, "mark price should outrank a stale last-trade price when the book is empty");
assert.equal(staleTradeSnapshot.points[0].putPremiumSource, "mark", "premium source should report the mark fallback");
assert.equal(staleTradeSnapshot.points[0].gammaSource, "live", "gamma from the mark endpoint should count as live greeks");

const visualModel = createVisualModel(mockBinanceSnapshot, { strikeSteps: 11 });
assert.ok(Math.min(...visualModel.prices) >= mockBinanceSnapshot.underlying * 0.75, "visual normalization should clip low strikes around the underlying");
assert.ok(Math.max(...visualModel.prices) <= mockBinanceSnapshot.underlying * 1.25, "visual normalization should clip high strikes around the underlying");
assert.ok(Math.max(...visualModel.expirations) <= 30, "visual normalization should show only expirations up to one month ahead");
assert.ok(visualModel.snapshot.points.length > 0, "generated visual grid should have valid displayed cells");
assert.ok(calculateGravity(visualModel.snapshot).totalMass > 0, "gravity totalMass should stay positive on mock live visual data");
const denseVisualModel = createVisualModel(mockBinanceSnapshot);
assert.ok(denseVisualModel.prices.length > 31, "visual normalization should use a denser strike grid for smoother surfaces");
assert.ok(denseVisualModel.prices.includes(70000), "visual normalization should preserve raw displayed strikes inside the dense grid");
assert.ok(denseVisualModel.maxMass > 0, "visual normalization should expose mass scale for heat visualization");
assert.ok(denseVisualModel.maxGamma > 0, "visual normalization should expose gamma scale for ridge visualization");
assert.ok(numericMetadata(denseVisualModel, "maxSpreadPct") > 0, "visual normalization should expose max bid/ask spread percentage scale");
assert.ok(numericMetadata(denseVisualModel, "maxBlackScholesDeviationPct") > 0, "visual normalization should expose max Black-Scholes deviation scale");
const spreadCell = denseVisualModel.cells.find((cell) => cell.price === 70000 && cell.expirationDays === mockBinanceSnapshot.points[1].expirationDays);
assert.ok(spreadCell, "visual normalization should keep a visible cell for the spread fixture");
assert.equal(numericMetadata(spreadCell, "callSpread"), 40, "visual cells should preserve call spread metrics");
assert.equal(numericMetadata(spreadCell, "putSpread"), 20, "visual cells should preserve put spread metrics");
assert.ok(numericMetadata(spreadCell, "callSpreadPct") > 0, "visual cells should calculate call spread percentage metrics");
assert.ok(numericMetadata(spreadCell, "putSpreadPct") > 0, "visual cells should calculate put spread percentage metrics");
assert.ok(numericMetadata(spreadCell, "impliedVolatility") > 0, "visual cells should calculate implied volatility");
assert.ok(numericMetadata(spreadCell, "blackScholesCall") > 0, "visual cells should calculate Black-Scholes call value");
assert.ok(numericMetadata(spreadCell, "blackScholesPut") > 0, "visual cells should calculate Black-Scholes put value");
assert.ok(Math.abs(numericMetadata(spreadCell, "callBlackScholesDeviationPct")) > 0, "visual cells should calculate call Black-Scholes deviation");
assert.ok(Math.abs(numericMetadata(spreadCell, "putBlackScholesDeviationPct")) > 0, "visual cells should calculate put Black-Scholes deviation");
assert.ok(["call", "put", "both"].includes(stringMetadata(spreadCell, "blackScholesDeviationSide")), "visual cells should identify the Black-Scholes deviation side");
assert.ok(
  denseVisualModel.snapshot.points.some(
    (point) =>
      (optionalNumericMetadata(point, "callSpreadPct") ?? 0) > 0 &&
      (optionalNumericMetadata(point, "putSpreadPct") ?? 0) > 0 &&
      (optionalNumericMetadata(point, "impliedVolatility") ?? 0) > 0 &&
      Math.abs(optionalNumericMetadata(point, "callBlackScholesDeviationPct") ?? 0) > 0 &&
      Math.abs(optionalNumericMetadata(point, "putBlackScholesDeviationPct") ?? 0) > 0
  ),
  "visual points should carry spread and Black-Scholes deviation metrics into the rendered snapshot"
);

const sparseSnapshot = generateSyntheticSnapshot({
  underlying: 100,
  expirations: [7],
  priceSteps: 3,
  id: "sparse-visual"
});
sparseSnapshot.points = [
  {
    expirationDays: 7,
    timeIndex: 0,
    price: 75,
    callPremium: 10,
    putPremium: 6,
    gamma: 0.02,
    openInterest: 0,
    volume: 0,
    source: "mock"
  },
  {
    expirationDays: 7,
    timeIndex: 0,
    price: 125,
    callPremium: 0,
    putPremium: 10,
    gamma: 0.02,
    openInterest: 0,
    volume: 0,
    source: "mock"
  }
];
sparseSnapshot.prices = [75, 125];
const sparseVisual = createVisualModel(sparseSnapshot, { strikeSteps: 31 });
assert.ok(sparseVisual.cells.some((cell) => cell.callPremium === undefined), "missing premium cells should remain absent instead of being zero-filled");
assert.ok(!sparseVisual.cells.some((cell) => cell.callPremium === 0 || cell.putPremium === 0), "visual grid should not write zero premiums into missing cells");
assert.ok(sparseVisual.snapshot.points.length > 0, "sparse visual grid should still include valid nearby cells");

const anomalySnapshot = generateSyntheticSnapshot({
  underlying: 100,
  expirations: [7],
  priceSteps: 9,
  id: "anomaly-visual"
});
anomalySnapshot.points = anomalySnapshot.points.map((point) => ({
  ...point,
  callPremium: point.price === 100 ? 40 : 10,
  putPremium: 8
}));
const anomalyVisual = createVisualModel(anomalySnapshot, { strikeSteps: 17 });
assert.ok(anomalyVisual.maxAnomalyScore > 0, "visual normalization should calculate premium anomaly scores");
assert.ok(anomalyVisual.snapshot.points.some((point) => (point.anomalyScore ?? 0) > 0 && point.anomalySide === "call"), "visual points should identify call premium above local norm");
assert.ok(numericMetadata(anomalyVisual, "maxBlackScholesDeviationPct") > 0, "visual normalization should calculate Black-Scholes deviation for premium outliers");
assert.ok(
  anomalyVisual.snapshot.points.some((point) => Math.abs(optionalNumericMetadata(point, "callBlackScholesDeviationPct") ?? 0) > 0),
  "visual points should expose premium Black-Scholes deviation"
);
assert.ok(
  anomalyVisual.snapshot.points.some(
    (point) =>
      (point.anomalyScore ?? 0) > 0 &&
      point.anomalySide === "call" &&
      Math.abs(optionalNumericMetadata(point, "callBlackScholesDeviationPct") ?? 0) > 0
  ),
  "visual points should preserve anomaly data together with Black-Scholes deviation metrics for drill-down"
);
assert.equal(ANOMALY_BANDS.length, 3, "anomaly severity should map to three absolute bands");
assert.equal(anomalyBandFor(0.2), undefined, "scores below the +35% threshold should not map to a band");
assert.equal(anomalyBandFor(0.4)?.id, "warm", "+35-50% scores should map to the warm band");
assert.equal(anomalyBandFor(0.7)?.id, "hot", "+50-100% scores should map to the hot band");
assert.equal(anomalyBandFor(1.6)?.id, "extreme", "+100% scores should map to the extreme band");
assert.ok(
  anomalyVisual.snapshot.points.some((point) => anomalyBandFor(point.anomalyScore) !== undefined),
  "anomalous visual points should land inside an absolute severity band"
);

const fallbackSnapshot = await loadBinanceOptionsSnapshot({
  underlying: "BTCUSDT",
  fetchImpl: async () => {
    throw new Error("offline smoke");
  }
});
assert.equal(fallbackSnapshot.dataMode, "fallback", "Binance loader should return synthetic fallback on network errors");
assert.ok(fallbackSnapshot.points.length > 0, "fallback snapshot should still contain option points");

const capturedUrls: string[] = [];
const mockedLoaderSnapshot = await loadBinanceOptionsSnapshot({
  underlying: "BTCUSDT",
  apiBase: "/api/binance",
  fetchImpl: async (input) => {
    capturedUrls.push(String(input));
    if (String(input).includes("exchangeInfo")) {
      return new Response(
        JSON.stringify({
          optionSymbols: [
            { symbol: "BTC-260628-68000-C", underlying: "BTCUSDT", strikePrice: "68000", side: "CALL" },
            { symbol: "BTC-260628-68000-P", underlying: "BTCUSDT", strikePrice: "68000", side: "PUT" }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify([
        { symbol: "BTC-260628-68000-C", markPrice: "1234", openInterest: "10", volume: "5", underlyingPrice: "69000" },
        { symbol: "BTC-260628-68000-P", markPrice: "456", openInterest: "12", volume: "7", underlyingPrice: "69000" }
      ]),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }
});

assert.equal(mockedLoaderSnapshot.dataMode, "live", "loader should use live mode with mocked local API");
assert.ok(capturedUrls.some((url) => url.startsWith("/api/binance/eapi/v1/exchangeInfo")), "loader should call the local Binance proxy endpoint");
assert.ok(capturedUrls.some((url) => url.startsWith("/api/binance/eapi/v1/ticker?underlying=BTCUSDT")), "loader should call the local ticker endpoint");
assert.equal(mockedLoaderSnapshot.points.length, 1, "mocked loader should pair the call and put into a single node");

const offlineHtml = readFileSync(new URL("../public/offline.html", import.meta.url), "utf8");
const viteConfig = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
const mainSource = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const binanceLoader = readFileSync(new URL("../src/data/binanceOptions.ts", import.meta.url), "utf8");
const sceneSource = readFileSync(new URL("../src/visualization/scene.ts", import.meta.url), "utf8");
const visualModelSource = readFileSync(new URL("../src/visualization/visualModel.ts", import.meta.url), "utf8");
const readmeSource = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const specSource = readFileSync(new URL("../Options_Gravity_Engine_Spec.md", import.meta.url), "utf8");
const runtimeFoundationSource = [
  optionalSource("../src/runtime.ts"),
  optionalSource("../src/runtime/marketRuntime.ts"),
  optionalSource("../src/runtime/refreshRuntime.ts"),
  optionalSource("../src/runtime/snapshotHistory.ts"),
  optionalSource("../src/data/runtime.ts"),
  optionalSource("../src/core/runtime.ts")
].join("\n");
const futuresFoundationSource = [
  optionalSource("../src/data/futures.ts"),
  optionalSource("../src/data/binanceFutures.ts"),
  optionalSource("../src/data/futuresFeed.ts"),
  optionalSource("../src/core/futures.ts"),
  optionalSource("../src/runtime/futuresFeed.ts")
].join("\n");
const offlineChecks = [
  "Options Gravity Viewer",
  "<canvas",
  "loadBinanceOptionsSnapshot",
  "buildBinanceOptionsSnapshot",
  "optionContracts",
  "Live Binance",
  "Fallback synthetic",
  "generateSyntheticSnapshot",
  "calculateEquilibriumCurve",
  "calculateGravity",
  "buildVisualSnapshot",
  "resolveVisualPremium",
  "Call premium",
  "Put premium",
  "Equilibrium valley",
  "Node info",
  "bindMouseRotation",
  "rotationYaw",
  "pointerdown",
  "findNearestNode",
  "Call symbol",
  "Put symbol",
  "mini-info",
  "renderMiniInfo",
  "exposeFirstNode",
  "Center of mass",
  "Expiration / time",
  "Strike / underlying price",
  "Premium",
  "Underlying",
  "Value",
  "Mass / gamma heat",
  "Spread / Black-Scholes deviation",
  "interpolated visual",
  "Offline fallback",
  "selected-info",
  "BINANCE_EAPI_BASE",
  "/api/binance"
];

for (const expectedContent of offlineChecks) {
  assert.ok(offlineHtml.includes(expectedContent), `offline fallback should include ${expectedContent}`);
}

assert.ok(viteConfig.includes('"/api/binance"'), "Vite dev server should expose a local Binance proxy route");
assert.ok(viteConfig.includes("https://eapi.binance.com"), "Vite proxy should target Binance EAPI");
assert.ok(viteConfig.includes("rewrite"), "Vite proxy should rewrite the local API prefix");
assert.ok(binanceLoader.includes('const BINANCE_EAPI_BASE = "/api/binance"'), "Vite UI loader should use local proxy by default");
assert.ok(binanceLoader.includes("Promise.all"), "Binance loader should keep exchangeInfo and ticker requests concurrent");
assert.ok(binanceLoader.includes("encodeURIComponent(requestedUnderlying)"), "Binance loader should encode the requested ticker underlying");
assert.ok(binanceLoader.includes("buildBinanceOptionsSnapshot"), "Binance loader should keep parsing separated from fetch lifecycle");
assert.ok(binanceLoader.includes("generateSyntheticSnapshot"), "Binance loader should keep the synthetic fallback path");
assert.ok(binanceLoader.includes('dataMode: "fallback"'), "Binance loader should mark network failures as fallback mode");
assert.ok(binanceLoader.includes("firstPositive("), "Binance parser should keep positive premium fallback selection");
assert.ok(binanceLoader.includes("bidAskMid"), "Binance parser should keep bid/ask midpoint premium fallback");
assert.ok(binanceLoader.includes("callSpread"), "Binance parser should preserve call spread metadata");
assert.ok(binanceLoader.includes("putSpread"), "Binance parser should preserve put spread metadata");
assert.ok(binanceLoader.includes("callSpreadPct"), "Binance parser should preserve call spread percentage metadata");
assert.ok(binanceLoader.includes("putSpreadPct"), "Binance parser should preserve put spread percentage metadata");

const docsContract = `${readmeSource}\n${specSource}`;
assert.ok(/controlled refresh/i.test(docsContract), "docs should identify controlled refresh as the next runtime foundation status");
assert.ok(/futures feed foundation/i.test(docsContract), "docs should identify the futures feed foundation status");
assert.ok(/prerequisite for Lead-Lag/i.test(docsContract), "docs should mark controlled refresh and futures feed as prerequisites for Lead-Lag");

if (
  hasExportedContract(runtimeFoundationSource, [
    "MarketRuntime",
    "RuntimeSnapshot",
    "SnapshotHistory",
    "createMarketRuntime",
    "createRuntime",
    "createSnapshotHistory",
    "refreshMarketData",
    "controlledRefresh"
  ])
) {
  assert.ok(/refresh/i.test(runtimeFoundationSource), "runtime API should expose a refresh lifecycle");
  assert.ok(/snapshot/i.test(runtimeFoundationSource), "runtime API should preserve normalized snapshots");
  assert.ok(/history/i.test(runtimeFoundationSource), "runtime API should preserve snapshot history for movement metrics");
  assert.ok(/timestamp|updatedAt|asOf|receivedAt/i.test(runtimeFoundationSource), "runtime API should carry snapshot timing");
  assert.ok(/live|fallback|stale|partial|error/i.test(runtimeFoundationSource), "runtime API should expose runtime health states");
  if (/setInterval/i.test(runtimeFoundationSource)) {
    assert.ok(/clearInterval|AbortController|abort\(/i.test(runtimeFoundationSource), "controlled runtime refresh should be stoppable");
  }
}

if (
  hasExportedContract(futuresFoundationSource, [
    "FuturesSnapshot",
    "FuturesTick",
    "FuturesFeed",
    "loadFuturesSnapshot",
    "loadBinanceFuturesSnapshot",
    "buildFuturesSnapshot",
    "createFuturesFeed"
  ])
) {
  assert.ok(/futures|underlying/i.test(futuresFoundationSource), "futures API should identify futures or underlying data");
  assert.ok(/price|markPrice|indexPrice|lastPrice/i.test(futuresFoundationSource), "futures API should expose a usable futures price");
  assert.ok(/timestamp|eventTime|updatedAt|asOf|receivedAt/i.test(futuresFoundationSource), "futures API should expose timing for Lead-Lag alignment");
  assert.ok(/source|status|live|fallback|stale|partial|error/i.test(futuresFoundationSource), "futures API should expose source or health status");
}

const sceneDisposeBeforeCreate = mainSource.indexOf("currentScene?.dispose()");
const sceneCreateAssignment = mainSource.indexOf("createOptionsScene(");
assert.ok(mainSource.includes("ViewerScene"), "main should track the current ViewerScene lifecycle handle");
assert.ok(sceneDisposeBeforeCreate >= 0, "main should dispose the current scene before rendering a replacement scene");
assert.ok(sceneCreateAssignment >= 0 && mainSource.includes("currentScene"), "main should store the new ViewerScene returned by createOptionsScene");
assert.ok(
  sceneDisposeBeforeCreate < sceneCreateAssignment,
  "main should dispose the previous scene before assigning the replacement ViewerScene"
);

assert.ok(!sceneSource.includes('point ? point[premiumKey] : 0'), "scene surface builder should not zero-fill missing premium points");
assert.ok(sceneSource.includes("createVisualModel"), "scene should use normalized/resampled visual terrain");
assert.ok(sceneSource.includes("createUnderlyingMarker"), "scene should include an underlying marker");
assert.ok(sceneSource.includes("createMassHeatLayer"), "scene should include a mass/gamma heat layer");
assert.ok(sceneSource.includes("createGammaRidge"), "scene should include a gamma ridge layer");
assert.ok(sceneSource.includes("createSpreadDeviationLayer"), "scene should include a spread and Black-Scholes deviation visualization layer");
assert.ok(sceneSource.includes("callSpreadPct"), "scene should render call spread percentage metrics");
assert.ok(sceneSource.includes("putSpreadPct"), "scene should render put spread percentage metrics");
assert.ok(sceneSource.includes("callBlackScholesDeviationPct"), "scene should render call Black-Scholes deviation metrics");
assert.ok(sceneSource.includes("putBlackScholesDeviationPct"), "scene should render put Black-Scholes deviation metrics");
assert.ok(sceneSource.includes("blackScholesDeviationSide"), "scene should render Black-Scholes deviation side metadata");
assert.ok(sceneSource.includes("Spread / Black-Scholes deviation"), "scene should label the spread and Black-Scholes deviation layer");
assert.ok(sceneSource.includes("createPremiumAnomalyHeatmap"), "scene should keep the premium anomaly layer alongside spread and Black-Scholes deviation");
assert.ok(sceneSource.includes("createAnomalyBeacons"), "scene should raise anomaly beacons above the premium surfaces");
assert.ok(sceneSource.includes("focusPoint"), "scene should expose focusPoint so the anomaly list can fly the camera to a node");
const sceneDeclutterSource = `${mainSource}\n${sceneSource}`;
const viewerSceneInterface = interfaceBody(sceneSource, "ViewerScene");
const sceneUpdaterNames = ["updateDeclutterOptions", "setDeclutterOptions", "updateOptions"];
const sceneUpdaterPattern = /(?:updateDeclutterOptions|setDeclutterOptions|updateOptions)\??\s*[:=]/;
const sceneUpdaterImplementationPattern = /(?:const\s+(?:updateDeclutterOptions|setDeclutterOptions|updateOptions)\s*=|return\s*{[\s\S]*?(?:updateDeclutterOptions|setDeclutterOptions|updateOptions)\s*:)/;
const sceneUpdaterCallPattern = /scene\??\.(?:updateDeclutterOptions|setDeclutterOptions|updateOptions)\??\(/g;
const cameraStateApiNames = ["getCameraState", "captureCameraState", "readCameraState"];
const cameraRestoreApiNames = ["setCameraState", "restoreCameraState", "applyCameraState"];
const cameraResetApiNames = ["resetCamera", "resetCameraState"];
const cameraChangeApiNames = ["onCameraChange", "addCameraChangeListener"];
const cameraCapturePattern = /(?:currentScene|scene|cameraScene)\??\.(?:getCameraState|captureCameraState|readCameraState)\??\(/g;
const cameraRestorePattern = /(?:currentScene|scene|cameraScene)\??\.(?:setCameraState|restoreCameraState|applyCameraState)\??\(/g;
assert.ok(
  /Layer Focus|layerFocus|layer-focus|Density Budget|densityBudget|density-budget|SceneOptions|ViewerSceneOptions/.test(sceneDeclutterSource),
  "scene should expose Layer Focus / Density Budget controls or scene options"
);
assert.ok(/layerMode/.test(sceneDeclutterSource), "scene declutter contract should include a layerMode string");
assert.ok(/detail/.test(sceneDeclutterSource), "scene declutter contract should include a detail string");
assert.ok(/maxInfoNodes/.test(sceneDeclutterSource), "scene declutter contract should cap default info-node density with maxInfoNodes");
assert.ok(
  sceneUpdaterNames.some((name) => new RegExp(`${name}\\??\\s*:`).test(viewerSceneInterface)),
  "ViewerScene should expose updateDeclutterOptions or an equivalent mode-switch updater"
);
assert.ok(sceneUpdaterImplementationPattern.test(sceneSource), "createOptionsScene should implement a mode-switch updater on the ViewerScene handle");
const updaterCallIndexes = [...mainSource.matchAll(sceneUpdaterCallPattern)].map((match) => match.index ?? -1).filter((index) => index >= 0);
const firstUpdaterCall = updaterCallIndexes.length ? Math.min(...updaterCallIndexes) : -1;
const recreateFallbackCall = mainSource.indexOf("rerenderCurrentScene(");
assert.ok(firstUpdaterCall >= 0, "main should call a scene updater for Layer Focus / Density Budget changes");
assert.ok(recreateFallbackCall >= 0, "main should keep a recreate fallback for scenes without a mode-switch updater");
assert.ok(
  firstUpdaterCall < recreateFallbackCall,
  "main should use the scene updater before falling back to scene recreation"
);
const updaterImplementationStart = sceneSource.search(sceneUpdaterImplementationPattern);
const updaterImplementationSource = updaterImplementationStart >= 0 ? sceneSource.slice(updaterImplementationStart, updaterImplementationStart + 2400) : "";
assert.ok(
  !/new\s+THREE\.WebGLRenderer|new\s+OrbitControls|new\s+THREE\.PerspectiveCamera|createOptionsScene\(/.test(updaterImplementationSource),
  "scene mode-switch updater should preserve camera/controls/renderer instead of recreating the scene"
);
assert.ok(
  /camera/.test(sceneSource) && /controls/.test(sceneSource) && /renderer/.test(sceneSource),
  "scene should keep camera, controls, and renderer as stable scene resources"
);
assert.ok(
  /transition|fade|smooth/i.test(sceneSource) || /opacity[\s\S]{0,120}THREE\.MathUtils\.lerp|THREE\.MathUtils\.lerp[\s\S]{0,120}opacity/.test(sceneSource),
  "scene layer switching should include smooth opacity/fade/transition behavior or wording"
);
assert.ok(
  cameraStateApiNames.some((name) => new RegExp(`${name}\\??\\s*:`).test(viewerSceneInterface)),
  "ViewerScene should expose getCameraState or an equivalent camera capture API"
);
assert.ok(
  cameraRestoreApiNames.some((name) => new RegExp(`${name}\\??\\s*:`).test(viewerSceneInterface)),
  "ViewerScene should expose setCameraState or an equivalent camera restore API"
);
assert.ok(
  cameraResetApiNames.some((name) => new RegExp(`${name}\\??\\s*:`).test(viewerSceneInterface)),
  "ViewerScene should expose resetCamera or an equivalent explicit reset API"
);
assert.ok(
  cameraChangeApiNames.some((name) => new RegExp(`${name}\\??\\s*:`).test(viewerSceneInterface)),
  "ViewerScene should expose a camera-change subscription API for persistence"
);
assert.ok(/ViewerCameraState/.test(sceneSource), "scene should export a serializable camera-state contract");
assert.ok(/position/.test(viewerSceneInterface + sceneSource) && /target/.test(viewerSceneInterface + sceneSource), "camera state should preserve camera position and controls target");
assert.ok(/zoom/.test(viewerSceneInterface + sceneSource), "camera state should preserve zoom");
assert.ok(/createCameraState|vectorToCameraVector/.test(sceneSource), "scene should create camera-state snapshots from camera and controls");
assert.ok(/applyCameraState/.test(sceneSource), "scene should apply restored camera state back to camera and controls");
assert.ok(/defaultCameraState/.test(sceneSource), "scene should keep an initial default camera state for explicit reset");
assert.ok(/controls\.addEventListener\(\s*["']change["']/.test(sceneSource), "scene should notify camera persistence from OrbitControls changes");
assert.ok(
  /cameraChangeCallbacks|camera change|onCameraChange|addCameraChangeListener/i.test(sceneSource),
  "scene should keep camera-change callbacks separate from layer switching"
);
assert.ok(/CAMERA_STORAGE_KEY|camera[-.]state|cameraState/i.test(mainSource), "main should define a stable camera persistence key or runtime state");
assert.ok(/localStorage\.getItem\(/.test(mainSource), "main should read persisted camera state from localStorage on startup or scene creation");
assert.ok(/localStorage\.setItem\(/.test(mainSource), "main should write camera state to localStorage when the camera changes");
assert.ok(/JSON\.parse\(/.test(mainSource), "main should parse stored camera state as structured data");
assert.ok(/JSON\.stringify\(/.test(mainSource), "main should store camera state as structured data");
assert.ok(
  /(?:onCameraChange|addCameraChangeListener)/.test(mainSource) && /startCameraPersistence|changeHandler|cameraChangeCleanup/.test(mainSource),
  "main should subscribe to live camera changes for persistence"
);
assert.ok(
  cameraCapturePattern.test(mainSource) || /readSceneCameraState|persistCurrentCameraState/.test(mainSource),
  "main should capture camera state before refresh or underlying scene replacement"
);
assert.ok(
  cameraRestorePattern.test(mainSource) || /restoreCameraState\(currentScene\)|applyCameraState\(scene/.test(mainSource),
  "main should restore camera state after refresh or underlying scene replacement"
);
assert.ok(
  sourceIncludesAny(mainSource, [/id=["']reset-camera["']/, /#reset-camera/, />\s*Reset camera\s*</i, /Reset camera/]),
  "main should render a Reset camera button"
);
assert.ok(
  sourceIncludesAny(mainSource, [/resetCameraButton/, /querySelector<[^>]+>\(["']#reset-camera["']\)/, /getElementById\(["']reset-camera["']\)/]),
  "main should bind the Reset camera button"
);
assert.ok(
  sourceIncludesAny(mainSource, [/\.(?:resetCamera|resetCameraState)\??\(/]),
  "main should call the scene camera reset API only from the explicit reset control"
);
assert.ok(
  /localStorage\.removeItem\([^)]*CAMERA_STORAGE_KEY|lastCameraStateJson\s*=\s*undefined|clearPersistedCamera|resetPersistedCamera/i.test(mainSource),
  "reset camera should clear or replace the persisted camera state"
);
assert.ok(
  /mode|layerMode|detail|enabled|visible/.test(sceneSource.slice(Math.max(0, sceneSource.indexOf("createMassHeatLayer") - 500), sceneSource.indexOf("createInfoNodes"))),
  "scene should gate heavy visualization layers through focus/detail options instead of always enabling every heavy layer"
);
assert.ok(sceneSource.includes("createAxisGuides"), "scene should include axis guides");
assert.ok(sceneSource.includes("Expiration / days"), "scene should label the expiration axis");
assert.ok(sceneSource.includes("Strike / underlying price"), "scene should label the strike axis");
assert.ok(sceneSource.includes("Premium"), "scene should label the premium axis");
assert.ok(sceneSource.includes("window.cancelAnimationFrame(frameId)"), "scene dispose should cancel the render loop");
assert.ok(sceneSource.includes("resizeObserver.disconnect()"), "scene dispose should disconnect resize observation");
assert.ok(sceneSource.includes("controls.dispose()"), "scene dispose should release OrbitControls resources");
assert.ok(sceneSource.includes('removeEventListener("pointermove"'), "scene dispose should remove pointermove listeners");
assert.ok(sceneSource.includes('removeEventListener("click"'), "scene dispose should remove click listeners");
assert.ok(sceneSource.includes('removeEventListener("pointerleave"'), "scene dispose should remove pointerleave listeners");
assert.ok(!sceneSource.includes("node-tooltip"), "scene should not create cursor tooltip DOM");
assert.ok(!sceneSource.includes("createTooltip"), "scene should not require cursor tooltip creation");
assert.ok(!sceneSource.includes("showTooltip"), "scene should not require cursor tooltip rendering");
assert.ok(!sceneSource.includes("tooltip.remove()"), "scene dispose should not remove absent tooltip DOM");
assert.ok(sceneSource.includes("createSelectedPanel(container)"), "scene should create the selected-node panel");
assert.ok(sceneSource.includes("renderSelectedPanel(selectedPanel"), "scene hover/click handling should update the selected-node panel");
assert.ok(
  /handlePointerMove[\s\S]{0,180}updateSelectedPanelFromPointer/.test(sceneSource),
  "scene hover handling should drive the selected-node panel"
);
assert.ok(
  /handlePointerLeave[\s\S]{0,160}defaultSelectedPanel\(\)/.test(sceneSource),
  "scene pointer leave without a pinned node should restore the default selected-node panel"
);
assert.ok(sceneSource.includes("selectedPanel.remove()"), "scene dispose should remove selected-node DOM");
assert.ok(sceneSource.includes("disposeObject3DResources(scene)"), "scene dispose should release object geometry/material/texture resources");
assert.ok(sceneSource.includes("renderer.renderLists.dispose()"), "scene dispose should release renderer render-list caches");
assert.ok(sceneSource.includes("renderer.dispose()"), "scene dispose should release WebGL renderer resources");
assert.ok(/renderer\.domElement\.(?:parentNode|parentElement)\?\.removeChild\(renderer\.domElement\)/.test(sceneSource), "scene dispose should safely detach the renderer canvas");
assert.ok(/let\s+disposed\s*=\s*false/.test(sceneSource), "scene dispose should track whether it has already run");
assert.ok(/if\s*\(\s*disposed\s*\)\s*return/.test(sceneSource), "scene dispose should be safe to call more than once");
assert.ok(/disposed\s*=\s*true/.test(sceneSource), "scene dispose should mark the scene as disposed before releasing resources");

assert.ok(visualModelSource.includes("DEFAULT_STRIKE_WINDOW_PCT"), "visual model should keep strike-window clipping configurable");
assert.ok(visualModelSource.includes("DEFAULT_MAX_EXPIRATION_DAYS"), "visual model should keep near-expiration filtering configurable");
assert.ok(visualModelSource.includes("createStrikeGrid"), "visual model should keep dense strike-grid construction");
assert.ok(visualModelSource.includes("rawStrikes"), "visual model should preserve raw strikes in the visual grid");
assert.ok(visualModelSource.includes("resolvePremium"), "visual model should keep localized premium resolution");
assert.ok(visualModelSource.includes('source: "interpolated"'), "visual model should tag interpolated premiums");
assert.ok(!visualModelSource.includes("?? 0,"), "visual model should not broadly zero-fill absent optional cell values");
assert.ok(visualModelSource.includes("assignSpreadDeviationMetrics"), "visual model should calculate spread/deviation enrichment");
assert.ok(visualModelSource.includes("impliedVolatility"), "visual model should calculate implied volatility");
assert.ok(visualModelSource.includes("blackScholesCall"), "visual model should calculate Black-Scholes call values");
assert.ok(visualModelSource.includes("blackScholesPut"), "visual model should calculate Black-Scholes put values");
assert.ok(visualModelSource.includes("callBlackScholesDeviationPct"), "visual model should expose call Black-Scholes deviation metrics");
assert.ok(visualModelSource.includes("putBlackScholesDeviationPct"), "visual model should expose put Black-Scholes deviation metrics");
assert.ok(visualModelSource.includes("maxSpreadPct"), "visual model should expose a spread percentage scale");
assert.ok(visualModelSource.includes("maxBlackScholesDeviationPct"), "visual model should expose a Black-Scholes deviation scale");
assert.ok(visualModelSource.includes("calculatePointMass"), "visual model should keep mass derivation for heat layers");
assert.ok(!/ctx\.(?:fillStyle|strokeStyle)\s*=\s*["'`](?:black|#000(?:000)?|rgba\(\s*0\s*,\s*0\s*,\s*0\s*,[^"'`]*|rgb\(\s*0\s*,\s*0\s*,\s*0\s*\))/.test(sceneSource), "scene text labels should not use a black canvas label background");
assert.ok(!/ctx\.fillRect\(/.test(sceneSource), "scene text labels should not paint an opaque background rectangle");

console.log("Smoke checks passed: Binance parser, spread/Black-Scholes metrics, equilibrium, gravity, fallback, and offline markers are valid.");
