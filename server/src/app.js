import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { parse3mfProductionBuffer } from './threemf_loader.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

// ---------------- MCP App Client ----------------
const app = new App({ name: 'STL 3D Viewer', version: '1.0.0' }, {});

function applyHostContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

function basenameOfPath(p) {
  const s = String(p || '').replace(/[\\/]+$/, '');
  return s.split(/[\\/]/).pop() || String(p || '');
}

function is3mfName(name) {
  return typeof name === 'string' && name.toLowerCase().endsWith('.3mf');
}

function isSupportedModelName(name) {
  if (typeof name !== 'string') return false;
  const lower = name.toLowerCase();
  return lower.endsWith('.stl') || lower.endsWith('.3mf');
}

const UNIT_TO_MM = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};

function isZipBuffer(buffer) {
  if (!buffer || buffer.byteLength < 4) return false;
  const b = new Uint8Array(buffer, 0, 4);
  return b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05);
}

function detect3mfUnitScale(buffer) {
  try {
    const zip = unzipSync(new Uint8Array(buffer));
    const decoder = new TextDecoder('utf-8');
    let modelKey = null;
    for (const k of Object.keys(zip)) {
      if (k.replace(/\\/g, '/').toLowerCase().endsWith('.model')) {
        modelKey = k;
        if (k.replace(/\\/g, '/').toLowerCase() === '3d/3dmodel.model') break;
      }
    }
    if (!modelKey) return 1;
    const head = decoder.decode(zip[modelKey].subarray(0, 2048));
    const m = /<model\b[^>]*\bunit\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(head);
    const unit = (m?.[1] || m?.[2] || 'millimeter').toLowerCase();
    return UNIT_TO_MM[unit] ?? 1;
  } catch {
    return 1;
  }
}

function relativeDisplayPath(filePath, activeRoot) {
  if (!filePath) return '';
  if (!activeRoot) return filePath;
  const normFile = String(filePath).replace(/\\/g, '/');
  const normRoot = String(activeRoot).replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normRoot) return filePath;
  if (normFile === normRoot) return basenameOfPath(filePath);
  if (normFile.startsWith(`${normRoot}/`)) {
    return normFile.slice(normRoot.length + 1);
  }
  return filePath;
}

// ---------------- DOM Elements ----------------
const els = {
  appRoot: document.getElementById('app'),
  toolbarFilesGroup: document.getElementById('toolbar-files-group'),
  btnOpenSidepane: document.getElementById('btn-open-sidepane'),
  drawer: document.getElementById('drawer'),
  btnToggleDrawer: document.getElementById('btn-toggle-drawer'),
  filePicker: document.getElementById('file-picker'),
  rootInput: document.getElementById('root-input'),
  btnLoadRoot: document.getElementById('btn-load-root'),
  btnRefresh: document.getElementById('btn-refresh'),
  searchInput: document.getElementById('search-input'),
  fileCount: document.getElementById('file-count'),
  fileList: document.getElementById('file-list'),
  viewportWrap: document.getElementById('viewport-wrap'),
  viewport: document.getElementById('viewport'),
  modelBadge: document.getElementById('model-badge'),
  modelName: document.getElementById('model-name'),
  modelSource: document.getElementById('model-source'),
  statusOverlay: document.getElementById('status-overlay'),
  statusCard: document.getElementById('status-card'),
  statusTitle: document.getElementById('status-title'),
  statusDetail: document.getElementById('status-detail'),
  dropOverlay: document.getElementById('drop-overlay'),
  btnGrid: document.getElementById('btn-grid'),
  btnPlate: document.getElementById('btn-plate'),
  btnClip: document.getElementById('btn-clip'),
  btnInfo: document.getElementById('btn-info'),
  btnSendAgent: document.getElementById('btn-send-agent'),
  sendPanel: document.getElementById('send-panel'),
  btnSendScreenshot: document.getElementById('btn-send-screenshot'),
  btnSendSection: document.getElementById('btn-send-section'),
  sendSectionSub: document.getElementById('send-section-sub'),
  btnSendOpenSlice: document.getElementById('btn-send-open-slice'),
  btnSendClear: document.getElementById('btn-send-clear'),
  sendFeedback: document.getElementById('send-feedback'),
  infoPanel: document.getElementById('info-panel'),
  clipPanel: document.getElementById('clip-panel'),
  btnClipReset: document.getElementById('btn-clip-reset'),
  statDims: document.getElementById('stat-dims'),
  statTris: document.getElementById('stat-tris'),
  statVol: document.getElementById('stat-vol'),
  statArea: document.getElementById('stat-area'),
  statFile: document.getElementById('stat-file'),
};

const state = {
  inline: false,
  filesLoaded: false,
  files: [],
  activeRoot: '',
  activePath: null,
  modelName: '',
  currentMeta: null,
  shading: 'solid',
  meshBounds: null,
  meshOriginOffset: { x: 0, y: 0, z: 0 },
  hasAttachedContext: false,
  isSendingContext: false,
  loadToken: 0,
  clip: {
    x: { on: false, ratio: 0.5, flip: false },
    y: { on: false, ratio: 0.5, flip: false },
    z: { on: false, ratio: 0.5, flip: false },
  },
};

// ---------------- Three.js Scene Setup (Z-up CAD convention) ----------------
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
camera.up.set(0, 0, 1);
camera.position.set(180, -220, 160);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.localClippingEnabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
els.viewport.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxDistance = 4000;
controls.minDistance = 2;

// Studio lighting
const hemiLight = new THREE.HemisphereLight(0xeef6ff, 0x262c3a, 0.85);
hemiLight.position.set(0, 0, 300);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
keyLight.position.set(220, -200, 320);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
fillLight.position.set(-220, 180, 140);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xfde68a, 0.35);
rimLight.position.set(0, 260, -120);
scene.add(rimLight);

// 10mm grid on XY plane
const gridHelper = new THREE.GridHelper(300, 30, 0x475569, 0x283142);
gridHelper.rotation.x = Math.PI / 2;
gridHelper.position.z = -0.05;
scene.add(gridHelper);

// 256×256mm build plate outline
const plateGroup = new THREE.Group();
{
  const half = 128;
  const pts = [
    new THREE.Vector3(-half, -half, 0),
    new THREE.Vector3(half, -half, 0),
    new THREE.Vector3(half, half, 0),
    new THREE.Vector3(-half, half, 0),
    new THREE.Vector3(-half, -half, 0),
  ];
  const plateLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75 }),
  );
  const plateFill = new THREE.Mesh(
    new THREE.PlaneGeometry(256, 256),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.04,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  plateFill.position.z = -0.02;
  plateGroup.add(plateLine, plateFill);
}
scene.add(plateGroup);

// Clipping planes & section contour line highlights
const clipPlanes = {
  x: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0),
  y: new THREE.Plane(new THREE.Vector3(0, -1, 0), 0),
  z: new THREE.Plane(new THREE.Vector3(0, 0, -1), 0),
};

const SECTION_COLORS = {
  x: 0xfb7185, // bright coral-red
  y: 0x4ade80, // bright green
  z: 0x38bdf8, // bright cyan-blue
};

const sectionLines = { x: null, y: null, z: null };

function disposeSectionLine(axis) {
  if (sectionLines[axis]) {
    scene.remove(sectionLines[axis]);
    sectionLines[axis].geometry.dispose();
    sectionLines[axis].material.dispose();
    sectionLines[axis] = null;
  }
}

function clearAllSectionLines() {
  for (const axis of ['x', 'y', 'z']) disposeSectionLine(axis);
}

function syncSectionLineClippingPlanes() {
  for (const axis of ['x', 'y', 'z']) {
    if (!sectionLines[axis]) continue;
    const otherPlanes = [];
    for (const other of ['x', 'y', 'z']) {
      if (other !== axis && state.clip[other].on) otherPlanes.push(clipPlanes[other]);
    }
    sectionLines[axis].material.clippingPlanes = otherPlanes;
  }
}

/**
 * Clip a 3D segment [p0, p1] against an array of THREE.Plane objects.
 * Returns [x0, y0, z0, x1, y1, z1] or null if completely clipped away.
 */
function clipSegmentByPlanes(x0, y0, z0, x1, y1, z1, planes) {
  let ax = x0, ay = y0, az = z0;
  let bx = x1, by = y1, bz = z1;
  const EPS = 1e-5;
  for (let i = 0; i < planes.length; i++) {
    const p = planes[i];
    const da = p.normal.x * ax + p.normal.y * ay + p.normal.z * az + p.constant;
    const db = p.normal.x * bx + p.normal.y * by + p.normal.z * bz + p.constant;
    if (da < -EPS && db < -EPS) return null;
    if (da >= -EPS && db >= -EPS) continue;
    const denom = da - db;
    if (Math.abs(denom) < 1e-12) continue;
    const t = da / denom;
    const ix = ax + t * (bx - ax);
    const iy = ay + t * (by - ay);
    const iz = az + t * (bz - az);
    if (da < 0) {
      ax = ix; ay = iy; az = iz;
    } else {
      bx = ix; by = iy; bz = iz;
    }
  }
  return [ax, ay, az, bx, by, bz];
}

