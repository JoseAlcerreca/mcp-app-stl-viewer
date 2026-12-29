/**
 * Fast Binary STL, ASCII STL, and 3MF metadata parser
 * (dimensions, triangle count, volume, surface area).
 */
import { openSync, readSync, closeSync, readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

const metaCache = new Map(); // key: `${path}|${mtimeMs}|${size}` -> meta
const MAX_CACHE = 512;

const UNIT_TO_MM = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};

function cacheSet(key, value) {
  metaCache.delete(key);
  metaCache.set(key, value);
  if (metaCache.size > MAX_CACHE) {
    metaCache.delete(metaCache.keys().next().value);
  }
}

export function is3mfPath(filePath) {
  return typeof filePath === 'string' && extname(filePath).toLowerCase() === '.3mf';
}

export function isSupportedModelFile(filePath) {
  if (typeof filePath !== 'string') return false;
  const ext = extname(filePath).toLowerCase();
  return ext === '.stl' || ext === '.3mf';
}

/**
 * Determine whether an 84+ byte buffer header + total file size represent a binary STL.
 * Handles SolidWorks binary STLs whose 80-byte header starts with "solid " (exact size match)
 * as well as binary STLs with trailing padding bytes (non-"solid" header).
 */
export function isBinaryStlHeader(headerBuf, totalSize) {
  if (totalSize < 84 || headerBuf.length < 84) return false;
  const ntri = headerBuf.readUInt32LE(80);
  const expected = 84 + ntri * 50;
  if (expected === totalSize) return true;
  if (ntri > 0 && expected < totalSize) {
    const headText = headerBuf.subarray(0, 80).toString('latin1').trimStart();
    if (!/^solid\b/i.test(headText)) return true;
  }
  return false;
}

/**
 * Quick header-only peek (used when listing directories of 100+ models).
 * Reads only the first 84 bytes for STLs; skips unzipping for 3MF files.
 */
export function peekStlQuick(filePath, stat) {
  const size = stat.size;
  if (is3mfPath(filePath)) {
    return { format: size === 0 ? 'empty' : '3mf', triangles: null, empty: size === 0 };
  }
  if (size < 84) {
    return { format: size === 0 ? 'empty' : 'ascii', triangles: null, empty: size === 0 };
  }
  const fd = openSync(filePath, 'r');
  try {
    const hdr = Buffer.alloc(84);
    const bytesRead = readSync(fd, hdr, 0, 84, 0);
    if (bytesRead === 84 && isBinaryStlHeader(hdr, size)) {
      const ntri = hdr.readUInt32LE(80);
      return { format: 'binary', triangles: ntri, empty: ntri === 0 };
    }
    return { format: 'ascii', triangles: null, empty: false };
  } finally {
    closeSync(fd);
  }
}

// ---------------- 3MF XML & Transform Helpers ----------------

function parseXmlAttrs(attrStr) {
  const attrs = Object.create(null);
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = m[2] !== undefined ? m[2] : m[3];
  }
  return attrs;
}

// 4x3 affine matrix stored as 12-element array [m00,m01,m02, m10,m11,m12, m20,m21,m22, m30,m31,m32]
// Row-vector convention: x' = x*m00 + y*m10 + z*m20 + m30
const IDENTITY_MAT = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function parse3mfTransform(str) {
  if (!str) return IDENTITY_MAT;
  const nums = str.trim().split(/\s+/).map(Number);
  if (nums.length !== 12 || nums.some((n) => !Number.isFinite(n))) {
    return IDENTITY_MAT;
  }
  return nums;
}

/**
 * Compose parent * child where both are 3MF 12-element row-vector matrices:
 * apply child first, then parent.
 */
