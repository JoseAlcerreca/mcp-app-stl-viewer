import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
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
  shading: 'solid',
  meshBounds: null,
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
 * Compute exact triangle-plane intersection segments for the active slice plane
 * and render them as highlighted contour lines.
 */
function updateSectionContour(axis, pos) {
  disposeSectionLine(axis);
  if (!currentMesh || !state.clip[axis].on) return;

  const posAttr = currentMesh.geometry.getAttribute('position');
  if (!posAttr) return;
  const arr = posAttr.array;
  const triCount = Math.floor(posAttr.count / 3);
  const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const segs = [];
  const EPS = 1e-5;

  for (let t = 0; t < triCount; t++) {
    const base = t * 9;
    const d0 = arr[base + axisIdx] - pos;
    const d1 = arr[base + 3 + axisIdx] - pos;
    const d2 = arr[base + 6 + axisIdx] - pos;

    // Fast reject: all vertices strictly on the same side of the plane
    if ((d0 > EPS && d1 > EPS && d2 > EPS) || (d0 < -EPS && d1 < -EPS && d2 < -EPS)) {
      continue;
    }

    let count = 0;
    let p0x = 0, p0y = 0, p0z = 0;
    let p1x = 0, p1y = 0, p1z = 0;

    // Check each of the 3 edges: (0,1), (1,2), (2,0)
    const edges = [
      [base, base + 3, d0, d1],
      [base + 3, base + 6, d1, d2],
      [base + 6, base, d2, d0],
    ];

    for (let e = 0; e < 3; e++) {
      const [ia, ib, da, db] = edges[e];
      if ((da >= 0 && db < 0) || (da < 0 && db >= 0)) {
        const denom = da - db;
        if (Math.abs(denom) < 1e-12) continue;
        const f = da / denom;
        const ix = arr[ia] + f * (arr[ib] - arr[ia]);
        const iy = arr[ia + 1] + f * (arr[ib + 1] - arr[ia + 1]);
        const iz = arr[ia + 2] + f * (arr[ib + 2] - arr[ia + 2]);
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
      segs.push(p0x, p0y, p0z, p1x, p1y, p1z);
    }
  }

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
let currentMesh = null;
let currentWireOverlay = null;
let currentMaterialSig = '';

// ---------------- On-Demand WebGL Render Loop ----------------
let renderRaf = 0;
let isViewportVisible = true;
let isOrbitInteracting = false;
let settleFramesLeft = 0;

function requestRender(settleFrames = 0) {
  if (settleFrames > settleFramesLeft) {
    settleFramesLeft = settleFrames;
  }
  if (renderRaf || document.hidden || !isViewportVisible) return;
  renderRaf = requestAnimationFrame(renderFrame);
}

function renderFrame() {
  renderRaf = 0;
  if (document.hidden || !isViewportVisible) return;
  const moved = controls.update();
  renderer.render(scene, camera);
  if (isOrbitInteracting || moved || settleFramesLeft > 0) {
    if (settleFramesLeft > 0) settleFramesLeft--;
    renderRaf = requestAnimationFrame(renderFrame);
  }
}

controls.addEventListener('start', () => {
  isOrbitInteracting = true;
  requestRender(30);
});
controls.addEventListener('change', () => {
  requestRender(20);
});
controls.addEventListener('end', () => {
  isOrbitInteracting = false;
  requestRender(45);
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) requestRender(2);
});

if (typeof IntersectionObserver !== 'undefined') {
  new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (!entry) return;
      isViewportVisible = entry.isIntersecting;
      if (isViewportVisible) requestRender(2);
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

function buildMaterial(mode) {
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
  return new THREE.MeshStandardMaterial({
    color: 0xdbeafe,
    roughness: mode === 'flat' ? 0.5 : 0.42,
    metalness: 0.08,
    flatShading: mode === 'flat',
    side,
    clippingPlanes: planes,
    clipShadows: true,
  });
}

function ensureWireOverlay() {
  if (currentWireOverlay || !currentMesh) return;
  const edges = new THREE.EdgesGeometry(currentMesh.geometry, 35);
  currentWireOverlay = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.45,
      clippingPlanes: activeClippingPlanes(),
    }),
  );
  scene.add(currentWireOverlay);
}