/**
 * Compute exact triangle-plane intersection segments for a slice plane across all meshes.
 */
function computeSectionSegments(axis, pos, { clipByOtherPlanes = false } = {}) {
  if (currentMeshes.length === 0) return [];

  const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const segs = [];
  const EPS = 1e-5;
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const pts = [v0, v1, v2];
  const coord = (v) => (axisIdx === 0 ? v.x : axisIdx === 1 ? v.y : v.z);

  const otherPlanes = [];
  if (clipByOtherPlanes) {
    for (const other of ['x', 'y', 'z']) {
      if (other !== axis && state.clip[other].on) otherPlanes.push(clipPlanes[other]);
    }
  }

  for (const mesh of currentMeshes) {
    const posAttr = mesh.geometry?.getAttribute('position');
    if (!posAttr) continue;
    const indexAttr = mesh.geometry.index;
    const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(posAttr.count / 3);
    const matWorld = mesh.matrixWorld;

    for (let t = 0; t < triCount; t++) {
      const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

      v0.fromBufferAttribute(posAttr, i0).applyMatrix4(matWorld);
      v1.fromBufferAttribute(posAttr, i1).applyMatrix4(matWorld);
      v2.fromBufferAttribute(posAttr, i2).applyMatrix4(matWorld);

      const d0 = coord(v0) - pos;
      const d1 = coord(v1) - pos;
      const d2 = coord(v2) - pos;

      // Fast reject: all vertices strictly on the same side of the plane
      if ((d0 > EPS && d1 > EPS && d2 > EPS) || (d0 < -EPS && d1 < -EPS && d2 < -EPS)) {
        continue;
      }

      let count = 0;
      let p0x = 0, p0y = 0, p0z = 0;
      let p1x = 0, p1y = 0, p1z = 0;

      const edges = [
        [0, 1, d0, d1],
        [1, 2, d1, d2],
        [2, 0, d2, d0],
      ];

      for (let e = 0; e < 3; e++) {
        const [ea, eb, da, db] = edges[e];
        if ((da >= 0 && db < 0) || (da < 0 && db >= 0)) {
          const denom = da - db;
          if (Math.abs(denom) < 1e-12) continue;
          const f = da / denom;
          const va = pts[ea];
          const vb = pts[eb];
          const ix = va.x + f * (vb.x - va.x);
          const iy = va.y + f * (vb.y - va.y);
          const iz = va.z + f * (vb.z - va.z);
          if (count === 0) {
            p0x = ix; p0y = iy; p0z = iz;
            count = 1;
          } else {
            p1x = ix; p1y = iy; p1z = iz;
            count = 2;
            break;
          }
        }
      }

      if (count === 2) {
        if (otherPlanes.length > 0) {
          const clipped = clipSegmentByPlanes(p0x, p0y, p0z, p1x, p1y, p1z, otherPlanes);
          if (clipped) segs.push(...clipped);
        } else {
          segs.push(p0x, p0y, p0z, p1x, p1y, p1z);
        }
      }
    }
  }

  return segs;
}

/**
 * Render exact triangle-plane intersection segments for the active slice plane
 * as highlighted contour lines in the 3D scene.
 */
function updateSectionContour(axis, pos) {
  disposeSectionLine(axis);
  if (currentMeshes.length === 0 || !state.clip[axis].on) return;

  const segs = computeSectionSegments(axis, pos);
  if (segs.length === 0) return;

  const geo = new LineSegmentsGeometry();
  geo.setPositions(segs);

  // Clip this contour against any *other* active clipping planes
  const otherPlanes = [];
  for (const other of ['x', 'y', 'z']) {
    if (other !== axis && state.clip[other].on) otherPlanes.push(clipPlanes[other]);
  }

  const rect = els.viewport.getBoundingClientRect();
  const mat = new LineMaterial({
    color: SECTION_COLORS[axis],
    linewidth: 3.5,
    resolution: new THREE.Vector2(Math.max(1, rect.width), Math.max(1, rect.height)),
    clippingPlanes: otherPlanes,
    depthTest: false,
    transparent: true,
    opacity: 0.96,
  });

  const line = new LineSegments2(geo, mat);
  line.renderOrder = 10;
  sectionLines[axis] = line;
  scene.add(line);
}

const stlLoader = new STLLoader();
const threeMfLoader = new ThreeMFLoader();
let currentModelGroup = null;
let currentMeshes = [];
let currentWireOverlay = null;
let currentMaterialSig = '';

// ---------------- On-Demand WebGL Render Loop ----------------
let renderRaf = 0;
let isRenderingFrame = false;
let isViewportVisible = true;
let settleFramesLeft = 0;

function cancelScheduledRender() {
  if (renderRaf) {
    cancelAnimationFrame(renderRaf);
    renderRaf = 0;
  }
}

function requestRender(settleFrames = 0) {
  if (settleFrames > settleFramesLeft) {
    settleFramesLeft = settleFrames;
  }
  if (renderRaf || isRenderingFrame || document.hidden || !isViewportVisible) return;
  renderRaf = requestAnimationFrame(renderFrame);
}

function renderFrame() {
  renderRaf = 0;
  if (document.hidden || !isViewportVisible) return;
  isRenderingFrame = true;
  let moved = false;
  try {
    moved = controls.update();
    renderer.render(scene, camera);
  } finally {
    isRenderingFrame = false;
  }
  if (moved || settleFramesLeft > 0) {
    if (settleFramesLeft > 0) settleFramesLeft--;
    if (!renderRaf) {
      renderRaf = requestAnimationFrame(renderFrame);
    }
  }
}

controls.addEventListener('change', () => {
  if (!isRenderingFrame) {
    requestRender(1);
  }
});
controls.addEventListener('end', () => {
  if (!isRenderingFrame) {
    requestRender(1);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelScheduledRender();
  } else {
    requestRender(1);
  }
});

if (typeof IntersectionObserver !== 'undefined') {
  new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (!entry) return;
      isViewportVisible = entry.isIntersecting;
      if (isViewportVisible) {
        requestRender(1);
      } else {
        cancelScheduledRender();
      }
    },
    { threshold: 0.01 },
  ).observe(els.viewport);
}

renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
});
renderer.domElement.addEventListener('webglcontextrestored', () => {
  requestRender(2);
});

function resize() {
  const rect = els.viewport.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  camera.aspect = rect.width / rect.height;
  camera.updateProjectionMatrix();
  renderer.setSize(rect.width, rect.height, false);
  for (const axis of ['x', 'y', 'z']) {
    if (sectionLines[axis]?.material?.resolution) {
      sectionLines[axis].material.resolution.set(rect.width, rect.height);
    }
  }
  requestRender();
}
new ResizeObserver(resize).observe(els.viewport);
resize();

// ---------------- Shading & Clipping ----------------
function activeClippingPlanes() {
  const active = [];
  for (const axis of ['x', 'y', 'z']) {
    if (state.clip[axis].on) active.push(clipPlanes[axis]);
  }
  return active;
}

function activeClipSignature() {
  return ['x', 'y', 'z'].filter((a) => state.clip[a].on).join('');
}

function extractBaseMaterialInfo(origMat) {
  if (!origMat) {
    return { color: null, vertexColors: false, map: null, roughness: null, metalness: null };
  }
  const hasMap = Boolean(origMat.map);
  const hasVertexColors = Boolean(origMat.vertexColors);
  const isDefaultWhite =
    !hasMap &&
    !hasVertexColors &&
    (!origMat.name || origMat.name === THREE.Loader.DEFAULT_MATERIAL_NAME) &&
    origMat.color &&
    origMat.color.getHex() === 0xffffff;

  return {
    color: !isDefaultWhite && origMat.color ? origMat.color.getHex() : null,
    vertexColors: hasVertexColors,
    map: origMat.map || null,
    roughness: typeof origMat.roughness === 'number' ? origMat.roughness : null,
    metalness: typeof origMat.metalness === 'number' ? origMat.metalness : null,
  };
}

function buildMaterial(mode, baseMat = null) {
  const planes = activeClippingPlanes();
  const side = planes.length > 0 || mode === 'xray' ? THREE.DoubleSide : THREE.FrontSide;

  if (mode === 'wireframe') {
    return new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      clippingPlanes: planes,
    });
  }
  if (mode === 'xray') {
    return new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      roughness: 0.25,
      metalness: 0.05,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
      clippingPlanes: planes,
    });
  }

  const hasVertexColors = Boolean(baseMat?.vertexColors);
  const hasMap = Boolean(baseMat?.map);
  const resolvedColor = hasVertexColors || hasMap
    ? (baseMat?.color ?? 0xffffff)
    : (baseMat?.color ?? 0xdbeafe);

  return new THREE.MeshStandardMaterial({
    color: resolvedColor,
    vertexColors: hasVertexColors,
    map: baseMat?.map || null,
    roughness: baseMat?.roughness ?? (mode === 'flat' ? 0.5 : 0.42),
    metalness: baseMat?.metalness ?? 0.08,
    flatShading: mode === 'flat',
    side,
    clippingPlanes: planes,
    clipShadows: true,
  });
}

