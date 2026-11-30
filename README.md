# 面向 DeepSeek Harness 的 GAPIT AI 技能
我一天用完了trae的赠送积分，遂转向dsh

本仓库把 **GAPIT AI** 技能接进 DeepSeek Harness（DSH）：一个面向 R 的 GAPIT 4.1 专家，覆盖 GWAS 与基因组选择（GS）的模型选择、参数语义、报错排查、结果解读，并能生成可直接运行的 R 分析流程。

与早期版本不同，插件本体**不再包含技能的副本**。它只负责在安装后从上游仓库拉取技能、在本地缓存、并定期检查上游更新——技能内容始终以上游为准。缓存放在操作系统临时目录，插件卸载（或进程退出）即删除，不写 `$DSH_HOME`。

## 工作方式

1. 插件激活约 1.5 秒后，向 GitHub 查询 `jiabowang/GAPIT-AI` 分支头提交。
2. 首次运行把上游 `marketplace/gapit-ai/` 自包含技能包（`SKILL.md`、GAPIT 函数库、三个 R 模板、问题库，共 6 个文件、约 800 KB）下载到本次进程专属的临时目录：
   `$TMPDIR/dsh-gapit-ai-<pid>-<random>/commits/<commit>/`
3. 技能 provider 以该目录为 **Base directory** 提供 `gapit-ai` 技能，因此上游 `SKILL.md` 中的 `resources/...` 相对路径可以直接解析。
4. 之后每 6 小时（可配置）比较一次上游提交：有新提交就下载到临时目录、整目录原子切换，保留上一个提交供正在进行的加载使用，并让技能目录刷新。
5. GitHub API 不可用（限流、断网）时，改为比较分支头 `SKILL.md` 的 SHA-256；已有缓存时离线也能继续使用。
6. 插件卸载/禁用/热重载时同步删除缓存目录；进程退出时再兜底删一次；若上次进程异常退出，下次启动会清扫已死进程留下的 `dsh-gapit-ai-<pid>-*` 目录。

网络请求走系统 `curl`（尊重操作系统证书库），仅在 `curl` 不可用时退回 Node 的 `fetch`。

## 在 DeepSeek Harness 中安装

打开 DSH 的 **插件** 页面，点右上角 **添加插件**，把仓库地址粘贴进去：

```
https://github.com/Mongfayi/dsh-gapit-ai
```

再点 **安装**。DSH 会把仓库作为 git 依赖安装到当前 profile，完成后插件列表中出现 **GAPIT AI**，技能目录中新增 `gapit-ai`。

- 首次使用技能需要联网；下载完成后进入本次进程的临时缓存，断网也能加载。
- 从 1.x 升级：卸载后在插件页重新添加一次（bundle 内容与元数据都变了）。
- 从 2.0.0 升级：直接重新安装 2.0.1；它启动时会自动删除 2.0.0 留在 `$DSH_HOME/plugin-data/gapit-ai` 的缓存。
- 如果此前把该技能以普通文件夹形式装在 `~/.dsh/skills/gapit-ai`（或项目内 `.dsh/skills/gapit-ai`），请先删除那份副本：更近的文件系统层会盖住插件提供的同名技能。

## 配置

在启动 DSH 的 shell 中设置环境变量（需要 DSH Host 进程可见）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `GAPIT_AI_REPO` | `jiabowang/GAPIT-AI` | 上游仓库；可指向镜像或自己的 fork |
| `GAPIT_AI_BRANCH` | `main` | 跟踪的分支 |
| `GAPIT_AI_CACHE_DIR` | 空（用 `$TMPDIR/dsh-gapit-ai-<pid>-<random>`，卸载即删） | 固定缓存目录；设置后改为持久缓存，由你自行清理 |
| `GAPIT_AI_AUTO_UPDATE` | `1` | 设为 `0` 关闭后台自动检查 |
| `GAPIT_AI_CHECK_HOURS` | `6` | 后台检查间隔（小时），支持小数 |
| `GAPIT_AI_TIMEOUT_MS` | `30000` | 单次 HTTP 超时 |
| `GAPIT_AI_GITHUB_TOKEN` | 空 | 可选；提高 API 限额，避免 60 次/小时限制 |

