import "./styles.css";
import { calculateEquilibriumCurve } from "./equilibrium/equilibrium";
import { calculateGravity, calculateGravityMotion } from "./gravity/gravity";
import { generateSyntheticSequence, generateSyntheticSnapshot } from "./core/synthetic";
import { loadBinanceOptionsSnapshot } from "./data/binanceOptions";
import { renderStatusPanel, type RefreshStatus } from "./ui/statusPanel";
import { createOptionsScene, type OptionsSceneOptions, type SceneDetailLevel, type SceneLayerMode, type ViewerScene } from "./visualization/scene";
import { createVisualModel, type VisualModel } from "./visualization/visualModel";
import type { EquilibriumPoint, GravityResult, MarketSnapshot } from "./core/types";

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("App root was not found.");
}

const appRoot = app;
const SUPPORTED_UNDERLYINGS = ["BTCUSDT", "ETHUSDT"] as const;
const DEFAULT_UNDERLYING = "BTCUSDT";
const DEFAULT_REFRESH_INTERVAL_MS = 60_000;
const LAYER_FOCUS_MODES = ["all", "premium", "mass", "spread", "bsDeviation", "anomaly"] as const;
const DETAIL_DENSITIES = ["low", "medium", "high"] as const;
const SURFACE_DETAIL_LEVELS = ["low", "medium", "high"] as const;

type LayerFocusMode = (typeof LAYER_FOCUS_MODES)[number];
type DetailDensity = (typeof DETAIL_DENSITIES)[number];
type SurfaceDetail = (typeof SURFACE_DETAIL_LEVELS)[number];

interface DeclutterState {
  layerFocus: LayerFocusMode;
  detailDensity: DetailDensity;
  surfaceDetail: SurfaceDetail;
}

interface DeclutterCapableScene extends ViewerScene {
  updateDeclutterOptions?: (options: OptionsSceneOptions) => void;
  setDeclutterOptions?: (options: OptionsSceneOptions) => void;
  updateOptions?: (options: { declutter: OptionsSceneOptions }) => void;
}

interface RuntimeState {
  underlying: string;
  intervalMs: number;
  autoRefresh: boolean;
  isRefreshing: boolean;
  lastStartedAt?: string;
  lastCompletedAt?: string;
  lastError?: string;
}

let currentScene: ViewerScene | undefined;
let currentSnapshot: MarketSnapshot | undefined;
let currentGravity: GravityResult | undefined;
let currentEquilibrium: EquilibriumPoint[] = [];
let currentVisualModel: VisualModel | undefined;
let refreshTimer: number | undefined;
let refreshRequestId = 0;

const runtimeState: RuntimeState = {
  underlying: DEFAULT_UNDERLYING,
  intervalMs: DEFAULT_REFRESH_INTERVAL_MS,
  autoRefresh: true,
  isRefreshing: false
};

const declutterState: DeclutterState = {
  layerFocus: "all",
  detailDensity: "medium",
  surfaceDetail: "medium"
};

const loadingSnapshot = generateSyntheticSnapshot({
  underlying: 68000,
  id: "loading-binance"
});
loadingSnapshot.dataMode = "loading";
loadingSnapshot.statusText = "Loading Binance EAPI";
loadingSnapshot.requestedUnderlying = runtimeState.underlying;

renderApp(loadingSnapshot, "loading");
void refreshNow();

window.addEventListener("beforeunload", clearRefreshTimer);

