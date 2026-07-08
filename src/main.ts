import "./styles.css";
import { calculateEquilibriumCurve } from "./equilibrium/equilibrium";
import { calculateGravity, calculateGravityMotion } from "./gravity/gravity";
import { generateSyntheticSequence, generateSyntheticSnapshot } from "./core/synthetic";
import { loadBinanceOptionsSnapshot } from "./data/binanceOptions";
import { renderStatusPanel, type RefreshStatus } from "./ui/statusPanel";
import { createOptionsScene, type OptionsSceneOptions, type SceneDetailLevel, type SceneLayerMode, type SceneSelection, type ViewerScene } from "./visualization/scene";
import { ANOMALY_BANDS, anomalyBandFor, createVisualModel, formatValueSource, type VisualCell, type VisualModel } from "./visualization/visualModel";
import type { EquilibriumPoint, GravityResult, MarketSnapshot } from "./core/types";

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("App root was not found.");
}

const appRoot = app;
const SUPPORTED_UNDERLYINGS = ["BTCUSDT", "ETHUSDT"] as const;
const DEFAULT_UNDERLYING = "BTCUSDT";
const DEFAULT_REFRESH_INTERVAL_MS = 60_000;
const CAMERA_STORAGE_KEY = "options-gravity.camera-state";
const CAMERA_PERSIST_INTERVAL_MS = 250;
const ANOMALY_LIST_LIMIT = 8;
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

interface DeclutterSceneUpdaters {
  updateDeclutterOptions?: (options: OptionsSceneOptions) => void;
  setDeclutterOptions?: (options: OptionsSceneOptions) => void;
  updateOptions?: (options: OptionsSceneOptions & { declutter: OptionsSceneOptions }) => void;
}

type DeclutterCapableScene = ViewerScene & DeclutterSceneUpdaters;
type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

interface CameraSceneApi {
  getCameraState?: () => unknown;
  captureCameraState?: () => unknown;
  readCameraState?: () => unknown;
  setCameraState?: (state: unknown) => void;
  restoreCameraState?: (state: unknown) => void;
  applyCameraState?: (state: unknown) => void;
  resetCamera?: () => void;
  resetCameraState?: () => void;
  onCameraChange?: (callback: (state?: unknown) => void) => void | (() => void);
  addCameraChangeListener?: (callback: (state?: unknown) => void) => void | (() => void);
}

type CameraCapableScene = ViewerScene & CameraSceneApi;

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
let cameraChangeCleanup: (() => void) | undefined;
let cameraPersistTimer: number | undefined;
let lastCameraStateJson: string | undefined;
let selectedNode: SceneSelection | undefined;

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

window.addEventListener("beforeunload", () => {
  persistCurrentCameraState();
  clearRefreshTimer();
});

function renderApp(snapshot = loadingSnapshot, mode: "loading" | "live" | "fallback" = "loading"): void {
  persistCurrentCameraState();
  stopCameraPersistence();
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
          <button id="reset-camera" class="camera-reset" type="button">Reset camera</button>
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
          ${ANOMALY_BANDS.map((band) => `<span><i style="background:${band.cssColor}"></i>Anomaly ${band.label}</span>`).join("")}
          <span><i class="spread"></i>Spread / BS deviation</span>
          <span><i class="node"></i>Info nodes</span>
        </div>
      </header>
      <div id="status-root">${renderStatusPanel(displayedSnapshot, gravity, equilibrium, getRefreshStatus())}</div>
      <section class="viewport-shell" aria-label="3D options terrain">
        <div id="scene-root">
          <aside id="anomaly-root" class="anomaly-panel" aria-label="Top premium anomalies">${renderAnomalyList(visualModel)}</aside>
        </div>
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
  restoreCameraState(currentScene as CameraCapableScene | undefined);
  startCameraPersistence(currentScene as CameraCapableScene | undefined);
  bindSceneSelection();
  bindRuntimeControls();
  bindDeclutterControls();
  bindAnomalyList();
  updateRuntimeControls();
  updateDeclutterControls();
  scheduleNextRefresh();
}

async function refreshNow(): Promise<void> {
  if (runtimeState.isRefreshing) return;
  persistCurrentCameraState();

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
  const resetCameraButton = appRoot.querySelector<HTMLButtonElement>("#reset-camera");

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
    persistCurrentCameraState();
    void refreshNow();
  });

  resetCameraButton?.addEventListener("click", () => {
    resetCameraState();
  });
}

