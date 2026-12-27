import { homedir } from "node:os";
import { join } from "node:path";
import { statSync } from "node:fs";
import { SessionStore } from "./index.ts";
import { startWebUi } from "./server.ts";

const BOOLEAN_FLAGS = new Set(["json", "help", "h"]);

function parseArgs(args: string[]) {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("--")) { positional.push(a); continue; }
    const eq = a.indexOf("=");
    if (eq > 2) flags.set(a.slice(2, eq), a.slice(eq + 1));
    else if (!BOOLEAN_FLAGS.has(a.slice(2)) && args[i + 1] && !args[i + 1]!.startsWith("--")) flags.set(a.slice(2), args[++i]!);
    else flags.set(a.slice(2), true);
  }
  return { positional, flags };
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  const { positional, flags } = parseArgs(args);
  const cmd = positional[0];
  if (!cmd || cmd === "help" || flags.has("help") || flags.has("h")) {
    process.stdout.write(
      "Usage:\n" +
      "  sessionindex ingest <path...> [--tool claude|codex|cursor] [--db path]\n" +
      "  sessionindex search <query> [--tool name] [--json] [--db path]\n" +
      "  sessionindex list [--json] [--db path]\n" +
      "  sessionindex handoff <session-id> [--db path]\n" +
      "  sessionindex ui [--port 4318] [--db path]\n"
    );
    return;
  }
  const dbPath = typeof flags.get("db") === "string"
    ? (flags.get("db") as string)
    : join(homedir(), ".sessionindex", "sessions.sqlite");
  const store = new SessionStore(dbPath);
  try {
    if (cmd === "ingest") {
      const targets = positional.slice(1);
      if (!targets.length) throw new Error("Specify at least one file or directory to ingest.");
      const tool = typeof flags.get("tool") === "string" ? (flags.get("tool") as string) : undefined;
      let count = 0;
      for (const t of targets) {
        const st = statSync(t);
        if (st.isDirectory()) count += store.ingestDir(t, tool);
        else { store.ingestFile(t, tool); count++; }
      }
      process.stdout.write(`Indexed ${count} session file(s) into ${dbPath}\n`);
      return;
    }
    if (cmd === "search") {
      const query = positional.slice(1).join(" ");
      const tool = typeof flags.get("tool") === "string" ? (flags.get("tool") as string) : undefined;
      const hits = store.search(query, { tool });
      if (flags.has("json")) process.stdout.write(`${JSON.stringify(hits, null, 2)}\n`);
      else for (const h of hits) process.stdout.write(`[${h.tool}] ${h.title} (${h.sessionId})\n  ${h.snippet}\n`);
      return;
    }
    if (cmd === "list") {
      const rows = store.listSessions();
      if (flags.has("json")) process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
      else for (const r of rows) process.stdout.write(`${r.id}  [${r.tool}]  ${r.title} (${r.messageCount} msgs)\n`);
      return;
    }
    if (cmd === "handoff") {
      const id = positional[1];
      if (!id) throw new Error("Specify a session ID.");
      process.stdout.write(store.exportHandoff(id));
      return;
    }
    if (cmd === "ui") {
      const port = typeof flags.get("port") === "string" ? Number(flags.get("port")) : 4318;
      const { url } = await startWebUi(store, { host: "127.0.0.1", port });
      process.stdout.write(`SessionIndex UI live at ${url} (Ctrl+C to stop)\n`);
      await new Promise(() => {});
    }
    throw new Error(`Unknown command: ${cmd}`);
  } finally {
    if (cmd !== "ui") store.close();
  }
}
