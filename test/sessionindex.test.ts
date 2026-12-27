import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { get } from "node:http";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionStore, redactSecrets } from "../src/index.ts";
import { startWebUi } from "../src/server.ts";

test("redacts API keys, tokens, private keys, and emails before indexing", () => {
  const secret = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";
  const cleaned = redactSecrets(`key=${secret} mail=dev@example.com ghp_1234567890abcdefghij`);
  assert.equal(cleaned.includes(secret), false);
  assert.equal(cleaned.includes("dev@example.com"), false);
  assert.equal(cleaned.includes("ghp_1234567890abcdefghij"), false);
});

test("ingests JSONL transcripts, blocks secret leakage, and supports FTS5 search", () => {
  const dir = mkdtempSync(join(tmpdir(), "sessionindex-"));
  const transcript = join(dir, "claude-session.jsonl");
  const secret = "sk-live-secretvalue1234567890abcd";
  writeFileSync(transcript, [
    JSON.stringify({ role: "user", content: `Fix Postgres index lock in ops/migrations/004.sql using token ${secret}` }),
    JSON.stringify({ role: "assistant", content: "Switch CREATE INDEX to CREATE INDEX CONCURRENTLY to avoid table write locks." }),
  ].join("\n"));

  const store = new SessionStore(":memory:");
  try {
    const s = store.ingestFile(transcript, "claude");
    assert.equal(s.messages.length, 2);
    assert.ok(s.filesTouched.includes("ops/migrations/004.sql"));
    assert.equal(store.search(secret).length, 0);

    const hits = store.search("CONCURRENTLY");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.tool, "claude");

    const handoff = store.exportHandoff(s.id);
    assert.ok(handoff.includes("# Session Handoff:"));
    assert.equal(handoff.includes(secret), false);
  } finally {
    store.close();
  }
});

test("ingests Markdown notes and lists sessions", () => {
  const dir = mkdtempSync(join(tmpdir(), "sessionindex-md-"));
  const note = join(dir, "notes.md");
  writeFileSync(note, "# Auth Migration Plan\nWe switched from cookies to short-lived tokens.");
  const store = new SessionStore(":memory:");
  try {
    store.ingestDir(dir, "codex");
    const list = store.listSessions();
    assert.equal(list.length, 1);
    assert.equal(list[0]!.title, "Auth Migration Plan");
  } finally {
    store.close();
  }
});

test("serves localhost-only web UI and JSON search API", async () => {
  const store = new SessionStore(":memory:");
  store.upsertSession({
    id: "abc123",
    tool: "cursor",
    project: "demo",
    title: "Cloudflare Worker Cache Fix",
    sourcePath: "demo.jsonl",
    updatedAt: "2026-12-26T00:00:00Z",
    filesTouched: ["src/worker.ts"],
    messages: [{ role: "assistant", content: "Added Cache-Control stale-while-revalidate header." }],
  });
  const { server, url } = await startWebUi(store, { port: 0, host: "127.0.0.1" });
  try {
    const html = await (await fetch(url)).text();
    assert.ok(html.includes("SessionIndex"));
    const hits = await (await fetch(`${url}/api/search?q=stale`)).json() as Array<{ sessionId: string }>;
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.sessionId, "abc123");
    const md = await (await fetch(`${url}/api/handoff/abc123`)).text();
    assert.ok(md.includes("Cloudflare Worker Cache Fix"));
  } finally {
    await new Promise<void>(r => server.close(() => r()));
    store.close();
  }
});

const A = "A".repeat(40);

test("--json before the query still searches", () => {
  const dir = mkdtempSync(join(tmpdir(), "sessionindex-"));
  writeFileSync(join(dir, "m.jsonl"), JSON.stringify({ role: "user", content: "migration lock" }));
  const bin = new URL("../bin/sessionindex.ts", import.meta.url).pathname;
  const run = (args: string[]) => spawnSync(process.execPath, [bin, ...args, "--db", join(dir, "db.sqlite")], { encoding: "utf8" });
  run(["ingest", join(dir, "m.jsonl")]);
  assert.equal(JSON.parse(run(["search", "--json", "migration"]).stdout).length, 1);
});

test("redacts common credential forms", () => {
  const cases: Array<[string, string]> = [
    [`github_pat_${A}`, "github_pat_"],
    ["DATABASE_URL=postgres://admin:FakePass123@db:5432/x", "FakePass123"],
    ["PASSWORD=FakeHunter2xx", "FakeHunter2xx"],
    ["export AWS_SECRET_ACCESS_KEY=wJalrFAKEFAKEFAKEFAKE", "wJalrFAKE"],
    ['{"password":"correct horse battery"}', "horse"],
    [`ASIA${"B".repeat(16)}`, "ASIA"],
    [`eyJ${A}.${A}.${A}`, A],
    ["-----BEGIN PRIVATE KEY-----\nMIIFAKEBODY000000000", "MIIFAKEBODY"],
  ];
  for (const [input, secret] of cases) assert.equal(redactSecrets(input).includes(secret), false, input);
});

test("ordinary text, code, and placeholders are left alone", () => {
  for (const text of [
    "token count = 1200",
    "API_KEY=${API_KEY}",
    'PASSWORD="$DB_PASSWORD"',
    "const token = getToken(request);",
    "const API_KEY=process.env.API_KEY",
    "password: string;",
    '"max_tokens": 100000',
    "Look for the -----BEGIN PRIVATE KEY----- header in the logs.",
    "see https://example.com:8080/path for details",
  ]) assert.equal(redactSecrets(text), text);
});

test("redaction stays fast on large input", () => {
  for (const text of ["\n".repeat(200_000), "a.".repeat(100_000)]) {
    const start = performance.now();
    redactSecrets(text);
    assert.ok(performance.now() - start < 1500);
  }
});

test("web UI rejects foreign Host headers and survives bad requests", async () => {
  const store = new SessionStore(":memory:");
  const { server, url } = await startWebUi(store, { port: 0 });
  const status = (path: string, host?: string) => new Promise<number>((resolve, reject) => {
    get(url + path, host ? { headers: { host } } : {}, res => { res.resume(); resolve(res.statusCode!); }).on("error", reject);
  });
  try {
    assert.equal(await status("/api/sessions", "evil.example:4318"), 403);
    assert.equal(await status("/api/sessions", "localhost:4318"), 200);
    assert.equal(await status("/api/sessions/%"), 400);
    assert.equal(await status("/api/handoff/%"), 400);
    assert.equal(await status("/api/handoff/missing"), 404);
    assert.equal(await status("/api/sessions"), 200);
  } finally {
    server.close();
    store.close();
  }
});

test("one bad file does not stop a directory ingest", () => {
  const dir = mkdtempSync(join(tmpdir(), "sessionindex-"));
  writeFileSync(join(dir, "a.jsonl"), JSON.stringify({ role: "user", content: "first" }));
  writeFileSync(join(dir, "b.json"), "{ not json");
  writeFileSync(join(dir, "c.jsonl"), JSON.stringify({ role: "user", content: "later" }));
  symlinkSync(join(dir, "gone"), join(dir, "d.txt"));
  symlinkSync(dir, join(dir, "loop1"));
  symlinkSync(dir, join(dir, "loop2"));
  const store = new SessionStore(":memory:");
  assert.equal(store.ingestDir(dir), 2);
  store.close();
});
