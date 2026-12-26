<p align="center">
  <img src="https://raw.githubusercontent.com/LexKurion/.github/main/assets/icons/sessionindex.svg" width="76" height="76" alt="SessionIndex icon" />
</p>

<h1 align="center">SessionIndex</h1>

<p align="center">Local-first AI coding session search & memory engine with SQLite FTS5, automatic secret redaction, Markdown handoffs, and a localhost web UI.</p>

<p align="center">
  <a href="https://github.com/LexKurion/sessionindex/actions/workflows/ci.yml"><img src="https://github.com/LexKurion/sessionindex/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://www.npmjs.com/package/@lexkurion/sessionindex"><img src="https://img.shields.io/npm/v/@lexkurion/sessionindex?style=flat-square&color=0ea5e9" alt="npm" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-10b981?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Node-%3E%3D22.18-1d4ed8?style=flat-square&logo=node.js&logoColor=white" alt="Node >=22.18" />
  <img src="https://img.shields.io/badge/Dependencies-0%20runtime-0f172a?style=flat-square" alt="Zero Dependencies" />
  <a href="https://github.com/sponsors/lexkurion"><img src="https://img.shields.io/badge/Sponsor-LexKurion-ea4aaa?style=flat-square&logo=githubsponsors&logoColor=white" alt="Sponsor LexKurion" /></a>
</p>

---


### Run instantly with `npx`

```bash
npx -y @lexkurion/sessionindex ui --port 4318
```

## Why It Exists

Every AI coding session vanishes into scattered transcripts. **SessionIndex** indexes your local JSONL, JSON, and Markdown transcripts into **SQLite FTS5** (built into Node.js — zero native addons!) with **automatic secret redaction before anything hits disk**, plus a sleek `127.0.0.1` search UI.

## Quickstart

Requires **Node.js >=22.18.0**.

```bash
npm install
npm run build

# Ingest a folder of AI coding transcripts (secrets redacted automatically)
node dist/bin/sessionindex.js ingest ~/.claude/projects --tool claude

# Instant full-text search in your terminal
node dist/bin/sessionindex.js search "migration lock"

# Export a clean Markdown handoff for your next AI session
node dist/bin/sessionindex.js handoff <session-id>

# Launch the local-only web UI (binds strictly to 127.0.0.1)
node dist/bin/sessionindex.js ui --port 4318
```

---

## Part of the LexKurion Open-Source Suite

Built by **[LexKurion Technology](https://lexkurion.com)** — zero-dependency, MIT-licensed production infrastructure.

- Browse all 18 tools: **[github.com/LexKurion](https://github.com/LexKurion)** · **[lexkurion.com/open-source.html](https://lexkurion.com/open-source.html)**
- Live zero-server workbench: **[lexkurion.com/lab.html](https://lexkurion.com/lab.html)**
- Back ongoing maintenance: **[GitHub Sponsors](https://github.com/sponsors/lexkurion)**
