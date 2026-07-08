import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { EquilibriumPoint, GravityResult, MarketSnapshot, OptionPoint } from "../core/types";
import { calculateEquilibriumCurve } from "../equilibrium/equilibrium";
import { calculateGravity, calculatePointMass } from "../gravity/gravity";
import { cellKey, compressPremium, createVisualModel, formatValueSource, type PremiumKey, type VisualCell, type VisualModel } from "./visualModel";

const SCENE_WIDTH = 150;
const SCENE_DEPTH = 100;
const SCENE_HEIGHT = 46;
const SURFACE_OFFSET_Z = 2.2;

export type SceneLayerMode = "premium" | "mass" | "spread" | "deviation" | "anomaly" | "all";
export type SceneDetailLevel = "low" | "medium" | "high";

export interface ViewerCameraVector {
  x: number;
  y: number;
  z: number;
}

export interface ViewerCameraState {
  position: ViewerCameraVector;
  target: ViewerCameraVector;
  zoom: number;
}

export interface ViewerScene {
  updateDeclutterOptions: (options: OptionsSceneOptions) => void;
  getCameraState: () => ViewerCameraState;
  setCameraState: (state: ViewerCameraState) => void;
  resetCamera: () => void;
  onCameraChange: (callback: (state: ViewerCameraState) => void) => () => void;
  dispose: () => void;
}

export interface OptionsSceneOptions {
  layerMode?: SceneLayerMode;
  detailLevel?: SceneDetailLevel;
  maxInfoNodes?: number;
  showSecondaryLabels?: boolean;
}

interface SceneLayerProfile {
  layerMode: SceneLayerMode;
  detailLevel: SceneDetailLevel;
  maxInfoNodes: number;
  showMassHeat: boolean;
  showAnomalyHeat: boolean;
  showSpread: boolean;
  showDeviation: boolean;
  showGammaRidge: boolean;
  showSecondaryLabels: boolean;
  massSampleLimit: number;
  spreadSampleLimit: number;
  anomalyOpacity: number;
  massOpacityScale: number;
  spreadOpacityScale: number;
  deviationOpacityScale: number;
}

interface DynamicLayerGroups {
  overlayGroup: THREE.Group;
  gammaGroup: THREE.Group;
  infoNodes: THREE.Group;
}

interface FadingLayerGroup {
  group: THREE.Group;
  targetOpacity: number;
  removeWhenHidden: boolean;
}