function ensureWireOverlay() {
  if (currentWireOverlay || currentMeshes.length === 0) return;
  const group = new THREE.Group();
  const planes = activeClippingPlanes();
  for (const mesh of currentMeshes) {
    if (!mesh.geometry) continue;
    const edges = new THREE.EdgesGeometry(mesh.geometry, 35);
    const line = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.45,
        clippingPlanes: planes,
      }),
    );
    line.matrixAutoUpdate = false;
    line.matrix.copy(mesh.matrixWorld);
    group.add(line);
  }
  currentWireOverlay = group;
  scene.add(currentWireOverlay);
}

function applyShadingAndClipping(forceRebuild = false) {
  if (currentMeshes.length === 0) {
    requestRender();
    return;
  }
  const nextSig = `${state.shading}|${activeClipSignature()}`;
  if (forceRebuild || nextSig !== currentMaterialSig) {
    for (const mesh of currentMeshes) {
      const oldMat = mesh.material;
      mesh.material = buildMaterial(state.shading, mesh.userData.baseMat);
      if (oldMat) {
        if (Array.isArray(oldMat)) oldMat.forEach((m) => m.dispose());
        else oldMat.dispose();
      }
    }
    currentMaterialSig = nextSig;
  }

  if (state.shading === 'xray') {
    ensureWireOverlay();
  }
  if (currentWireOverlay) {
    currentWireOverlay.visible = state.shading === 'xray';
    const planes = activeClippingPlanes();
    for (const child of currentWireOverlay.children) {
      if (child.material) child.material.clippingPlanes = planes;
    }
  }
  requestRender();
}

function updateClipPlanesFromState(changedAxis = null) {
  const b = state.meshBounds;
  for (const axis of ['x', 'y', 'z']) {
    const cfg = state.clip[axis];
    const slider = document.getElementById(`clip-${axis}-slider`);
    const valEl = document.getElementById(`clip-${axis}-val`);
    const flipBtn = document.getElementById(`clip-${axis}-flip`);
    const check = document.getElementById(`clip-${axis}-on`);

    check.checked = cfg.on;
    slider.disabled = !cfg.on || !b;
    flipBtn.disabled = !cfg.on || !b;
    slider.value = String(Math.round(cfg.ratio * 1000) / 10);

    if (!b || !cfg.on) {
      valEl.textContent = '—';
      disposeSectionLine(axis);
      continue;
    }

    const minV = b.min[axis];
    const maxV = b.max[axis];
    const pos = minV + (maxV - minV) * cfg.ratio;
    valEl.textContent = `${pos.toFixed(1)}`;

    const nx = axis === 'x' ? (cfg.flip ? 1 : -1) : 0;
    const ny = axis === 'y' ? (cfg.flip ? 1 : -1) : 0;
    const nz = axis === 'z' ? (cfg.flip ? 1 : -1) : 0;
    clipPlanes[axis].normal.set(nx, ny, nz);
    clipPlanes[axis].constant = cfg.flip ? -pos : pos;
  }

  if (b) {
    const axesToRebuild = changedAxis ? [changedAxis] : ['x', 'y', 'z'];
    for (const axis of axesToRebuild) {
      if (state.clip[axis].on) {
        const pos = b.min[axis] + (b.max[axis] - b.min[axis]) * state.clip[axis].ratio;
        updateSectionContour(axis, pos);
      }
    }
    syncSectionLineClippingPlanes();
  }
  applyShadingAndClipping();
  updateSendUiState();
}

function resetClipState() {
  for (const axis of ['x', 'y', 'z']) {
    state.clip[axis] = { on: false, ratio: 0.5, flip: false };
  }
}

// ---------------- Camera Framing ----------------
function setCameraView(view) {
  const b = state.meshBounds;
  const center = b ? b.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 0, 20);
  const size = b ? b.getSize(new THREE.Vector3()) : new THREE.Vector3(120, 120, 60);
  const maxDim = Math.max(size.x, size.y, size.z, 20);
  const dist = maxDim * 1.95;

  controls.target.copy(center);
  if (view === 'front') {
    camera.position.set(center.x, center.y - dist, center.z);
  } else if (view === 'top') {
    camera.position.set(center.x, center.y - 0.01, center.z + dist);
  } else if (view === 'side') {
    camera.position.set(center.x + dist, center.y, center.z);
  } else {
    camera.position.set(
      center.x + dist * 0.72,
      center.y - dist * 0.78,
      center.z + dist * 0.58,
    );
  }
  camera.near = Math.max(0.05, dist / 2000);
  camera.far = Math.max(5000, dist * 20);
  camera.updateProjectionMatrix();
  controls.update();
  requestRender(4);
}

// ---------------- Geometry Loading & Stats ----------------
function clearCurrentModel() {
  clearAllSectionLines();
  if (currentModelGroup) {
    scene.remove(currentModelGroup);
    const disposedTextures = new Set();
    for (const mesh of currentMeshes) {
      mesh.geometry?.dispose();
      if (mesh.material) {
        if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
        else mesh.material.dispose();
      }
      const tex = mesh.userData?.baseMat?.map;
      if (tex && !disposedTextures.has(tex)) {
        tex.dispose();
        disposedTextures.add(tex);
      }
    }
    currentModelGroup = null;
    currentMeshes = [];
  }
  if (currentWireOverlay) {
    scene.remove(currentWireOverlay);
    for (const child of currentWireOverlay.children) {
      child.geometry?.dispose();
      child.material?.dispose();
    }
    currentWireOverlay = null;
  }
  currentMaterialSig = '';
  state.meshBounds = null;
  state.currentMeta = null;
  state.meshOriginOffset = { x: 0, y: 0, z: 0 };
  updateSendUiState();
  requestRender();
}

function showStatus(title, detail, kind = 'info') {
  els.statusTitle.textContent = title;
  els.statusDetail.textContent = detail;
  els.statusCard.className = `status-card ${kind}`;
  els.statusOverlay.classList.remove('hidden');
}

function hideStatus() {
  els.statusOverlay.classList.add('hidden');
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function base64ToUint8Array(b64) {
  const bin = atob(b64);
  const len = bin.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function detectBufferStlFormat(buffer) {
  const size = buffer ? buffer.byteLength : 0;
  if (size === 0) return 'empty';
  if (size < 84) return 'ascii';
  const view = new DataView(buffer);
  const ntri = view.getUint32(80, true);
  const expected = 84 + ntri * 50;
  if (expected === size) return 'binary';
  if (ntri > 0 && expected < size) {
    const head = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, 80)).trimStart();
    if (!/^solid\b/i.test(head)) return 'binary';
  }
  return 'ascii';
}

function computeClientMeta(meshes, fileSize, formatHint) {
  let triCount = 0;
  let totalVolumeMm3 = 0;
  let area = 0;
  const bb = new THREE.Box3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();

  for (const mesh of meshes) {
    const pos = mesh.geometry?.getAttribute('position');
    if (!pos) continue;
    const idx = mesh.geometry.index;
    const count = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    if (count === 0) continue;

    const mat = mesh.matrixWorld;
    let vol6 = 0;
    let hasOrigin = false;
    let ox = 0, oy = 0, oz = 0;

    for (let t = 0; t < count; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      v1.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      v2.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      v3.fromBufferAttribute(pos, i2).applyMatrix4(mat);

      bb.expandByPoint(v1);
      bb.expandByPoint(v2);
      bb.expandByPoint(v3);

      if (!hasOrigin) {
        ox = v1.x; oy = v1.y; oz = v1.z;
        hasOrigin = true;
      }
      const ax = v1.x - ox, ay = v1.y - oy, az = v1.z - oz;
      const bx = v2.x - ox, by = v2.y - oy, bz = v2.z - oz;
      const cx = v3.x - ox, cy = v3.y - oy, cz = v3.z - oz;
      vol6 +=
        ax * (by * cz - bz * cy) -
        ay * (bx * cz - bz * cx) +
        az * (bx * cy - by * cx);

      const ux = v2.x - v1.x, uy = v2.y - v1.y, uz = v2.z - v1.z;
      const vx = v3.x - v1.x, vy = v3.y - v1.y, vz = v3.z - v1.z;
      area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      triCount++;
    }
    totalVolumeMm3 += Math.abs(vol6) / 6;
  }

  if (triCount === 0 || bb.isEmpty()) {
    return { empty: true, triangles: 0, size: fileSize, format: formatHint || (fileSize === 0 ? 'empty' : 'ascii') };
  }

  const dims = [
    Math.round((bb.max.x - bb.min.x) * 100) / 100,
    Math.round((bb.max.y - bb.min.y) * 100) / 100,
    Math.round((bb.max.z - bb.min.z) * 100) / 100,
  ];
  return {
    empty: false,
    triangles: triCount,
    size: fileSize,
    format: formatHint || 'binary',
    bounds: { size: dims },
    volumeCm3: Math.round((totalVolumeMm3 / 1000) * 100) / 100,
    areaCm2: Math.round((area / 100) * 100) / 100,
  };
}