function renderApp(snapshot = loadingSnapshot, mode: "loading" | "live" | "fallback" = "loading"): void {
  currentScene?.dispose();
  currentScene = undefined;

  const snapshots = mode === "fallback" ? generateSyntheticSequence(3, snapshot.underlying) : [snapshot];
  const latestSnapshot = mode === "fallback" ? snapshots[snapshots.length - 1] : snapshot;
  const visualModel = createVisualModel(latestSnapshot);
  const displayedSnapshot = visualModel.snapshot;
  const equilibrium = calculateEquilibriumCurve(displayedSnapshot);
  const gravity = mode === "fallback" ? calculateGravityMotion(snapshots.map((item) => createVisualModel(item).snapshot)) : calculateGravity(displayedSnapshot);
  currentSnapshot = displayedSnapshot;
  currentGravity = gravity;
  currentEquilibrium = equilibrium;
  currentVisualModel = visualModel;

  appRoot.innerHTML = `
    <main class="tool-shell">
      <header class="top-bar">
        <div>
          <span class="eyebrow">Options Gravity Engine</span>
          <h1>Options Gravity Viewer</h1>
        </div>
        <form class="runtime-controls" aria-label="Market refresh controls">
          <label>
            <span class="label">Underlying</span>
            <select id="underlying-select" name="underlying">
              ${SUPPORTED_UNDERLYINGS.map((underlying) => `<option value="${underlying}"${runtimeState.underlying === underlying ? " selected" : ""}>${underlying}</option>`).join("")}
            </select>
          </label>
          <label>
            <span class="label">Custom</span>
            <input id="underlying-input" name="custom-underlying" value="${escapeHtml(runtimeState.underlying)}" inputmode="latin" autocomplete="off" spellcheck="false" />
          </label>
          <label>
            <span class="label">Auto</span>
            <select id="refresh-interval" name="refresh-interval">
              ${renderIntervalOption(0, "Off")}
              ${renderIntervalOption(30_000, "30s")}
              ${renderIntervalOption(60_000, "60s")}
              ${renderIntervalOption(300_000, "5m")}
            </select>
          </label>
          <button id="manual-refresh" type="button">${runtimeState.isRefreshing ? "Refreshing..." : "Refresh"}</button>
        </form>
        <form class="declutter-controls" aria-label="Declutter controls">
          <label>
            <span class="label">Focus</span>
            <select id="layer-focus" name="layer-focus">
              ${renderLayerFocusOption("all", "All")}
              ${renderLayerFocusOption("premium", "Premium")}
              ${renderLayerFocusOption("mass", "Mass")}
              ${renderLayerFocusOption("spread", "Spread")}
              ${renderLayerFocusOption("bsDeviation", "BS Dev")}
              ${renderLayerFocusOption("anomaly", "Anomaly")}
            </select>
          </label>
          <label>
            <span class="label">Nodes</span>
            <select id="detail-density" name="detail-density">
              ${renderDensityOption("low", "Low")}
              ${renderDensityOption("medium", "Med")}
              ${renderDensityOption("high", "High")}
            </select>
          </label>
          <label>
            <span class="label">Surface</span>
            <select id="surface-detail" name="surface-detail">
              ${renderSurfaceDetailOption("low", "Low")}
              ${renderSurfaceDetailOption("medium", "Med")}
              ${renderSurfaceDetailOption("high", "High")}
            </select>
          </label>
        </form>
        <div class="legend" aria-label="Surface legend">
          <span><i class="call"></i>Call premium</span>
          <span><i class="put"></i>Put premium</span>
          <span><i class="equilibrium"></i>Equilibrium valley</span>
          <span><i class="mass"></i>Mass / gamma heat</span>
          <span><i class="anomaly"></i>Premium anomaly</span>
          <span><i class="spread"></i>Spread / BS deviation</span>
          <span><i class="node"></i>Info nodes</span>
        </div>
      </header>
      <div id="status-root">${renderStatusPanel(displayedSnapshot, gravity, equilibrium, getRefreshStatus())}</div>
      <section class="viewport-shell" aria-label="3D options terrain">
        <div id="scene-root"></div>
      </section>
    </main>
  `;

  const sceneRoot = appRoot.querySelector<HTMLDivElement>("#scene-root");
  if (!sceneRoot) {
    throw new Error("Scene root was not found.");
  }

  currentScene = createOptionsScene(
    sceneRoot,
    latestSnapshot,
    equilibrium,
    gravity,
    visualModel,
    getSceneDeclutterOptions()
  );
  bindRuntimeControls();
  bindDeclutterControls();
  updateRuntimeControls();
  updateDeclutterControls();
  scheduleNextRefresh();
}

async function refreshNow(): Promise<void> {
  if (runtimeState.isRefreshing) return;

  const requestId = refreshRequestId + 1;
  refreshRequestId = requestId;
  runtimeState.isRefreshing = true;
  runtimeState.lastStartedAt = new Date().toISOString();
  runtimeState.lastError = undefined;
  clearRefreshTimer();
  updateStatusPanel();
  updateRuntimeControls();

  try {
    const snapshot = await loadBinanceOptionsSnapshot({ underlying: runtimeState.underlying });
    if (requestId !== refreshRequestId) return;
    runtimeState.lastCompletedAt = new Date().toISOString();
    runtimeState.isRefreshing = false;
    renderApp(snapshot, snapshot.dataMode ?? "live");
  } catch (error) {
    if (requestId !== refreshRequestId) return;
    runtimeState.lastCompletedAt = new Date().toISOString();
    runtimeState.isRefreshing = false;
    runtimeState.lastError = error instanceof Error ? error.message : "Refresh failed";
    updateStatusPanel();
    updateRuntimeControls();
    scheduleNextRefresh();
  }
}