export function createOptionsScene(
  container: HTMLElement,
  snapshot: MarketSnapshot,
  equilibrium: EquilibriumPoint[],
  gravity: GravityResult,
  preparedVisualModel?: VisualModel,
  options: OptionsSceneOptions = {}
): ViewerScene {
  const visualModel = preparedVisualModel ?? createVisualModel(snapshot);
  let declutterOptions = { ...options };
  let layerProfile = createLayerProfile(declutterOptions);
  const visualSnapshot = visualModel.snapshot;
  const displayedEquilibrium = calculateEquilibriumCurve(visualSnapshot);
  const displayedGravity = calculateGravity(visualSnapshot);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x081018);

  const camera = new THREE.PerspectiveCamera(48, container.clientWidth / container.clientHeight, 0.1, 5000);
  camera.position.set(92, 74, 116);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.sortObjects = true;
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, SCENE_HEIGHT * 0.32, 0);
  const defaultCameraState = createCameraState(camera, controls);
  const cameraChangeCallbacks = new Set<(state: ViewerCameraState) => void>();

  scene.add(new THREE.HemisphereLight(0xcfefff, 0x16202b, 1.9));
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.3);
  keyLight.position.set(90, 120, 70);
  scene.add(keyLight);

  scene.add(createGrid());
  scene.add(createAxisGuides(visualModel));
  scene.add(createUnderlyingMarker(visualModel));
  const overlaySlot = new THREE.Group();
  const gammaSlot = new THREE.Group();
  const infoSlot = new THREE.Group();
  const fadingGroups: FadingLayerGroup[] = [];
  scene.add(overlaySlot);
  scene.add(createPremiumSurface(visualModel, "callPremium", 0x2bc9ff, -SURFACE_OFFSET_Z));
  scene.add(createPremiumSurface(visualModel, "putPremium", 0xff7a66, SURFACE_OFFSET_Z));
  scene.add(createEquilibriumLine(visualModel, displayedEquilibrium.length ? displayedEquilibrium : equilibrium));
  scene.add(gammaSlot);
  scene.add(createCenterOfMassMarker(visualModel, displayedGravity.totalMass > 0 ? displayedGravity : gravity));
  scene.add(infoSlot);

  let dynamicGroups = createDynamicLayerGroups(visualModel, layerProfile);
  overlaySlot.add(dynamicGroups.overlayGroup);
  gammaSlot.add(dynamicGroups.gammaGroup);
  infoSlot.add(dynamicGroups.infoNodes);
  prepareGroupForFade(dynamicGroups.overlayGroup, 1);
  prepareGroupForFade(dynamicGroups.gammaGroup, 1);
  prepareGroupForFade(dynamicGroups.infoNodes, 1);

  const selectedPanel = createSelectedPanel(container);
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pinnedNode: THREE.Object3D | undefined;

  const updateSelectedPanelFromPointer = (event: PointerEvent, pin = false) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const [hit] = raycaster.intersectObjects(dynamicGroups.infoNodes.children, false);

    if (!hit) {
      if (!pinnedNode) {
        if (!selectedPanel.dataset.pinned) selectedPanel.innerHTML = defaultSelectedPanel();
      }
      return;
    }

    if (pin) {
      pinnedNode = pinnedNode === hit.object ? undefined : hit.object;
      selectedPanel.dataset.pinned = pinnedNode ? "true" : "";
    }
    renderSelectedPanel(selectedPanel, hit.object.userData.optionPoint as OptionPoint, hit.object.userData.mass as number);
  };

  const handlePointerMove = (event: PointerEvent) => {
    if (!pinnedNode) updateSelectedPanelFromPointer(event);
  };

  const handleClick = (event: PointerEvent) => {
    updateSelectedPanelFromPointer(event, true);
  };

  renderer.domElement.addEventListener("pointermove", handlePointerMove);
  renderer.domElement.addEventListener("click", handleClick);
  const handlePointerLeave = () => {
    if (!pinnedNode) selectedPanel.innerHTML = defaultSelectedPanel();
  };

  renderer.domElement.addEventListener("pointerleave", handlePointerLeave);

  const resizeObserver = new ResizeObserver(() => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  });
  resizeObserver.observe(container);

  let disposed = false;
  const notifyCameraChange = () => {
    if (disposed || cameraChangeCallbacks.size === 0) return;
    const state = createCameraState(camera, controls);
    cameraChangeCallbacks.forEach((callback) => callback(state));
  };

  controls.addEventListener("change", notifyCameraChange);

  const setCameraState = (state: ViewerCameraState) => {
    if (disposed) return;
    applyCameraState(camera, controls, state);
    controls.update();
    notifyCameraChange();
  };

  const resetCamera = () => {
    setCameraState(defaultCameraState);
  };

  const updateDeclutterOptions = (incomingOptions: OptionsSceneOptions) => {
    if (disposed) return;

    const nextOptions = { ...declutterOptions, ...incomingOptions };
    const nextProfile = createLayerProfile(nextOptions);
    if (!didLayerProfileChange(layerProfile, nextProfile)) {
      declutterOptions = nextOptions;
      return;
    }

    const pinnedPoint = pinnedNode?.userData.optionPoint as OptionPoint | undefined;
    const previousGroups = dynamicGroups;
    const nextGroups = createDynamicLayerGroups(visualModel, nextProfile);

    declutterOptions = nextOptions;
    layerProfile = nextProfile;
    dynamicGroups = nextGroups;
    pinnedNode = pinnedPoint ? findInfoNodeForPoint(nextGroups.infoNodes, pinnedPoint) : undefined;
    selectedPanel.dataset.pinned = pinnedNode ? "true" : "";

    overlaySlot.add(nextGroups.overlayGroup);
    gammaSlot.add(nextGroups.gammaGroup);
    infoSlot.add(nextGroups.infoNodes);

    fadeInGroup(nextGroups.overlayGroup, fadingGroups);
    fadeInGroup(nextGroups.gammaGroup, fadingGroups);
    fadeInGroup(nextGroups.infoNodes, fadingGroups);
    fadeOutGroup(previousGroups.overlayGroup, fadingGroups);
    fadeOutGroup(previousGroups.gammaGroup, fadingGroups);
    fadeOutGroup(previousGroups.infoNodes, fadingGroups);
  };

  let frameId = 0;
  const animate = () => {
    controls.update();
    updateFadingGroups(fadingGroups);
    renderer.render(scene, camera);
    frameId = window.requestAnimationFrame(animate);
  };
  animate();

  return {
    updateDeclutterOptions,
    getCameraState: () => createCameraState(camera, controls),
    setCameraState,
    resetCamera,
    onCameraChange: (callback) => {
      if (disposed) return () => undefined;
      cameraChangeCallbacks.add(callback);
      return () => {
        cameraChangeCallbacks.delete(callback);
      };
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;

      window.cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener("change", notifyCameraChange);
      cameraChangeCallbacks.clear();
      controls.dispose();
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("click", handleClick);
      renderer.domElement.removeEventListener("pointerleave", handlePointerLeave);
      selectedPanel.remove();
      disposeObject3DResources(scene);
      scene.clear();
      renderer.dispose();
      renderer.renderLists.dispose();
      renderer.domElement.parentNode?.removeChild(renderer.domElement);
    }
  };
}

function disposeObject3DResources(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };

    mesh.geometry?.dispose();

    if (Array.isArray(mesh.material)) {
      mesh.material.forEach(disposeMaterial);
    } else if (mesh.material) {
      disposeMaterial(mesh.material);
    }
  });
}

function disposeMaterial(material: THREE.Material): void {
  Object.values(material).forEach((value) => {
    if (value instanceof THREE.Texture) {
      value.dispose();
    }
  });
  material.dispose();
}

function createCameraState(camera: THREE.PerspectiveCamera, controls: OrbitControls): ViewerCameraState {
  return {
    position: vectorToCameraVector(camera.position),
    target: vectorToCameraVector(controls.target),
    zoom: camera.zoom
  };
}

function applyCameraState(camera: THREE.PerspectiveCamera, controls: OrbitControls, state: ViewerCameraState): void {
  camera.position.set(state.position.x, state.position.y, state.position.z);
  controls.target.set(state.target.x, state.target.y, state.target.z);
  camera.zoom = state.zoom;
  camera.updateProjectionMatrix();
}

function vectorToCameraVector(vector: THREE.Vector3): ViewerCameraVector {
  return {
    x: vector.x,
    y: vector.y,
    z: vector.z
  };
}

