# Changelog

All notable changes to this project will be documented in this file.

## [1.0.0] - 2026-12-27

### Added
- Initial open-source release of **STL 3D Viewer** (`mcp-app-stl-viewer`), a standard MCP App (SEP-1865) packaged with Antigravity plugin support.
- Offline Three.js WebGL 3D viewer with Z-up CAD framing, Solid / Flat / Wireframe / X-Ray shading, 10 mm grid, 256 × 256 mm plate outline, and Iso / Front / Top / Side / Fit camera presets.
- Interactive X / Y / Z section clipping planes with thick (`3.5 px`) `LineSegments2` highlighted cut contours.
- Collapsible `ⓘ Info` popover reporting bounding-box dimensions (mm), triangle count, volume (`cm³`), surface area (`cm²`), file format/size, and empty-mesh warnings.
- Four Antigravity surfaces: inline preview (`preview_stl`), side pane & sidebar (`open_stl`), custom `.stl` file viewer (`view_stl_file`), and compact inline folder link card (`link_stl_folder`).
- Standalone zero-dependency `server/dist/server.bundle.mjs` + self-contained `app.html` and `folder-card.html` bundles.