function multiply3mfMat(parent, child) {
  if (parent === IDENTITY_MAT) return child;
  if (child === IDENTITY_MAT) return parent;
  const [p00, p01, p02, p10, p11, p12, p20, p21, p22, p30, p31, p32] = parent;
  const [c00, c01, c02, c10, c11, c12, c20, c21, c22, c30, c31, c32] = child;
  return [
    c00 * p00 + c01 * p10 + c02 * p20,
    c00 * p01 + c01 * p11 + c02 * p21,
    c00 * p02 + c01 * p12 + c02 * p22,

    c10 * p00 + c11 * p10 + c12 * p20,
    c10 * p01 + c11 * p11 + c12 * p21,
    c10 * p02 + c11 * p12 + c12 * p22,

    c20 * p00 + c21 * p10 + c22 * p20,
    c20 * p01 + c21 * p11 + c22 * p21,
    c20 * p02 + c21 * p12 + c22 * p22,

    c30 * p00 + c31 * p10 + c32 * p20 + p30,
    c30 * p01 + c31 * p11 + c32 * p21 + p31,
    c30 * p02 + c31 * p12 + c32 * p22 + p32,
  ];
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

function parse3mfModelXml(xmlText) {
  const modelTagMatch = /<model\b([^>]*)>/i.exec(xmlText);
  const modelAttrs = modelTagMatch ? parseXmlAttrs(modelTagMatch[1]) : {};
  const unit = (modelAttrs.unit || 'millimeter').toLowerCase();
  const unitScale = UNIT_TO_MM[unit] ?? 1;

  const objects = new Map(); // id -> { vertices: Float64Array | null, triangles: Uint32Array | null, components: Array }

  const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/gi;
  let objMatch;
  while ((objMatch = objRe.exec(xmlText)) !== null) {
    const attrs = parseXmlAttrs(objMatch[1]);
    const id = attrs.id;
    if (!id) continue;
    const body = objMatch[2];

    let vertices = null;
    let triangles = null;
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

      const tris = [];
      const tRe = /<triangle\b([^>]*)\/?>/gi;
      let tm;
      while ((tm = tRe.exec(meshBody)) !== null) {
        const ta = parseXmlAttrs(tm[1]);
        const v1 = parseInt(ta.v1, 10);
        const v2 = parseInt(ta.v2, 10);
        const v3 = parseInt(ta.v3, 10);
        if (Number.isFinite(v1) && Number.isFinite(v2) && Number.isFinite(v3)) {
          tris.push(v1, v2, v3);
        }
      }

      if (verts.length > 0 && tris.length > 0) {
        vertices = Float64Array.from(verts);
        triangles = Uint32Array.from(tris);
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
        // Support 3MF Production Extension p:path (or any *:path attribute)
        let extPath = ca.path || null;
        if (!extPath) {
          for (const k of Object.keys(ca)) {
            if (k.endsWith(':path')) {
              extPath = ca[k];
              break;
            }
          }
        }
        components.push({
          objectid: ca.objectid,
          transform: parse3mfTransform(ca.transform),
          path: extPath,
        });
      }
    }

    objects.set(id, { vertices, triangles, components });
  }

  const buildItems = [];
  const buildMatch = /<build\b[^>]*>([\s\S]*?)<\/build>/i.exec(xmlText);
  if (buildMatch) {
    const itemRe = /<item\b([^>]*)\/?>/gi;
    let im;
    while ((im = itemRe.exec(buildMatch[1])) !== null) {
      const ia = parseXmlAttrs(im[1]);
      if (!ia.objectid) continue;
      let extPath = ia.path || null;
      if (!extPath) {
        for (const k of Object.keys(ia)) {
          if (k.endsWith(':path')) {
            extPath = ia[k];
            break;
          }
        }
      }
      buildItems.push({
        objectid: ia.objectid,
        transform: parse3mfTransform(ia.transform),
        path: extPath,
      });
    }
  }

  return { unit, unitScale, objects, buildItems };
}

