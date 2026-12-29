/**
 * Production-Extension-aware 3MF loader for Three.js.
 *
 * Three.js's built-in ThreeMFLoader fails on Bambu Studio / OrcaSlicer / PrusaSlicer
 * `.3mf` archives that use the 3MF Production Extension (`p:path="/3D/Objects/*.model"`)
 * because it builds model parts in ZIP entry order and flattens object IDs across files.
 *
 * This loader resolves `(modelPath, objectId)` pairs properly across external `.model`
 * parts, applies `<model unit="...">` scaling to millimeters, composes `<components>`
 * and `<build><item>` affine transforms, and preserves base material & color-group colors.
 */
import * as THREE from 'three';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

const UNIT_TO_MM = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};

function parseXmlAttrs(attrStr) {
  const attrs = Object.create(null);
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = m[2] !== undefined ? m[2] : m[3];
  }
  return attrs;
}

function getExtPathAttr(attrs) {
  if (attrs.path) return attrs.path;
  for (const k of Object.keys(attrs)) {
    if (k.endsWith(':path')) return attrs[k];
  }
  return null;
}

function normalizeZipPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function findZipEntry(zip, targetPath) {
  const norm = normalizeZipPath(targetPath);
  if (zip[norm]) return { key: norm, data: zip[norm] };
  const lower = norm.toLowerCase();
  for (const k of Object.keys(zip)) {
    if (normalizeZipPath(k).toLowerCase() === lower) {
      return { key: k, data: zip[k] };
    }
  }
  return null;
}

function parse3mfMatrix(str) {
  if (!str) return null;
  const t = str.trim().split(/\s+/).map(Number);
  if (t.length !== 12 || t.some((n) => !Number.isFinite(n))) return null;
  const m = new THREE.Matrix4();
  m.set(
    t[0], t[3], t[6], t[9],
    t[1], t[4], t[7], t[10],
    t[2], t[5], t[8], t[11],
    0, 0, 0, 1,
  );
  return m;
}

function parseHexColor(str) {
  if (!str) return null;
  const s = str.trim();
  const m = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(s);
  if (!m) return null;
  const c = new THREE.Color();
  c.setStyle(`#${m[1]}`, THREE.SRGBColorSpace);
  return c;
}