function createDynamicLayerGroups(model: VisualModel, profile: SceneLayerProfile): DynamicLayerGroups {
  const overlayGroup = new THREE.Group();
  const gammaGroup = new THREE.Group();
  // Heavy overlays are gated by layerMode/detail so the baseline terrain stays readable.
  if (profile.showMassHeat) overlayGroup.add(createMassHeatLayer(model, profile));
  if (profile.showAnomalyHeat) overlayGroup.add(createPremiumAnomalyHeatmap(model, profile));
  if (profile.showSpread || profile.showDeviation) overlayGroup.add(createSpreadDeviationLayer(model, profile));
  if (profile.showGammaRidge) gammaGroup.add(createGammaRidge(model, profile));

  return {
    overlayGroup,
    gammaGroup,
    infoNodes: createInfoNodes(model, profile)
  };
}

function didLayerProfileChange(currentProfile: SceneLayerProfile, nextProfile: SceneLayerProfile): boolean {
  return (
    currentProfile.layerMode !== nextProfile.layerMode ||
    currentProfile.detailLevel !== nextProfile.detailLevel ||
    currentProfile.maxInfoNodes !== nextProfile.maxInfoNodes ||
    currentProfile.showSecondaryLabels !== nextProfile.showSecondaryLabels
  );
}

function fadeInGroup(group: THREE.Group, fadingGroups: FadingLayerGroup[]): void {
  prepareGroupForFade(group, 0);
  queueFadingGroup(fadingGroups, group, 1, false);
}

function fadeOutGroup(group: THREE.Group, fadingGroups: FadingLayerGroup[]): void {
  queueFadingGroup(fadingGroups, group, 0, true);
}

function queueFadingGroup(fadingGroups: FadingLayerGroup[], group: THREE.Group, targetOpacity: number, removeWhenHidden: boolean): void {
  const existing = fadingGroups.find((entry) => entry.group === group);
  if (existing) {
    existing.targetOpacity = targetOpacity;
    existing.removeWhenHidden = removeWhenHidden;
    return;
  }
  fadingGroups.push({ group, targetOpacity, removeWhenHidden });
}

function updateFadingGroups(fadingGroups: FadingLayerGroup[]): void {
  for (let index = fadingGroups.length - 1; index >= 0; index -= 1) {
    const entry = fadingGroups[index];
    const currentOpacity = entry.group.userData.fadeOpacity as number | undefined;
    const nextOpacity = THREE.MathUtils.lerp(currentOpacity ?? 1, entry.targetOpacity, 0.16);
    const settledOpacity = Math.abs(nextOpacity - entry.targetOpacity) < 0.015 ? entry.targetOpacity : nextOpacity;
    setGroupFadeOpacity(entry.group, settledOpacity);

    if (settledOpacity !== entry.targetOpacity) continue;
    fadingGroups.splice(index, 1);
    if (entry.removeWhenHidden) {
      entry.group.parent?.remove(entry.group);
      disposeObject3DResources(entry.group);
    }
  }
}

function prepareGroupForFade(group: THREE.Group, opacity: number): void {
  group.traverse((object) => {
    forEachObjectMaterial(object, (material) => {
      if (typeof material.userData.baseOpacity !== "number") {
        material.userData.baseOpacity = material.opacity;
        material.userData.baseTransparent = material.transparent;
      }
      material.transparent = true;
    });
  });
  setGroupFadeOpacity(group, opacity);
}

function setGroupFadeOpacity(group: THREE.Group, opacity: number): void {
  group.userData.fadeOpacity = opacity;
  group.visible = opacity > 0.001;
  group.traverse((object) => {
    forEachObjectMaterial(object, (material) => {
      const baseOpacity = typeof material.userData.baseOpacity === "number" ? material.userData.baseOpacity : material.opacity;
      material.opacity = baseOpacity * opacity;
    });
  });
}

function forEachObjectMaterial(object: THREE.Object3D, callback: (material: THREE.Material) => void): void {
  const mesh = object as THREE.Object3D & {
    material?: THREE.Material | THREE.Material[];
  };
  if (Array.isArray(mesh.material)) {
    mesh.material.forEach(callback);
  } else if (mesh.material) {
    callback(mesh.material);
  }
}

function findInfoNodeForPoint(infoNodes: THREE.Group, point: OptionPoint): THREE.Object3D | undefined {
  return infoNodes.children.find((node) => node.userData.optionPoint === point);
}

function createLayerProfile(options: OptionsSceneOptions): SceneLayerProfile {
  const layerMode = options.layerMode ?? "premium";
  const detailLevel = options.detailLevel ?? "medium";
  const detailMultiplier = detailLevel === "high" ? 1.55 : detailLevel === "low" ? 0.58 : 1;
  const defaultMaxInfoNodes = layerMode === "all" ? 320 : layerMode === "premium" ? 220 : 280;
  const maxInfoNodes = Math.max(24, Math.round((options.maxInfoNodes ?? defaultMaxInfoNodes) * detailMultiplier));
  const focusMode = layerMode !== "premium" && layerMode !== "all";

  return {
    layerMode,
    detailLevel,
    maxInfoNodes,
    showMassHeat: layerMode === "mass" || layerMode === "all",
    showAnomalyHeat: layerMode === "anomaly" || layerMode === "all",
    showSpread: layerMode === "spread" || layerMode === "all",
    showDeviation: layerMode === "deviation" || layerMode === "all",
    showGammaRidge: layerMode === "mass" || layerMode === "all",
    showSecondaryLabels: options.showSecondaryLabels ?? layerMode === "all",
    massSampleLimit: Math.max(120, Math.round((layerMode === "all" ? 520 : 360) * detailMultiplier)),
    spreadSampleLimit: Math.max(90, Math.round((layerMode === "all" ? 360 : 260) * detailMultiplier)),
    anomalyOpacity: layerMode === "all" ? 0.34 : 0.48,
    massOpacityScale: focusMode || layerMode === "all" ? 0.82 : 0.55,
    spreadOpacityScale: layerMode === "all" ? 0.58 : 0.82,
    deviationOpacityScale: layerMode === "all" ? 0.72 : 0.9
  };
}

