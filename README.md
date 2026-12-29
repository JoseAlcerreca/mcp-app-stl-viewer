# STL / 3MF 3D Viewer (`mcp-app-stl-viewer`)

> **Disclaimer:** This is an independent, community-built open-source project. **This is not an official Google product** and is not affiliated with, endorsed by, or supported by Google.

An interactive, 100% offline **3D STL & 3MF model viewer** built as a standard [MCP App](https://github.com/modelcontextprotocol/ext-apps) (`@modelcontextprotocol/ext-apps` / SEP-1865) and packaged with first-class [Antigravity](https://antigravity.google/docs/mcp-apps/) plugin support. Inspect binary/ASCII `.stl` and `.3mf` meshes (including Bambu Studio / OrcaSlicer / PrusaSlicer Production Extension archives) inline in chat, in the side pane, full-page in the sidebar, or automatically whenever you click an `.stl` or `.3mf` file in your workspace.

![STL 3D Viewer side pane with file browser and Y-axis section slicing](docs/screenshots/sidepane-slicing.jpg)

## Features

- **Multiple Interactive Surfaces**:
  - **Inline Chat Preview (`preview_stl`)**: Compact 3D viewport directly inside the conversation stream with a one-click **Side Pane ↗** pop-out button (works across MCP Apps hosts).
  - **Custom `.stl` / `.3mf` File Viewer (`view_stl_file`)**: Automatically replaces Antigravity's built-in file viewer whenever you click any `.stl` or `.3mf` file.
  - **Side Pane & Full-Page Sidebar (`open_stl`)**: Full workspace viewer with a collapsible, searchable folder browser (closed by default unless opened or browsing a folder) plus local file picker and drag-and-drop.
  - **Inline Folder Link Card (`link_stl_folder`)**: Compact one-line card in chat showing a folder's `.stl` / `.3mf` model count and an on-demand **Open in STL Viewer ↗** button without stealing focus.
- **Section Clipping & Highlighted Cut Contours**: Interactive **X / Y / Z** slicing planes with direction flip and thick (`3.5 px`) color-coded mesh–plane intersection contour lines for inspecting hollow interiors and wall thickness.
- **Shading & CAD Framing**: Z-up CAD orientation with **Solid**, **Flat**, **Wireframe**, and **X-Ray** shading modes, **Iso / Front / Top / Side / Fit** camera presets, toggleable 10 mm grid, and a 256 × 256 mm build-plate reference outline. Preserves 3MF part/vertex colors with crease-angle smooth normals (30°) so sharp edges and holes stay crisp.
- **On-Demand Mesh Stats (`ⓘ Info`)**: Collapsible floating popover showing millimeter bounding-box dimensions (`X × Y × Z`), triangle count, estimated volume (`cm³`), surface area (`cm²`), binary/ASCII/3MF format, file size, and empty-mesh warnings.
- **100% Offline & Zero Runtime Installs**: Ships pre-bundled with Three.js, `@modelcontextprotocol/ext-apps`, and a standalone Node.js MCP server bundle (`server/dist/server.bundle.mjs`).

## Screenshots

### Inline Chat Preview (`preview_stl`)
![Inline STL preview in chat](docs/screenshots/inline-preview.jpg)

### Custom `.stl` File Viewer & Interactive Demo (`view_stl_file`)
![Interactive 3D STL File Viewer demo](docs/screenshots/demo.gif)

## Requirements

- An MCP Apps–compatible host (packaged for **Google Antigravity** desktop & web app; inline tools also work in other SEP-1865 hosts such as Claude Desktop or VS Code)
- **Node.js 18+** available on `PATH`

## Installation

### Antigravity Marketplace
~Search for **STL 3D Viewer** in the Antigravity Plugins / Marketplace UI and click **Install**.~ (WIP)

### Antigravity CLI / From Source
```bash
git clone https://github.com/JoseAlcerreca/mcp-app-stl-viewer.git
agy plugin install ./mcp-app-stl-viewer
```

Or copy/symlink the repository into `~/.gemini/config/plugins/stl-viewer`.

### Other MCP Apps Hosts (Claude Desktop, VS Code, etc.)
Point your MCP client configuration at the standalone bundled stdio server:

```json
{
  "mcpServers": {
    "stl-viewer": {
      "command": "node",
      "args": ["/path/to/mcp-app-stl-viewer/server/dist/server.bundle.mjs"]
    }
  }
}
```

> No `npm install` step is required to run the server — `server/dist/` contains the pre-bundled MCP server and self-contained HTML UIs. Antigravity-specific entrypoints (`aux_pane`, `global`, `file`) are safely ignored by other hosts, which fall back to inline rendering.

## Usage

Once enabled, you can use the plugin in any of these ways:

- **Click any `.stl` or `.3mf` file** in your workspace to open it directly in the 3D viewer.
- **Ask the agent in chat** (or use `/stl-viewer`):
  - *"Preview `part.stl` (or `plate.3mf`) inline in chat"* → invokes `preview_stl`
  - *"Slice `part.stl` halfway up on Z to check the wall thickness"* → invokes `preview_stl` / `open_stl` with `clip_axis: "z"`
  - *"Offer a link to the `exports/` folder"* → invokes `link_stl_folder`
  - *"Open `exports/` in the STL Viewer"* → invokes `open_stl` with the **Files** drawer open
- **Open manually** from the side pane **`+`** menu or the **left sidebar** (**STL Viewer**), or drag and drop any local `.stl` or `.3mf` file onto the viewport.

### MCP Tools Reference

| Tool | Surface | Description |
| :--- | :--- | :--- |
| `preview_stl` | Inline in chat | Compact 3D preview of a single `.stl` or `.3mf` with a **Side Pane ↗** button. |
| `open_stl` | Side pane (`aux_pane`) & sidebar (`global`) | Full viewer; opens the **Files** drawer when `root` or `show_files: true` is passed. |
| `link_stl_folder` | Inline in chat | Compact one-line card with model count and an **Open in STL Viewer ↗** button. |
| `view_stl_file` | File viewer (`file`, `.stl`, `.3mf`) | Hidden from the model; replaces the built-in viewer for `.stl` and `.3mf` files via `antigravity-file://`. |
| `app_list_stls`, `app_get_stl_meta`, `app_get_stl_chunk`, `app_save_snapshot` | App-only (`visibility: ["app"]`) | Internal tools used by the iframe UI for folder scanning, chunked binary streaming, and saving Send-to-Agent snapshots. |

## Development

To modify the server or Three.js UI and rebuild the pre-bundled artifacts in `server/dist/`:

```bash
cd server
npm install
npm run build
npm test
```

Validate the plugin against Antigravity's strict Marketplace checks:

```bash
agy plugin validate --strict .
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for more details.

## License

Licensed under the [Apache License, Version 2.0](LICENSE). Third-party notices for bundled open-source packages are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
