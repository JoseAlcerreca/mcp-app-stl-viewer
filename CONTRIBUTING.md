# Contributing

Contributions are welcome!

## Project Layout

```text
.
├── plugin.json               # Antigravity plugin manifest
├── mcp_config.json           # MCP server launch configuration
├── assets/logo.svg           # 1:1 square plugin icon
├── skills/stl-viewer/        # Companion agent skill (SKILL.md)
├── docs/screenshots/         # README & Marketplace screenshots
└── server/
    ├── server.mjs            # MCP stdio server source
    ├── stl_meta.mjs          # Binary & ASCII STL metadata parser
    ├── build.mjs             # esbuild bundler for UI HTMLs & server bundle
    ├── test/                 # Unit & MCP stdio integration tests (node:test)
    ├── src/                  # Frontend UI sources (app.js, folder-card.js, styles.css)
    └── dist/                 # Prebuilt standalone artifacts (committed for zero-install use)
```

## Building, Testing & Validating

1. Install dev dependencies, rebuild `server/dist/`, and run the test suite:
   ```bash
   cd server
   npm install
   npm run build
   npm test
   ```
2. Validate the plugin manifest and layout:
   ```bash
   agy plugin validate --strict .
   ```
3. Make sure `server/dist/` is updated and committed when changing files under `server/`.

## License

By contributing, you agree that your contributions will be licensed under the [Apache License 2.0](LICENSE).