function updateStatsHud(meta) {
  if (!meta || meta.empty) {
    els.statDims.textContent = '0 × 0 × 0';
    els.statTris.textContent = '0 (empty)';
    els.statVol.textContent = '—';
    els.statArea.textContent = '—';
    els.statFile.textContent = meta ? `${formatBytes(meta.size)} · ${meta.format}` : '—';
    return;
  }
  const [dx, dy, dz] = meta.bounds.size;
  els.statDims.textContent = '';
  const sx = document.createElement('span');
  sx.className = 'dim-x';
  sx.textContent = String(dx);
  const sy = document.createElement('span');
  sy.className = 'dim-y';
  sy.textContent = String(dy);
  const sz = document.createElement('span');
  sz.className = 'dim-z';
  sz.textContent = String(dz);
  els.statDims.append(sx, ' × ', sy, ' × ', sz);

  els.statTris.textContent = meta.triangles.toLocaleString();
  els.statVol.textContent = `${meta.volumeCm3.toLocaleString()} cm³`;
  els.statArea.textContent = `${meta.areaCm2.toLocaleString()} cm²`;
  els.statFile.textContent = `${formatBytes(meta.size)} · ${meta.format}`;
}

function displayStlBuffer(buffer, name, sourceLabel, serverMeta = null, formatHint = null) {
  clearCurrentModel();

  const is3mf = formatHint === '3mf' || is3mfName(name) || isZipBuffer(buffer);
  let group;
  const meshes = [];

  try {
    if (is3mf) {
      try {
        group = threeMfLoader.parse(buffer);
        if (group) {
          const unitScale = detect3mfUnitScale(buffer);
          if (unitScale !== 1) group.scale.setScalar(unitScale);
        }
      } catch {
        group = null;
      }
      // Check if ThreeMFLoader produced meshes; if it failed or produced an empty group
      // (e.g. Bambu Studio / OrcaSlicer Production Extension 3MFs with external 3D/Objects/*.model),
      // fall back to our Production-Extension-aware 3MF loader.
      let hasThreeMfMesh = false;
      if (group) {
        group.traverse((c) => {
          if (c.isMesh && c.geometry?.getAttribute('position')?.count > 0) hasThreeMfMesh = true;
        });
      }
      if (!hasThreeMfMesh) {
        group = parse3mfProductionBuffer(buffer);
      }
      if (!group) throw new Error('Invalid or unsupported 3MF archive');
      group.traverse((child) => {
        if (child.isMesh && child.geometry) {
          const origMat = Array.isArray(child.material) ? child.material[0] : child.material;
          child.userData.baseMat = extractBaseMaterialInfo(origMat);
          if (origMat) {
            if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
            else origMat.dispose();
          }
          // 3MF meshes are indexed (vertices shared across 90° edges/holes).
          // Plain computeVertexNormals() averages flat face normals with perpendicular walls,
          // causing radial shading starbursts. Use crease-angle normals (30°) so flat faces
          // and sharp holes stay crisp while curved surfaces stay smooth.
          const posAttr = child.geometry.getAttribute('position');
          const idxAttr = child.geometry.index;
          const meshTris = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor((posAttr?.count || 0) / 3);
          if (meshTris > 0 && meshTris <= 150_000) {
            const creased = toCreasedNormals(child.geometry, Math.PI / 6);
            if (creased !== child.geometry) {
              child.geometry.dispose();
              child.geometry = creased;
            }
          } else {
            if (child.geometry.index) {
              const nonIdx = child.geometry.toNonIndexed();
              child.geometry.dispose();
              child.geometry = nonIdx;
            }
            child.geometry.computeVertexNormals();
          }
          meshes.push(child);
        }
      });
    } else {
      const geometry = stlLoader.parse(buffer);
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry);
      mesh.userData.baseMat = extractBaseMaterialInfo(null);
      group = new THREE.Group();
      group.add(mesh);
      meshes.push(mesh);
    }
  } catch (err) {
    showStatus(
      is3mf ? 'Failed to parse 3MF' : 'Failed to parse STL',
      err.message || 'Unsupported or corrupted file',
      'error',
    );
    updateStatsHud(null);
    return;
  }

  let triCount = 0;
  for (const mesh of meshes) {
    const pos = mesh.geometry?.getAttribute('position');
    if (!pos) continue;
    const idx = mesh.geometry.index;
    triCount += idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  }

  els.modelName.textContent = name;
  els.modelSource.textContent = sourceLabel;
  els.modelBadge.classList.remove('hidden');

  group.updateMatrixWorld(true);
  const resolvedFormat = is3mf ? (buffer.byteLength === 0 ? 'empty' : '3mf') : (formatHint || detectBufferStlFormat(buffer));
  const meta = serverMeta || computeClientMeta(meshes, buffer.byteLength, resolvedFormat);
  state.modelName = name;
  state.currentMeta = meta;
  updateStatsHud(meta);

  if (triCount === 0) {
    for (const mesh of meshes) mesh.geometry?.dispose();
    showStatus(
      is3mf ? 'Empty 3MF mesh (0 triangles)' : 'Empty STL mesh (0 triangles)',
      `${name} contains no triangle geometry (${formatBytes(buffer.byteLength)}).`,
      'warn',
    );
    updateClipPlanesFromState();
    return;
  }

  hideStatus();

  const bb = new THREE.Box3().setFromObject(group);
  const cx = (bb.min.x + bb.max.x) / 2;
  const cy = (bb.min.y + bb.max.y) / 2;
  const minZ = bb.min.z;
  state.meshOriginOffset = { x: cx, y: cy, z: minZ };
  group.position.set(-cx, -cy, -minZ);
  group.updateMatrixWorld(true);

  state.meshBounds = new THREE.Box3().setFromObject(group);
  currentModelGroup = group;
  currentMeshes = meshes;
  currentMaterialSig = `${state.shading}|${activeClipSignature()}`;

  for (const mesh of currentMeshes) {
    mesh.material = buildMaterial(state.shading, mesh.userData.baseMat);
  }
  scene.add(currentModelGroup);

  if (state.shading === 'xray') {
    ensureWireOverlay();
  }

  updateClipPlanesFromState();
  setCameraView('iso');
}

// ---------------- MCP App Server Calls ----------------
async function callServer(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  if (res?.isError) {
    const msg = res.content?.map((c) => c.text).filter(Boolean).join('\n') || `${name} failed`;
    throw new Error(msg);
  }
  return res?.structuredContent ?? null;
}

async function fetchStlBufferViaMcp(filePath, token) {
  const chunks = [];
  let offset = 0;
  let totalSize = 0;
  const shortName = basenameOfPath(filePath);

  while (true) {
    if (token !== state.loadToken) return null;
    const chunk = await callServer('app_get_stl_chunk', { path: filePath, offset });
    if (!chunk) throw new Error('Empty response from app_get_stl_chunk');
    totalSize = chunk.totalSize;
    if (chunk.base64) {
      chunks.push(base64ToUint8Array(chunk.base64));
    }
    offset += chunk.length;
    if (chunk.done || chunk.length === 0) break;
    const pct = totalSize > 0 ? Math.round((offset / totalSize) * 100) : 100;
    showStatus('Loading model…', `${shortName} (${pct}%)`, 'info');
  }

  const combined = new Uint8Array(totalSize);
  let pos = 0;
  for (const c of chunks) {
    combined.set(c, pos);
    pos += c.length;
  }
  return combined.buffer;
}

async function loadStlFromServer(filePath, prefetchedMeta = null) {
  const token = ++state.loadToken;
  state.activePath = filePath;
  highlightActiveFile();
  const name = basenameOfPath(filePath);
  showStatus('Loading model…', name, 'info');

  try {
    const [buf, meta] = await Promise.all([
      fetchStlBufferViaMcp(filePath, token),
      prefetchedMeta ? Promise.resolve(prefetchedMeta) : callServer('app_get_stl_meta', { path: filePath }),
    ]);
    if (token !== state.loadToken || !buf) return;
    const rel = relativeDisplayPath(filePath, state.activeRoot);
    displayStlBuffer(buf, name, rel, meta);
  } catch (err) {
    if (token !== state.loadToken) return;
    clearCurrentModel();
    showStatus('Could not load model', err.message || String(err), 'error');
  }
}

