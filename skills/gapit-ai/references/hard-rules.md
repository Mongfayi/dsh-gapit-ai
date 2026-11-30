# 硬规则：运行环境、结果解读与代码防错

> 适用版本：GAPIT AI v1.0-beta.1.5（v1.2 起新增、v1.4 补齐、v1.5 追加“用户反馈驱动”10 条）。
> `SKILL.md` 里的「三条铁律」是入口级摘要；本文件是完整口径，冲突时以本文件为准。
> 文中 `${SKILL_DIR}` 指本技能根目录，即加载时 skill_resources 给出的 Base directory（随安装位置变化，不要写死 `~/.dsh/skills/gapit-ai`）。

## 一、运行环境与结果解读硬规则（v1.2，16 条）

### 1. 环境预检（每次运行 GAPIT 前）
先确认资源与依赖就绪，避免 `source(gapit_functions.txt)` 因缺包 `stop()` 中断：

- R 是否可用：`R.v` / `Rscript --version`。
- 依赖是否齐全：`multtest`、`snpStats`（Bioconductor）以及 `EMMREML`、`data.table`、`BGLR`、`rrBLUP` 等按需包。
- 函数库是否存在：`${SKILL_DIR}/resources/code/gapit_functions.txt`。

依赖走 Bioconductor 时，先检查镜像连通性；安装失败就提示用户自行 `install.packages()` / `BiocManager::install()` 后再跑，不要盲目重试 `source()`。预检不通过先给安装/修复指引，不要把「依赖缺失导致 stop()」直接抛回给用户。

### 2. 结果解读告警（主动提示，而非静默）
- **无 pseudo-QTN**：FarmCPU / BLINK 日志出现 `Top snps have little effect, set seqQTN to NULL!` 时，主动说明「这不是正常出结果，而是未选出 pseudo-QTN、结果为空」，该结果不可用于下游判断，并给出处置建议（换模型 / 检查 LD / 增大样本）。
- **λ 膨胀**：`λGC` 明显偏离 1（如 > 1.5）时，提示存在群体结构残留或模型失配，显著位点可能含大量假阳性，建议交叉验证。
- **小样本 h² 低估**：GS 场景 n < 300 时，REML 估计的 h² 可能低于真值，提示同时报告「实现 h²」与「估计 h²」，不要把低估误判为方法失败。

### 3. 汇总数值必须落表
回答里的任何统计数值（FDR、Power、λGC、准确率、h² 等）都必须由脚本从结果文件直接算出并写入表格；禁止在文字摘要里出现未计算、未落表的估算值。每个数值应能反查来源文件与列名。

### 4. 自检脚本（验证优先的落地）
交付分析脚本时，在脚本末尾或回答末尾附一段自检：运行前打印样本数、SNP 数、表型缺失率；运行后检查关键输出文件是否存在、行数是否合理。有条件时实际跑一遍并读回结果核对，不把「只生成代码」当作「已完成验证」。

### 5. 证据等级标注
涉及「版本差异、性能、等价性、函数是否存在」等结论时，标注证据等级：官方手册 / 源码 / 本机实测 / 推断，不要把推测当事实。

### 6. 参数口径契约
一次分析任务内，关键参数（`PCA.total`、MAF/缺失率阈值、Bonferroni 口径、LD 窗口、过滤规则、标记类型）必须一次定死、全程一致，结果之间才可比较；禁止反复改动导致两套结果不可比。

### 7. 单一数据源
同一分析产出多张图/表/报告时，先产出唯一一份「过滤后」的中间数据，所有图、表、报告只读这一份，避免「表用一个数、图用另一个数」。

### 8. 多性状独立输出目录
多性状/多次运行时，默认按性状名建立独立输出子目录，结束后汇总结果索引；禁止同名输出文件相互覆盖（`file.output=FALSE` 仍需管理手动写出的文件）。

### 9. 双阈值口径
显著位点同时报告 Bonferroni 与 FDR 两套阈值下的数量，便于判断结论稳健性，不默认只给单一口径。

### 10. 模型名容错映射
对用户常见的模型名简写/别名做容错映射：`CML`→`CMLM`、`GBLUP`→`gBLUP`、`FARMCPU`→`FarmCPU` 等；遇到不在支持列表里的名字先按映射纠正并说明，而不是直接报错。

