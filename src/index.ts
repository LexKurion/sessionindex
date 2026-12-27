import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { redactSecrets } from "./redact.ts";

export { redactSecrets } from "./redact.ts";

export interface SessionMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  timestamp?: string;
}

export interface ParsedSession {
  id: string;
  tool: string;
  project: string;
  title: string;
  sourcePath: string;
  updatedAt: string;
  messages: SessionMessage[];
  filesTouched: string[];
}

export interface SearchHit {
  sessionId: string;
  tool: string;
  project: string;
  title: string;
  role: string;
  snippet: string;
  updatedAt: string;
  score: number;
}

const FILE_REF_RE = /(?:^|\s)((?:\.?\.?\/)?[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8})\b/g;

function extractFiles(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(FILE_REF_RE)) {
    const f = m[1]!;
    if (!f.startsWith("http") && f.length < 120) out.add(f);
    if (out.size >= 25) break;
  }
  return [...out];
}

function stableId(filePath: string, fallback: string): string {
  return createHash("sha256").update(`${filePath}:${fallback}`).digest("hex").slice(0, 12);
}

function inferTool(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.includes("claude")) return "claude";
  if (lower.includes("codex")) return "codex";
  if (lower.includes("cursor")) return "cursor";
  if (lower.includes("antigravity") || lower.includes("gemini")) return "antigravity";
  return "session";
}

function normalizeRole(raw: unknown): SessionMessage["role"] {
  const s = String(raw ?? "assistant").toLowerCase();
  if (s === "user" || s === "human") return "user";
  if (s === "system") return "system";
  if (s === "tool" || s === "function") return "tool";
  return "assistant";
}

export function parseTranscript(filePath: string, rawContent: string, toolOverride?: string): ParsedSession {
  const ext = extname(filePath).toLowerCase();
  const tool = toolOverride ?? inferTool(filePath);
  const project = basename(dirname(filePath)) || "workspace";
  const messages: SessionMessage[] = [];
  let title = basename(filePath, ext);
  let updatedAt = new Date().toISOString();

  if (ext === ".jsonl") {
    for (const line of rawContent.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as Record<string, unknown>;
        const msgObj = (typeof row.message === "object" && row.message !== null ? row.message : row) as Record<string, unknown>;
        const rawText = msgObj.content ?? row.content ?? row.text ?? "";
        const text = typeof rawText === "string"
          ? rawText
          : Array.isArray(rawText)
            ? rawText.map(part => (typeof part === "object" && part !== null && "text" in part ? String((part as Record<string, unknown>).text) : "")).join("\n")
            : JSON.stringify(rawText);
        if (!text.trim()) continue;
        const ts = typeof row.timestamp === "string" ? row.timestamp : undefined;
        if (ts) updatedAt = ts;
        messages.push({ role: normalizeRole(msgObj.role ?? row.role ?? row.type), content: redactSecrets(text.trim()), timestamp: ts });
      } catch {
        // skip malformed lines safely
      }
    }
  } else if (ext === ".json") {
    const parsed = JSON.parse(rawContent) as Record<string, unknown> | unknown[];
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.messages) ? parsed.messages : [];
    if (!Array.isArray(parsed) && typeof parsed.title === "string") title = redactSecrets(parsed.title);
    for (const item of list) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as Record<string, unknown>;
      const content = typeof rec.content === "string" ? rec.content : JSON.stringify(rec.content ?? "");
      if (!content.trim()) continue;
      messages.push({
        role: normalizeRole(rec.role),
        content: redactSecrets(content.trim()),
        timestamp: typeof rec.timestamp === "string" ? rec.timestamp : undefined,
      });
    }
  } else {
    const redacted = redactSecrets(rawContent.trim());
    if (redacted) {
      const heading = redacted.match(/^#\s+(.+)$/m);
      if (heading) title = heading[1]!.trim().slice(0, 90);
      messages.push({ role: "assistant", content: redacted });
    }
  }

  const firstUser = messages.find(m => m.role === "user");
  if (firstUser && title === basename(filePath, ext)) {
    title = firstUser.content.replace(/\s+/g, " ").slice(0, 80);
  }
  const filesTouched = extractFiles(messages.map(m => m.content).join("\n"));
  return {
    id: stableId(filePath, title),
    tool,
    project: redactSecrets(project),
    title: redactSecrets(title),
    sourcePath: filePath,
    updatedAt,
    messages,
    filesTouched,
  };
}

