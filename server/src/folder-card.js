import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'STL Folder Link', version: '1.0.0' }, {});

const els = {
  title: document.getElementById('folder-title'),
  meta: document.getElementById('folder-meta'),
  btn: document.getElementById('btn-open'),
};

let folderPath = null;

function shortFolderLabel(rawPath) {
  const parts = String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .split('/')
    .filter(Boolean);
  return parts.slice(-2).join('/') || String(rawPath || 'STL Folder');
}

function applyHostContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

function render(payload) {
  if (!payload) return;
  folderPath = payload.root || null;
  els.title.textContent = payload.label || (folderPath ? shortFolderLabel(folderPath) : 'STL Folder');
  els.title.title = folderPath || '';
  const count = typeof payload.count === 'number' ? payload.count : 0;
  els.meta.textContent = `${count} 3D model ${count === 1 ? 'file' : 'files'}`;
  els.meta.title = folderPath || '';
  const canMessage = Boolean(app.getHostCapabilities()?.message);
  els.btn.disabled = !folderPath || !canMessage;
  if (!canMessage) {
    els.btn.title = 'Unavailable outside a conversation';
  }
}

els.btn.addEventListener('click', async () => {
  if (!folderPath) return;
  const orig = els.btn.textContent;
  els.btn.textContent = 'Opening…';
  els.btn.disabled = true;
  try {
    await app.sendMessage({
      role: 'user',
      content: [
        {
          type: 'text',
          text: `Open \`${folderPath}\` in the STL Viewer side pane using open_stl`,
        },
      ],
    });
  } catch {
    // Ignore if unavailable
  } finally {
    setTimeout(() => {
      els.btn.textContent = orig;
      els.btn.disabled = false;
    }, 1200);
  }
});

app.onhostcontextchanged = (ctx) => applyHostContext(ctx);
app.ontoolinput = ({ arguments: args }) => {
  if (args?.root) {
    els.title.textContent = args.label || shortFolderLabel(args.root);
    els.meta.textContent = 'Scanning…';
  }
};
app.ontoolresult = (result) => {
  if (result?.structuredContent) render(result.structuredContent);
};

(async () => {
  await app.connect();
  applyHostContext(app.getHostContext());
})();
