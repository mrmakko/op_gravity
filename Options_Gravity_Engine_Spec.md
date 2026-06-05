# Options Gravity Engine
## Product Specification and Implementation Roadmap

### Vision

Build a real-time 3D options intelligence platform that transforms option chains into a dynamic terrain model.

Instead of analyzing tables, traders observe:

- Call premium surface
- Put premium surface
- Gamma surface
- Open Interest mass distribution
- Dealer hedge flows
- Call/Put equilibrium trajectory
- Futures interaction and lead-lag effects

The system should eventually support automated trading and delta-neutral portfolio management.

---

# Core Model

Axes:

- X = Time to expiration
- Y = Underlying price
- Z = Premium / Gamma / IV / Vega / Theta

The platform represents the options market as a continuously changing landscape.

---

# Major Components

## Surface Engine

Real-time generation of:

- Call surface
- Put surface
- Gamma surface
- Delta surface
- IV surface
- OI surface

Data source:

- Binance Options WebSocket
- Binance Futures WebSocket

---

## Equilibrium Trajectory Engine

For each expiration:

Find:

CallPremium(price,time)
=
PutPremium(price,time)

Produces:

Equilibrium Curve

This curve is projected into price-time space and displayed as a future trajectory.

Purpose:

Visual representation of market balance.

---

## Valley Detection Engine

Real markets rarely intersect perfectly.

Calculate:

distance(CallSurface, PutSurface)

Find local minima.

Produces:

- Equilibrium valleys
- Price attraction zones
- Potential support/resistance corridors

---

## Market Gravity Engine

Define market mass:

Mass =
OpenInterest × Gamma × Volume

Heavy regions become gravitational centers.

Calculate:

- Center of mass
- Mass movement velocity
- Mass acceleration

Purpose:

Identify migration of option risk before futures respond.

---

## Lead-Lag Engine

Measure relationship between:

- Futures
- Options

Continuously calculate:

Cross-correlation
Lag
Phase shift

Possible states:

- Options lead futures
- Futures lead options
- Neutral

Display as heat map over the terrain.

---

## Dealer Flow Engine

Estimate dealer hedging pressure.

Inputs:

- Gamma
- Delta
- OI

Output:

Expected hedge demand.

Visualized as vector fields flowing across the surface.

---

# Gravity-Based Trading Model

## Concept

Treat the options landscape as a potential field.

Price behaves as a particle.

The system calculates:

- Gradient
- Curvature
- Energy
- Momentum

Potential Energy:

PE = f(surface geometry)

Market seeks lower energy states.

---

## Signals

### Signal 1

Center of Mass Drift

Detect movement of risk concentration.

### Signal 2

Gamma Ridge Migration

Detect movement of maximum gamma regions.

### Signal 3

Dealer Flow Acceleration

Detect increasing hedge demand.

### Signal 4

Equilibrium Curve Migration

Detect movement of future balance zone.

### Signal 5

Lead-Lag Divergence

Detect situations where options move before futures.

---

# Delta Neutral Engine

Goal:

Predict future portfolio delta.

Instead of:

Current Delta

Use:

Expected Delta(t+n)

Generated from:

- Gamma surface
- Dealer flows
- Equilibrium migration
- Futures lag model

Allows proactive hedging.

---

# Visualization Layers

Layer 1:

Historical futures chart

Layer 2:

Current futures price

Layer 3:

Call surface

Layer 4:

Put surface

Layer 5:

Equilibrium curve

Layer 6:

Mass centers

Layer 7:

Dealer flow vectors

Layer 8:

Predicted trajectory

Layer 9:

Lead-lag heat map

Next UI step:

Layer Focus + Density Budget. The default scene should reduce object noise with focused layer modes, detail levels, and capped info-node density instead of activating every heavy layer at once. Spread, Black-Scholes deviation, and anomaly metrics must remain available across modes through hover/click drill-down.

---

# Technology Stack

Frontend:

- TypeScript
- Vite
- Three.js

Backend:

- Node.js
- TypeScript

Storage:

- PostgreSQL

Optional:

- ClickHouse for historical analytics

---

# Folder Structure

```

src/

core/
data/
surface/
gravity/
equilibrium/
dealer/
leadlag/
strategy/
visualization/
ui/
storage/
utils/

```

---

# Implementation Phases

## Phase 1

Market Data Foundation

Deliverables:

- Binance connection
- Options chain ingestion
- Futures ingestion
- Data normalization

---

## Phase 2

3D Surface Engine

Deliverables:

- Call surface
- Put surface
- Rotation
- Zoom
- Tooltips

---

## Phase 3

Equilibrium Curve

Deliverables:

- Surface intersection detection
- Valley detection
- Projection onto chart

---

## Phase 4

Gravity Model

Deliverables:

- Mass calculation
- Center tracking
- Velocity tracking
- Acceleration tracking

---

## Phase 4.5

Runtime + Real-Time Data Foundation

Position:

After MVP/Stage 2 visualization.
Before Dealer Flow and Lead-Lag analytics.

Current status:

Controlled refresh and the futures feed foundation are the immediate prerequisite for Lead-Lag. The runtime must establish refresh timing, futures/underlying timestamps, snapshot history, and health/source contracts before Lead-Lag correlation or heat-map UI work begins.

Deliverables:

- Runtime refresh loop
- Normalized option/futures snapshots
- Snapshot history for movement metrics
- Source/status flags for raw, interpolated, derived, and synthetic values
- Live/fallback/stale/partial/error health states
- Layer Focus + Density Budget UI contracts for mode/detail controls and capped default scene density

Acceptance criteria:

- Refresh updates data without resetting camera, hover, or selected node state
- Rendered nodes expose source/status and snapshot timestamp
- Velocity and acceleration can be calculated from snapshot history
- Smoke checks cover normalization, fallback, stale state, and snapshot updates
- Layer focus and density changes preserve spread, Black-Scholes deviation, and anomaly metrics in drill-down views

Agent handoff:

- Data agent: ingestion, normalization, runtime health, snapshot history
- Visualization agent: consume normalized snapshots and preserve Stage 2 layers
- QA agent: extend smoke checks and markdown/string regression checks
- Dealer Flow and Lead-Lag agents: start after stable snapshots and futures timestamps exist

---

## Phase 5

Dealer Flow Model

Deliverables:

- Gamma exposure
- Hedge pressure
- Vector field visualization

---

## Phase 6

Lead-Lag Analytics

Deliverables:

- Futures/options correlation
- Dynamic lag estimation
- Heat map visualization

---

## Phase 7

Delta Neutral Assistant

Deliverables:

- Forecast delta
- Hedge suggestions
- Risk dashboard

---

## Phase 8

Strategy Engine

Deliverables:

- Signal generation
- Backtesting
- Portfolio simulation

---

## Phase 9

Autonomous Trading

Deliverables:

- Position manager
- Risk controls
- Auto hedging
- Execution engine

---

# Long-Term Research

Potential future research directions:

- Topological analysis of option surfaces
- Curvature clustering
- Market energy conservation models
- Gravitational attractor mapping
- Surface anomaly detection
- Machine learning on terrain evolution
- Multi-exchange surface fusion