function createInfoNodes(model: VisualModel, profile: SceneLayerProfile): THREE.Group {
  const group = new THREE.Group();
  const points = selectInfoPoints(model, profile);

  points.forEach((point) => {
    const mass = calculatePointMass(point);
    const radius = THREE.MathUtils.clamp(0.34 + Math.log10(Math.max(mass, 1)) * 0.05, 0.42, 0.95);
    const anomaly = point.anomalyScore ?? 0;
    const material = new THREE.MeshStandardMaterial({
      color: anomaly > 0 ? 0xff4fd8 : point.callPremium >= point.putPremium ? 0x77ddff : 0xffad9f,
      emissive: anomaly > 0 ? 0x7b174f : 0x203040,
      emissiveIntensity: anomaly > 0 ? 0.95 : 0.52,
      roughness: 0.44
    });
    const node = new THREE.Mesh(new THREE.SphereGeometry(radius, 10, 7), material);
    node.position.set(
      toSceneX(point.expirationDays, model),
      toSceneY((point.callPremium + point.putPremium) / 2, model) + 1.05,
      toSceneZ(point.price, model)
    );
    node.userData.optionPoint = point;
    node.userData.mass = mass;
    group.add(node);
  });

  return group;
}

function selectInfoPoints(model: VisualModel, profile: SceneLayerProfile): OptionPoint[] {
  const source = model.snapshot.points;
  if (source.length <= profile.maxInfoNodes) return source;

  const sorted = [...source].sort((a, b) => infoPointScore(b, profile.layerMode) - infoPointScore(a, profile.layerMode));
  const focusedCount = Math.min(sorted.length, Math.max(12, Math.round(profile.maxInfoNodes * 0.68)));
  const selected = new Set<OptionPoint>(sorted.slice(0, focusedCount));
  const remainder = source.filter((point) => !selected.has(point));
  const remainingSlots = profile.maxInfoNodes - selected.size;
  const stride = Math.max(1, Math.ceil(remainder.length / Math.max(remainingSlots, 1)));

  remainder.forEach((point, index) => {
    if (selected.size >= profile.maxInfoNodes) return;
    if (index % stride === 0) selected.add(point);
  });

  return source.filter((point) => selected.has(point));
}

function infoPointScore(point: OptionPoint, mode: SceneLayerMode): number {
  const mass = calculatePointMass(point);
  const massScore = Math.log10(Math.max(mass, 1));
  const anomalyScore = (point.anomalyScore ?? 0) * 18;
  const spreadScore = (point.maxSpreadPct ?? 0) * 10;
  const deviationScore = Math.abs(point.maxBlackScholesDeviationPct ?? 0) * 8;
  const premiumScore = Math.sqrt(Math.max(point.callPremium + point.putPremium, 0));

  if (mode === "mass") return massScore * 3 + premiumScore + anomalyScore * 0.35;
  if (mode === "anomaly") return anomalyScore * 4 + massScore + premiumScore * 0.3;
  if (mode === "spread") return spreadScore * 4 + deviationScore + massScore * 0.7;
  if (mode === "deviation") return deviationScore * 4 + spreadScore + massScore * 0.7;
  if (mode === "all") return massScore * 1.6 + anomalyScore * 1.4 + spreadScore + deviationScore + premiumScore * 0.45;
  return massScore * 1.6 + premiumScore + anomalyScore * 0.45;
}

function createPremiumAnomalyHeatmap(model: VisualModel, profile: SceneLayerProfile): THREE.Group {
  const group = new THREE.Group();
  const geometry = new THREE.BufferGeometry();
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const rows = model.expirations.length;
  const columns = model.prices.length;
  const heatCells = model.cells.filter((cell) => (cell.anomalyScore ?? 0) > 0);
  if (!heatCells.length || model.maxAnomalyScore <= 0) return group;

  model.expirations.forEach((expirationDays) => {
    model.prices.forEach((price) => {
      const cell = model.cellsByKey.get(cellKey(expirationDays, price));
      const heat = THREE.MathUtils.clamp((cell?.anomalyScore ?? 0) / model.maxAnomalyScore, 0, 1);
      const color = anomalyColor(heat, cell?.anomalySide);
      positions.push(toSceneX(expirationDays, model), 0.22 + heat * 0.12, toSceneZ(price, model));
      colors.push(color.r, color.g, color.b);
    });
  });

  for (let row = 0; row < rows - 1; row += 1) {
    for (let column = 0; column < columns - 1; column += 1) {
      const a = row * columns + column;
      const b = a + 1;
      const c = a + columns;
      const d = c + 1;
      const score = Math.max(
        model.cellsByKey.get(cellKey(model.expirations[row], model.prices[column]))?.anomalyScore ?? 0,
        model.cellsByKey.get(cellKey(model.expirations[row], model.prices[column + 1]))?.anomalyScore ?? 0,
        model.cellsByKey.get(cellKey(model.expirations[row + 1], model.prices[column]))?.anomalyScore ?? 0,
        model.cellsByKey.get(cellKey(model.expirations[row + 1], model.prices[column + 1]))?.anomalyScore ?? 0
      );
      if (score > 0) indices.push(a, c, b, b, c, d);
    }
  }

  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);

  const heatmap = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.54,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide
    })
  );
  heatmap.material.opacity = profile.anomalyOpacity;
  heatmap.renderOrder = 2;
  group.add(heatmap);

  const hottest = [...heatCells].sort((a, b) => (b.anomalyScore ?? 0) - (a.anomalyScore ?? 0))[0];
  if (profile.showSecondaryLabels) {
    group.add(createTextLabel("Premium anomaly heat", new THREE.Vector3(toSceneX(hottest.expirationDays, model), 4.5, toSceneZ(hottest.price, model)), 0xff4fd8, { opacity: 0.76, scale: 0.82 }));
  }
  return group;
}