function parseModelXml(xmlText) {
  const modelTagMatch = /<model\b([^>]*)>/i.exec(xmlText);
  const modelAttrs = modelTagMatch ? parseXmlAttrs(modelTagMatch[1]) : {};
  const unit = (modelAttrs.unit || 'millimeter').toLowerCase();
  const unitScale = UNIT_TO_MM[unit] ?? 1;

  // Parse color resources: <basematerials id="..."> and <m:colorgroup id="...">
  const colorResources = new Map(); // id -> Array<THREE.Color | null>

  const baseMatRe = /<basematerials\b([^>]*)>([\s\S]*?)<\/basematerials>/gi;
  let bm;
  while ((bm = baseMatRe.exec(xmlText)) !== null) {
    const attrs = parseXmlAttrs(bm[1]);
    if (!attrs.id) continue;
    const colors = [];
    const baseRe = /<base\b([^>]*)\/?>/gi;
    let b;
    while ((b = baseRe.exec(bm[2])) !== null) {
      const ba = parseXmlAttrs(b[1]);
      colors.push(parseHexColor(ba.displaycolor));
    }
    colorResources.set(attrs.id, colors);
  }

  const colorGroupRe = /<(?:[a-zA-Z0-9_-]+:)?colorgroup\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?colorgroup>/gi;
  let cg;
  while ((cg = colorGroupRe.exec(xmlText)) !== null) {
    const attrs = parseXmlAttrs(cg[1]);
    if (!attrs.id) continue;
    const colors = [];
    const colRe = /<(?:[a-zA-Z0-9_-]+:)?color\b([^>]*)\/?>/gi;
    let c;
    while ((c = colRe.exec(cg[2])) !== null) {
      const ca = parseXmlAttrs(c[1]);
      colors.push(parseHexColor(ca.color));
    }
    colorResources.set(attrs.id, colors);
  }

  const objects = new Map();
  const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/gi;
  let objMatch;
  while ((objMatch = objRe.exec(xmlText)) !== null) {
    const attrs = parseXmlAttrs(objMatch[1]);
    const id = attrs.id;
    if (!id) continue;
    const body = objMatch[2];
    const objPid = attrs.pid || null;
    const objPindex = attrs.pindex !== undefined ? parseInt(attrs.pindex, 10) : null;

    let mesh = null;
    const meshMatch = /<mesh\b[^>]*>([\s\S]*?)<\/mesh>/i.exec(body);
    if (meshMatch) {
      const meshBody = meshMatch[1];
      const verts = [];
      const vRe = /<vertex\b([^>]*)\/?>/gi;
      let vm;
      while ((vm = vRe.exec(meshBody)) !== null) {
        const va = parseXmlAttrs(vm[1]);
        const x = parseFloat(va.x);
        const y = parseFloat(va.y);
        const z = parseFloat(va.z);
        verts.push(
          Number.isFinite(x) ? x : 0,
          Number.isFinite(y) ? y : 0,
          Number.isFinite(z) ? z : 0,
        );
      }

      const indices = [];
      const triColorSpecs = [];
      let hasTriColors = false;
      const tRe = /<triangle\b([^>]*)\/?>/gi;
      let tm;
      while ((tm = tRe.exec(meshBody)) !== null) {
        const ta = parseXmlAttrs(tm[1]);
        const v1 = parseInt(ta.v1, 10);
        const v2 = parseInt(ta.v2, 10);
        const v3 = parseInt(ta.v3, 10);
        if (!Number.isFinite(v1) || !Number.isFinite(v2) || !Number.isFinite(v3)) continue;
        indices.push(v1, v2, v3);

        const pid = ta.pid || objPid;
        const p1 = ta.p1 !== undefined ? parseInt(ta.p1, 10) : objPindex;
        const p2 = ta.p2 !== undefined ? parseInt(ta.p2, 10) : p1;
        const p3 = ta.p3 !== undefined ? parseInt(ta.p3, 10) : p1;
        if (pid && p1 !== null && Number.isFinite(p1)) {
          hasTriColors = true;
          triColorSpecs.push([pid, p1, p2, p3]);
        } else {
          triColorSpecs.push(null);
        }
      }

      if (verts.length > 0 && indices.length > 0) {
        mesh = {
          vertices: new Float32Array(verts),
          indices: new Uint32Array(indices),
          triColorSpecs: hasTriColors ? triColorSpecs : null,
          objPid,
          objPindex,
        };
      }
    }

    const components = [];
    const compSection = /<components\b[^>]*>([\s\S]*?)<\/components>/i.exec(body);
    if (compSection) {
      const cRe = /<component\b([^>]*)\/?>/gi;
      let cm;
      while ((cm = cRe.exec(compSection[1])) !== null) {
        const ca = parseXmlAttrs(cm[1]);
        if (!ca.objectid) continue;
        components.push({
          objectid: ca.objectid,
          transform: parse3mfMatrix(ca.transform),
          path: getExtPathAttr(ca),
        });
      }
    }

    objects.set(id, { id, name: attrs.name || '', mesh, components });
  }

  const buildItems = [];
  const buildMatch = /<build\b[^>]*>([\s\S]*?)<\/build>/i.exec(xmlText);
  if (buildMatch) {
    const itemRe = /<item\b([^>]*)\/?>/gi;
    let im;
    while ((im = itemRe.exec(buildMatch[1])) !== null) {
      const ia = parseXmlAttrs(im[1]);
      if (!ia.objectid) continue;
      buildItems.push({
        objectid: ia.objectid,
        transform: parse3mfMatrix(ia.transform),
        path: getExtPathAttr(ia),
      });
    }
  }

  return { unit, unitScale, colorResources, objects, buildItems };
}