## 提供什么

- 技能目录中的一个 `gapit-ai` 技能（模型可调用，也可由用户主动调用，按需加载）。目录里显示的是上游英文 `description`。
- 技能内容 = 上游 `marketplace/gapit-ai` 的当前版本：`SKILL.md`、GAPIT 函数库（21,143 行）、GWAS / GS / 多模型对比三个 R 模板、304 条真实问题题库。
- 插件不注册工具、不执行任何代码；只有 Agent 加载技能后，才可能按技能指示运行 R。

## 环境要求

R 4.x 及 GAPIT 运行依赖：`ape`、`bigmemory`、`EMMREML`、`genetics`、`gplots`、`htmltools`、`magrittr`、`lme4`、`MASS`、`multtest`、`plotly`、`RcppArmadillo`、`scatterplot3d`、`snowfall`。可选包为 `BGLR`、`rrBLUP`、`data.table`。

## 目录结构

```
package.json          bundle 清单（dsh.bundle.patch）
cordis.patch.yml      插入 Host 行 `gapit-ai`
index.js              上游下载器 + skill provider（无技能内容）
locale/{en,zh}.json   插件管理中的标题与说明
icon.svg              Manhattan 峰图标

运行时临时缓存（不进仓库、不进 $DSH_HOME）：
$TMPDIR/dsh-gapit-ai-<pid>-<random>/
├── state.json        当前提交、技能哈希、最近检查时间
└── commits/<sha>/    上游 marketplace 技能包（最多保留两个提交）
```

## 使用技能

在任意会话中直接提出 GWAS / GS 需求（例如"对这些文件跑 BLINK GWAS"或"解释 GAGBLUP 的参数"）。Agent 会根据描述发现技能并调用 `skill` 工具，加载上游入口文件；加载器报告的 **Base directory** 就是缓存里的提交目录。

上游模板不会猜测路径。运行前把模板里的 `skill_dir` 设为该 Base directory，或导出 `GAPIT_SKILL_DIR`：

```bash
# Base directory 以 skill_resources 报告为准，形如：
export GAPIT_SKILL_DIR="$TMPDIR/dsh-gapit-ai-<pid>-<random>/commits/<sha>"
Rscript my_gwas.R
```

## 更新与卸载

- **技能内容**：自动跟随上游提交，无需重装插件。想立即检查，可重启 DSH，或在插件设置里把 `GAPIT_AI_CHECK_HOURS` 调小；也可以在插件页禁用再启用，重新加载时会强制全量下载。
- **插件代码**（`index.js`、manifest、图标等）：仍是 git 快照，仓库更新后需要在插件页重新安装一次。
- **卸载**：技能立即从目录消失，临时缓存目录同步删除，进程退出时再兜底删除；不写 `$DSH_HOME`、不写插件包目录，也不依赖 pnpm 的 uninstall 钩子（pnpm 不会为依赖执行 `preuninstall`）。若曾显式设置 `GAPIT_AI_CACHE_DIR`，那是你自己的目录，需要自行清理。

## 许可证

本插件代码以 **GNU General Public License v3.0**（`GPL-3.0-only`）发布，参见 [LICENSE](LICENSE)。

上游 GAPIT-AI 技能包（GPL-3.0，内置的 GAPIT 函数库为 GPL (>= 2)）不再随本仓库分发，而是在运行时从上游下载；本仓库不声称对其拥有版权。版权归属、运行时下载的内容与 GPL 合规说明见 [NOTICE](NOTICE)。再分发本插件或修改版时，必须保留 GPL-3.0 条款、版权声明，并说明你的修改。

## 引用

如果 GAPIT 对发表工作有帮助，上游项目请求引用：

Wang J., Zhang Z. **GAPIT Version 4: Integration of GWAS into Genomic Prediction.** *Molecular Biology and Evolution*, 2026, msag107. <https://doi.org/10.1093/molbev/msag107>
