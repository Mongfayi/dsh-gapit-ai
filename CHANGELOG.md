# Changelog

## 2.0.1 — 2026-12-01

- Uninstall leaves no residue: the downloaded skill package now lives in a
  per-process directory under the OS temporary directory, which is deleted
  when the plugin unloads (uninstall, disable, hot reload), again on process
  exit, and swept at startup for caches left by crashed processes.
- The legacy 2.0.0 cache under `$DSH_HOME/plugin-data/gapit-ai` is removed at
  activation. Setting `GAPIT_AI_CACHE_DIR` still opts into a persistent,
  user-managed cache.
- README documents the ephemeral cache and the new uninstall semantics.

## 2.0.0 — 2026-12-01

- Breaking: the bundle no longer ships a copy of the skill. `index.js` now
  downloads the upstream `marketplace/gapit-ai` package from
  `jiabowang/GAPIT-AI` on first activation and serves it from the DSH data
  directory.
- Automatic updates: a background check polls the upstream branch (default
  every 6 hours), installs new commits atomically, keeps the previous commit
  for in-flight loads, and invalidates the skill catalog so the next load uses
  the new content.
- New configuration: `GAPIT_AI_REPO`, `GAPIT_AI_BRANCH`,
  `GAPIT_AI_CACHE_DIR`, `GAPIT_AI_AUTO_UPDATE`, `GAPIT_AI_CHECK_HOURS`,
  `GAPIT_AI_TIMEOUT_MS`, and optional `GAPIT_AI_GITHUB_TOKEN`.
- Network requests go through the system `curl` so the operating system trust
  store is honored (the bundled Node CA store rejected the local TLS chain).
- Removed the curated `skills/` payload, `references/`, and DSH-specific
  reference rewrites; the served content is upstream verbatim.

## 1.0.2 — 2026-11-30

- Sync the skill with GAPIT AI v1.0-beta.1.5 (2026-11-30):
  - bundled GAPIT library updated (`GAPIT.IC` gains an explicit NA-phenotype
    check; FarmCPU FDR / QTN thresholds are now fixed at 0.01);
  - GWAS and GS templates add `bigmemory`, `lme4`, and `Matrix` to the
    environment pre-check;
  - new `GAPIT_AI_GWAS_multi_template.R` for multi-model GWAS comparison;
  - new v1.5 "user-feedback-driven" hard rules in `references/hard-rules.md`
    and the SKILL.md quick-rules section.

## 1.0.1 — 2026-11-25

- README rewritten in Chinese, with the official DeepSeek Harness install flow
  (插件 → 添加插件 → GitHub 仓库地址).
- Ship `NOTICE`, `LICENSE`, and `CHANGELOG.md` inside installed copies so the
  GPL-3.0 distribution keeps its notices.

## 1.0.0 — 2026-11-25

- First public release: the GAPIT AI skill packaged as a DSH plugin bundle
  (`@local/dsh-gapit-ai`).
- Skill content synced from GAPIT AI v1.0-beta.1.4 (2026-10-29), including the
  v1.2/v1.4 hard rules and function summary.
- Bundled GAPIT 4.1 function library (21,143 lines), GWAS and GS R templates,
  and the 304-entry public question bank.
- Licensed under GPL-3.0; see `LICENSE` and `NOTICE`.