function buildMeshObject(meshData, colorResources) {
  const { vertices, indices, triColorSpecs, objPid, objPindex } = meshData;
  const vCount = vertices.length / 3;
  const tCount = indices.length / 3;

  // Check if all triangles share one uniform color vs varying per-triangle vertex colors
  let uniformColor = null;
  let needsVertexColors = false;

  if (triColorSpecs) {
    let firstHex = null;
    for (let t = 0; t < tCount; t++) {
      const spec = triColorSpecs[t];
      if (!spec) {
        if (firstHex !== null) { needsVertexColors = true; break; }
        continue;
      }
      const palette = colorResources.get(spec[0]);
      const c1 = palette?.[spec[1]] || null;
      const c2 = palette?.[spec[2]] || c1;
      const c3 = palette?.[spec[3]] || c1;
      if (!c1) continue;
      const h1 = c1.getHex();
      if ((c2 && c2.getHex() !== h1) || (c3 && c3.getHex() !== h1)) {
        needsVertexColors = true;
        break;
      }
      if (firstHex === null) {
        firstHex = h1;
        uniformColor = c1;
      } else if (firstHex !== h1) {
        needsVertexColors = true;
        break;
      }
    }
  } else if (objPid && objPindex !== null) {
    const palette = colorResources.get(objPid);
    if (palette?.[objPindex]) uniformColor = palette[objPindex];
  }

  if (needsVertexColors) {
    // Expand to non-indexed geometry so per-triangle vertex colors don't bleed across shared vertices
    const pos = new Float32Array(tCount * 9);
    const col = new Float32Array(tCount * 9);
    const fallback = new THREE.Color(0xdbeafe);
    for (let t = 0; t < tCount; t++) {
      const i0 = indices[t * 3];
      const i1 = indices[t * 3 + 1];
      const i2 = indices[t * 3 + 2];
      if (i0 >= vCount || i1 >= vCount || i2 >= vCount) continue;

      const base = t * 9;
      pos[base] = vertices[i0 * 3]; pos[base + 1] = vertices[i0 * 3 + 1]; pos[base + 2] = vertices[i0 * 3 + 2];
      pos[base + 3] = vertices[i1 * 3]; pos[base + 4] = vertices[i1 * 3 + 1]; pos[base + 5] = vertices[i1 * 3 + 2];
      pos[base + 6] = vertices[i2 * 3]; pos[base + 7] = vertices[i2 * 3 + 1]; pos[base + 8] = vertices[i2 * 3 + 2];

      const spec = triColorSpecs[t];
      const palette = spec ? colorResources.get(spec[0]) : null;
      const c1 = palette?.[spec?.[1]] || fallback;
      const c2 = palette?.[spec?.[2]] || c1;
      const c3 = palette?.[spec?.[3]] || c1;

      col[base] = c1.r; col[base + 1] = c1.g; col[base + 2] = c1.b;
      col[base + 3] = c2.r; col[base + 4] = c2.g; col[base + 5] = c2.b;
      col[base + 6] = c3.r; col[base + 7] = c3.g; col[base + 8] = c3.b;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const material = new THREE.MeshStandardMaterial({ vertexColors: true });
    return new THREE.Mesh(geometry, material);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const material = uniformColor
    ? new THREE.MeshStandardMaterial({ name: '3mf-color', color: uniformColor })
    : new THREE.MeshStandardMaterial({ name: THREE.Loader.DEFAULT_MATERIAL_NAME, color: 0xffffff });
  return new THREE.Mesh(geometry, material);
}

/**
 * Parse a 3MF ArrayBuffer (including Bambu Studio / OrcaSlicer / PrusaSlicer Production Extension
 * external `3D/Objects/*.model` archives) into a `THREE.Group` scaled to millimeters.
 */
export function parse3mfProductionBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const zip = unzipSync(bytes);
  const decoder = new TextDecoder('utf-8');

  // Locate primary 3D model part from _rels/.rels
  let mainModelPath = '3D/3dmodel.model';
  const relsEntry = findZipEntry(zip, '_rels/.rels');
  if (relsEntry) {
    const relsXml = decoder.decode(relsEntry.data);
    const relRe = /<Relationship\b([^>]*)\/?>/gi;
    let rm;
    while ((rm = relRe.exec(relsXml)) !== null) {
      const ra = parseXmlAttrs(rm[1]);
      if (ra.Type && ra.Type.toLowerCase().includes('/3dmodel') && ra.Target) {
        mainModelPath = normalizeZipPath(ra.Target);
        break;
      }
    }
  }

  const parsedModels = new Map();
  function getModel(modelPath) {
    const norm = normalizeZipPath(modelPath).toLowerCase();
    if (parsedModels.has(norm)) return parsedModels.get(norm);
    const entry = findZipEntry(zip, modelPath);
    if (!entry) {
      parsedModels.set(norm, null);
      return null;
    }
    const parsed = parseModelXml(decoder.decode(entry.data));
    parsedModels.set(norm, parsed);
    return parsed;
  }

  const mainModel = getModel(mainModelPath);
  if (!mainModel) {
    throw new Error('3MF archive does not contain a valid 3D model part');
  }

  // Merge color resources from main model as fallback for external parts
  function buildObjectGroup(modelPath, objectId, depth) {
    if (depth > 16) return null;
    const model = getModel(modelPath);
    if (!model) return null;
    const obj = model.objects.get(objectId);
    if (!obj) return null;

    const group = new THREE.Group();
    if (obj.name) group.name = obj.name;

    if (obj.mesh) {
      const colors = model.colorResources.size > 0 ? model.colorResources : mainModel.colorResources;
      group.add(buildMeshObject(obj.mesh, colors));
    }

    for (const comp of obj.components) {
      const child = buildObjectGroup(comp.path || modelPath, comp.objectid, depth + 1);
      if (!child) continue;
      if (comp.transform) child.applyMatrix4(comp.transform);
      group.add(child);
    }

    return group;
  }

  const rootGroup = new THREE.Group();
  if (mainModel.buildItems.length > 0) {
    for (const item of mainModel.buildItems) {
      const child = buildObjectGroup(item.path || mainModelPath, item.objectid, 0);
      if (!child) continue;
      if (item.transform) child.applyMatrix4(item.transform);
      rootGroup.add(child);
    }
  } else {
    for (const [id, obj] of mainModel.objects.entries()) {
      if (obj.mesh) {
        const child = buildObjectGroup(mainModelPath, id, 0);
        if (child) rootGroup.add(child);
      }
    }
  }

  if (mainModel.unitScale !== 1) {
    rootGroup.scale.setScalar(mainModel.unitScale);
  }

  return rootGroup;
}