### 11. 交叉验证与「CV」命名澄清
- GAPIT 中**没有** `GAPIT.CV` 这个函数；旧教程里的 `GAPIT.CV(...)` 是命名混淆（把 cross-validation 误当成函数）。
- 「CV」在 GAPIT 函数命名里指 **Covariates（协变量）**：算主成分用 `GAPIT.PCA`；把已有协变量并入主成分用 `GAPIT.CVMergePC(CV, PC)`。
- 交叉验证没有内置接口，统一「手动分折 + 循环 `GAPIT()` + 提取 `Pred`」。

### 12. GS 指标呈现规范
交叉验证主指标固定为「重复间池化 r 的均值 ± SD」或「全预测池化 r」；单折 r 只作诊断，不进入结论段，避免「某折低 = 模型不稳」的误读。

### 13. h² 估计口径
GS 中估计遗传力统一用「原始多环境均值 + 混合模型」；禁止用 BLUP 值估计 h²（BLUP 收缩会高估）。

### 14. 性能提示
批量/重复试验时提示：`file.output=FALSE`、预构建并复用 `KI`、每组独立输出目录，并给出耗时量级参考。

### 15. 行号定位改函数名 + 片段
涉及修改源码定位时，优先用「函数名 + 代码片段」定位，而不是只给行号（行号随版本变化易失效）。函数签名速查见 `references/function-summary.md`。

### 16. 多倍体适用性限制
多倍体物种（>2 倍体）不建议使用基于混合模型的方法（MLM/CMLM/MLMM/SUPER/FarmCPU/BLINK 等），因为 GAPIT 的亲缘矩阵与加性效应假设基于二倍体 0/1/2 编码；遇到多倍体数据主动提示该限制，并建议改用多倍体专用工具（如 GWASpoly）。

## 二、代码生成防错硬规则（v1.4，6 条）

### 1. HapMap 转数值：只用主命令，不用子函数
把 HapMap 基因型转成数值型 GD / GM 时，直接调用主命令：

```r
GAPIT(G = myG, output.numerical = TRUE)
```

GAPIT 会自动转成 0/1/2，并输出 `GAPIT.Genotype.Numerical.txt`（数值 GD）与 `GAPIT.Genotype.map.txt`（GM）。**禁止**用 `GAPIT.HapMap()`、`GAPIT.Genotype()`、`GAPIT.Numericalization()`、`GAPIT.HMP2Num()` 等子函数完成转换（内部实现，返回对象易用错）。模板 `resources/code/templates/GAPIT_AI_GWAS_template.R` 的「HapMap → 数值型」参考块是标准写法。

### 2. 函数存在性校验（禁止编造函数）
只能调用 `resources/code/gapit_functions.txt` 里真实存在的函数；写代码前先 grep 函数名，确认存在与拼写：

```bash
grep -n '^`GAPIT\.[A-Za-z.]*` *<-' "${SKILL_DIR}/resources/code/gapit_functions.txt"
```

严禁凭记忆编造函数名（如 `GAPIT.Genotype.Numerical()`、`GAPIT.HapMap2Numerical()` 均不存在）。

### 3. 完成前自检（不通过不得报告完成）
报告「完成/成功」前，必须实际检查输出：文件是否存在、行数/列数是否合理、表头是否正确、缺失值是否已处理。任一不通过都不得报告完成，先修复再验证。

### 4. R 变量命名规则
R 变量名只允许字母、数字、下划线 `_`、点 `.`；禁止连字符 `-`（`tax-names` 非法，应写 `tax_names` 或 `tax.names`）。同一处代码修多次仍失败，改为整文件重写，不要反复局部替换。

### 5. 报错先回模板核对参数
每次调用 `GAPIT()` 前，对照模式代码核对参数名：`G=` 只用于 HapMap 格式，`GD=` / `GM=` 用于数值型基因型。数值型误传给 `G=` 会报 `Genotype data and map files should be in pair`。遇到报错先回模板核对参数，不要先改无关部分。

### 6. 反馈真实性（若用户要求整理反馈）
如用户要求把问题/体验整理成反馈报告，如实区分「真正起作用的修复」与「尝试过但无效的改动」，不得把无效改动写成修复关键，也不得漏记问题。本 DSH 版不强制写 `feedback_data/` 目录；按用户指定位置输出，结构用「基本信息 → 用户需求 → 使用体验 → 问题与建议 → 功能代码修改 → 处理状态」。

## 三、用户反馈驱动的改进（v1.5，10 条）

来源：2026-11 南京农大 GWAS 培训反馈批次。