function bindRuntimeControls(): void {
  const underlyingSelect = appRoot.querySelector<HTMLSelectElement>("#underlying-select");
  const underlyingInput = appRoot.querySelector<HTMLInputElement>("#underlying-input");
  const intervalSelect = appRoot.querySelector<HTMLSelectElement>("#refresh-interval");
  const refreshButton = appRoot.querySelector<HTMLButtonElement>("#manual-refresh");

  underlyingSelect?.addEventListener("change", () => {
    setUnderlying(underlyingSelect.value);
  });

  underlyingInput?.addEventListener("change", () => {
    setUnderlying(underlyingInput.value);
  });

  intervalSelect?.addEventListener("change", () => {
    const intervalMs = Number(intervalSelect.value);
    runtimeState.intervalMs = Number.isFinite(intervalMs) ? intervalMs : DEFAULT_REFRESH_INTERVAL_MS;
    runtimeState.autoRefresh = runtimeState.intervalMs > 0;
    updateStatusPanel();
    updateRuntimeControls();
    scheduleNextRefresh();
  });

  refreshButton?.addEventListener("click", () => {
    void refreshNow();
  });
}

function bindDeclutterControls(): void {
  const layerFocusSelect = appRoot.querySelector<HTMLSelectElement>("#layer-focus");
  const detailDensitySelect = appRoot.querySelector<HTMLSelectElement>("#detail-density");
  const surfaceDetailSelect = appRoot.querySelector<HTMLSelectElement>("#surface-detail");

  layerFocusSelect?.addEventListener("change", () => {
    declutterState.layerFocus = parseLayerFocusMode(layerFocusSelect.value);
    updateDeclutterControls();
    applyDeclutterControls();
  });

  detailDensitySelect?.addEventListener("change", () => {
    declutterState.detailDensity = parseDetailDensity(detailDensitySelect.value);
    updateDeclutterControls();
    applyDeclutterControls();
  });

  surfaceDetailSelect?.addEventListener("change", () => {
    declutterState.surfaceDetail = parseSurfaceDetail(surfaceDetailSelect.value);
    updateDeclutterControls();
    applyDeclutterControls();
  });
}

function setUnderlying(value: string): void {
  const nextUnderlying = normalizeUnderlying(value);
  if (!nextUnderlying || nextUnderlying === runtimeState.underlying) {
    updateRuntimeControls();
    return;
  }

  runtimeState.underlying = nextUnderlying;
  if (!SUPPORTED_UNDERLYINGS.includes(nextUnderlying as (typeof SUPPORTED_UNDERLYINGS)[number])) {
    runtimeState.autoRefresh = false;
    runtimeState.intervalMs = 0;
  }
  updateStatusPanel();
  updateRuntimeControls();
  void refreshNow();
}

function scheduleNextRefresh(): void {
  clearRefreshTimer();
  if (!runtimeState.autoRefresh || runtimeState.intervalMs <= 0 || runtimeState.isRefreshing) return;

  refreshTimer = window.setTimeout(() => {
    refreshTimer = undefined;
    void refreshNow();
  }, runtimeState.intervalMs);
}

function clearRefreshTimer(): void {
  if (refreshTimer === undefined) return;
  window.clearTimeout(refreshTimer);
  refreshTimer = undefined;
}

function updateStatusPanel(): void {
  if (!currentSnapshot || !currentGravity) return;
  const statusRoot = appRoot.querySelector<HTMLDivElement>("#status-root");
  if (!statusRoot) return;
  statusRoot.innerHTML = renderStatusPanel(currentSnapshot, currentGravity, currentEquilibrium, getRefreshStatus());
}

function updateRuntimeControls(): void {
  const underlyingSelect = appRoot.querySelector<HTMLSelectElement>("#underlying-select");
  const underlyingInput = appRoot.querySelector<HTMLInputElement>("#underlying-input");
  const intervalSelect = appRoot.querySelector<HTMLSelectElement>("#refresh-interval");
  const refreshButton = appRoot.querySelector<HTMLButtonElement>("#manual-refresh");

  if (underlyingSelect) underlyingSelect.value = SUPPORTED_UNDERLYINGS.includes(runtimeState.underlying as (typeof SUPPORTED_UNDERLYINGS)[number]) ? runtimeState.underlying : "";
  if (underlyingInput) underlyingInput.value = runtimeState.underlying;
  if (intervalSelect) intervalSelect.value = String(runtimeState.intervalMs);
  if (refreshButton) {
    refreshButton.disabled = runtimeState.isRefreshing;
    refreshButton.textContent = runtimeState.isRefreshing ? "Refreshing..." : "Refresh";
  }
}

