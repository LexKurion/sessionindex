import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { SessionStore } from "./index.ts";

const UI_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>SessionIndex — Local AI Memory</title>
<style>
  :root { color-scheme: light; --bg:#f4f7fc; --card:#fff; --ink:#0f172a; --muted:#64748b; --line:#e2e8f0; --accent:#1d4ed8; --accent-soft:#eff6ff; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background:var(--bg); color:var(--ink); }
  header { background:linear-gradient(120deg,#0f172a,#1e3a8a); color:#fff; padding:26px 24px; }
  .wrap { max-width:960px; margin:0 auto; }
  h1 { margin:0 0 6px; font-size:1.55rem; letter-spacing:-0.02em; }
  .sub { margin:0; color:#cbd5e1; font-size:.92rem; }
  main { padding:24px; }
  .search { display:flex; gap:10px; margin-bottom:20px; }
  input { flex:1; padding:12px 16px; border-radius:12px; border:1px solid var(--line); font-size:1rem; background:#fff; }
  button { padding:12px 20px; border-radius:12px; border:0; background:var(--accent); color:#fff; font-weight:600; cursor:pointer; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:16px 18px; margin-bottom:12px; }
  .meta { font-size:.8rem; color:var(--muted); display:flex; gap:10px; margin-bottom:6px; align-items:center; }
  .pill { background:var(--accent-soft); color:var(--accent); padding:2px 8px; border-radius:99px; font-weight:600; }
  .snip { color:#334155; font-size:.92rem; line-height:1.5; margin:6px 0 0; }
  pre { background:#0f172a; color:#e2e8f0; padding:14px; border-radius:10px; overflow:auto; font-size:.84rem; }
</style>
</head>
<body>
<header><div class="wrap"><h1>SessionIndex</h1><p class="sub">100% local SQLite FTS5 search over redacted AI coding sessions (127.0.0.1 only).</p></div></header>
<main><div class="wrap">
  <form class="search" id="f"><input id="q" placeholder="Search past prompts, fixes, commands, or files…" autofocus /><button type="submit">Search</button></form>
  <div id="out"></div>
</div></main>
<script>
const out = document.getElementById('out');
const q = document.getElementById('q');
function esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
async function loadRecent(){
  const r = await fetch('/api/sessions');
  const rows = await r.json();
  out.innerHTML = rows.length ? rows.map(s =>
    '<div class="card"><div class="meta"><span class="pill">'+esc(s.tool)+'</span><span>'+esc(s.project)+'</span><span>'+s.messageCount+' msgs</span></div><strong>'+esc(s.title)+'</strong></div>'
  ).join('') : '<div class="card">No sessions indexed yet. Run <code>sessionindex ingest &lt;path&gt;</code>.</div>';
}
document.getElementById('f').addEventListener('submit', async e => {
  e.preventDefault();
  const term = q.value.trim();
  if (!term) return loadRecent();
  const r = await fetch('/api/search?q=' + encodeURIComponent(term));
  const hits = await r.json();
  out.innerHTML = hits.length ? hits.map(h =>
    '<div class="card"><div class="meta"><span class="pill">'+esc(h.tool)+'</span><span>'+esc(h.project)+'</span><span>'+esc(h.role)+'</span></div><strong>'+esc(h.title)+'</strong><p class="snip">'+esc(h.snippet)+'</p></div>'
  ).join('') : '<div class="card">No matches found.</div>';
});
loadRecent();
</script>
</body>
</html>`;

export function startWebUi(store: SessionStore, options: { port?: number; host?: string } = {}): Promise<{ server: Server; url: string }> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4318;
  const handle = (req: IncomingMessage, res: ServerResponse) => {
    // Only answer to local names, so a rebound DNS name cannot read sessions.
    const hostName = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (![host, "127.0.0.1", "localhost", "[::1]"].includes(hostName)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    const u = new URL(req.url ?? "/", `http://${host}:${port}`);
    const sendJson = (code: number, data: unknown) => {
      res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data));
    };
    if (u.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(UI_HTML);
      return;
    }
    if (u.pathname === "/api/sessions") {
      sendJson(200, store.listSessions());
      return;
    }
    if (u.pathname === "/api/search") {
      const q = u.searchParams.get("q") ?? "";
      const tool = u.searchParams.get("tool") ?? undefined;
      sendJson(200, store.search(q, { tool }));
      return;
    }
    if (u.pathname.startsWith("/api/sessions/")) {
      const id = decodeURIComponent(u.pathname.slice("/api/sessions/".length));
      const found = store.getSession(id);
      if (!found) return sendJson(404, { error: "Not found" });
      return sendJson(200, found);
    }
    if (u.pathname.startsWith("/api/handoff/")) {
      const id = decodeURIComponent(u.pathname.slice("/api/handoff/".length));
      try {
        const markdown = store.exportHandoff(id);
        res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" });
        res.end(markdown);
      } catch {
        sendJson(404, { error: "Not found" });
      }
      return;
    }
    sendJson(404, { error: "Not found" });
  };

  const server = createServer((req, res) => {
    try {
      handle(req, res);
    } catch {
      res.writeHead(400);
      res.end("Bad request");
    }
  });

  return new Promise((resolvePromise, reject) => {
    server.on("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const actualPort = typeof addr === "object" && addr ? addr.port : port;
      resolvePromise({ server, url: `http://${host}:${actualPort}` });
    });
  });
}