function createMassHeatLayer(model: VisualModel, profile: SceneLayerProfile): THREE.Group {
  const group = new THREE.Group();
  const cells = model.cells.filter((cell) => cell.point && cell.mass && cell.mass > 0);
  const stride = Math.max(1, Math.ceil(cells.length / profile.massSampleLimit));

  cells.forEach((cell, index) => {
    if (index % stride !== 0 || !cell.mass) return;
    const normalizedMass = Math.sqrt(cell.mass / model.maxMass);
    const normalizedGamma = Math.sqrt((cell.gamma ?? 0) / model.maxGamma);
    const radius = THREE.MathUtils.lerp(1.1, 4.8, THREE.MathUtils.clamp(normalizedMass, 0, 1));
    const color = new THREE.Color().setHSL(0.12 - normalizedGamma * 0.1, 0.9, 0.45 + normalizedMass * 0.18);
    const marker = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 24),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: THREE.MathUtils.lerp(0.035, 0.2, normalizedMass) * profile.massOpacityScale,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    marker.rotation.x = -Math.PI / 2;
    marker.position.set(toSceneX(cell.expirationDays, model), 0.08, toSceneZ(cell.price, model));
    marker.renderOrder = 1;
    group.add(marker);
  });

  if (profile.showSecondaryLabels) {
    group.add(createTextLabel("Mass / gamma heat", new THREE.Vector3(toSceneX(Math.min(...model.expirations), model) + 18, 3.8, toSceneZ(Math.min(...model.prices), model) - 8), 0xffd48a, { opacity: 0.7, scale: 0.82 }));
  }
  return group;
}

function createSpreadDeviationLayer(model: VisualModel, profile: SceneLayerProfile): THREE.Group {
  const group = new THREE.Group();
  const cells = model.cells.filter((cell) => cell.point && ((cell.maxSpreadPct ?? 0) > 0 || (cell.maxBlackScholesDeviationPct ?? 0) >= 0.25));
  const stride = Math.max(1, Math.ceil(cells.length / profile.spreadSampleLimit));

  cells.forEach((cell, index) => {
    if (index % stride !== 0 || !cell.point) return;
    const x = toSceneX(cell.expirationDays, model);
    const z = toSceneZ(cell.price, model);
    const spreadRatio = model.maxSpreadPct > 0 ? (cell.maxSpreadPct ?? 0) / model.maxSpreadPct : 0;
    if (profile.showSpread && spreadRatio > 0) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.78 + spreadRatio * 1.1, 1.02 + spreadRatio * 1.85, 22),
        new THREE.MeshBasicMaterial({
          color: 0xffb347,
          transparent: true,
          opacity: THREE.MathUtils.lerp(0.14, 0.42, THREE.MathUtils.clamp(spreadRatio, 0, 1)) * profile.spreadOpacityScale,
          depthWrite: false,
          side: THREE.DoubleSide
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, 0.55, z);
      ring.renderOrder = 3;
      group.add(ring);
    }

    const deviation = cell.maxBlackScholesDeviationPct ?? 0;
    if (profile.showDeviation && Math.abs(deviation) >= 0.25) {
      const sideDeviation = dominantBlackScholesDeviation(cell);
      const heat = THREE.MathUtils.clamp(Math.abs(sideDeviation) / Math.max(model.maxBlackScholesDeviationPct, 0.25), 0, 1);
      const color = sideDeviation >= 0 ? 0xd94cff : 0x57e3c2;
      const premium = cell.blackScholesDeviationSide === "put" ? cell.putPremium : cell.callPremium;
      const y = toSceneY(premium ?? (cell.point.callPremium + cell.point.putPremium) / 2, model) + 2.5;
      const height = THREE.MathUtils.lerp(1.8, 7.5, heat);
      const marker = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.24, height, 9),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.58 * profile.deviationOpacityScale, depthWrite: false })
      );
      marker.position.set(x, y + height / 2, z);
      marker.renderOrder = 8;
      group.add(marker);
    }
  });

  if (profile.showSecondaryLabels && cells.length) {
    const sample = cells[Math.floor(cells.length * 0.58)] ?? cells[0];
    const label = profile.showSpread && profile.showDeviation ? "Spread / Black-Scholes deviation" : profile.showSpread ? "Spread" : "Black-Scholes deviation";
    group.add(createTextLabel(label, new THREE.Vector3(toSceneX(sample.expirationDays, model), 8.5, toSceneZ(sample.price, model)), 0xffc36a, { opacity: 0.72, scale: 0.82 }));
  }
  return group;
}