function topAnomalyCells(model: VisualModel | undefined): VisualCell[] {
  if (!model) return [];
  return model.cells
    .filter((cell) => cell.point && anomalyBandFor(cell.anomalyScore))
    .sort((a, b) => (b.anomalyScore ?? 0) - (a.anomalyScore ?? 0))
    .slice(0, ANOMALY_LIST_LIMIT);
}

function renderAnomalyList(model: VisualModel | undefined): string {
  const cells = topAnomalyCells(model);
  const header = `<strong>Top anomalies</strong>`;
  if (!cells.length) {
    return `${header}<span class="anomaly-empty">None at +35% over local norm</span>`;
  }

  const rows = cells
    .map((cell) => {
      const band = anomalyBandFor(cell.anomalyScore);
      const side = (cell.putAnomaly ?? 0) > (cell.callAnomaly ?? 0) ? "put" : "call";
      const premiumSource = side === "put" ? cell.putSource : cell.callSource;
      return `
        <button type="button" class="anomaly-row" data-expiration="${cell.expirationDays}" data-price="${cell.price}" title="${escapeHtml(cell.expirationDate ?? "")}">
          <i style="background:${band?.cssColor ?? "#ff4fd8"}"></i>
          <span class="anomaly-main">${formatStrike(cell.price)} &middot; ${cell.expirationDays}d</span>
          <span class="anomaly-meta">${side} +${Math.round((cell.anomalyScore ?? 0) * 100)}% &middot; ${formatValueSource(premiumSource)}</span>
        </button>`;
    })
    .join("");
  return `${header}${rows}`;
}

function bindAnomalyList(): void {
  appRoot.querySelectorAll<HTMLButtonElement>(".anomaly-row").forEach((row) => {
    row.addEventListener("click", () => {
      const expirationDays = Number(row.dataset.expiration);
      const price = Number(row.dataset.price);
      if (!Number.isFinite(expirationDays) || !Number.isFinite(price)) return;
      currentScene?.focusPoint(expirationDays, price);
    });
  });
}