// ---------------- File List Discovery ----------------
function renderEmptyFileListMessage(lines) {
  els.fileList.textContent = '';
  const div = document.createElement('div');
  div.className = 'empty-list';
  lines.forEach((line, idx) => {
    if (idx > 0) div.appendChild(document.createElement('br'));
    div.appendChild(document.createTextNode(line));
  });
  els.fileList.appendChild(div);
}

function renderFileList() {
  const q = els.searchInput.value.trim().toLowerCase();
  const filtered = q
    ? state.files.filter(
        (f) => f.name.toLowerCase().includes(q) || f.relPath.toLowerCase().includes(q),
      )
    : state.files;

  els.fileCount.textContent = String(filtered.length);

  if (filtered.length === 0) {
    renderEmptyFileListMessage([
      'No .stl or .3mf files found.',
      'Enter a folder path above or drag & drop an .stl or .3mf file onto the viewport.',
    ]);
    return;
  }

  const groups = new Map();
  for (const f of filtered) {
    const g = f.group || '(root)';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(f);
  }

  const frag = document.createDocumentFragment();
  for (const [groupName, items] of groups.entries()) {
    const header = document.createElement('div');
    header.className = 'group-header';
    header.textContent = `${groupName} (${items.length})`;
    frag.appendChild(header);

    for (const f of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `file-item${f.path === state.activePath ? ' active' : ''}`;
      btn.dataset.path = f.path;
      btn.title = f.relPath;

      const nameDiv = document.createElement('div');
      nameDiv.className = 'file-item-name';
      nameDiv.textContent = f.name;

      const metaDiv = document.createElement('div');
      metaDiv.className = 'file-item-meta';

      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = formatBytes(f.size);
      const dotSpan = document.createElement('span');
      dotSpan.textContent = '·';
      const triSpan = document.createElement('span');
      if (f.empty) {
        triSpan.className = 'badge-warn';
        triSpan.textContent = '0 tris (empty)';
      } else if (f.triangles !== null) {
        triSpan.textContent = `${f.triangles.toLocaleString()} tris`;
      } else if (f.format === '3mf') {
        triSpan.textContent = '3MF';
      } else {
        triSpan.textContent = 'ASCII';
      }
      metaDiv.append(sizeSpan, dotSpan, triSpan);

      btn.append(nameDiv, metaDiv);
      btn.addEventListener('click', () => loadStlFromServer(f.path));
      frag.appendChild(btn);
    }
  }

  els.fileList.textContent = '';
  els.fileList.appendChild(frag);
}

function highlightActiveFile() {
  for (const el of els.fileList.querySelectorAll('.file-item')) {
    el.classList.toggle('active', el.dataset.path === state.activePath);
  }
}

async function refreshFileList(explicitRoot = null, autoSelectIfEmpty = true) {
  try {
    const data = await callServer('app_list_stls', explicitRoot ? { root: explicitRoot } : {});
    if (!data) return;
    state.activeRoot = data.activeRoot || '';
    state.files = data.files || [];
    state.filesLoaded = true;
    els.rootInput.value = state.activeRoot;
    renderFileList();

    if (autoSelectIfEmpty && !state.activePath && state.files.length > 0) {
      const firstValid = state.files.find((f) => !f.empty) || state.files[0];
      await loadStlFromServer(firstValid.path);
    }
  } catch (err) {
    renderEmptyFileListMessage([`Error scanning folder: ${err.message || String(err)}`]);
  }
}

// ---------------- UI Event Wiring ----------------
function setShadingMode(mode) {
  state.shading = mode;
  for (const btn of document.querySelectorAll('[data-shading]')) {
    btn.classList.toggle('active', btn.dataset.shading === mode);
  }
  applyShadingAndClipping();
  updateSendUiState();
}

for (const btn of document.querySelectorAll('[data-shading]')) {
  btn.addEventListener('click', () => setShadingMode(btn.dataset.shading));
}

for (const btn of document.querySelectorAll('[data-cam]')) {
  btn.addEventListener('click', () => setCameraView(btn.dataset.cam));
}

els.btnToggleDrawer.addEventListener('click', () => {
  const collapsed = els.drawer.classList.toggle('collapsed');
  els.btnToggleDrawer.classList.toggle('active', !collapsed);
  els.btnToggleDrawer.setAttribute('aria-pressed', String(!collapsed));
  if (!collapsed && !state.filesLoaded) {
    refreshFileList(state.activeRoot || null, !state.activePath);
  }
  setTimeout(resize, 20);
});

els.btnGrid.addEventListener('click', () => {
  gridHelper.visible = !gridHelper.visible;
  els.btnGrid.classList.toggle('active', gridHelper.visible);
  els.btnGrid.setAttribute('aria-pressed', String(gridHelper.visible));
  requestRender();
});

els.btnPlate.addEventListener('click', () => {
  plateGroup.visible = !plateGroup.visible;
  els.btnPlate.classList.toggle('active', plateGroup.visible);
  els.btnPlate.setAttribute('aria-pressed', String(plateGroup.visible));
  requestRender();
});

els.btnInfo.addEventListener('click', () => {
  const hidden = els.infoPanel.classList.toggle('hidden');
  els.btnInfo.classList.toggle('active', !hidden);
  els.btnInfo.setAttribute('aria-pressed', String(!hidden));
});

els.btnClip.addEventListener('click', () => {
  const hidden = els.clipPanel.classList.toggle('hidden');
  els.btnClip.classList.toggle('active', !hidden);
  els.btnClip.setAttribute('aria-pressed', String(!hidden));
});

els.btnClipReset.addEventListener('click', () => {
  resetClipState();
  updateClipPlanesFromState();
});

for (const axis of ['x', 'y', 'z']) {
  document.getElementById(`clip-${axis}-on`).addEventListener('change', (e) => {
    state.clip[axis].on = e.target.checked;
    updateClipPlanesFromState(axis);
  });
  document.getElementById(`clip-${axis}-slider`).addEventListener('input', (e) => {
    state.clip[axis].ratio = parseFloat(e.target.value) / 100;
    updateClipPlanesFromState(axis);
  });
  document.getElementById(`clip-${axis}-flip`).addEventListener('click', () => {
    state.clip[axis].flip = !state.clip[axis].flip;
    updateClipPlanesFromState(axis);
  });
}

function handleRootSubmit() {
  const val = els.rootInput.value.trim();
  if (!val) return;
  if (isSupportedModelName(val)) {
    loadStlFromServer(val);
  } else {
    refreshFileList(val, false);
  }
}

els.btnLoadRoot.addEventListener('click', handleRootSubmit);
els.rootInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleRootSubmit();
});
els.btnRefresh.addEventListener('click', () => refreshFileList(state.activeRoot || null, false));
els.searchInput.addEventListener('input', renderFileList);

// Local File Picker & Drag-and-Drop
async function openLocalFile(file) {
  if (!file || !isSupportedModelName(file.name)) {
    showStatus('Unsupported file', 'Please select or drop an .stl or .3mf file.', 'warn');
    return;
  }
  state.activePath = null;
  highlightActiveFile();
  const buf = await file.arrayBuffer();
  displayStlBuffer(buf, file.name, 'Local file (dropped/opened)');
}

els.filePicker.addEventListener('change', (e) => {
  if (e.target.files?.[0]) openLocalFile(e.target.files[0]);
  e.target.value = '';
});

let dragDepth = 0;
els.viewportWrap.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  els.dropOverlay.classList.remove('hidden');
});
els.viewportWrap.addEventListener('dragover', (e) => {
  e.preventDefault();
});
els.viewportWrap.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) els.dropOverlay.classList.add('hidden');
});
els.viewportWrap.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.dropOverlay.classList.add('hidden');
  const file = e.dataTransfer?.files?.[0];
  if (file) openLocalFile(file);
});

// ---------------- Send to Agent (Screenshot & 2D Section Context) ----------------
const SECTION_HEX = {
  x: '#fb7185',
  y: '#4ade80',
  z: '#38bdf8',
};

const SECTION_AXES_2D = {
  x: { u: 'y', v: 'z', uIdx: 1, vIdx: 2, uLabel: 'Y', vLabel: 'Z' },
  y: { u: 'x', v: 'z', uIdx: 0, vIdx: 2, uLabel: 'X', vLabel: 'Z' },
  z: { u: 'x', v: 'y', uIdx: 0, vIdx: 1, uLabel: 'X', vLabel: 'Y' },
};

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function activeSliceAxes() {
  return ['x', 'y', 'z'].filter((axis) => state.clip[axis].on);
}

