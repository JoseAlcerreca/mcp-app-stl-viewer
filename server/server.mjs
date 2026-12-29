#!/usr/bin/env node
/**
 * STL 3D Viewer — MCP App Server (SEP-1865) with Antigravity surface entrypoints.
 *
 * Exposes:
 * - Resources:
 *   - `ui://stl-viewer/app.html` (interactive Three.js 3D STL viewer)
 *   - `ui://stl-viewer/folder-card.html` (compact inline folder launcher card)
 * - Model / entrypoint tools:
 *   - `preview_stl` (inline chat 3D preview)
 *   - `open_stl` (`aux_pane` side pane & `global` full-page sidebar viewer)
 *   - `view_stl_file` (`file` entrypoint replacing the built-in viewer for `.stl`)
 *   - `link_stl_folder` (inline chat folder link card)
 * - App-only tools (`visibility: ["app"]`):
 *   - `app_list_stls`, `app_get_stl_meta`, `app_get_stl_chunk`
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { isSupportedModelFile, parseStlMeta, peekStlQuick } from './stl_meta.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://stl-viewer/app.html';
const FOLDER_CARD_URI = 'ui://stl-viewer/folder-card.html';

// Resolve dist/ assets whether running from server/server.mjs or server/dist/server.bundle.mjs
const DIST_DIR = existsSync(join(__dirname, 'app.html')) ? __dirname : join(__dirname, 'dist');
const DEFAULT_APP_HTML_PATH = join(DIST_DIR, 'app.html');
const DEFAULT_FOLDER_CARD_HTML_PATH = join(DIST_DIR, 'folder-card.html');

const DEFAULT_ROOT =
  process.env.STL_VIEWER_ROOT && existsSync(process.env.STL_VIEWER_ROOT)
    ? resolve(process.env.STL_VIEWER_ROOT)
    : existsSync(process.cwd())
      ? process.cwd()
      : homedir();

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  '.idea',
  '.vscode',
]);

const MAX_SCAN_FILES = 2000;
const MAX_SCAN_DEPTH = 10;
const DEFAULT_CHUNK_BYTES = 1_500_000; // 1.5 MB raw (~2 MB base64) per chunk
const MAX_SNAPSHOTS = 24;
const MAX_SNAPSHOT_BYTES = 10 * 1024 * 1024; // 10 MB PNG limit
const SNAPSHOT_DIR = join(tmpdir(), 'antigravity-stl-viewer-snapshots');
const snapshots = new Map(); // id -> { id, uri, filePath, base64, kind, name, createdAt }
let snapshotSeq = 0;
let lastSelectedPath = null;

function sanitizeSlug(raw) {
  return String(raw || 'model')
    .replace(/\.stl$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'model';
}

function storeSnapshot({ base64, kind, name }) {
  const cleanBase64 = String(base64 || '').replace(/^data:image\/png;base64,/, '').trim();
  if (!cleanBase64) {
    throw new Error('Empty PNG data');
  }
  const buf = Buffer.from(cleanBase64, 'base64');
  if (buf.length === 0) {
    throw new Error('Invalid base64 PNG data');
  }
  if (buf.length > MAX_SNAPSHOT_BYTES) {
    throw new Error(`Snapshot exceeds ${(MAX_SNAPSHOT_BYTES / (1024 * 1024)).toFixed(0)} MB limit`);
  }

  mkdirSync(SNAPSHOT_DIR, { recursive: true });
  const slug = sanitizeSlug(name);
  const id = `${slug}-${kind}-${Date.now()}-${++snapshotSeq}.png`;
  const filePath = join(SNAPSHOT_DIR, id);
  writeFileSync(filePath, buf);

  const uri = `stl-viewer://snapshots/${id}`;
  const entry = {
    id,
    uri,
    filePath,
    base64: cleanBase64,
    bytes: buf.length,
    kind,
    name: name || 'model',
    createdAt: new Date().toISOString(),
  };
  snapshots.set(id, entry);

  while (snapshots.size > MAX_SNAPSHOTS) {
    const oldestKey = snapshots.keys().next().value;
    const oldest = snapshots.get(oldestKey);
    snapshots.delete(oldestKey);
    if (oldest?.filePath) {
      try {
        rmSync(oldest.filePath, { force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  return entry;
}

function expandPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  let p = rawPath.trim();
  if (p.startsWith('file://')) {
    try {
      p = fileURLToPath(p);
    } catch {
      p = p.replace(/^file:\/\//, '');
    }
  }
  if (p === '~') return homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2));
  return resolve(p);
}

function isStlFile(filePath) {
  return isSupportedModelFile(filePath);
}

function isPathInside(parentDir, childPath) {
  if (!parentDir || !childPath) return false;
  const rel = relative(parentDir, childPath);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function shortFolderLabel(dirPath) {
  const parts = String(dirPath).replace(/\\/g, '/').replace(/\/+$/, '').split('/').filter(Boolean);
  return parts.slice(-2).join('/') || String(dirPath);
}

function statSafe(targetPath) {
  try {
    return statSync(targetPath);
  } catch {
    return null;
  }
}

function validateRegularStlFile(targetPath, rawLabel) {
  if (!targetPath || !isStlFile(targetPath)) {
    return `Path must be an .stl or .3mf file: ${rawLabel || ''}`;
  }
  const st = statSafe(targetPath);
  if (!st) {
    return `Model file not found: ${targetPath}`;
  }
  if (!st.isFile()) {
    return `Path is not a regular file: ${targetPath}`;
  }
  return null;
}

function scanStlDirectory(rootDir) {
  const files = [];
  if (!rootDir) return files;

  const rootStat = statSafe(rootDir);
  if (!rootStat) return files;

  if (rootStat.isFile()) {
    if (isStlFile(rootDir)) {
      try {
        const quick = peekStlQuick(rootDir, rootStat);
        files.push({
          path: rootDir,
          relPath: basename(rootDir),
          name: basename(rootDir),
          group: dirname(rootDir).replace(/\\/g, '/'),
          size: rootStat.size,
          mtimeMs: rootStat.mtimeMs,
          ...quick,
        });
      } catch {
        // Ignore unreadable single file
      }
    }
    return files;
  }

  if (!rootStat.isDirectory()) return files;

  function walk(dir, depth) {
    if (depth > MAX_SCAN_DEPTH || files.length >= MAX_SCAN_FILES) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= MAX_SCAN_FILES) break;
      if (entry.name.startsWith('.') && entry.isDirectory()) continue;
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;

      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if ((entry.isFile() || entry.isSymbolicLink()) && isStlFile(entry.name)) {
        try {
          const st = statSync(full);
          if (!st.isFile()) continue;
          const relPath = relative(rootDir, full).replace(/\\/g, '/');
          const dirPart = dirname(relPath).replace(/\\/g, '/');
          const quick = peekStlQuick(full, st);
          files.push({
            path: full,
            relPath,
            name: entry.name,
            group: dirPart === '.' ? '' : dirPart,
            size: st.size,
            mtimeMs: st.mtimeMs,
            ...quick,
          });
        } catch {
          // Ignore broken symlinks or unreadable entries
        }
      }
    }
  }

  walk(rootDir, 0);
  return files;
}

function formatSummaryText(selectedPath, meta, activeRoot) {
  if (!selectedPath) {
    return `Opened STL 3D Viewer browsing ${activeRoot}.`;
  }
  if (!meta) {
    return `Opened ${basename(selectedPath)} in STL 3D Viewer.`;
  }
  if (meta.empty) {
    return `Opened ${basename(selectedPath)} in STL 3D Viewer (WARNING: empty mesh with 0 triangles, ${meta.size} bytes).`;
  }
  const [dx, dy, dz] = meta.bounds.size;
  return [
    `Opened ${basename(selectedPath)} in STL 3D Viewer.`,
    `Dimensions: ${dx} × ${dy} × ${dz} mm`,
    `Triangles: ${meta.triangles.toLocaleString()} (${meta.format}, ${(meta.size / 1024).toFixed(1)} KB)`,
    `Volume: ${meta.volumeCm3} cm³ | Surface area: ${meta.areaCm2} cm²`,
  ].join('\n');
}

const server = new McpServer({
  name: 'stl-viewer',
  version: '1.0.0',
});

// 1. UI Resource
registerAppResource(
  server,
  'STL 3D Viewer UI',
  APP_URI,
  {
    description: 'Interactive Three.js 3D STL model viewer with dimensions, shading modes, build plate, and clipping planes.',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath = process.env.STL_VIEWER_APP_HTML || DEFAULT_APP_HTML_PATH;
    const html = readFileSync(htmlPath, 'utf-8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  },
);

// 1B. Lightweight Folder Link Card Resource
registerAppResource(
  server,
  'STL Folder Link Card',
  FOLDER_CARD_URI,
  {
    description: 'Compact inline launcher card for opening a folder of STL files in the STL Viewer side pane.',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath = process.env.STL_VIEWER_FOLDER_CARD_HTML || DEFAULT_FOLDER_CARD_HTML_PATH;
    const html = readFileSync(htmlPath, 'utf-8');
    return {
      contents: [
        {
          uri: FOLDER_CARD_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  },
);

// 1C. Dynamic Snapshot Image Resource (for screenshots & 2D sections attached to model context)
server.registerResource(
  'STL Viewer Snapshot',
  new ResourceTemplate('stl-viewer://snapshots/{id}', {
    list: async () => ({
      resources: Array.from(snapshots.values()).map((s) => ({
        uri: s.uri,
        name: s.id,
        title: `${s.kind === 'section' ? '2D Section' : '3D Screenshot'}: ${s.name}`,
        mimeType: 'image/png',
      })),
    }),
  }),
  {
    description: 'PNG screenshot or 2D orthographic cross-section captured from the STL 3D Viewer.',
    mimeType: 'image/png',
  },
  async (uri, { id }) => {
    const key = Array.isArray(id) ? id[0] : String(id || '');
    const entry = snapshots.get(key);
    if (!entry) {
      throw new Error(`Snapshot not found: ${key}`);
    }
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'image/png',
          blob: entry.base64,
        },
      ],
    };
  },
);

// 2A. Inline Chat Preview Tool (no aux_pane entrypoint => renders inline in chat)
registerAppTool(
  server,
  'preview_stl',
  {
    title: 'Preview 3D Model Inline',
    description:
      'Render a compact interactive 3D preview (.stl or .3mf) inline directly in the chat stream (without the file browser drawer, with a button to open the full viewer in the side pane).',
    inputSchema: {
      path: z.string().describe('Absolute path to an .stl or .3mf file to preview inline.'),
      shading: z.enum(['solid', 'flat', 'wireframe', 'xray']).optional().describe('Initial shading mode.'),
      clip_axis: z.enum(['x', 'y', 'z']).optional().describe('Optional section clipping plane axis.'),
      clip_ratio: z.number().min(0).max(1).optional().describe('Clip plane position ratio from 0.0 to 1.0 (default 0.5).'),
      clip_flip: z.boolean().optional().describe('Flip the section clipping plane direction.'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
    },
  },
  async (args = {}) => {
    const selectedPath = args.path ? expandPath(args.path) : null;
    const errMsg = validateRegularStlFile(selectedPath, args.path);
    if (errMsg) {
      return {
        isError: true,
        content: [{ type: 'text', text: errMsg }],
      };
    }

    let meta;
    try {
      meta = parseStlMeta(selectedPath);
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Failed to read STL file (${selectedPath}): ${err.message || err}` }],
      };
    }

    lastSelectedPath = selectedPath;
    const activeRoot = isPathInside(DEFAULT_ROOT, selectedPath) ? DEFAULT_ROOT : dirname(selectedPath);
    const clip = args.clip_axis
      ? {
          axis: args.clip_axis,
          ratio: typeof args.clip_ratio === 'number' ? args.clip_ratio : 0.5,
          flip: Boolean(args.clip_flip),
        }
      : null;

    return {
      content: [{ type: 'text', text: formatSummaryText(selectedPath, meta, activeRoot) }],
      structuredContent: {
        inline: true,
        activeRoot,
        defaultRoot: DEFAULT_ROOT,
        selectedPath,
        meta,
        shading: args.shading || null,
        clip,
      },
    };
  },
);

// 2B. Side Pane & Sidebar Tool (all arguments optional for {} entrypoint launch)
registerAppTool(
  server,
  'open_stl',
  {
    title: 'STL Viewer',
    description:
      'Open the full interactive 3D STL / 3MF Viewer in the side pane (or full page) to inspect .stl and .3mf models, check millimeter dimensions, triangle count, volume, and slice with section planes. Keeps the Files drawer closed by default unless a specific folder is passed via `root` or `show_files: true`.',
    inputSchema: {
      path: z.string().optional().describe('Absolute path to an .stl or .3mf file to display.'),
      root: z.string().optional().describe('Specific folder to browse for multiple .stl / .3mf files (automatically opens the Files drawer).'),
      show_files: z.boolean().optional().describe('Set true to open the Files drawer on launch (defaults to false unless `root` is provided).'),
      shading: z.enum(['solid', 'flat', 'wireframe', 'xray']).optional().describe('Initial shading mode.'),
      clip_axis: z.enum(['x', 'y', 'z']).optional().describe('Optional section clipping plane axis.'),
      clip_ratio: z.number().min(0).max(1).optional().describe('Clip plane position ratio from 0.0 to 1.0 (default 0.5).'),
      clip_flip: z.boolean().optional().describe('Flip the section clipping plane direction.'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'STL Viewer', hideFloatingComposer: true },
          { type: 'global', title: 'STL Viewer' },
        ],
      },
    },
  },
  async (args = {}) => {
    const fallbackAllowed = !args.root && lastSelectedPath && !validateRegularStlFile(lastSelectedPath, lastSelectedPath);
    const selectedPath = args.path
      ? expandPath(args.path)
      : fallbackAllowed
        ? lastSelectedPath
        : null;
    let activeRoot = args.root ? expandPath(args.root) : DEFAULT_ROOT;

    if (selectedPath && !args.root && !isPathInside(DEFAULT_ROOT, selectedPath)) {
      activeRoot = dirname(selectedPath);
    }

    let meta = null;
    if (selectedPath) {
      const errMsg = validateRegularStlFile(selectedPath, args.path || selectedPath);
      if (errMsg) {
        return {
          isError: true,
          content: [{ type: 'text', text: errMsg }],
        };
      }
      try {
        meta = parseStlMeta(selectedPath);
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Failed to read STL file (${selectedPath}): ${err.message || err}` }],
        };
      }
      lastSelectedPath = selectedPath;
    }

    const clip = args.clip_axis
      ? {
          axis: args.clip_axis,
          ratio: typeof args.clip_ratio === 'number' ? args.clip_ratio : 0.5,
          flip: Boolean(args.clip_flip),
        }
      : null;

    const showFiles = typeof args.show_files === 'boolean' ? args.show_files : Boolean(args.root);

    const structuredContent = {
      inline: false,
      showFiles,
      activeRoot,
      defaultRoot: DEFAULT_ROOT,
      selectedPath,
      meta,
      shading: args.shading || null,
      clip,
    };

    return {
      content: [{ type: 'text', text: formatSummaryText(selectedPath, meta, activeRoot) }],
      structuredContent,
    };
  },
);

// 2C. File Viewer Entrypoint (replaces built-in viewer for .stl and .3mf files; hidden from model)
registerAppTool(
  server,
  'view_stl_file',
  {
    title: 'STL Viewer',
    description: 'Custom 3D file viewer for .stl and .3mf files.',
    inputSchema: {
      file: z
        .object({
          name: z.string(),
          resourceUri: z.string(),
        })
        .optional(),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          {
            type: 'file',
            title: 'STL Viewer',
            extensions: ['.stl', '.3mf'],
          },
        ],
      },
    },
  },
  async (args = {}) => {
    const file = args.file || null;
    return {
      content: [{ type: 'text', text: file ? `Viewing ${file.name}` : 'STL File Viewer' }],
      structuredContent: {
        fileViewer: true,
        file,
      },
    };
  },
);

// 2D. Inline Folder Link Card Tool (offers a button to open a folder without auto-opening the side pane)
registerAppTool(
  server,
  'link_stl_folder',
  {
    title: 'Link 3D Model Folder',
    description:
      'Render a compact one-line inline card in chat offering a button to open a specific folder of .stl and .3mf files in the STL Viewer side pane on demand (without opening the side pane automatically).',
    inputSchema: {
      root: z.string().describe('Absolute path to a folder containing .stl or .3mf files.'),
      label: z.string().optional().describe('Optional friendly display label for the folder.'),
    },
    _meta: {
      ui: {
        resourceUri: FOLDER_CARD_URI,
      },
    },
  },
  async ({ root, label }) => {
    const target = expandPath(root);
    const st = target ? statSafe(target) : null;
    if (!target || !st) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Folder not found: ${root}` }],
      };
    }
    if (!st.isDirectory()) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Path must be a directory: ${target}` }],
      };
    }
    const files = scanStlDirectory(target);
    const displayLabel = label || shortFolderLabel(target);
    return {
      content: [{ type: 'text', text: `STL folder link: ${displayLabel} (${files.length} STL files)` }],
      structuredContent: {
        root: target,
        label: displayLabel,
        count: files.length,
      },
    };
  },
);

// 3. App-only: List STL files in a directory
registerAppTool(
  server,
  'app_list_stls',
  {
    title: 'List 3D model files',
    description: 'Scan a directory recursively for .stl and .3mf files.',
    inputSchema: {
      root: z.string().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args = {}) => {
    const activeRoot = args.root ? expandPath(args.root) : DEFAULT_ROOT;
    const files = scanStlDirectory(activeRoot);
    const structuredContent = {
      activeRoot,
      defaultRoot: DEFAULT_ROOT,
      total: files.length,
      truncated: files.length >= MAX_SCAN_FILES,
      files,
    };
    return {
      content: [{ type: 'text', text: `Found ${files.length} STL files in ${activeRoot}.` }],
      structuredContent,
    };
  },
);

// 4. App-only: Full STL metadata
registerAppTool(
  server,
  'app_get_stl_meta',
  {
    title: 'Get 3D model metadata',
    description: 'Parse full geometry metadata (bounds, triangles, volume, area) for an .stl or .3mf file.',
    inputSchema: {
      path: z.string(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async ({ path }) => {
    const target = expandPath(path);
    const errMsg = validateRegularStlFile(target, path);
    if (errMsg) {
      return {
        isError: true,
        content: [{ type: 'text', text: errMsg }],
      };
    }
    try {
      const meta = parseStlMeta(target);
      return {
        content: [{ type: 'text', text: `${basename(target)}: ${meta.triangles} triangles` }],
        structuredContent: meta,
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Failed to parse STL metadata (${target}): ${err.message || err}` }],
      };
    }
  },
);

// 5. App-only: Stream STL binary bytes in base64 chunks
registerAppTool(
  server,
  'app_get_stl_chunk',
  {
    title: 'Read model binary chunk',
    description: 'Read a slice of raw bytes from an .stl or .3mf file as base64.',
    inputSchema: {
      path: z.string(),
      offset: z.number().int().min(0).optional(),
      length: z.number().int().min(1).max(3_000_000).optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async ({ path, offset = 0, length = DEFAULT_CHUNK_BYTES }) => {
    const target = expandPath(path);
    const errMsg = validateRegularStlFile(target, path);
    if (errMsg) {
      return {
        isError: true,
        content: [{ type: 'text', text: errMsg }],
      };
    }
    try {
      const st = statSync(target);
      const totalSize = st.size;
      const clampedOffset = Math.min(offset, totalSize);
      const toRead = Math.max(0, Math.min(length, totalSize - clampedOffset));

      let base64 = '';
      if (toRead > 0) {
        const buf = Buffer.allocUnsafe(toRead);
        const fd = openSync(target, 'r');
        try {
          const bytesRead = readSync(fd, buf, 0, toRead, clampedOffset);
          base64 = buf.subarray(0, bytesRead).toString('base64');
        } finally {
          closeSync(fd);
        }
      }

      const done = clampedOffset + toRead >= totalSize;
      return {
        content: [{ type: 'text', text: `Chunk ${clampedOffset}..${clampedOffset + toRead} / ${totalSize}` }],
        structuredContent: {
          path: target,
          totalSize,
          offset: clampedOffset,
          length: toRead,
          done,
          base64,
        },
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Failed to read STL chunk (${target}): ${err.message || err}` }],
      };
    }
  },
);

// 6. App-only: Save a captured screenshot or 2D section PNG for attaching to model context
registerAppTool(
  server,
  'app_save_snapshot',
  {
    title: 'Save STL Viewer snapshot',
    description: 'Store a PNG screenshot or 2D cross-section image captured from the STL Viewer so it can be attached as model context.',
    inputSchema: {
      png_base64: z.string().describe('Base64-encoded PNG image data.'),
      kind: z.enum(['screenshot', 'section']).describe('Capture type: 3D screenshot or 2D section.'),
      name: z.string().optional().describe('Optional model name for labeling the snapshot file.'),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async ({ png_base64, kind, name }) => {
    try {
      const saved = storeSnapshot({ base64: png_base64, kind, name });
      return {
        content: [{ type: 'text', text: `Saved ${kind} snapshot: ${saved.filePath} (${saved.bytes} bytes)` }],
        structuredContent: {
          id: saved.id,
          uri: saved.uri,
          filePath: saved.filePath,
          mimeType: 'image/png',
          bytes: saved.bytes,
          kind: saved.kind,
        },
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Failed to save snapshot: ${err.message || err}` }],
      };
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