function createGammaRidge(model: VisualModel, profile: SceneLayerProfile): THREE.Group {
  const group = new THREE.Group();
  const ridgeCells = model.expirations
    .map((expirationDays) =>
      model.cells
        .filter((cell) => cell.expirationDays === expirationDays && cell.point && cell.gamma && cell.gamma > 0)
        .sort((a, b) => (b.gamma ?? 0) - (a.gamma ?? 0))[0]
    )
    .filter((cell): cell is VisualCell => Boolean(cell));

  const points = ridgeCells.map((cell) => new THREE.Vector3(toSceneX(cell.expirationDays, model), Math.max(7, toSceneY(((cell.callPremium ?? 0) + (cell.putPremium ?? 0)) / 2, model) + 1.8), toSceneZ(cell.price, model)));
  if (points.length >= 2) {
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95 })));
  }

  points.forEach((point) => {
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.72, 12, 8),
      new THREE.MeshStandardMaterial({ color: 0xffd166, emissive: 0x9a5a00, emissiveIntensity: 0.65 })
    );
    marker.position.copy(point);
    group.add(marker);
  });

  if (points.length) {
    if (profile.showSecondaryLabels) {
      group.add(createTextLabel("Gamma ridge", points[Math.floor(points.length / 2)].clone().add(new THREE.Vector3(0, 5, 0)), 0xffd166, { opacity: 0.74, scale: 0.82 }));
    }
  }
  return group;
}

function createSelectedPanel(container: HTMLElement): HTMLDivElement {
  const panel = document.createElement("div");
  panel.className = "selected-info";
  panel.setAttribute("aria-live", "polite");
  panel.innerHTML = defaultSelectedPanel();
  container.appendChild(panel);
  return panel;
}

function renderSelectedPanel(panel: HTMLDivElement, point: OptionPoint, mass: number): void {
  const valueSource = valueSourceLabel(point);
  const anomaly = formatAnomaly(point);
  const spread = formatSpread(point);
  const blackScholes = formatBlackScholes(point);
  panel.innerHTML = `
    <strong>${point.symbol ?? point.callSymbol ?? point.putSymbol ?? "Selected node"}</strong>
    <span>${point.expirationDate ?? `${point.expirationDays}d`} / strike ${formatNumber(point.price)}</span>
    <span>Call ${formatNumber(point.callPremium)} / Put ${formatNumber(point.putPremium)}</span>
    <span>Spread ${spread}</span>
    <span>Black-Scholes ${blackScholes}</span>
    <span>Gamma ${formatNumber(point.gamma, 6)} / OI ${formatNumber(point.openInterest, 0)} / Vol ${formatNumber(point.volume, 0)}</span>
    <span>Mass ${formatNumber(mass, 0)} / Source ${point.source ?? "snapshot"}</span>
    <span>Value ${valueSource}</span>
    <span>Anomaly ${anomaly}</span>
  `;
}

function defaultSelectedPanel(): string {
  return `
    <strong>Selected node</strong>
    <span>Hover or click a visible node to pin its expiration, strike, premium, gamma, OI, volume, and source.</span>
  `;
}

function createPremiumSurface(model: VisualModel, premiumKey: PremiumKey, color: number, offset: number): THREE.Group {
  const group = new THREE.Group();
  const geometry = new THREE.BufferGeometry();
  const vertices: number[] = [];
  const indices: number[] = [];
  const validCells: boolean[] = [];
  const rows = model.expirations.length;
  const columns = model.prices.length;

  model.expirations.forEach((expirationDays) => {
    model.prices.forEach((price) => {
      const cell = model.cellsByKey.get(cellKey(expirationDays, price));
      const premium = cell?.[premiumKey];
      const isValid = premium !== undefined && Number.isFinite(premium) && premium > 0;
      validCells.push(isValid);
      vertices.push(toSceneX(expirationDays, model), isValid ? toSceneY(premium as number, model) : 0, toSceneZ(price, model) + offset);
    });
  });

  for (let row = 0; row < rows - 1; row += 1) {
    for (let column = 0; column < columns - 1; column += 1) {
      const a = row * columns + column;
      const b = a + 1;
      const c = a + columns;
      const d = c + 1;
      if (validCells[a] && validCells[b] && validCells[c] && validCells[d]) {
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.48,
      metalness: 0.08,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide
    })
  );
  mesh.renderOrder = premiumKey === "callPremium" ? 5 : 6;
  group.add(mesh);
  group.add(createSurfaceWireframe(model, premiumKey, color, offset));
  return group;
}

function createSurfaceWireframe(model: VisualModel, premiumKey: PremiumKey, color: number, offset: number): THREE.LineSegments {
  const points: THREE.Vector3[] = [];
  const pushSegment = (a: VisualCell | undefined, b: VisualCell | undefined) => {
    const aPremium = a?.[premiumKey];
    const bPremium = b?.[premiumKey];
    if (!Number.isFinite(aPremium) || !Number.isFinite(bPremium) || !aPremium || !bPremium) return;
    points.push(
      new THREE.Vector3(toSceneX(a.expirationDays, model), toSceneY(aPremium, model) + 0.18, toSceneZ(a.price, model) + offset),
      new THREE.Vector3(toSceneX(b.expirationDays, model), toSceneY(bPremium, model) + 0.18, toSceneZ(b.price, model) + offset)
    );
  };

  for (let row = 0; row < model.expirations.length; row += 1) {
    for (let column = 0; column < model.prices.length; column += 1) {
      const cell = model.cellsByKey.get(cellKey(model.expirations[row], model.prices[column]));
      if (column < model.prices.length - 1) pushSegment(cell, model.cellsByKey.get(cellKey(model.expirations[row], model.prices[column + 1])));
      if (row < model.expirations.length - 1) pushSegment(cell, model.cellsByKey.get(cellKey(model.expirations[row + 1], model.prices[column])));
    }
  }

  const wireframe = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.32 })
  );
  wireframe.renderOrder = 7;
  return wireframe;
}