function parse3mfBuffer(buf) {
  if (buf.length === 0) {
    return {
      format: 'empty',
      triangles: 0,
      empty: true,
      bounds: null,
      volumeMm3: 0,
      areaSum: 0,
    };
  }

  const zip = unzipSync(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
  const decoder = new TextDecoder('utf-8');

  // Locate primary 3D model part from _rels/.rels, falling back to 3D/3dmodel.model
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
  function getParsedModel(modelPath) {
    const norm = normalizeZipPath(modelPath).toLowerCase();
    if (parsedModels.has(norm)) return parsedModels.get(norm);
    const entry = findZipEntry(zip, modelPath);
    if (!entry) {
      parsedModels.set(norm, null);
      return null;
    }
    const parsed = parse3mfModelXml(decoder.decode(entry.data));
    parsedModels.set(norm, parsed);
    return parsed;
  }

  const mainModel = getParsedModel(mainModelPath);
  if (!mainModel) {
    throw new Error('3MF archive does not contain a valid 3D model part');
  }

  let triangles = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let totalVolumeMm3 = 0;
  let areaSum = 0;

  function expandBounds(x, y, z) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  function accumulateMesh(vertices, triIndices, mat, scale) {
    const [m00, m01, m02, m10, m11, m12, m20, m21, m22, m30, m31, m32] = mat;
    const vCount = vertices.length / 3;
    const tCount = triIndices.length / 3;
    if (vCount === 0 || tCount === 0) return;

    // Pre-transform vertices once per mesh instance (in mm)
    const tx = new Float64Array(vCount);
    const ty = new Float64Array(vCount);
    const tz = new Float64Array(vCount);
    for (let i = 0; i < vCount; i++) {
      const vx = vertices[i * 3];
      const vy = vertices[i * 3 + 1];
      const vz = vertices[i * 3 + 2];
      const x = (vx * m00 + vy * m10 + vz * m20 + m30) * scale;
      const y = (vx * m01 + vy * m11 + vz * m21 + m31) * scale;
      const z = (vx * m02 + vy * m12 + vz * m22 + m32) * scale;
      tx[i] = x;
      ty[i] = y;
      tz[i] = z;
      expandBounds(x, y, z);
    }

    let signedVol6 = 0;
    let hasOrigin = false;
    let ox = 0, oy = 0, oz = 0;

    for (let t = 0; t < tCount; t++) {
      const i1 = triIndices[t * 3];
      const i2 = triIndices[t * 3 + 1];
      const i3 = triIndices[t * 3 + 2];
      if (i1 >= vCount || i2 >= vCount || i3 >= vCount) continue;

      const x1 = tx[i1], y1 = ty[i1], z1 = tz[i1];
      const x2 = tx[i2], y2 = ty[i2], z2 = tz[i2];
      const x3 = tx[i3], y3 = ty[i3], z3 = tz[i3];

      if (!hasOrigin) {
        ox = x1; oy = y1; oz = z1;
        hasOrigin = true;
      }

      const ax = x1 - ox, ay = y1 - oy, az = z1 - oz;
      const bx = x2 - ox, by = y2 - oy, bz = z2 - oz;
      const cx = x3 - ox, cy = y3 - oy, cz = z3 - oz;

      signedVol6 +=
        ax * (by * cz - bz * cy) -
        ay * (bx * cz - bz * cx) +
        az * (bx * cy - by * cx);

      const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
      const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      areaSum += 0.5 * Math.hypot(nx, ny, nz);
      triangles++;
    }

    totalVolumeMm3 += Math.abs(signedVol6) / 6;
  }

  function walkObject(modelPath, objectId, parentMat, depth) {
    if (depth > 16) return;
    const model = getParsedModel(modelPath);
    if (!model) return;
    const obj = model.objects.get(objectId);
    if (!obj) return;

    if (obj.vertices && obj.triangles) {
      accumulateMesh(obj.vertices, obj.triangles, parentMat, mainModel.unitScale);
    }
    for (const comp of obj.components) {
      const nextPath = comp.path || modelPath;
      const nextMat = multiply3mfMat(parentMat, comp.transform);
      walkObject(nextPath, comp.objectid, nextMat, depth + 1);
    }
  }

  if (mainModel.buildItems.length > 0) {
    for (const item of mainModel.buildItems) {
      walkObject(item.path || mainModelPath, item.objectid, item.transform, 0);
    }
  } else {
    for (const [id, obj] of mainModel.objects.entries()) {
      if (obj.vertices && obj.triangles) {
        walkObject(mainModelPath, id, IDENTITY_MAT, 0);
      }
    }
  }

  const empty = triangles === 0 || !Number.isFinite(minX);
  return {
    format: '3mf',
    triangles,
    empty,
    bounds: empty
      ? null
      : {
          min: [round2(minX), round2(minY), round2(minZ)],
          max: [round2(maxX), round2(maxY), round2(maxZ)],
          size: [round2(maxX - minX), round2(maxY - minY), round2(maxZ - minZ)],
        },
    volumeMm3: empty ? 0 : totalVolumeMm3,
    areaSum: empty ? 0 : areaSum,
  };
}

/**
 * Full STL / 3MF geometry analysis: bounding box (mm), triangle count, volume (mm³ / cm³),
 * surface area (mm² / cm²), format, and empty-mesh detection.
 */
export function parseStlMeta(filePath) {
  const st = statSync(filePath);
  if (!st.isFile()) {
    throw new Error(`Not a regular file: ${filePath}`);
  }
  const key = `${filePath}|${st.mtimeMs}|${st.size}`;
  if (metaCache.has(key)) return metaCache.get(key);

  const buf = readFileSync(filePath);
  const size = buf.length;

  if (is3mfPath(filePath)) {
    const parsed = parse3mfBuffer(buf);
    const result = {
      path: filePath,
      format: parsed.format,
      size,
      mtimeMs: st.mtimeMs,
      triangles: parsed.triangles,
      empty: parsed.empty,
      bounds: parsed.bounds,
      volumeMm3: round2(parsed.volumeMm3),
      volumeCm3: round2(parsed.volumeMm3 / 1000),
      areaMm2: round2(parsed.areaSum),
      areaCm2: round2(parsed.areaSum / 100),
    };
    cacheSet(key, result);
    return result;
  }

  let format = 'ascii';
  let triangles = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let signedVol6 = 0;
  let areaSum = 0;
  let hasOrigin = false;
  let ox = 0, oy = 0, oz = 0;

  function accumulateTriangle(x1, y1, z1, x2, y2, z2, x3, y3, z3) {
    if (!hasOrigin) {
      ox = x1; oy = y1; oz = z1;
      hasOrigin = true;
    }
    // Shift relative to first vertex to prevent float cancellation far from world origin
    const ax = x1 - ox, ay = y1 - oy, az = z1 - oz;
    const bx = x2 - ox, by = y2 - oy, bz = z2 - oz;
    const cx = x3 - ox, cy = y3 - oy, cz = z3 - oz;

    // Signed tetrahedron volume * 6 = a . (b x c)
    signedVol6 +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);

    // Triangle area = 0.5 * |(v2 - v1) x (v3 - v1)|
    const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
    const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    areaSum += 0.5 * Math.hypot(nx, ny, nz);
  }

  function expandBounds(x, y, z) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  if (isBinaryStlHeader(buf, size)) {
    format = 'binary';
    triangles = buf.readUInt32LE(80);
    let offset = 84;
    for (let i = 0; i < triangles; i++) {
      // Skip 12-byte normal
      const x1 = buf.readFloatLE(offset + 12);
      const y1 = buf.readFloatLE(offset + 16);
      const z1 = buf.readFloatLE(offset + 20);
      const x2 = buf.readFloatLE(offset + 24);
      const y2 = buf.readFloatLE(offset + 28);
      const z2 = buf.readFloatLE(offset + 32);
      const x3 = buf.readFloatLE(offset + 36);
      const y3 = buf.readFloatLE(offset + 40);
      const z3 = buf.readFloatLE(offset + 44);
      offset += 50;

      expandBounds(x1, y1, z1);
      expandBounds(x2, y2, z2);
      expandBounds(x3, y3, z3);
      accumulateTriangle(x1, y1, z1, x2, y2, z2, x3, y3, z3);
    }
  } else {
    // O(1)-memory streaming ASCII STL parser
    const text = buf.toString('utf8');
    const re = /vertex\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
    let vIdx = 0;
    let x1 = 0, y1 = 0, z1 = 0;
    let x2 = 0, y2 = 0, z2 = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const x = parseFloat(m[1]);
      const y = parseFloat(m[2]);
      const z = parseFloat(m[3]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      if (vIdx === 0) {
        x1 = x; y1 = y; z1 = z;
        vIdx = 1;
      } else if (vIdx === 1) {
        x2 = x; y2 = y; z2 = z;
        vIdx = 2;
      } else {
        expandBounds(x1, y1, z1);
        expandBounds(x2, y2, z2);
        expandBounds(x, y, z);
        accumulateTriangle(x1, y1, z1, x2, y2, z2, x, y, z);
        triangles++;
        vIdx = 0;
      }
    }
  }

  const empty = triangles === 0 || !Number.isFinite(minX);
  const dims = empty
    ? [0, 0, 0]
    : [
        round2(maxX - minX),
        round2(maxY - minY),
        round2(maxZ - minZ),
      ];
  const volumeMm3 = empty ? 0 : Math.abs(signedVol6) / 6;
  const result = {
    path: filePath,
    format: size === 0 ? 'empty' : format,
    size,
    mtimeMs: st.mtimeMs,
    triangles,
    empty,
    bounds: empty
      ? null
      : {
          min: [round2(minX), round2(minY), round2(minZ)],
          max: [round2(maxX), round2(maxY), round2(maxZ)],
          size: dims,
        },
    volumeMm3: round2(volumeMm3),
    volumeCm3: round2(volumeMm3 / 1000),
    areaMm2: round2(areaSum),
    areaCm2: round2(areaSum / 100),
  };

  cacheSet(key, result);
  return result;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}
