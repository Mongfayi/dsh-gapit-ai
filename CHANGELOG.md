# Changelog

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
