import type { EquilibriumPoint, GravityResult, MarketSnapshot } from "../core/types";

export interface RefreshStatus {
  enabled: boolean;
  intervalMs: number;
  isRefreshing: boolean;
  lastStartedAt?: string;
  lastCompletedAt?: string;
  lastError?: string;
}

export function renderStatusPanel(
  snapshot: MarketSnapshot,
  gravity: GravityResult,
  equilibrium: EquilibriumPoint[],
  refreshStatus?: RefreshStatus
): string {
  const nearestEquilibrium = equilibrium[0];
  const anomalyCount = snapshot.points.filter((point) => (point.anomalyScore ?? 0) > 0).length;
  const wideSpreadCount = snapshot.points.filter((point) => (point.maxSpreadPct ?? 0) >= 0.1).length;
  const blackScholesDeviationCount = snapshot.points.filter((point) => (point.maxBlackScholesDeviationPct ?? 0) >= 0.25).length;
  const mode = snapshot.dataMode === "live" ? "Live Binance" : snapshot.dataMode === "loading" ? "Loading" : "Fallback synthetic";
  const updateTime = formatTime(snapshot.generatedAt);
  const refreshLabel = refreshStatus?.isRefreshing ? "Refreshing" : refreshStatus?.enabled ? "Auto refresh" : "Manual refresh";
  const refreshDetail = refreshStatus
    ? `${refreshStatus.enabled ? `${Math.round(refreshStatus.intervalMs / 1000)}s interval` : "paused"} / last ${formatTime(refreshStatus.lastCompletedAt ?? snapshot.generatedAt)}`
    : "runtime shell pending";

  return `
    <section class="status-panel" aria-label="Market status">
      <div>
        <span class="label">Mode</span>
        <strong>${mode}</strong>
        <small>${snapshot.statusText ?? snapshot.source ?? "market snapshot"}</small>
      </div>
      <div>
        <span class="label">Futures / underlying</span>
        <strong>${formatPrice(snapshot.underlying)}</strong>
        <small>${snapshot.requestedUnderlying ?? "synthetic"} / ${updateTime}</small>
      </div>
      <div>
        <span class="label">Refresh</span>
        <strong>${refreshLabel}</strong>
        <small>${refreshDetail}${refreshStatus?.lastError ? ` / ${refreshStatus.lastError}` : ""}</small>
      </div>
      <div>
        <span class="label">Center of mass</span>
        <strong>${formatPrice(gravity.centerOfMass.y)}</strong>
        <small>${gravity.centerOfMass.x.toFixed(1)}d / z ${gravity.centerOfMass.z.toFixed(1)}</small>
      </div>
      <div>
        <span class="label">Equilibrium</span>
        <strong>${nearestEquilibrium ? formatPrice(nearestEquilibrium.price) : "n/a"}</strong>
        <small>${nearestEquilibrium ? `${nearestEquilibrium.expirationDays}d valley` : "insufficient displayed data"}</small>
      </div>
      <div>
        <span class="label">Visual domain</span>
        <strong>Next ${Math.max(...snapshot.expirations).toFixed(0)}d</strong>
        <small>${snapshot.expirations.length} expiries / ${snapshot.prices.length} strikes / ${snapshot.points.length} points / ${anomalyCount} hot / ${wideSpreadCount} spread / ${blackScholesDeviationCount} BS</small>
      </div>
    </section>
  `;
}

function formatPrice(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function formatTime(value: string): string {
  if (!value) return "n/a";
  return Number.isNaN(Date.parse(value))
    ? value
    : new Date(value).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