function createEquilibriumLine(model: VisualModel, equilibrium: EquilibriumPoint[]): THREE.Group {
  const group = new THREE.Group();
  const validPoints = equilibrium.filter((point) => point.price >= model.strikeMin && point.price <= model.strikeMax);
  const points = validPoints.map((point) => new THREE.Vector3(toSceneX(point.expirationDays, model), 5, toSceneZ(point.price, model)));
  if (points.length >= 2) {
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: 0xf8f45f, linewidth: 3 })));
  }
  points.forEach((point) => {
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 12, 8),
      new THREE.MeshStandardMaterial({ color: 0xf8f45f, emissive: 0x7d7610, emissiveIntensity: 0.55 })
    );
    marker.position.copy(point);
    group.add(marker);
  });
  return group;
}

function createCenterOfMassMarker(model: VisualModel, gravity: GravityResult): THREE.Group {
  const group = new THREE.Group();
  const marker = new THREE.Mesh(
    new THREE.SphereGeometry(2.4, 24, 16),
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x365cff, emissiveIntensity: 0.6 })
  );
  marker.position.set(toSceneX(gravity.centerOfMass.x, model), toSceneY(gravity.centerOfMass.z, model) + 6, toSceneZ(gravity.centerOfMass.y, model));
  group.add(marker);

  const stemGeometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(marker.position.x, 0, marker.position.z),
    marker.position
  ]);
  group.add(new THREE.Line(stemGeometry, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.65 })));
  return group;
}

function createGrid(): THREE.GridHelper {
  const grid = new THREE.GridHelper(Math.max(SCENE_WIDTH, SCENE_DEPTH), 24, 0x355060, 0x1c2a34);
  grid.position.y = -0.2;
  return grid;
}

function createAxisGuides(model: VisualModel): THREE.Group {
  const group = new THREE.Group();
  const xMin = Math.min(...model.expirations);
  const xMax = Math.max(...model.expirations);
  const zMin = Math.min(...model.prices);
  const zMax = Math.max(...model.prices);
  const labelY = SCENE_HEIGHT + 8;
  const xStart = toSceneX(xMin, model) - 5;
  const xEnd = toSceneX(xMax, model) + 5;
  const zStart = toSceneZ(zMin, model) - 6;
  const zEnd = toSceneZ(zMax, model) + 6;

  group.add(createLine([new THREE.Vector3(xStart, 0, 0), new THREE.Vector3(xEnd, 0, 0)], 0x8fb3bb));
  group.add(createLine([new THREE.Vector3(0, 0, zStart), new THREE.Vector3(0, 0, zEnd)], 0x8fb3bb));
  group.add(createLine([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, labelY, 0)], 0x8fb3bb));
  group.add(createLine([new THREE.Vector3(xStart, 0.2, 0), new THREE.Vector3(xEnd, 0.2, 0)], 0x516776));

  model.expirations.forEach((expirationDays, index) => {
    if (index % Math.max(1, Math.ceil(model.expirations.length / 5)) !== 0 && index !== model.expirations.length - 1) return;
    const x = toSceneX(expirationDays, model);
    group.add(createTick(new THREE.Vector3(x, 0, 0), new THREE.Vector3(0, 1.8, 0), 0x8fb3bb));
    group.add(createTextLabel(formatExpirationLabel(expirationDays), new THREE.Vector3(x, 2.8, 0), 0xddeef2));
  });

  model.prices.forEach((price, index) => {
    if (index % Math.max(1, Math.ceil(model.prices.length / 5)) !== 0 && index !== model.prices.length - 1) return;
    const z = toSceneZ(price, model);
    group.add(createTick(new THREE.Vector3(0, 0, z), new THREE.Vector3(0, 1.8, 0), 0xffc4b7));
    group.add(createTextLabel(formatPriceLabel(price, model.snapshot.underlying), new THREE.Vector3(2.5, 2.8, z), 0xffe5de));
  });

  createPremiumTicks(group, model);
  group.add(createTextLabel("Expiration / days", new THREE.Vector3(xEnd - 8, 5.5, 0), 0xe3f5f9));
  group.add(createTextLabel("Strike / underlying price", new THREE.Vector3(8, 5.5, zEnd - 8), 0xffe6e0));
  group.add(createTextLabel("Premium (% underlying, sqrt)", new THREE.Vector3(0, labelY + 3, 0), 0xfaf5a8));

  return group;
}

function createPremiumTicks(group: THREE.Group, model: VisualModel): void {
  const tickPremiums = [0.005, 0.01, 0.025, 0.05, 0.1]
    .map((ratio) => ratio * model.snapshot.underlying)
    .filter((premium) => premium <= model.maxPremium * 1.15);
  tickPremiums.forEach((premium) => {
    const y = toSceneY(premium, model);
    group.add(createTick(new THREE.Vector3(0, y, 0), new THREE.Vector3(3, 0, 0), 0xfaf5a8));
    group.add(createTextLabel(formatPremiumLabel(premium, model.snapshot.underlying), new THREE.Vector3(10, y, 0), 0xfaf5a8));
  });
}

function createUnderlyingMarker(model: VisualModel): THREE.Group {
  const group = new THREE.Group();
  const z = toSceneZ(model.snapshot.underlying, model);
  const xStart = toSceneX(Math.min(...model.expirations), model) - 4;
  const xEnd = toSceneX(Math.max(...model.expirations), model) + 4;
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(xEnd - xStart, SCENE_HEIGHT),
    new THREE.MeshBasicMaterial({ color: 0xaed9e4, transparent: true, opacity: 0.09, depthWrite: false, side: THREE.DoubleSide })
  );
  plane.renderOrder = 0;
  plane.position.set((xStart + xEnd) / 2, SCENE_HEIGHT / 2, z);
  plane.rotation.x = Math.PI / 2;
  group.add(plane);
  group.add(createLine([new THREE.Vector3(xStart, 0.4, z), new THREE.Vector3(xEnd, 0.4, z)], 0xaed9e4));
  group.add(createTextLabel(`Underlying ${formatNumber(model.snapshot.underlying, 0)}`, new THREE.Vector3(xStart + 14, 6.5, z), 0xaed9e4));
  return group;
}