function updateDeclutterControls(): void {
  const layerFocusSelect = appRoot.querySelector<HTMLSelectElement>("#layer-focus");
  const detailDensitySelect = appRoot.querySelector<HTMLSelectElement>("#detail-density");
  const surfaceDetailSelect = appRoot.querySelector<HTMLSelectElement>("#surface-detail");

  if (layerFocusSelect) layerFocusSelect.value = declutterState.layerFocus;
  if (detailDensitySelect) detailDensitySelect.value = declutterState.detailDensity;
  if (surfaceDetailSelect) surfaceDetailSelect.value = declutterState.surfaceDetail;
}

function applyDeclutterControls(): void {
  const scene = currentScene as DeclutterCapableScene | undefined;
  const options = getSceneDeclutterOptions();

  if (scene?.updateDeclutterOptions) {
    scene.updateDeclutterOptions(options);
    return;
  }

  if (scene?.setDeclutterOptions) {
    scene.setDeclutterOptions(options);
    return;
  }

  scene?.updateOptions?.({ declutter: options });
  if (scene?.updateOptions) return;

  rerenderCurrentScene(options);
}

function getRefreshStatus(): RefreshStatus {
  return {
    enabled: runtimeState.autoRefresh,
    intervalMs: runtimeState.intervalMs,
    isRefreshing: runtimeState.isRefreshing,
    lastStartedAt: runtimeState.lastStartedAt,
    lastCompletedAt: runtimeState.lastCompletedAt,
    lastError: runtimeState.lastError
  };
}

function renderIntervalOption(value: number, label: string): string {
  const selected = runtimeState.intervalMs === value ? " selected" : "";
  return `<option value="${value}"${selected}>${label}</option>`;
}

function renderLayerFocusOption(value: LayerFocusMode, label: string): string {
  const selected = declutterState.layerFocus === value ? " selected" : "";
  return `<option value="${value}"${selected}>${label}</option>`;
}

function renderDensityOption(value: DetailDensity, label: string): string {
  const selected = declutterState.detailDensity === value ? " selected" : "";
  return `<option value="${value}"${selected}>${label}</option>`;
}

function renderSurfaceDetailOption(value: SurfaceDetail, label: string): string {
  const selected = declutterState.surfaceDetail === value ? " selected" : "";
  return `<option value="${value}"${selected}>${label}</option>`;
}

function getSceneDeclutterOptions(): OptionsSceneOptions {
  return {
    layerMode: getSceneLayerMode(declutterState.layerFocus),
    detailLevel: getSceneDetailLevel(declutterState.surfaceDetail),
    maxInfoNodes: getMaxNodesForDensity(declutterState.detailDensity),
    showSecondaryLabels: declutterState.detailDensity === "high"
  };
}

function rerenderCurrentScene(options = getSceneDeclutterOptions()): void {
  if (!currentSnapshot || !currentGravity) return;
  const sceneRoot = appRoot.querySelector<HTMLDivElement>("#scene-root");
  if (!sceneRoot) return;

  currentScene?.dispose();
  currentScene = createOptionsScene(sceneRoot, currentSnapshot, currentEquilibrium, currentGravity, currentVisualModel, options);
}

function getSceneLayerMode(value: LayerFocusMode): SceneLayerMode {
  if (value === "bsDeviation") return "deviation";
  return value;
}

function getSceneDetailLevel(value: SurfaceDetail): SceneDetailLevel {
  return value;
}

function getMaxNodesForDensity(value: DetailDensity): number {
  if (value === "low") return 24;
  if (value === "high") return 96;
  return 48;
}

function parseLayerFocusMode(value: string): LayerFocusMode {
  return LAYER_FOCUS_MODES.includes(value as LayerFocusMode) ? (value as LayerFocusMode) : "all";
}

function parseDetailDensity(value: string): DetailDensity {
  return DETAIL_DENSITIES.includes(value as DetailDensity) ? (value as DetailDensity) : "medium";
}

function parseSurfaceDetail(value: string): SurfaceDetail {
  return SURFACE_DETAIL_LEVELS.includes(value as SurfaceDetail) ? (value as SurfaceDetail) : "medium";
}

function normalizeUnderlying(value: string): string {
  return value.trim().replace(/[-_\s]/g, "").toUpperCase();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };
    return entities[char] ?? char;
  });
}