function formatStrike(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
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

  persistCurrentCameraState();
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
  const resetCameraButton = appRoot.querySelector<HTMLButtonElement>("#reset-camera");

  if (underlyingSelect) underlyingSelect.value = SUPPORTED_UNDERLYINGS.includes(runtimeState.underlying as (typeof SUPPORTED_UNDERLYINGS)[number]) ? runtimeState.underlying : "";
  if (underlyingInput) underlyingInput.value = runtimeState.underlying;
  if (intervalSelect) intervalSelect.value = String(runtimeState.intervalMs);
  if (refreshButton) {
    refreshButton.disabled = runtimeState.isRefreshing;
    refreshButton.textContent = runtimeState.isRefreshing ? "Refreshing..." : "Refresh";
  }
  if (resetCameraButton) {
    resetCameraButton.disabled = !canResetCamera(currentScene);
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

function applyLiveDeclutterOptions(options: OptionsSceneOptions): boolean {
  const scene = currentScene as DeclutterCapableScene | undefined;
  if (!scene) return false;

  if (scene?.updateDeclutterOptions) {
    scene.updateDeclutterOptions(options);
    return true;
  }

  if (scene?.setDeclutterOptions) {
    scene.setDeclutterOptions(options);
    return true;
  }

  if (scene?.updateOptions) {
    scene.updateOptions({ ...options, declutter: options });
    return true;
  }

  return false;
}

function applyDeclutterControls(): void {
  const options = getSceneDeclutterOptions();
  persistCurrentCameraState();

  if (applyLiveDeclutterOptions(options)) return;

  rerenderCurrentScene(options);
}

function bindSceneSelection(): void {
  const scene = currentScene;
  if (!scene) return;

  scene.onSelectionChange((selection) => {
    selectedNode = selection;
  });
  // Re-pin the previously selected node after a data refresh or scene rebuild, without moving the camera.
  if (selectedNode) scene.focusPoint(selectedNode.expirationDays, selectedNode.price, { fly: false });
}

function startCameraPersistence(scene: CameraCapableScene | undefined): void {
  stopCameraPersistence();
  if (!scene) return;

  const changeHandler = (state?: unknown) => {
    saveCameraState(state === undefined ? readSceneCameraState(scene) : toJsonValue(state));
  };
  const unsubscribe =
    scene?.onCameraChange?.(changeHandler) ??
    scene?.addCameraChangeListener?.(changeHandler);
  if (typeof unsubscribe === "function") cameraChangeCleanup = unsubscribe;

  if (hasCameraReader(scene)) {
    persistCurrentCameraState(scene);
    cameraPersistTimer = window.setInterval(() => {
      persistCurrentCameraState(scene);
    }, CAMERA_PERSIST_INTERVAL_MS);
  }

  updateRuntimeControls();
}

function stopCameraPersistence(): void {
  cameraChangeCleanup?.();
  cameraChangeCleanup = undefined;
  if (cameraPersistTimer !== undefined) {
    window.clearInterval(cameraPersistTimer);
    cameraPersistTimer = undefined;
  }
}

function persistCurrentCameraState(scene = currentScene as CameraCapableScene | undefined): void {
  saveCameraState(readSceneCameraState(scene));
}

function restoreCameraState(scene = currentScene as CameraCapableScene | undefined): void {
  const savedState = loadCameraState();
  if (savedState === undefined) return;
  applyCameraState(scene, savedState);
}

function resetCameraState(): void {
  clearStoredCameraState();
  const scene = currentScene as CameraCapableScene | undefined;
  if (!scene) return;

  if (typeof scene.resetCamera === "function") {
    scene.resetCamera();
  } else if (typeof scene.resetCameraState === "function") {
    scene.resetCameraState();
  }

  persistCurrentCameraState(scene);
}

function readSceneCameraState(scene = currentScene as CameraCapableScene | undefined): JsonValue | undefined {
  try {
    const state = scene?.getCameraState?.() ?? scene?.captureCameraState?.() ?? scene?.readCameraState?.();
    return toJsonValue(state);
  } catch {
    return undefined;
  }
}

function applyCameraState(scene: CameraCapableScene | undefined, state: JsonValue): void {
  try {
    if (scene?.setCameraState) {
      scene.setCameraState(state);
    } else if (scene?.restoreCameraState) {
      scene.restoreCameraState(state);
    } else {
      scene?.applyCameraState?.(state);
    }
  } catch {
    // Scene camera APIs are optional and may lag behind the shell wiring.
  }
}

function canResetCamera(scene: ViewerScene | undefined): boolean {
  const cameraScene = scene as CameraCapableScene | undefined;
  if (!cameraScene) return false;
  return typeof cameraScene.resetCamera === "function" || typeof cameraScene.resetCameraState === "function";
}

function hasCameraReader(scene: CameraCapableScene): boolean {
  return (
    typeof scene.getCameraState === "function" ||
    typeof scene.captureCameraState === "function" ||
    typeof scene.readCameraState === "function"
  );
}

function saveCameraState(state: JsonValue | undefined): void {
  if (state === undefined) return;
  const json = JSON.stringify(state);
  if (json === lastCameraStateJson) return;
  lastCameraStateJson = json;

  try {
    window.localStorage.setItem(CAMERA_STORAGE_KEY, json);
  } catch {
    // Runtime memory still preserves camera state during this tab session.
  }
}

function loadCameraState(): JsonValue | undefined {
  if (lastCameraStateJson) return parseCameraState(lastCameraStateJson);

  try {
    const value = window.localStorage.getItem(CAMERA_STORAGE_KEY);
    if (!value) return undefined;
    lastCameraStateJson = value;
    return parseCameraState(value);
  } catch {
    return undefined;
  }
}

function clearStoredCameraState(): void {
  lastCameraStateJson = undefined;
  try {
    window.localStorage.removeItem(CAMERA_STORAGE_KEY);
  } catch {
    // localStorage can be unavailable in private or restricted contexts.
  }
}

function parseCameraState(value: string): JsonValue | undefined {
  try {
    return toJsonValue(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function toJsonValue(value: unknown): JsonValue | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }

  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }

  if (Array.isArray(value)) {
    const items = value.map((item) => toJsonValue(item));
    return items.every((item): item is JsonValue => item !== undefined) ? items : undefined;
  }

  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    const result: { [key: string]: JsonValue } = {};
    for (const [key, entryValue] of entries) {
      const parsedValue = toJsonValue(entryValue);
      if (parsedValue !== undefined) result[key] = parsedValue;
    }
    return result;
  }

  return undefined;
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

  persistCurrentCameraState();
  stopCameraPersistence();
  currentScene?.dispose();
  currentScene = createOptionsScene(sceneRoot, currentSnapshot, currentEquilibrium, currentGravity, currentVisualModel, options);
  restoreCameraState(currentScene as CameraCapableScene | undefined);
  startCameraPersistence(currentScene as CameraCapableScene | undefined);
  bindSceneSelection();
  updateRuntimeControls();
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