function collectCameraInfo() {
  controls.update();
  const pos = camera.position;
  const target = controls.target;
  const up = camera.up;
  const dir = target.clone().sub(pos);
  const distance = dir.length();
  if (distance > 1e-6) dir.divideScalar(distance);
  return {
    position: [round2(pos.x), round2(pos.y), round2(pos.z)],
    target: [round2(target.x), round2(target.y), round2(target.z)],
    up: [round4(up.x), round4(up.y), round4(up.z)],
    viewDirection: [round4(dir.x), round4(dir.y), round4(dir.z)],
    distanceMm: round2(distance),
    fovDeg: round2(camera.fov),
    viewerOriginOffsetMm: [
      round2(state.meshOriginOffset.x),
      round2(state.meshOriginOffset.y),
      round2(state.meshOriginOffset.z),
    ],
  };
}

function collectSectionInfo() {
  const b = state.meshBounds;
  if (!b) return [];
  const results = [];
  for (const axis of activeSliceAxes()) {
    const cfg = state.clip[axis];
    const minV = b.min[axis];
    const maxV = b.max[axis];
    const pos = minV + (maxV - minV) * cfg.ratio;
    const origPos = pos + state.meshOriginOffset[axis];
    const segs3d = computeSectionSegments(axis, pos, { clipByOtherPlanes: true });
    const proj = SECTION_AXES_2D[axis];

    let uMin = Infinity, uMax = -Infinity;
    let vMin = Infinity, vMax = -Infinity;
    const segs2d = [];
    for (let i = 0; i < segs3d.length; i += 6) {
      const u0 = segs3d[i + proj.uIdx];
      const v0 = segs3d[i + proj.vIdx];
      const u1 = segs3d[i + 3 + proj.uIdx];
      const v1 = segs3d[i + 3 + proj.vIdx];
      segs2d.push(u0, v0, u1, v1);
      if (u0 < uMin) uMin = u0;
      if (u0 > uMax) uMax = u0;
      if (u1 < uMin) uMin = u1;
      if (u1 > uMax) uMax = u1;
      if (v0 < vMin) vMin = v0;
      if (v0 > vMax) vMax = v0;
      if (v1 < vMin) vMin = v1;
      if (v1 > vMax) vMax = v1;
    }

    const segmentCount = segs2d.length / 4;
    const hasContour = segmentCount > 0 && Number.isFinite(uMin);
    results.push({
      axis,
      axisUpper: axis.toUpperCase(),
      positionMm: round2(pos),
      originalPositionMm: round2(origPos),
      ratio: round4(cfg.ratio),
      percent: Math.round(cfg.ratio * 1000) / 10,
      flip: cfg.flip,
      keepSide: cfg.flip ? `>= ${round2(pos)} mm` : `<= ${round2(pos)} mm`,
      planeAxes: `${proj.uLabel}×${proj.vLabel}`,
      uAxis: proj.u,
      vAxis: proj.v,
      uLabel: proj.uLabel,
      vLabel: proj.vLabel,
      segmentCount,
      contourBounds: hasContour
        ? {
            uMin: round2(uMin),
            uMax: round2(uMax),
            vMin: round2(vMin),
            vMax: round2(vMax),
            widthMm: round2(uMax - uMin),
            heightMm: round2(vMax - vMin),
          }
        : null,
      modelBounds2d: {
        uMin: b.min[proj.u],
        uMax: b.max[proj.u],
        vMin: b.min[proj.v],
        vMax: b.max[proj.v],
      },
      segs2d,
    });
  }
  return results;
}

function captureViewportPng() {
  controls.update();
  renderer.render(scene, camera);

  const srcCanvas = renderer.domElement;
  const maxDim = 1600;
  let w = srcCanvas.width || 960;
  let h = srcCanvas.height || 640;
  if (w > maxDim || h > maxDim) {
    const scale = maxDim / Math.max(w, h);
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
  }

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');

  // Match the viewport's dark studio radial gradient background
  const grad = ctx.createRadialGradient(
    w * 0.5,
    h * 0.35,
    0,
    w * 0.5,
    h * 0.35,
    Math.max(w, h) * 0.72,
  );
  grad.addColorStop(0, '#1c2230');
  grad.addColorStop(1, '#0f1218');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(srcCanvas, 0, 0, w, h);

  return out.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}

function niceGridStep(span) {
  if (!Number.isFinite(span) || span <= 0) return 10;
  const rough = span / 6;
  const pow10 = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / pow10;
  if (norm <= 1.5) return 1 * pow10;
  if (norm <= 3.5) return 2 * pow10;
  if (norm <= 7.5) return 5 * pow10;
  return 10 * pow10;
}

function drawSectionPanel(ctx, sec, allSections, x, y, w, h) {
  const headerH = 38;
  const padL = 56;
  const padR = 24;
  const padT = headerH + 18;
  const padB = 42;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(40, h - padT - padB);

  // Panel background & border
  ctx.save();
  ctx.fillStyle = '#131720';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

  // Header strip
  ctx.fillStyle = '#191e2a';
  ctx.fillRect(x + 1, y + 1, w - 2, headerH - 1);
  ctx.beginPath();
  ctx.moveTo(x, y + headerH);
  ctx.lineTo(x + w, y + headerH);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.stroke();

  // Header left: axis badge + plane position
  const axisColor = SECTION_HEX[sec.axis] || '#38bdf8';
  ctx.fillStyle = axisColor;
  ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(`${sec.axisUpper} SECTION`, x + 14, y + headerH / 2);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '500 12px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(
    `${sec.axisUpper} = ${sec.positionMm.toFixed(1)} mm (${sec.percent}%, keep ${sec.flip ? '≥' : '≤'})`,
    x + 106,
    y + headerH / 2,
  );

  // Header right: contour size
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'right';
  const dimLabel = sec.contourBounds
    ? `${sec.contourBounds.widthMm.toFixed(1)} × ${sec.contourBounds.heightMm.toFixed(1)} mm`
    : 'No intersection';
  ctx.fillText(dimLabel, x + w - 14, y + headerH / 2);

  // Compute equal-aspect mapping from model 2D bounds
  const mb = sec.modelBounds2d;
  const spanU = Math.max(1e-3, mb.uMax - mb.uMin);
  const spanV = Math.max(1e-3, mb.vMax - mb.vMin);
  const padFrac = 0.1;
  const viewUMin = mb.uMin - spanU * padFrac;
  const viewUMax = mb.uMax + spanU * padFrac;
  const viewVMin = mb.vMin - spanV * padFrac;
  const viewVMax = mb.vMax + spanV * padFrac;
  const scale = Math.min(plotW / (viewUMax - viewUMin), plotH / (viewVMax - viewVMin));
  const uMid = (viewUMin + viewUMax) / 2;
  const vMid = (viewVMin + viewVMax) / 2;
  const plotCX = x + padL + plotW / 2;
  const plotCY = y + padT + plotH / 2;

  const toPxX = (u) => plotCX + (u - uMid) * scale;
  const toPxY = (v) => plotCY - (v - vMid) * scale;

  // Clip plot area for grid & geometry
  const plotX0 = x + padL;
  const plotY0 = y + padT;
  const step = niceGridStep(Math.max(spanU, spanV));

  // Grid lines
  const visUMin = uMid - plotW / (2 * scale);
  const visUMax = uMid + plotW / (2 * scale);
  const visVMin = vMid - plotH / (2 * scale);
  const visVMax = vMid + plotH / (2 * scale);

  ctx.save();
  ctx.beginPath();
  ctx.rect(plotX0, plotY0, plotW, plotH);
  ctx.clip();

  ctx.fillStyle = '#0d1017';
  ctx.fillRect(plotX0, plotY0, plotW, plotH);

  ctx.lineWidth = 1;
  const startU = Math.ceil(visUMin / step) * step;
  for (let u = startU; u <= visUMax; u += step) {
    const px = toPxX(u);
    ctx.strokeStyle = Math.abs(u) < step * 0.001 ? 'rgba(148, 163, 184, 0.3)' : 'rgba(148, 163, 184, 0.1)';
    ctx.beginPath();
    ctx.moveTo(px, plotY0);
    ctx.lineTo(px, plotY0 + plotH);
    ctx.stroke();
  }
  const startV = Math.ceil(visVMin / step) * step;
  for (let v = startV; v <= visVMax; v += step) {
    const py = toPxY(v);
    ctx.strokeStyle = Math.abs(v) < step * 0.001 ? 'rgba(148, 163, 184, 0.3)' : 'rgba(148, 163, 184, 0.1)';
    ctx.beginPath();
    ctx.moveTo(plotX0, py);
    ctx.lineTo(plotX0 + plotW, py);
    ctx.stroke();
  }

  // Model 2D footprint outline (dashed)
  const bx0 = toPxX(mb.uMin);
  const bx1 = toPxX(mb.uMax);
  const by0 = toPxY(mb.vMax);
  const by1 = toPxY(mb.vMin);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1;
  ctx.strokeRect(bx0, by0, bx1 - bx0, by1 - by0);
  ctx.setLineDash([]);

  // Other active slice planes intersecting this 2D plane (for multi-slice clarity)
  for (const other of allSections) {
    if (other.axis === sec.axis) continue;
    const otherColor = SECTION_HEX[other.axis] || '#94a3b8';
    ctx.strokeStyle = otherColor;
    ctx.globalAlpha = 0.55;
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = otherColor;
    if (other.axis === sec.uAxis) {
      const px = toPxX(other.positionMm);
      ctx.beginPath();
      ctx.moveTo(px, plotY0);
      ctx.lineTo(px, plotY0 + plotH);
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`${other.axisUpper}=${other.positionMm.toFixed(1)}`, px + 4, plotY0 + 6);
    } else if (other.axis === sec.vAxis) {
      const py = toPxY(other.positionMm);
      ctx.beginPath();
      ctx.moveTo(plotX0, py);
      ctx.lineTo(plotX0 + plotW, py);
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${other.axisUpper}=${other.positionMm.toFixed(1)}`, plotX0 + plotW - 6, py - 4);
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // Draw crisp 2D cross-section contour segments
  if (sec.segs2d.length > 0) {
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < sec.segs2d.length; i += 4) {
      ctx.moveTo(toPxX(sec.segs2d[i]), toPxY(sec.segs2d[i + 1]));
      ctx.lineTo(toPxX(sec.segs2d[i + 2]), toPxY(sec.segs2d[i + 3]));
    }
    ctx.stroke();
  }

  ctx.restore(); // end plot clip

  // Plot frame border
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(plotX0 + 0.5, plotY0 + 0.5, plotW - 1, plotH - 1);

  // Tick labels (bottom = U axis, left = V axis)
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let u = startU; u <= visUMax; u += step) {
    const px = toPxX(u);
    if (px < plotX0 + 18 || px > plotX0 + plotW - 18) continue;
    ctx.fillText(String(round2(u)), px, plotY0 + plotH + 6);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let v = startV; v <= visVMax; v += step) {
    const py = toPxY(v);
    if (py < plotY0 + 10 || py > plotY0 + plotH - 10) continue;
    ctx.fillText(String(round2(v)), plotX0 - 6, py);
  }

  // Axis titles
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${sec.uLabel} (mm)`, plotX0 + plotW / 2, y + h - 6);

  ctx.save();
  ctx.translate(x + 14, plotY0 + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`${sec.vLabel} (mm)`, 0, 0);
  ctx.restore();

  ctx.restore();
}

