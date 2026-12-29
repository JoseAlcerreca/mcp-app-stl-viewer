#!/usr/bin/env node
/**
 * Builds standalone zero-install artifacts into server/dist/:
 * - app.html: self-contained Three.js 3D STL viewer MCP App UI
 * - folder-card.html: lightweight inline STL folder launcher card UI
 * - server.bundle.mjs: standalone bundled Node.js 18+ MCP stdio server
 */
import { buildSync } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcDir = join(__dirname, 'src');
const distDir = join(__dirname, 'dist');
mkdirSync(distDir, { recursive: true });

// 1. Build main 3D viewer UI (app.html)
const appBuild = buildSync({
  entryPoints: [join(srcDir, 'app.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  legalComments: 'eof',
  write: false,
});

const css = readFileSync(join(srcDir, 'styles.css'), 'utf-8');
const js = appBuild.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>STL 3D Viewer</title>
  <style>${css}</style>
</head>
<body>
  <div id="app" class="app">
    <header class="toolbar">
      <div class="toolbar-group" id="toolbar-files-group">
        <button id="btn-toggle-drawer" class="icon-btn" title="Toggle STL file browser" aria-pressed="false">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
            <rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/>
            <line x1="6" y1="2.5" x2="6" y2="13.5"/>
          </svg>
          <span>Files</span>
        </button>
        <label class="icon-btn" title="Open local .stl or .3mf file">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M2 5.5V12.5A1.5 1.5 0 0 0 3.5 14h9a1.5 1.5 0 0 0 1.5-1.5V6.5A1.5 1.5 0 0 0 12.5 5H8L6.5 3H3.5A1.5 1.5 0 0 0 2 4.5z"/>
          </svg>
          <span>Open</span>
          <input id="file-picker" type="file" accept=".stl,.STL,.3mf,.3MF" hidden>
        </label>
      </div>

      <div class="toolbar-group segmented" role="group" aria-label="Shading mode">
        <button class="seg-btn active" data-shading="solid" title="Smooth solid shading">Solid</button>
        <button class="seg-btn" data-shading="flat" title="Flat faceted shading">Flat</button>
        <button class="seg-btn" data-shading="wireframe" title="Wireframe mesh">Wire</button>
        <button class="seg-btn" data-shading="xray" title="Translucent X-Ray">X-Ray</button>
      </div>

      <div class="toolbar-group segmented" role="group" aria-label="Camera views">
        <button class="seg-btn" data-cam="iso" title="Isometric 3D view">Iso</button>
        <button class="seg-btn" data-cam="front" title="Front view (-Y)">Front</button>
        <button class="seg-btn" data-cam="top" title="Top view (+Z)">Top</button>
        <button class="seg-btn" data-cam="side" title="Right side view (+X)">Side</button>
        <button class="seg-btn" data-cam="fit" title="Reset & fit model">Fit</button>
      </div>

      <div class="toolbar-group">
        <button id="btn-grid" class="icon-btn active" title="Toggle 10mm grid" aria-pressed="true">Grid</button>
        <button id="btn-plate" class="icon-btn active" title="Toggle 256×256mm build plate" aria-pressed="true">Plate</button>
        <button id="btn-clip" class="icon-btn" title="Toggle section clipping planes" aria-pressed="false">Slice</button>
        <button id="btn-info" class="icon-btn" title="Toggle mesh dimensions &amp; stats" aria-pressed="false">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6">
            <circle cx="8" cy="8" r="6.2"/>
            <line x1="8" y1="7.2" x2="8" y2="11.4"/>
            <circle cx="8" cy="4.8" r="0.6" fill="currentColor" stroke="none"/>
          </svg>
          <span>Info</span>
        </button>
      </div>

      <span class="toolbar-spacer"></span>
      <button id="btn-send-agent" class="icon-btn send-btn hidden" title="Attach screenshot or 2D section + camera/section info to your next agent message" aria-pressed="false" aria-haspopup="true" disabled>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
          <path d="M14.2 1.8L7.2 8.8"/>
          <path d="M14.2 1.8L9.8 14.2L7.2 8.8L1.8 6.2L14.2 1.8Z"/>
        </svg>
        <span>Send to Agent</span>
      </button>
      <button id="btn-open-sidepane" class="icon-btn sidepane-btn hidden" title="Open full STL Viewer with file browser in the side pane">Side Pane ↗</button>
    </header>

    <div class="workspace">
      <aside id="drawer" class="drawer collapsed">
        <div class="drawer-header">
          <div class="path-row">
            <input id="root-input" type="text" class="text-input" placeholder="Folder, .stl, or .3mf path…" spellcheck="false">
            <button id="btn-load-root" class="small-btn" title="Scan folder or open .stl / .3mf path">Go</button>
            <button id="btn-refresh" class="small-btn" title="Refresh file list">↻</button>
          </div>
          <div class="search-row">
            <input id="search-input" type="search" class="text-input" placeholder="Filter .stl / .3mf files…">
            <span id="file-count" class="count-pill">0</span>
          </div>
        </div>
        <div id="file-list" class="file-list">
          <div class="empty-list">Scanning for 3D model files…</div>
        </div>
      </aside>

      <main id="viewport-wrap" class="viewport-wrap">
        <div id="viewport" class="viewport"></div>

        <div id="model-badge" class="model-badge hidden">
          <span id="model-name" class="model-name"></span>
          <span id="model-source" class="model-source"></span>
        </div>

        <div id="status-overlay" class="status-overlay hidden">
          <div id="status-card" class="status-card">
            <div id="status-title" class="status-title"></div>
            <div id="status-detail" class="status-detail"></div>
          </div>
        </div>

        <div id="drop-overlay" class="drop-overlay hidden">
          <div class="drop-box">
            <div class="drop-title">Drop .STL or .3MF file to inspect</div>
            <div class="drop-sub">Binary/ASCII STL or 3MF — parsed locally in browser</div>
          </div>
        </div>

        <section id="send-panel" class="send-panel hidden" aria-label="Send capture to agent">
          <div class="panel-header">
            <span>Attach to Next Message</span>
            <button id="btn-send-clear" class="link-btn hidden" type="button">Clear</button>
          </div>
          <button id="btn-send-screenshot" class="send-option" type="button">
            <span class="send-option-icon" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="1.8" y="3.5" width="12.4" height="9.5" rx="1.6"/>
                <circle cx="8" cy="8.2" r="2.3"/>
                <path d="M5.4 3.5L6.3 2.1H9.7L10.6 3.5"/>
              </svg>
            </span>
            <span class="send-option-body">
              <span class="send-option-title">3D Screenshot</span>
              <span class="send-option-sub">Current viewport + camera &amp; section info</span>
            </span>
          </button>
          <button id="btn-send-section" class="send-option" type="button">
            <span class="send-option-icon" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1.4"/>
                <line x1="2.2" y1="8" x2="13.8" y2="8" stroke-dasharray="2.4 1.6"/>
                <path d="M5 10.8L8 5.2L11 10.8Z"/>
              </svg>
            </span>
            <span class="send-option-body">
              <span class="send-option-title">2D Section</span>
              <span id="send-section-sub" class="send-option-sub">Enable a Slice plane first</span>
            </span>
          </button>
          <button id="btn-send-open-slice" class="send-helper-link hidden" type="button">Open Slice planes…</button>
          <div id="send-feedback" class="send-feedback hidden"></div>
        </section>

        <section id="clip-panel" class="clip-panel hidden" aria-label="Section clipping planes">
          <div class="panel-header">
            <span>Section Planes (mm)</span>
            <button id="btn-clip-reset" class="link-btn">Reset</button>
          </div>
          <div class="clip-row" data-axis="x">
            <label class="clip-toggle"><input type="checkbox" id="clip-x-on"><span class="axis-tag axis-x">X</span></label>
            <input type="range" id="clip-x-slider" min="0" max="100" value="50" step="0.5" disabled>
            <span id="clip-x-val" class="clip-val">—</span>
            <button id="clip-x-flip" class="tiny-btn" title="Flip cut direction" disabled>⇄</button>
          </div>
          <div class="clip-row" data-axis="y">
            <label class="clip-toggle"><input type="checkbox" id="clip-y-on"><span class="axis-tag axis-y">Y</span></label>
            <input type="range" id="clip-y-slider" min="0" max="100" value="50" step="0.5" disabled>
            <span id="clip-y-val" class="clip-val">—</span>
            <button id="clip-y-flip" class="tiny-btn" title="Flip cut direction" disabled>⇄</button>
          </div>
          <div class="clip-row" data-axis="z">
            <label class="clip-toggle"><input type="checkbox" id="clip-z-on"><span class="axis-tag axis-z">Z</span></label>
            <input type="range" id="clip-z-slider" min="0" max="100" value="50" step="0.5" disabled>
            <span id="clip-z-val" class="clip-val">—</span>
            <button id="clip-z-flip" class="tiny-btn" title="Flip cut direction" disabled>⇄</button>
          </div>
        </section>

        <section id="info-panel" class="info-panel hidden" aria-label="Mesh dimensions and stats">
          <div class="stat-item">
            <span class="stat-label">Dimensions (mm)</span>
            <span id="stat-dims" class="stat-val">—</span>
          </div>
          <div class="stat-item">
            <span class="stat-label">Triangles</span>
            <span id="stat-tris" class="stat-val">—</span>
          </div>
          <div class="stat-item">
            <span class="stat-label">Volume</span>
            <span id="stat-vol" class="stat-val">—</span>
          </div>
          <div class="stat-item">
            <span class="stat-label">Surface</span>
            <span id="stat-area" class="stat-val">—</span>
          </div>
          <div class="stat-item">
            <span class="stat-label">File</span>
            <span id="stat-file" class="stat-val">—</span>
          </div>
        </section>
      </main>
    </div>
  </div>
  <script>${js}</script>
</body>
</html>
`;

const outHtml = join(distDir, 'app.html');
writeFileSync(outHtml, html, 'utf-8');
console.log(`Built ${outHtml} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);

// 2. Build lightweight inline folder-card.html (no Three.js)
const cardBuild = buildSync({
  entryPoints: [join(srcDir, 'folder-card.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  legalComments: 'eof',
  write: false,
});
const cardJs = cardBuild.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
const cardHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>STL Folder</title>
  <style>
    :root {
      --card-accent: var(--color-text-info, #38bdf8);
      --card-accent-bg: rgba(56, 189, 248, 0.16);
      --card-accent-bg-hover: rgba(56, 189, 248, 0.28);
      --card-accent-border: rgba(56, 189, 248, 0.45);
    }
    :root[data-theme="light"] {
      --card-accent: var(--color-text-info, #0369a1);
      --card-accent-bg: rgba(2, 132, 199, 0.13);
      --card-accent-bg-hover: rgba(2, 132, 199, 0.22);
      --card-accent-border: rgba(2, 132, 199, 0.42);
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: transparent;
      color: var(--color-text-primary, #e6eaf2);
      font-family: var(--font-sans, system-ui, -apple-system, sans-serif);
      font-size: 12px;
      user-select: none;
    }
    .card {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 9px 12px;
      background: var(--color-background-secondary, #181b22);
      border: 1px solid var(--color-border-primary, rgba(148, 163, 184, 0.24));
      border-radius: 10px;
    }
    .icon {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      border-radius: 7px;
      background: var(--card-accent-bg);
      color: var(--card-accent);
      flex-shrink: 0;
    }
    .info {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }
    .title {
      font-weight: 600;
      font-size: 12px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .meta {
      font-size: 11px;
      color: var(--color-text-secondary, #98a2b3);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .open-btn {
      flex-shrink: 0;
      border: 1px solid var(--card-accent-border);
      background: var(--card-accent-bg);
      color: var(--card-accent);
      font-family: inherit;
      font-size: 11px;
      font-weight: 600;
      padding: 6px 11px;
      border-radius: 7px;
      cursor: pointer;
      transition: background 0.12s;
    }
    .open-btn:hover:not(:disabled) {
      background: var(--card-accent-bg-hover);
    }
    .open-btn:disabled {
      opacity: 0.5;
      cursor: default;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
        <path d="M1.8 4.8V12a1.4 1.4 0 0 0 1.4 1.4h9.6a1.4 1.4 0 0 0 1.4-1.4V6a1.4 1.4 0 0 0-1.4-1.4H8.2L6.8 3H3.2A1.4 1.4 0 0 0 1.8 4.4z"/>
      </svg>
    </div>
    <div class="info">
      <div id="folder-title" class="title">STL Folder</div>
      <div id="folder-meta" class="meta">…</div>
    </div>
    <button id="btn-open" class="open-btn" type="button">Open in STL Viewer ↗</button>
  </div>
  <script>${cardJs}</script>
</body>
</html>
`;
const outCardHtml = join(distDir, 'folder-card.html');
writeFileSync(outCardHtml, cardHtml, 'utf-8');
console.log(`Built ${outCardHtml} (${(Buffer.byteLength(cardHtml) / 1024).toFixed(1)} KB)`);

// 3. Bundle standalone zero-dependency MCP server for Marketplace & SEP-1865 host distribution
const serverBundlePath = join(distDir, 'server.bundle.mjs');
buildSync({
  entryPoints: [join(__dirname, 'server.mjs')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'esm',
  minify: true,
  legalComments: 'eof',
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
  outfile: serverBundlePath,
});
console.log(`Built ${serverBundlePath} (${(Buffer.byteLength(readFileSync(serverBundlePath)) / 1024).toFixed(1)} KB)`);