function applyShadingAndClipping(forceRebuild = false) {
  if (!currentMesh) {
    requestRender();
    return;
  }
  const nextSig = `${state.shading}|${activeClipSignature()}`;
  if (forceRebuild || nextSig !== currentMaterialSig) {
    const oldMat = currentMesh.material;
    currentMesh.material = buildMaterial(state.shading);
    if (oldMat) oldMat.dispose();
    currentMaterialSig = nextSig;
  }

  if (state.shading === 'xray') {
    ensureWireOverlay();
  }
  if (currentWireOverlay) {
    currentWireOverlay.visible = state.shading === 'xray';
    currentWireOverlay.material.clippingPlanes = activeClippingPlanes();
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
  if (currentMesh) {
    scene.remove(currentMesh);
    currentMesh.geometry.dispose();
    currentMesh.material.dispose();
    currentMesh = null;
  }
  if (currentWireOverlay) {
    scene.remove(currentWireOverlay);
    currentWireOverlay.geometry.dispose();
    currentWireOverlay.material.dispose();
    currentWireOverlay = null;
  }
  currentMaterialSig = '';
  state.meshBounds = null;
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

function computeClientMeta(geometry, fileSize, formatHint) {
  const pos = geometry.getAttribute('position');
  const triCount = pos ? Math.floor(pos.count / 3) : 0;
  if (triCount === 0) {
    return { empty: true, triangles: 0, size: fileSize, format: formatHint || (fileSize === 0 ? 'empty' : 'ascii') };
  }
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  const dims = [
    Math.round((bb.max.x - bb.min.x) * 100) / 100,
    Math.round((bb.max.y - bb.min.y) * 100) / 100,
    Math.round((bb.max.z - bb.min.z) * 100) / 100,
  ];
  let vol6 = 0;
  let area = 0;
  const arr = pos.array;
  const ox = arr[0], oy = arr[1], oz = arr[2];
  for (let i = 0; i < triCount * 9; i += 9) {
    const x1 = arr[i], y1 = arr[i + 1], z1 = arr[i + 2];
    const x2 = arr[i + 3], y2 = arr[i + 4], z2 = arr[i + 5];
    const x3 = arr[i + 6], y3 = arr[i + 7], z3 = arr[i + 8];
    const ax = x1 - ox, ay = y1 - oy, az = z1 - oz;
    const bx = x2 - ox, by = y2 - oy, bz = z2 - oz;
    const cx = x3 - ox, cy = y3 - oy, cz = z3 - oz;
    vol6 +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);
    const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
    const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
    area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  const volumeMm3 = Math.abs(vol6) / 6;
  return {
    empty: false,
    triangles: triCount,
    size: fileSize,
    format: formatHint || 'binary',
    bounds: { size: dims },
    volumeCm3: Math.round((volumeMm3 / 1000) * 100) / 100,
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

  let geometry;
  try {
    geometry = stlLoader.parse(buffer);
  } catch (err) {
    showStatus('Failed to parse STL', err.message || 'Unsupported or corrupted file', 'error');
    updateStatsHud(null);
    return;
  }

  const pos = geometry.getAttribute('position');
  const triCount = pos ? Math.floor(pos.count / 3) : 0;

  els.modelName.textContent = name;
  els.modelSource.textContent = sourceLabel;
  els.modelBadge.classList.remove('hidden');

  const resolvedFormat = formatHint || detectBufferStlFormat(buffer);
  const meta = serverMeta || computeClientMeta(geometry, buffer.byteLength, resolvedFormat);
  updateStatsHud(meta);

  if (triCount === 0) {
    showStatus(
      'Empty STL mesh (0 triangles)',
      `${name} contains no triangle geometry (${formatBytes(buffer.byteLength)}).`,
      'warn',
    );
    updateClipPlanesFromState();
    return;
  }

  hideStatus();
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();

  const bb = geometry.boundingBox;
  const cx = (bb.min.x + bb.max.x) / 2;
  const cy = (bb.min.y + bb.max.y) / 2;
  const minZ = bb.min.z;
  geometry.translate(-cx, -cy, -minZ);
  geometry.computeBoundingBox();
  state.meshBounds = geometry.boundingBox.clone();

  currentMaterialSig = `${state.shading}|${activeClipSignature()}`;
  currentMesh = new THREE.Mesh(geometry, buildMaterial(state.shading));
  scene.add(currentMesh);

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
    showStatus('Loading STL…', `${shortName} (${pct}%)`, 'info');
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
  showStatus('Loading STL…', name, 'info');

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
    showStatus('Could not load STL', err.message || String(err), 'error');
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
      'No .stl files found.',
      'Enter a folder path above or drag & drop an .stl file onto the viewport.',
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
  if (val.toLowerCase().endsWith('.stl')) {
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
  if (!file || !file.name.toLowerCase().endsWith('.stl')) {
    showStatus('Unsupported file', 'Please select or drop a .stl file.', 'warn');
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
  showStatus('Loading STL…', name, 'info');
  try {
    const res = await app.readServerResource({ uri });
    if (token !== state.loadToken) return;
    const item = res?.contents?.[0];
    if (!item) throw new Error('Empty resource response');
    let buf;
    let formatHint = null;
    if (typeof item.blob === 'string') {
      buf = base64ToUint8Array(item.blob).buffer;
      formatHint = detectBufferStlFormat(buf);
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
    showStatus('Could not read STL file', err.message || String(err), 'error');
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
    showStatus('Loading STL…', String(args.file.name), 'info');
  } else if (args?.path) {
    showStatus('Loading STL…', basenameOfPath(args.path), 'info');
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
})();