function renderSectionPng(activeSections) {
  const count = activeSections.length;
  const panelW = count === 1 ? 920 : count === 2 ? 720 : 540;
  const panelH = count === 1 ? 680 : count === 2 ? 640 : 560;
  const gap = 14;
  const outerPad = 14;
  const totalW = outerPad * 2 + panelW * count + gap * (count - 1);
  const totalH = outerPad * 2 + panelH;

  const canvas = document.createElement('canvas');
  canvas.width = totalW;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0b0e14';
  ctx.fillRect(0, 0, totalW, totalH);

  for (let i = 0; i < count; i++) {
    const px = outerPad + i * (panelW + gap);
    drawSectionPanel(ctx, activeSections[i], activeSections, px, outerPad, panelW, panelH);
  }

  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}

function buildContextText({ kind, cameraInfo, sectionsInfo, saved }) {
  const name = state.modelName || basenameOfPath(state.activePath) || 'model.stl';
  const lines = [
    `## STL Viewer ${kind === 'section' ? '2D Cross-Section' : '3D Screenshot'}`,
    `- **Model**: ${name}${state.activePath ? ` (\`${state.activePath}\`)` : ''}`,
  ];
  if (state.currentMeta && !state.currentMeta.empty) {
    const [dx, dy, dz] = state.currentMeta.bounds.size;
    lines.push(
      `- **Dimensions**: ${dx} × ${dy} × ${dz} mm | **Triangles**: ${state.currentMeta.triangles.toLocaleString()} | **Shading**: ${state.shading}`,
    );
  } else {
    lines.push(`- **Shading**: ${state.shading}`);
  }
  lines.push(
    `- **Image File**: \`${saved.filePath}\` (resource: \`${saved.uri}\`)`,
    '',
    '### Camera',
    `- **Position (mm)**: [${cameraInfo.position.join(', ')}]`,
    `- **Target (mm)**: [${cameraInfo.target.join(', ')}]`,
    `- **Up**: [${cameraInfo.up.join(', ')}]`,
    `- **View Direction**: [${cameraInfo.viewDirection.join(', ')}]`,
    `- **Distance**: ${cameraInfo.distanceMm} mm | **FOV**: ${cameraInfo.fovDeg}°`,
    `- **Viewer Coordinate Frame**: XY centered on model, Z=0 at model base (original STL offset: [${cameraInfo.viewerOriginOffsetMm.join(', ')}] mm)`,
    '',
    '### Section Planes',
  );

  if (sectionsInfo.length === 0) {
    lines.push('- None active');
  } else {
    for (const s of sectionsInfo) {
      const contourPart = s.contourBounds
        ? ` | contour (${s.planeAxes}): ${s.contourBounds.widthMm} × ${s.contourBounds.heightMm} mm (${s.uLabel}: [${s.contourBounds.uMin}, ${s.contourBounds.uMax}], ${s.vLabel}: [${s.contourBounds.vMin}, ${s.contourBounds.vMax}], ${s.segmentCount} segments)`
        : ' | contour: no intersection';
      lines.push(
        `- **${s.axisUpper} = ${s.positionMm} mm** (original STL ${s.axisUpper} = ${s.originalPositionMm} mm, ${s.percent}%, keep ${s.keepSide}, flip=${s.flip})${contourPart}`,
      );
    }
  }

  return lines.join('\n');
}

function updateSendUiState() {
  const canUpdateContext = Boolean(app.getHostCapabilities()?.updateModelContext);
  els.btnSendAgent.classList.toggle('hidden', !canUpdateContext);
  if (!canUpdateContext) {
    els.sendPanel.classList.add('hidden');
    return;
  }

  const hasModel = Boolean(currentMeshes.length > 0 && state.meshBounds);
  const axes = activeSliceAxes();
  els.btnSendAgent.disabled = !hasModel || state.isSendingContext;
  els.btnSendScreenshot.disabled = !hasModel || state.isSendingContext;
  els.btnSendSection.disabled = !hasModel || axes.length === 0 || state.isSendingContext;
  els.btnSendOpenSlice.classList.toggle('hidden', !hasModel || axes.length > 0);
  els.btnSendClear.classList.toggle('hidden', !state.hasAttachedContext);

  if (!hasModel) {
    els.sendSectionSub.textContent = 'Load an STL or 3MF model first';
  } else if (axes.length === 0) {
    els.sendSectionSub.textContent = 'Enable a Slice plane first';
  } else if (axes.length === 1) {
    const a = axes[0];
    const b = state.meshBounds;
    const pos = b.min[a] + (b.max[a] - b.min[a]) * state.clip[a].ratio;
    els.sendSectionSub.textContent = `2D ${a.toUpperCase()} slice (${pos.toFixed(1)} mm) + camera & section info`;
  } else {
    els.sendSectionSub.textContent = `${axes.length}-panel 2D slices (${axes.map((a) => a.toUpperCase()).join(', ')}) + camera & section info`;
  }
}

function setSendFeedback(msg, isError = false) {
  if (!msg) {
    els.sendFeedback.classList.add('hidden');
    els.sendFeedback.textContent = '';
    return;
  }
  els.sendFeedback.textContent = msg;
  els.sendFeedback.classList.toggle('error', isError);
  els.sendFeedback.classList.remove('hidden');
}

function closeSendPanel() {
  els.sendPanel.classList.add('hidden');
  els.btnSendAgent.classList.remove('active');
  els.btnSendAgent.setAttribute('aria-pressed', 'false');
}

