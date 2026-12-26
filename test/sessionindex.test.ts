import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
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
