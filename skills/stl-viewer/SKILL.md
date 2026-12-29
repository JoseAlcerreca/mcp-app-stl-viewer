---
name: stl-viewer
description: Preview 3D .stl and .3mf models inline in chat, open the full STL 3D Viewer MCP App in the side pane or sidebar, link model folders, and report millimeter dimensions, triangle count, volume, and surface area. Use when the user asks to view, visualize, preview, slice, or inspect an STL or 3MF file.
---

# STL 3D Viewer (MCP App)

The `stl-viewer_stl_viewer` MCP server provides three model-callable UI tools (plus a `.stl` / `.3mf` file viewer entrypoint that automatically renders `.stl` and `.3mf` files opened in the workspace):

## 1. Inline Preview in Chat (`preview_stl`)

Use `preview_stl` whenever the user wants to inspect a specific `.stl` or `.3mf` model **inline in chat** (compact 3D viewport without the file browser, with a **Side Pane ↗** button):

- `path` (required): absolute path to the `.stl` or `.3mf` file
- `shading` (optional): `"solid"`, `"flat"`, `"wireframe"`, or `"xray"`
- `clip_axis` (optional): `"x"`, `"y"`, or `"z"`
- `clip_ratio` (optional): `0.0` to `1.0` (default `0.5`)
- `clip_flip` (optional): `true` or `false`

## 2. Full Side Pane / Sidebar Viewer (`open_stl`)

Use `open_stl` when the user wants the full viewer in the side pane (or clicks **Side Pane ↗**), or when browsing a specific folder of `.stl` / `.3mf` files:

- `path` (optional): absolute path to an `.stl` or `.3mf` file (defaults to the last previewed model when `root` is not set)
- `root` (optional): specific directory to browse for multiple `.stl` / `.3mf` files — **automatically opens the Files drawer**
- `show_files` (optional): explicitly open (`true`) or keep closed (`false`, default) the Files drawer
- `shading`, `clip_axis`, `clip_ratio`, `clip_flip` (optional)

## 3. Inline Folder Link Card (`link_stl_folder`)

Use `link_stl_folder` to **offer** a folder of `.stl` / `.3mf` files as a compact one-line card in chat without automatically opening the side pane:

- `root` (required): absolute path to the folder containing `.stl` / `.3mf` files
- `label` (optional): short friendly title for the card