async function sendToAgent(kind) {
  if (currentMeshes.length === 0 || !state.meshBounds || state.isSendingContext) return;
  const sectionsInfo = collectSectionInfo();
  if (kind === 'section' && sectionsInfo.length === 0) {
    setSendFeedback('Enable at least one slice plane first.', true);
    return;
  }

  state.isSendingContext = true;
  updateSendUiState();
  setSendFeedback(kind === 'section' ? 'Rendering 2D section…' : 'Capturing screenshot…');

  try {
    const cameraInfo = collectCameraInfo();
    const pngBase64 = kind === 'section' ? renderSectionPng(sectionsInfo) : captureViewportPng();
    const shortName = state.modelName || basenameOfPath(state.activePath) || 'model.stl';
    const saved = await callServer('app_save_snapshot', {
      png_base64: pngBase64,
      kind,
      name: shortName,
    });
    if (!saved?.uri) throw new Error('Snapshot was not saved by server');

    const axesLabel = sectionsInfo.map((s) => s.axisUpper).join('+');
    const summaryText = buildContextText({ kind, cameraInfo, sectionsInfo, saved });
    const textLabel =
      kind === 'section'
        ? `STL Section (${axesLabel}): ${shortName}`
        : `STL Screenshot: ${shortName}`;
    const imgTitle =
      kind === 'section'
        ? `2D Section (${axesLabel}) PNG`
        : `3D Screenshot PNG`;

    await app.updateModelContext({
      content: [
        {
          type: 'text',
          text: summaryText,
          _meta: {
            'com.google.antigravity/ui': {
              label: textLabel,
            },
          },
        },
        {
          type: 'resource_link',
          uri: saved.uri,
          name: saved.id,
          title: imgTitle,
          mimeType: 'image/png',
          description: `${imgTitle} for ${shortName}`,
        },
      ],
    });

    state.hasAttachedContext = true;
    setSendFeedback('');
    closeSendPanel();

    // Brief visual confirmation on the toolbar button
    const labelSpan = els.btnSendAgent.querySelector('span');
    if (labelSpan) {
      const prev = labelSpan.textContent;
      labelSpan.textContent = 'Attached ✓';
      els.btnSendAgent.classList.add('attached');
      setTimeout(() => {
        labelSpan.textContent = prev;
      }, 1800);
    }
  } catch (err) {
    setSendFeedback(err.message || String(err), true);
  } finally {
    state.isSendingContext = false;
    updateSendUiState();
  }
}

els.btnSendAgent.addEventListener('click', (e) => {
  e.stopPropagation();
  const willShow = els.sendPanel.classList.contains('hidden');
  if (willShow) {
    updateSendUiState();
    setSendFeedback('');
    els.sendPanel.classList.remove('hidden');
    els.btnSendAgent.classList.add('active');
    els.btnSendAgent.setAttribute('aria-pressed', 'true');
  } else {
    closeSendPanel();
  }
});

els.btnSendScreenshot.addEventListener('click', () => sendToAgent('screenshot'));
els.btnSendSection.addEventListener('click', () => sendToAgent('section'));
els.btnSendOpenSlice.addEventListener('click', () => {
  closeSendPanel();
  els.clipPanel.classList.remove('hidden');
  els.btnClip.classList.add('active');
  els.btnClip.setAttribute('aria-pressed', 'true');
});
els.btnSendClear.addEventListener('click', async () => {
  try {
    await app.updateModelContext({ content: [] });
    state.hasAttachedContext = false;
    els.btnSendAgent.classList.remove('attached');
    setSendFeedback('');
    closeSendPanel();
    updateSendUiState();
  } catch (err) {
    setSendFeedback(err.message || String(err), true);
  }
});

document.addEventListener('click', (e) => {
  if (
    !els.sendPanel.classList.contains('hidden') &&
    !els.sendPanel.contains(e.target) &&
    !els.btnSendAgent.contains(e.target)
  ) {
    closeSendPanel();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.sendPanel.classList.contains('hidden')) {
    closeSendPanel();
  }
});

els.btnOpenSidepane.addEventListener('click', async () => {
  if (!state.activePath) return;
  const orig = els.btnOpenSidepane.textContent;
  els.btnOpenSidepane.textContent = 'Opening…';
  els.btnOpenSidepane.disabled = true;
  try {
    await app.sendMessage({
      role: 'user',
      content: [
        {
          type: 'text',
          text: `Open \`${state.activePath}\` in the STL Viewer side pane using open_stl`,
        },
      ],
    });
  } catch {
    // Ignore if messaging is unavailable on this surface
  } finally {
    setTimeout(() => {
      els.btnOpenSidepane.textContent = orig;
      els.btnOpenSidepane.disabled = false;
    }, 1200);
  }
});

async function loadStlFromResourceUri(file) {
  const token = ++state.loadToken;
  const name = file?.name || 'model.stl';
  const uri = file?.resourceUri;
  if (!uri) {
    showStatus('No file provided', 'Missing resourceUri for STL file viewer.', 'warn');
    return;
  }
  state.activePath = null;
  showStatus('Loading model…', name, 'info');
  try {
    const res = await app.readServerResource({ uri });
    if (token !== state.loadToken) return;
    const item = res?.contents?.[0];
    if (!item) throw new Error('Empty resource response');
    let buf;
    let formatHint = null;
    if (typeof item.blob === 'string') {
      buf = base64ToUint8Array(item.blob).buffer;
      formatHint = is3mfName(name) || isZipBuffer(buf) ? '3mf' : detectBufferStlFormat(buf);
    } else if (typeof item.text === 'string') {
      buf = new TextEncoder().encode(item.text).buffer;
      formatHint = 'ascii';
    } else {
      throw new Error('Resource did not include blob or text data');
    }
    displayStlBuffer(buf, name, 'File Viewer', null, formatHint);
  } catch (err) {
    if (token !== state.loadToken) return;
    clearCurrentModel();
    showStatus('Could not read model file', err.message || String(err), 'error');
  }
}

// ---------------- MCP App Lifecycle (register handlers BEFORE connect) ----------------
function applyViewMode({ inline = false, fileViewer = false, showFiles = false }) {
  state.inline = Boolean(inline);
  const hideFilesUi = Boolean(inline || fileViewer);
  const drawerOpen = !hideFilesUi && Boolean(showFiles);
  els.appRoot.classList.toggle('inline-mode', state.inline);
  els.drawer.classList.toggle('collapsed', !drawerOpen);
  els.btnToggleDrawer.classList.toggle('active', drawerOpen);
  els.btnToggleDrawer.setAttribute('aria-pressed', String(drawerOpen));
  els.toolbarFilesGroup.classList.toggle('hidden', hideFilesUi);
  const canMessage = Boolean(app.getHostCapabilities()?.message);
  els.btnOpenSidepane.classList.toggle('hidden', !state.inline || !canMessage);
  updateSendUiState();
  setTimeout(resize, 20);
}

async function applyToolPayload(payload) {
  if (!payload) return;

  if (payload.fileViewer) {
    applyViewMode({ inline: false, fileViewer: true, showFiles: false });
    if (payload.file?.resourceUri) {
      await loadStlFromResourceUri(payload.file);
    }
    return;
  }

  const showFiles = Boolean(payload.showFiles);
  applyViewMode({ inline: Boolean(payload.inline), fileViewer: false, showFiles });

  if (payload.shading && ['solid', 'flat', 'wireframe', 'xray'].includes(payload.shading)) {
    setShadingMode(payload.shading);
  }

  // Reset previous clip axes so repeat tool calls onto an open side pane don't accumulate stale cuts
  resetClipState();
  if (payload.clip && typeof payload.clip === 'object') {
    const axis = String(payload.clip.axis || '').toLowerCase();
    if (['x', 'y', 'z'].includes(axis)) {
      state.clip[axis].on = true;
      if (typeof payload.clip.ratio === 'number') {
        state.clip[axis].ratio = Math.max(0, Math.min(1, payload.clip.ratio));
      }
      if (typeof payload.clip.flip === 'boolean') {
        state.clip[axis].flip = payload.clip.flip;
      }
      els.clipPanel.classList.remove('hidden');
      els.btnClip.classList.add('active');
      els.btnClip.setAttribute('aria-pressed', 'true');
    }
  } else {
    els.clipPanel.classList.add('hidden');
    els.btnClip.classList.remove('active');
    els.btnClip.setAttribute('aria-pressed', 'false');
  }

  const targetRoot = payload.activeRoot || payload.defaultRoot || null;
  const targetPath = payload.selectedPath || null;
  if (targetRoot) {
    state.activeRoot = targetRoot;
    els.rootInput.value = targetRoot;
  }

  // Only scan the directory upfront if the Files drawer is open OR no single model was specified
  const shouldScanNow = !state.inline && (showFiles || !targetPath);
  const listPromise = shouldScanNow
    ? refreshFileList(targetRoot, !targetPath)
    : Promise.resolve();

  if (targetPath) {
    await loadStlFromServer(targetPath, payload.meta || null);
  } else {
    updateClipPlanesFromState();
  }

  await listPromise;
}

app.onhostcontextchanged = (ctx) => applyHostContext(ctx);

app.ontoolinput = ({ arguments: args }) => {
  if (args?.file?.name) {
    applyViewMode({ inline: false, fileViewer: true });
    showStatus('Loading model…', String(args.file.name), 'info');
  } else if (args?.path) {
    showStatus('Loading model…', basenameOfPath(args.path), 'info');
  }
};

app.ontoolresult = (result) => {
  if (result?.isError) {
    const msg = result.content?.map((c) => c.text).filter(Boolean).join('\n') || 'Tool call failed';
    showStatus('Error', msg, 'error');
    return;
  }
  if (result?.structuredContent) {
    applyToolPayload(result.structuredContent);
  }
};

(async () => {
  await app.connect();
  applyHostContext(app.getHostContext());
  updateSendUiState();
})();
