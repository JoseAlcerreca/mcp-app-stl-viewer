/**
 * Fast Binary & ASCII STL metadata parser (dimensions, triangle count, volume, surface area).
 */
import { openSync, readSync, closeSync, readFileSync, statSync } from 'node:fs';

const metaCache = new Map(); // key: `${path}|${mtimeMs}|${size}` -> meta
const MAX_CACHE = 512;

function cacheSet(key, value) {
  metaCache.delete(key);
  metaCache.set(key, value);
  if (metaCache.size > MAX_CACHE) {
    metaCache.delete(metaCache.keys().next().value);
  }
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
 * Quick header-only peek (used when listing directories of 100+ STLs).
 * Reads only the first 84 bytes to determine binary triangle count.
 */
export function peekStlQuick(filePath, stat) {
  const size = stat.size;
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

/**
 * Full STL geometry analysis: bounding box (mm), triangle count, volume (mm³ / cm³),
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
