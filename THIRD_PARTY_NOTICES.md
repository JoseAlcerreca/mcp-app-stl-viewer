# Third-Party Notices

`server/dist/` includes pre-bundled builds of the following open-source software packages so that **STL 3D Viewer (`mcp-app-stl-viewer`)** runs 100% offline with zero runtime `npm install` step.

---

## 1. Three.js (`three`)

- **Homepage**: https://threejs.org / https://github.com/mrdoob/three.js
- **License**: MIT

```text
The MIT License

Copyright © 2010-2024 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

---

## 2. Model Context Protocol Apps SDK (`@modelcontextprotocol/ext-apps`)

- **Homepage**: https://github.com/modelcontextprotocol/ext-apps
- **License**: MIT / Apache License, Version 2.0

```text
The MCP project is undergoing a licensing transition from the MIT License to the
Apache License, Version 2.0 ("Apache-2.0"). All new code and specification
contributions to the project are licensed under Apache-2.0. Contributions made
by authors who originally licensed their work under the MIT License and who have
not yet granted explicit permission to relicense remain licensed under the MIT
License.

See https://www.apache.org/licenses/LICENSE-2.0 and the MIT License text below.
```

---

## 3. Model Context Protocol TypeScript SDK (`@modelcontextprotocol/sdk`)

- **Homepage**: https://github.com/modelcontextprotocol/typescript-sdk
- **License**: MIT

```text
MIT License

Copyright (c) 2024 Anthropic, PBC

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 4. Zod (`zod`)

- **Homepage**: https://zod.dev / https://github.com/colinhacks/zod
- **License**: MIT

```text
MIT License

Copyright (c) 2025 Colin McDonnell

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## Additional Transitive Runtime Dependencies

Additional small runtime utilities bundled from `@modelcontextprotocol/sdk` and `@modelcontextprotocol/ext-apps` (such as `zod-to-json-schema`, `ajv`, `eventsource-parser`, and `pkce-challenge`) are licensed under permissive MIT, ISC, BSD-2-Clause, or BSD-3-Clause licenses; preserved `/*! ... */` legal comments are appended to the end of each bundle in `server/dist/`.