export class SessionStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        tool TEXT NOT NULL,
        project TEXT NOT NULL,
        title TEXT NOT NULL,
        source_path TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        files_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp TEXT
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        content,
        session_id UNINDEXED,
        role UNINDEXED,
        tokenize='porter unicode61'
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  upsertSession(session: ParsedSession): void {
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM messages_fts WHERE session_id = ?").run(session.id);
      this.db.prepare("DELETE FROM messages WHERE session_id = ?").run(session.id);
      this.db.prepare(`
        INSERT OR REPLACE INTO sessions (id, tool, project, title, source_path, updated_at, files_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(session.id, session.tool, session.project, session.title, session.sourcePath, session.updatedAt, JSON.stringify(session.filesTouched));

      const insMsg = this.db.prepare("INSERT INTO messages (session_id, seq, role, content, timestamp) VALUES (?, ?, ?, ?, ?)");
      const insFts = this.db.prepare("INSERT INTO messages_fts (content, session_id, role) VALUES (?, ?, ?)");
      session.messages.forEach((m, i) => {
        insMsg.run(session.id, i, m.role, m.content, m.timestamp ?? null);
        insFts.run(m.content, session.id, m.role);
      });
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  ingestFile(filePath: string, toolOverride?: string): ParsedSession {
    const raw = readFileSync(filePath, "utf8");
    const session = parseTranscript(filePath, raw, toolOverride);
    this.upsertSession(session);
    return session;
  }

  ingestDir(dirPath: string, toolOverride?: string): number {
    let count = 0;
    const seen = new Set<string>();
    const walk = (dir: string) => {
      const real = realpathSync(dir);
      if (seen.has(real)) return;
      seen.add(real);
      for (const entry of readdirSync(dir)) {
        if (entry === "node_modules" || entry === ".git" || entry === "dist") continue;
        const full = join(dir, entry);
        try {
          const st = statSync(full);
          if (st.isDirectory()) walk(full);
          else if ([".jsonl", ".json", ".md", ".txt"].includes(extname(full).toLowerCase()) && st.size <= 5_000_000) {
            this.ingestFile(full, toolOverride);
            count++;
          }
        } catch {
          // The error text can quote file content, so only the path is printed.
          process.stderr.write(`Skipped ${full}: unreadable or invalid\n`);
        }
      }
    };
    walk(dirPath);
    return count;
  }

  search(query: string, options: { tool?: string; limit?: number } = {}): SearchHit[] {
    const cleaned = query
      .replace(/["'*:^()]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .map(t => `"${t}"*`)
      .join(" ");
    if (!cleaned) return [];
    const limit = Math.min(100, Math.max(1, options.limit ?? 20));
    const sql = options.tool
      ? `SELECT s.id, s.tool, s.project, s.title, f.role, snippet(messages_fts, 0, '[', ']', '…', 18) AS snippet, s.updated_at, bm25(messages_fts) AS score
         FROM messages_fts f JOIN sessions s ON s.id = f.session_id
         WHERE messages_fts MATCH ? AND s.tool = ? ORDER BY score LIMIT ?`
      : `SELECT s.id, s.tool, s.project, s.title, f.role, snippet(messages_fts, 0, '[', ']', '…', 18) AS snippet, s.updated_at, bm25(messages_fts) AS score
         FROM messages_fts f JOIN sessions s ON s.id = f.session_id
         WHERE messages_fts MATCH ? ORDER BY score LIMIT ?`;
    const rows = (options.tool
      ? this.db.prepare(sql).all(cleaned, options.tool, limit)
      : this.db.prepare(sql).all(cleaned, limit)) as Array<Record<string, unknown>>;

    return rows.map(r => ({
      sessionId: String(r.id),
      tool: String(r.tool),
      project: String(r.project),
      title: String(r.title),
      role: String(r.role),
      snippet: String(r.snippet),
      updatedAt: String(r.updated_at),
      score: Number(r.score),
    }));
  }

  listSessions(limit = 50): Array<{ id: string; tool: string; project: string; title: string; updatedAt: string; messageCount: number }> {
    const rows = this.db.prepare(`
      SELECT s.id, s.tool, s.project, s.title, s.updated_at,
        (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS msg_count
      FROM sessions s ORDER BY s.updated_at DESC LIMIT ?
    `).all(limit) as Array<Record<string, unknown>>;
    return rows.map(r => ({
      id: String(r.id),
      tool: String(r.tool),
      project: String(r.project),
      title: String(r.title),
      updatedAt: String(r.updated_at),
      messageCount: Number(r.msg_count),
    }));
  }

  getSession(id: string): (Omit<ParsedSession, "sourcePath"> & { sourcePath: string }) | null {
    const s = this.db.prepare("SELECT * FROM sessions WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!s) return null;
    const msgs = this.db.prepare("SELECT role, content, timestamp FROM messages WHERE session_id = ? ORDER BY seq").all(id) as Array<Record<string, unknown>>;
    return {
      id: String(s.id),
      tool: String(s.tool),
      project: String(s.project),
      title: String(s.title),
      sourcePath: String(s.source_path),
      updatedAt: String(s.updated_at),
      filesTouched: JSON.parse(String(s.files_json)) as string[],
      messages: msgs.map(m => ({
        role: normalizeRole(m.role),
        content: String(m.content),
        timestamp: m.timestamp ? String(m.timestamp) : undefined,
      })),
    };
  }

  exportHandoff(id: string): string {
    const s = this.getSession(id);
    if (!s) throw new Error(`Session not found: ${id}`);
    const files = s.filesTouched.length ? s.filesTouched.map(f => `- \`${f}\``).join("\n") : "- *(none detected)*";
    const keyTurns = s.messages.slice(-6).map(m => `### ${m.role.toUpperCase()}\n${m.content.slice(0, 600)}`).join("\n\n");
    return `# Session Handoff: ${s.title}\n\n- **Tool:** ${s.tool}\n- **Project:** ${s.project}\n- **Session ID:** \`${s.id}\`\n- **Updated:** ${s.updatedAt}\n\n## Files Referenced\n${files}\n\n## Recent Context (Secrets Redacted)\n\n${keyTurns}\n`;
  }
}