### 1. 超大数据集（> 约 500 万 SNP）
- 内存估算：`个体数 × SNP 数 × 8 字节`，再乘约 2.5 倍冗余系数；先按此决定并发进程数。
- 先降维再分析：PLINK `--indep-pairwise <窗口> <步长> <r²阈值>` 做 LD pruning；VCF 转数值优先 PLINK 2.0 / bcftools 并行，不要用 `GAPIT.VCF2HapMap()` 处理千万级 SNP。
- Bonferroni 阈值按降维后的实际 SNP 数重算：`0.05 / 实际 SNP 数`；GAPIT 本身无并行代码，并行只能在外部脚本层做。

### 2. GS 预测字段语义
- `Prediction = BLUE.N + gBreedingValue`：绝对表型预测 = 固定效应估计 + 中心化育种值。
- `gBreedingValue` 均值约 0，直接当表型解读会误判“整个群体低于均值”；要绝对表型用 `Prediction`。
- 跨方法比较预测能力只比相关系数，不比 RMSE / 偏差。

### 3. QTN 索引与可复现性
- `GAPIT.Phenotype.Simulation` 返回的 `QTN.position` 是传入 `GM` 的行号；模拟表型与后续 GWAS 必须共用同一套 QC 后的 `GD` / `GM`，否则 QTN 标注整体错位且不会报错。
- 模拟表型必须 `set.seed()`；GAPIT 内部没有随机种子参数，外部设种子即可复现。

### 4. GAPIT 返回结构
- `myGAPIT$GWAS` 单模型时为 data.frame，多模型时为 list；列名大小写不统一（`P.value` / `PValue` / `P`），下游解析用 `tolower()` 容错。
- `buspred` 预测结果中 `RefInf`：1 = 参考群体（有表型），2 = 预测群体（无表型、被推断）。

### 5. GS 结果报告口径
- 只报告估计基因组 h² 与相关系数；不对预测值 SD 做严格校验，也不强行统一不同性状的指标。

### 6. lmpred 与 MAS 语义
- `lmpred=FALSE` → GAGBLUP（显著位点进随机项 kinship）；`lmpred=TRUE` → MAS（显著位点进固定线性模型）。
- BLINK 未选出显著位点（日志 `Top snps have little effect, set seqQTN to NULL`，是告警不是报错）时，GAGBLUP / MAS 退化为普通预测，不报错；交付时说明。

### 7. 输出与工程规范
- 建议生成 manifest（性状 / 模型 / 方法 / 文件 / 行数 / 时间戳），避免多次运行读到旧文件。
- 长任务详细日志写文件（`sink()` / `capture.output`），控制台只打印阶段进度；Windows 批量运行统一 `2>&1`。
- 长任务内置 checkpoint 与 ETA，结束时给出「完成 / 缺失」清单；子进程异常返回非零退出码。

### 8. 结果解读补充
- λ 膨胀但 FDP=0：FarmCPU / BLINK 在 QTN 效应足够大时，即使背景多基因效应未被充分吸收（λ 高），Bonferroni 阈值下也可能全是真 QTN；这不等于无假阳性风险，换 FDR 阈值会暴露。
- 子集 vs 全基因组：子集 SNP 密度下降 → LD 窗口覆盖不全 → pseudo-QTN 迭代不稳定，λ 可能上升。
- BLINK / FarmCPU 的 `λGC` 返回 `NA` 时主动说明“λ 不可用”，不要静默。

### 9. 依赖与环境
- `bigmemory` 是 BLINK / FarmCPU 必需包（大矩阵），环境预检必须包含。
- `lme4` / `Matrix` ABI 冲突：`install.packages(c("Matrix","lme4"), type = "binary")`。
- Bioconductor 镜像需与 Bioc 版本匹配（如 R 4.4 ↔ 3.20），失败时回退官方源。
- 只需少数 GAPIT 函数（例如仅表型模拟）时，可 `parse()` 后只 `eval()` 所需函数定义，避免触发顶层装包与尾部代码；可用 `gapit_load()` 这类安全入口封装。

### 10. CV 的 GS 标准做法
- 做 buspred 时不要用 NA 屏蔽表型；标准做法是「验证个体从 `Y` 中移除、保留在 `GD`」，由 `RefInf=2` 推断，5 种 GS 方法均可输出。
- `GAPIT.IC` 检测到表型 `NA` 时会打印同样的提示；CV 汇总保留 method / mean_r / sd_r / n_folds，缺失折给出告警。
