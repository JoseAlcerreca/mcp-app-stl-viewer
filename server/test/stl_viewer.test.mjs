import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it, before, after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { parseStlMeta, peekStlQuick } from '../stl_meta.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = join(__dirname, '..', 'server.mjs');

/**
 * Generate the 12 triangles of a closed axis-aligned box [x0..x1, y0..y1, z0..z1]
 * with outward-facing winding.
 */
function makeBoxTriangles(x0, y0, z0, x1, y1, z1) {
  const v = [
    [x0, y0, z0], // 0
    [x1, y0, z0], // 1
    [x1, y1, z0], // 2
    [x0, y1, z0], // 3
    [x0, y0, z1], // 4
    [x1, y0, z1], // 5
    [x1, y1, z1], // 6
    [x0, y1, z1], // 7
  ];
  const idx = [
    [0, 2, 1], [0, 3, 2], // -Z bottom
    [4, 5, 6], [4, 6, 7], // +Z top
    [0, 1, 5], [0, 5, 4], // -Y front
    [2, 3, 7], [2, 7, 6], // +Y back
    [0, 4, 7], [0, 7, 3], // -X left
    [1, 2, 6], [1, 6, 5], // +X right
  ];
  return idx.map(([a, b, c]) => [v[a], v[b], v[c]]);
}

function writeBinaryStl(filePath, triangles, headerText = 'binary test stl', trailingBytes = 0) {
  const buf = Buffer.alloc(84 + triangles.length * 50 + trailingBytes, 0);
  buf.write(headerText.slice(0, 80), 0, 'latin1');
  buf.writeUInt32LE(triangles.length, 80);
  let offset = 84;
  for (const [p1, p2, p3] of triangles) {
    // 12-byte normal left at 0
    buf.writeFloatLE(p1[0], offset + 12);
    buf.writeFloatLE(p1[1], offset + 16);
    buf.writeFloatLE(p1[2], offset + 20);
    buf.writeFloatLE(p2[0], offset + 24);
    buf.writeFloatLE(p2[1], offset + 28);
    buf.writeFloatLE(p2[2], offset + 32);
    buf.writeFloatLE(p3[0], offset + 36);
    buf.writeFloatLE(p3[1], offset + 40);
    buf.writeFloatLE(p3[2], offset + 44);
    offset += 50;
  }
  writeFileSync(filePath, buf);
}

function writeAsciiStl(filePath, triangles) {
  const lines = ['solid test_box'];
  for (const [p1, p2, p3] of triangles) {
    lines.push('  facet normal 0 0 0');
    lines.push('    outer loop');
    lines.push(`      vertex ${p1[0]} ${p1[1]} ${p1[2]}`);
    lines.push(`      vertex ${p2[0]} ${p2[1]} ${p2[2]}`);
    lines.push(`      vertex ${p3[0]} ${p3[1]} ${p3[2]}`);
    lines.push('    endloop');
    lines.push('  endfacet');
  }
  lines.push('endsolid test_box\n');
  writeFileSync(filePath, lines.join('\n'), 'utf8');
}

function makeBox3mfMeshXml(x0, y0, z0, x1, y1, z1) {
  const verts = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const tris = [
    [0, 2, 1], [0, 3, 2],
    [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4],
    [2, 3, 7], [2, 7, 6],
    [0, 4, 7], [0, 7, 3],
    [1, 2, 6], [1, 6, 5],
  ];
  return [
    '      <mesh>',
    '        <vertices>',
    ...verts.map(([x, y, z]) => `          <vertex x="${x}" y="${y}" z="${z}"/>`),
    '        </vertices>',
    '        <triangles>',
    ...tris.map(([v1, v2, v3]) => `          <triangle v1="${v1}" v2="${v2}" v3="${v3}"/>`),
    '        </triangles>',
    '      </mesh>',
  ].join('\n');
}

