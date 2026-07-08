# Options Gravity Viewer

Minimal TypeScript + Vite + Three.js MVP for the Options Gravity Engine specification.

The app loads public Binance European Options data through the local Vite dev proxy at `/api/binance`. It does not use API keys, PostgreSQL, private secrets, or any trading execution system. If Binance is unavailable, the network is blocked, or the exchange returns no usable option chain data, the viewer falls back to synthetic data.

Live Binance option chains are sparse and irregular: many strikes or expirations can be missing one side of the premium pair. The viewer therefore does not render raw contracts directly as a mesh. It clips strikes around the current underlying, limits the first-screen expirations to the next month, builds a dense expiration x strike visual grid, preserves raw displayed strikes inside that grid, interpolates only from nearby positive premiums, and leaves missing cells absent instead of zero-filling them.

## What is included

- Public Binance Options market-data loader using local dev endpoints `/api/binance/eapi/v1/exchangeInfo` and `/api/binance/eapi/v1/ticker?underlying=BTCUSDT`, proxied by Vite to `https://eapi.binance.com`.
- Resilient parser that pairs call/put contracts by expiration and strike, reads premium from mark/last/bid/ask/price fallbacks, and derives gamma when greeks are absent.
- Synthetic option chain fallback with expiration grid, price grid, call premium, put premium, gamma, open interest, and volume.
- Equilibrium valley calculation using the minimum `abs(callPremium - putPremium)` for each expiration slice.
- Gravity calculation with `mass = openInterest * gamma * volume`, center of mass, velocity, and acceleration across synthetic snapshots.
- Normalized/resampled visual terrain for live data, with clipped strikes, next-month expirations, positive-premium interpolation, absent missing cells, compressed premium height, readable axes, and an underlying marker.
- Stage 2 visualization layers from the product roadmap: mass/gamma heat on the price-time floor, premium anomaly heatmap for premiums above local norm, gamma ridge migration line, equilibrium trajectory, and center-of-mass marker.
- Three.js viewer with call and put premium surfaces, wire/grid edges, smaller hover/click node markers, OrbitControls mouse rotation/zoom, and node info for symbol, call/put symbols, expiration, strike, premiums, gamma, OI, volume, mass, source, and live/interpolated/derived value status.
- Layer switches preserve the current camera and controls state and should transition smoothly instead of rebuilding the viewer.
- Camera position persists across mode switches, refreshes, coin changes, and page reloads; it resets only through the Reset camera button.
- Anomaly visibility layer: glowing beacons rise above the premium surfaces at anomalous strikes, colored by absolute severity bands (+35-50%, +50-100%, +100%+) that stay comparable across refreshes and coins; Anomaly focus mode dims the premium surfaces so beacons stand out.
- Top anomalies panel overlays the viewport with the hottest ranked anomalies (strike, expiry, side, % above local norm, live/interpolated); clicking a row flies the camera to that node and pins its detail panel.
- Static offline fallback at `public/offline.html` with a dependency-free clipped/interpolated pseudo-3D canvas projection, public Binance attempt, synthetic fallback, mouse drag rotation, smaller hover/click node info, mass/gamma heat, axis markers, underlying marker, and selected-node panels.
- Small smoke test for equilibrium, gravity, mock Binance parsing, visual normalization, missing-cell behavior, fallback behavior, and offline fallback checks.

## Next UI step

Layer Focus + Density Budget is the next visualization step. The viewer should let users switch focused layer modes and detail density so the first scene is not overloaded by every heavy layer at once, while preserving spread, Black-Scholes deviation, and anomaly metrics through mode changes and drill-down node panels.

## Next roadmap stage

Runtime + Real-Time Data Foundation is the next implementation step after the current MVP/Stage 2 visualization work and before Dealer Flow or Lead-Lag analytics.

Current status: controlled refresh and the futures feed foundation are the immediate prerequisite for Lead-Lag. This stage should establish refresh timing, futures/underlying timestamps, and snapshot health contracts before any Lead-Lag correlation or heat-map UI is required.

Scope:

- Runtime data loop for periodic option-chain refresh, snapshot timestamps, and stale-data state.
- Shared market-data model for normalized options, futures/underlying price, greeks, OI, volume, source, and missing/interpolated value status.
- In-memory snapshot history for center-of-mass, equilibrium, gamma ridge, and anomaly movement.
- Runtime health states for live, fallback, stale, partial, and error conditions.

Acceptance criteria:

- Viewer can refresh market data without rebuilding the scene from scratch or losing interaction state.
- Every rendered node can be traced back to raw, interpolated, derived, or synthetic source status.
- Snapshot history is sufficient to calculate velocity/acceleration from live or fallback data.
- Smoke checks cover parser normalization, stale/fallback handling, and snapshot history updates.

Agent handoff:

- Data agent owns runtime ingestion, normalization, snapshot history, and source/status flags.
- Visualization agent consumes normalized snapshots only and preserves current Stage 2 layers.
- QA agent extends smoke checks for refresh, stale data, fallback, and string/markdown regressions.
- Dealer Flow and Lead-Lag agents should wait for stable snapshot history and futures/underlying timestamps.

## Commands in this environment

This repo can be minimally checked with the bundled Node runtime, without npm/yarn/pnpm/corepack:

```bash
node --experimental-strip-types tests/smoke.ts
```

Then open `public/offline.html` directly in a browser, or serve the folder with any simple local server. The offline page has no external dependencies and will still try the same local Binance proxy route before falling back to synthetic data when the network is unavailable.

## Full Vite commands

Install dependencies:

```bash
npm install
```

Run the local viewer:

```bash
npm run dev
```

For the pinned local UI address used during development:

```bash
npm run dev -- --host 127.0.0.1 --port 5173
```

In dev, the browser requests Binance through Vite at `http://localhost:<port>/api/binance/...`, which avoids browser CORS failures while still using public no-key Binance EAPI data. The UI should show `Live Binance` when the dev server has network access; otherwise it shows `Fallback synthetic`.

Build the app:

```bash
npm run build
```

Run smoke checks:

```bash
npm run smoke
```

`npm test` runs the same smoke script.

## Manual MVP check

Open either `public/offline.html` or the Vite URL printed by `npm run dev`. The first screen should be the tool itself:

- Status panel shows `Live Binance`, `Loading`, or `Fallback synthetic`, plus underlying, last update, center of mass, and equilibrium. In Vite dev, `Live Binance` comes through the local `/api/binance` proxy.
- Blue and red surfaces represent call and put premium terrain.
- Yellow line marks the equilibrium valley.
- White marker shows the gravity center of mass.
- The Vite/Three.js version supports mouse drag, zoom, and rotate through OrbitControls.
- Hover or click visible nodes to inspect symbol, call/put symbols, expiration, strike, call/put premium, gamma, open interest, volume, mass, and source.
- The offline fallback supports mouse drag rotation on the canvas, larger visible info nodes, hover/click node info, and a fixed mini info panel without npm.
- Next UI pass: add Layer Focus + Density Budget controls so dense overlays can be focused by mode/detail without dropping spread, Black-Scholes deviation, or anomaly metrics from drill-down panels.