function createLine(points: THREE.Vector3[], color: number): THREE.Line {
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 }));
}

function createTick(origin: THREE.Vector3, direction: THREE.Vector3, color: number): THREE.Line {
  return createLine([origin, origin.clone().add(direction)], color);
}

function createTextLabel(text: string, position: THREE.Vector3, color: number, options: { opacity?: number; scale?: number } = {}): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 384;
  canvas.height = 128;
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) throw new Error("Unable to create label canvas.");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = "800 34px Inter, system-ui, sans-serif";
  ctx.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  wrapLabel(ctx, text, 192, 64, 330, 36);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: options.opacity ?? 1,
      alphaTest: 0.08,
      depthWrite: false,
      depthTest: false
    })
  );
  sprite.position.copy(position);
  const scale = options.scale ?? 1;
  sprite.scale.set(22 * scale, 7.3 * scale, 1);
  return sprite;
}

function wrapLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number): void {
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  words.forEach((word) => {
    const testLine = current ? `${current} ${word}` : word;
    if (ctx.measureText(testLine).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = testLine;
    }
  });
  if (current) lines.push(current);
  const startY = y - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, index) => ctx.fillText(line, x, startY + index * lineHeight));
}

function formatExpirationLabel(expirationDays: number): string {
  return `${expirationDays}d`;
}

function formatPriceLabel(price: number, underlying: number): string {
  const ratio = underlying > 0 ? price / underlying : 0;
  return `${formatNumber(ratio, 2)}x`;
}

function formatPremiumLabel(premium: number, underlying: number): string {
  return `$${formatNumber(premium, 0)} / ${formatNumber((premium / underlying) * 100, 1)}%`;
}

function anomalyColor(heat: number, side?: "call" | "put" | "both"): THREE.Color {
  if (heat <= 0) return new THREE.Color(0x130c18);
  const color = side === "call" ? new THREE.Color(0xff4fd8) : side === "put" ? new THREE.Color(0xff743d) : new THREE.Color(0xffec5c);
  return color.lerp(new THREE.Color(0xffffff), THREE.MathUtils.clamp(heat * 0.18, 0, 0.18));
}

function formatAnomaly(point: OptionPoint): string {
  const score = point.anomalyScore ?? 0;
  if (score <= 0) return "normal";
  const side = point.anomalySide ?? "both";
  const norm = side === "put" ? point.putPremiumNorm : point.callPremiumNorm;
  const premium = side === "put" ? point.putPremium : point.callPremium;
  const normText = norm && norm > 0 ? ` vs norm ${formatNumber(norm)}` : "";
  return `${side} +${formatNumber(score * 100, 0)}% (${formatNumber(premium)}${normText})`;
}

function formatSpread(point: OptionPoint): string {
  const call = point.callSpreadPct !== undefined ? `C ${formatNumber(point.callSpreadPct * 100, 1)}%` : "C n/a";
  const put = point.putSpreadPct !== undefined ? `P ${formatNumber(point.putSpreadPct * 100, 1)}%` : "P n/a";
  const source = [point.callPremiumSource, point.putPremiumSource].filter(Boolean).join("/");
  return `${call} / ${put}${source ? ` (${source})` : ""}`;
}

function formatBlackScholes(point: OptionPoint): string {
  const vol = point.impliedVolatility ? `IV ${formatNumber(point.impliedVolatility * 100, 0)}%` : "IV n/a";
  const call = point.callBlackScholesDeviationPct !== undefined ? `C ${signedPercent(point.callBlackScholesDeviationPct)}` : "C n/a";
  const put = point.putBlackScholesDeviationPct !== undefined ? `P ${signedPercent(point.putBlackScholesDeviationPct)}` : "P n/a";
  return `${call} / ${put} / ${vol}`;
}

function signedPercent(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${formatNumber(value * 100, 0)}%`;
}

function dominantBlackScholesDeviation(cell: VisualCell): number {
  const call = cell.callBlackScholesDeviationPct ?? 0;
  const put = cell.putBlackScholesDeviationPct ?? 0;
  return Math.abs(call) >= Math.abs(put) ? call : put;
}

function toSceneX(expirationDays: number, model: VisualModel): number {
  const min = Math.min(...model.expirations);
  const max = Math.max(...model.expirations);
  if (min === max) return 0;
  return ((expirationDays - min) / (max - min) - 0.5) * SCENE_WIDTH;
}

function toSceneY(premium: number, model: VisualModel): number {
  const compressed = compressPremium(premium, model.snapshot.underlying);
  return model.maxCompressedPremium > 0 ? (compressed / model.maxCompressedPremium) * SCENE_HEIGHT : 0;
}

function toSceneZ(price: number, model: VisualModel): number {
  const min = Math.min(...model.prices);
  const max = Math.max(...model.prices);
  if (min === max) return 0;
  return ((price - min) / (max - min) - 0.5) * SCENE_DEPTH;
}

function valueSourceLabel(point: OptionPoint): string {
  const source = point.source ?? "";
  if (source.includes("interpolated")) return formatValueSource("interpolated");
  if (source.includes("derived")) return formatValueSource("derived");
  if (source.includes("synthetic")) return formatValueSource("synthetic");
  return formatValueSource("live");
}

function formatNumber(value: number, maximumFractionDigits = 2): string {
  return value.toLocaleString("en-US", { maximumFractionDigits });
}