function writeSimple3mf(filePath, x0, y0, z0, x1, y1, z1, unit = 'millimeter') {
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="${unit}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>
    <object id="1" type="model">
${makeBox3mfMeshXml(x0, y0, z0, x1, y1, z1)}
    </object>
  </resources>
  <build>
    <item objectid="1"/>
  </build>
</model>`;
  const zipped = zipSync({
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(model),
  });
  writeFileSync(filePath, Buffer.from(zipped));
}

function writeProductionComponent3mf(filePath) {
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
  const partModel = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="centimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>
    <object id="10" type="model">
${makeBox3mfMeshXml(0, 0, 0, 1, 1, 1)}
    </object>
  </resources>
</model>`;
  const mainModel = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="centimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
  <resources>
    <object id="1" type="model">
      <components>
        <component p:path="/3D/Objects/cube.model" objectid="10"/>
        <component p:path="/3D/Objects/cube.model" objectid="10" transform="1 0 0 0 1 0 0 0 1 2 0 0"/>
      </components>
    </object>
  </resources>
  <build>
    <item objectid="1"/>
  </build>
</model>`;
  const zipped = zipSync({
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(mainModel),
    '3D/Objects/cube.model': strToU8(partModel),
  });
  writeFileSync(filePath, Buffer.from(zipped));
}

describe('stl_meta parser', () => {
  let dir;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'stl-viewer-test-'));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('parses binary STL dimensions, volume, and surface area accurately', () => {
    const file = join(dir, 'box_10x20x30.stl');
    // 10 x 20 x 30 mm => volume = 6000 mm^3 (6 cm^3), area = 2*(200+600+300) = 2200 mm^2 (22 cm^2)
    writeBinaryStl(file, makeBoxTriangles(0, 0, 0, 10, 20, 30));

    const quick = peekStlQuick(file, statSync(file));
    assert.equal(quick.format, 'binary');
    assert.equal(quick.triangles, 12);
    assert.equal(quick.empty, false);

    const meta = parseStlMeta(file);
    assert.equal(meta.format, 'binary');
    assert.equal(meta.triangles, 12);
    assert.equal(meta.empty, false);
    assert.deepEqual(meta.bounds.size, [10, 20, 30]);
    assert.equal(meta.volumeCm3, 6);
    assert.equal(meta.areaCm2, 22);
  });

  it('avoids float cancellation on meshes far from the world origin', () => {
    const file = join(dir, 'far_origin_box.stl');
    writeBinaryStl(file, makeBoxTriangles(25000, -18000, 12000, 25010, -17980, 12030));
    const meta = parseStlMeta(file);
    assert.deepEqual(meta.bounds.size, [10, 20, 30]);
    assert.equal(meta.volumeCm3, 6);
    assert.equal(meta.areaCm2, 22);
  });

  it('handles SolidWorks-style binary STLs starting with "solid " and padded binary STLs', () => {
    const swFile = join(dir, 'solidworks_binary.stl');
    writeBinaryStl(swFile, makeBoxTriangles(0, 0, 0, 10, 10, 10), 'solid SolidWorks Binary Export');
    const swMeta = parseStlMeta(swFile);
    assert.equal(swMeta.format, 'binary');
    assert.equal(swMeta.triangles, 12);
    assert.equal(swMeta.volumeCm3, 1);

    const paddedFile = join(dir, 'padded_binary.stl');
    writeBinaryStl(paddedFile, makeBoxTriangles(0, 0, 0, 10, 10, 10), 'Exported binary STL', 16);
    const paddedMeta = parseStlMeta(paddedFile);
    assert.equal(paddedMeta.format, 'binary');
    assert.equal(paddedMeta.triangles, 12);
    assert.equal(paddedMeta.volumeCm3, 1);
  });

  it('parses ASCII STL files in O(1) streaming mode', () => {
    const file = join(dir, 'ascii_box.stl');
    writeAsciiStl(file, makeBoxTriangles(-5, -10, 0, 5, 10, 30));
    const meta = parseStlMeta(file);
    assert.equal(meta.format, 'ascii');
    assert.equal(meta.triangles, 12);
    assert.deepEqual(meta.bounds.size, [10, 20, 30]);
    assert.equal(meta.volumeCm3, 6);
    assert.equal(meta.areaCm2, 22);
  });

  it('detects 0-byte and 0-triangle empty STL files', () => {
    const zeroByte = join(dir, 'zero.stl');
    writeFileSync(zeroByte, '');
    const m0 = parseStlMeta(zeroByte);
    assert.equal(m0.empty, true);
    assert.equal(m0.triangles, 0);

    const zeroTri = join(dir, 'zero_tri.stl');
    writeBinaryStl(zeroTri, []);
    const m1 = parseStlMeta(zeroTri);
    assert.equal(m1.empty, true);
    assert.equal(m1.triangles, 0);
  });

  it('parses standard 3MF dimensions, volume, and surface area accurately', () => {
    const file = join(dir, 'box_10x20x30.3mf');
    writeSimple3mf(file, 0, 0, 0, 10, 20, 30, 'millimeter');

    const quick = peekStlQuick(file, statSync(file));
    assert.equal(quick.format, '3mf');
    assert.equal(quick.triangles, null);
    assert.equal(quick.empty, false);

    const meta = parseStlMeta(file);
    assert.equal(meta.format, '3mf');
    assert.equal(meta.triangles, 12);
    assert.equal(meta.empty, false);
    assert.deepEqual(meta.bounds.size, [10, 20, 30]);
    assert.equal(meta.volumeCm3, 6);
    assert.equal(meta.areaCm2, 22);
  });

  it('parses 3MF production-extension external components, transforms, and non-mm units', () => {
    const file = join(dir, 'assembly.3mf');
    writeProductionComponent3mf(file);

    const meta = parseStlMeta(file);
    assert.equal(meta.format, '3mf');
    assert.equal(meta.triangles, 24);
    assert.equal(meta.empty, false);
    assert.deepEqual(meta.bounds.size, [30, 10, 10]);
    assert.equal(meta.volumeCm3, 2);
    assert.equal(meta.areaCm2, 12);
  });
});

describe('MCP stdio server end-to-end', () => {
  let dir;
  let client;
  let transport;
  let binPath;
  let threeMfPath;

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'stl-mcp-e2e-'));
    binPath = join(dir, 'part.stl');
    writeBinaryStl(binPath, makeBoxTriangles(0, 0, 0, 20, 20, 10));
    threeMfPath = join(dir, 'part.3mf');
    writeSimple3mf(threeMfPath, 0, 0, 0, 10, 20, 30);

    // Symlinked .stl and directory named .stl edge cases
    symlinkSync(binPath, join(dir, 'linked_part.stl'));
    mkdirSync(join(dir, 'not_a_file.stl'));

    transport = new StdioClientTransport({
      command: process.execPath,
      args: [SERVER_PATH],
      env: { ...process.env, STL_VIEWER_ROOT: dir },
    });
    client = new Client({ name: 'stl-viewer-test-client', version: '1.0.0' });
    await client.connect(transport);
  });

  after(async () => {
    await client?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('exposes UI resources and model/app tools', async () => {
    const { tools } = await client.listTools();
    const names = new Set(tools.map((t) => t.name));
    for (const expected of ['preview_stl', 'open_stl', 'view_stl_file', 'link_stl_folder', 'app_list_stls', 'app_get_stl_meta', 'app_get_stl_chunk', 'app_save_snapshot']) {
      assert.ok(names.has(expected), `Missing tool ${expected}`);
    }

    const { resources } = await client.listResources();
    const uris = new Set(resources.map((r) => r.uri));
    assert.ok(uris.has('ui://stl-viewer/app.html'));
    assert.ok(uris.has('ui://stl-viewer/folder-card.html'));
  });

  it('handles preview_stl, symlinked folder scan, chunk streaming, and directory error guards', async () => {
    const previewRes = await client.callTool({
      name: 'preview_stl',
      arguments: { path: binPath, shading: 'xray', clip_axis: 'z', clip_ratio: 0.5 },
    });
    assert.ok(!previewRes.isError);
    assert.equal(previewRes.structuredContent.inline, true);
    assert.equal(previewRes.structuredContent.meta.triangles, 12);
    assert.equal(previewRes.structuredContent.clip.axis, 'z');

    // Directory ending in .stl should return a clean tool error instead of throwing EISDIR
    const dirErr = await client.callTool({
      name: 'preview_stl',
      arguments: { path: join(dir, 'not_a_file.stl') },
    });
    assert.equal(dirErr.isError, true);

    // link_stl_folder should reject regular files and count regular + symlinked STLs on directories
    const fileFolderErr = await client.callTool({
      name: 'link_stl_folder',
      arguments: { root: binPath },
    });
    assert.equal(fileFolderErr.isError, true);

    const folderRes = await client.callTool({
      name: 'link_stl_folder',
      arguments: { root: dir },
    });
    assert.ok(!folderRes.isError);
    assert.equal(folderRes.structuredContent.count, 3); // part.stl + linked_part.stl + part.3mf (ignores not_a_file.stl dir)

    // preview_stl & app_get_stl_meta work on .3mf files
    const preview3mf = await client.callTool({
      name: 'preview_stl',
      arguments: { path: threeMfPath },
    });
    assert.ok(!preview3mf.isError);
    assert.equal(preview3mf.structuredContent.meta.format, '3mf');
    assert.equal(preview3mf.structuredContent.meta.triangles, 12);
    assert.deepEqual(preview3mf.structuredContent.meta.bounds.size, [10, 20, 30]);

    // Chunk read matches disk size
    const chunkRes = await client.callTool({
      name: 'app_get_stl_chunk',
      arguments: { path: binPath, offset: 0, length: 1024 },
    });
    assert.ok(!chunkRes.isError);
    assert.equal(chunkRes.structuredContent.done, true);
    assert.equal(Buffer.from(chunkRes.structuredContent.base64, 'base64').length, 84 + 12 * 50);

    // Chunk read works for .3mf too
    const chunk3mf = await client.callTool({
      name: 'app_get_stl_chunk',
      arguments: { path: threeMfPath, offset: 0, length: 65536 },
    });
    assert.ok(!chunk3mf.isError);
    assert.equal(chunk3mf.structuredContent.done, true);
    assert.equal(Buffer.from(chunk3mf.structuredContent.base64, 'base64').length, statSync(threeMfPath).size);

    // Snapshot save + dynamic image resource read
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const snapRes = await client.callTool({
      name: 'app_save_snapshot',
      arguments: { png_base64: pngBase64, kind: 'section', name: 'part.stl' },
    });
    assert.ok(!snapRes.isError);
    assert.equal(snapRes.structuredContent.kind, 'section');
    assert.equal(snapRes.structuredContent.mimeType, 'image/png');
    assert.ok(snapRes.structuredContent.uri.startsWith('stl-viewer://snapshots/'));
    assert.ok(statSync(snapRes.structuredContent.filePath).size > 0);

    const readRes = await client.readResource({ uri: snapRes.structuredContent.uri });
    assert.equal(readRes.contents.length, 1);
    assert.equal(readRes.contents[0].mimeType, 'image/png');
    assert.equal(readRes.contents[0].blob, pngBase64);
  });
});
