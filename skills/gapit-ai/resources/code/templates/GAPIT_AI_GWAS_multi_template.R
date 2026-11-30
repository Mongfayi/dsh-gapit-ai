# =============================================================================
# GAPIT AI  GWAS multi-model comparison mode code (canonical template)
# Adapted for DeepSeek Harness from GAPIT-AI v1.0-beta.1.5 (GPL-3.0); modified 2026-11-30.
# -----------------------------------------------------------------------------
# Purpose:
#   Run MULTIPLE GWAS models on the SAME data and produce a side-by-side
#   comparison. GAPIT natively supports a model VECTOR: pass model=c(...) and
#   GAPIT loops over the models itself, writing one result file per model.
#
#   This template:
#     1. source() the bundled gapit_functions.txt (never library(GAPIT)).
#     2. Unified QC (MAF + missing rate) BEFORE GAPIT.
#     3. Optionally simulate a phenotype (keeps y for GWAS and effect for eval).
#     4. Call GAPIT ONCE with model=model_store, file.output=TRUE, so GAPIT
#        writes GWAS_Results.<model>.<trait>(NYC).csv for every model.
#     5. Read those per-model files back and collect metrics:
#        minP, N_sig (Bonferroni), lambda_GC, Power, FDP (when QTNs are known).
#     6. Write a summary CSV and a unified-y side-by-side Manhattan grid.
#
# Comment language rule (GAPIT AI convention):
#   This baseline template uses English comments. When the skill generates code
#   for a user, the comment language MUST follow the user's language.
# =============================================================================

rm(list = ls())

## =============================================================================
## 1. CONFIG (user-editable)
## =============================================================================

# --- Path to the GAPIT AI skill (DSH plugin bundle) ----------------------------
# This skill ships inside the DSH plugin @local/dsh-gapit-ai. Set `skill_dir` to
# the absolute Base directory reported by the skill loader (the plugin's
# skills/gapit-ai directory), or export GAPIT_SKILL_DIR before running. No
# hard-coded ~/.dsh/skills fallback is used: a stale copy there would hide a
# library/version mismatch.
skill_dir <- Sys.getenv("GAPIT_SKILL_DIR", unset = "")
if (!nzchar(skill_dir)) {
  stop("Set GAPIT_SKILL_DIR to the skill Base directory from skill_resources, or assign skill_dir directly, then rerun.")
}

# --- Input files --------------------------------------------------------------
geno_file <- "genotype_numeric.txt"      # numeric GD (individuals x markers)
map_file  <- "SNP_information.txt"       # GM (SNP, Chromosome, Position)
pheno_file <- NULL                       # NULL = simulate a phenotype

# --- Unified QC thresholds ----------------------------------------------------
qc_maf_min     <- 0.05
qc_missing_max <- 0.20

# --- Phenotype simulation (used when pheno_file is NULL) ----------------------
sim_h2    <- 0.7
sim_NQTN  <- 10
sim_seed  <- 20261126

# --- GWAS models to compare (GAPIT loops over this vector itself) -------------
model_store <- c("GLM", "MLM", "CMLM", "MLMM", "SUPER", "FarmCPU", "BLINK")

# --- GWAS parameters ----------------------------------------------------------
pca_total <- 3
snp_maf   <- 0.05
cutoff    <- 0.05                        # Bonferroni alpha (for N_sig and FDP)

# --- Output -------------------------------------------------------------------
out_dir <- "GAPIT_GWAS_multi_output"
dir.create(out_dir, recursive = TRUE, showWarnings = FALSE)

## =============================================================================
## 2. Environment pre-check & source the bundled GAPIT functions
## =============================================================================
cat("---- Environment pre-check ----\n")
cat("R version:", R.version.string, "\n")
for (pkg in c("multtest", "snpStats")) {
  cat("  package", pkg, ":",
      if (requireNamespace(pkg, quietly = TRUE)) "OK" else "MISSING (Bioconductor)",
      "\n")
}
for (pkg in c("EMMREML", "data.table", "bigmemory", "lme4", "Matrix")) {
  cat("  package", pkg, ":",
      if (requireNamespace(pkg, quietly = TRUE)) "OK" else "MISSING (optional)",
      "\n")
}
cat("-------------------------------\n\n")

gapit_fn <- file.path(skill_dir, "resources", "code", "gapit_functions.txt")
if (!file.exists(gapit_fn)) stop("gapit_functions.txt not found: ", gapit_fn)
source(gapit_fn)
if (!exists("GAPIT", mode = "function")) stop("GAPIT() not available after source().")

## =============================================================================
## 3. Load input & unified QC
## =============================================================================
if (!file.exists(geno_file)) stop("Genotype file not found: ", geno_file)
if (!file.exists(map_file))  stop("Map file not found: ", map_file)

myGD <- read.table(geno_file, header = TRUE, check.names = FALSE,
                   stringsAsFactors = FALSE)
myGM <- read.table(map_file,  header = TRUE, check.names = FALSE,
                   stringsAsFactors = FALSE)
if (!"Taxa" %in% colnames(myGD)) colnames(myGD)[1] <- "Taxa"

gm_cols <- c("SNP", "Chromosome", "Position")
if (!all(gm_cols %in% colnames(myGM))) stop("Map must have columns: SNP, Chromosome, Position")
myGM <- myGM[, gm_cols, drop = FALSE]

common_snps <- intersect(colnames(myGD)[-1], myGM$SNP)
if (length(common_snps) == 0) stop("No shared SNP between GD and GM.")
myGM <- myGM[match(common_snps, myGM$SNP), , drop = FALSE]
myGD <- myGD[, c("Taxa", common_snps), drop = FALSE]

geno_mat <- as.matrix(myGD[, -1, drop = FALSE]); storage.mode(geno_mat) <- "double"
missing_rate <- colMeans(is.na(geno_mat))
allele_freq  <- colMeans(geno_mat, na.rm = TRUE) / 2
maf          <- pmin(allele_freq, 1 - allele_freq)
keep_marker  <- (missing_rate <= qc_missing_max) & (maf >= qc_maf_min)

cat("Unified QC:", sum(keep_marker), "of", ncol(geno_mat), "markers retained.\n")
if (sum(keep_marker) == 0) stop("No marker passed QC.")
myGD <- myGD[, c(TRUE, keep_marker), drop = FALSE]
myGM <- myGM[keep_marker, , drop = FALSE]

## =============================================================================
## 4. Phenotype: real or simulated
## =============================================================================
if (!is.null(pheno_file)) {
  myY <- read.table(pheno_file, header = TRUE, check.names = FALSE,
                    stringsAsFactors = FALSE)
  if (!"Taxa" %in% colnames(myY)) colnames(myY)[1] <- "Taxa"
  myY <- myY[, c(1, 2)]
  colnames(myY) <- c("Taxa", "Trait")
  myY <- myY[!is.na(myY$Trait), , drop = FALSE]
  myY <- myY[myY$Taxa %in% myGD$Taxa, , drop = FALSE]
  qtn_pos <- NULL; do_sim_eval <- FALSE
} else {
  set.seed(sim_seed)
  sim <- GAPIT.Phenotype.Simulation(GD = myGD, GM = myGM, h2 = sim_h2, NQTN = sim_NQTN)
  myY <- sim$Y
  qtn_pos <- sim$QTN.position
  do_sim_eval <- TRUE
}
trait_name <- colnames(myY)[2]           # used to locate GAPIT output files
cat("Phenotype: n =", nrow(myY), "| trait =", trait_name, "\n\n")

## =============================================================================
## 5. Multi-model GWAS (ONE call; GAPIT loops over model_store itself)
## =============================================================================
setwd(out_dir)                           # GAPIT writes files to the working dir
GAPIT(Y = myY, GD = myGD, GM = myGM, PCA.total = pca_total,
      SNP.MAF = snp_maf, model = model_store,
      Multi_iter = FALSE, Geno.View.output = FALSE, file.output = TRUE)

## =============================================================================
## 6. Collect metrics from the per-model output files
## =============================================================================
n_marker <- nrow(myGM)
bonf_thr <- cutoff / n_marker
qtn_snps <- if (do_sim_eval) myGM[qtn_pos, "SNP"] else character(0)

summary_tbl <- data.frame(Model = character(), minP = numeric(), N_sig = integer(),
                          lambda_GC = numeric(), Power = numeric(), FDP = numeric(),
                          stringsAsFactors = FALSE)
gwas_store <- list()

for (m in model_store) {
  fn <- paste0("GAPIT.Association.GWAS_Results.", m, ".", trait_name, "(NYC).csv")
  if (!file.exists(fn)) { cat("  (missing", fn, ")\n"); next }
  GWAS <- read.csv(fn, check.names = FALSE)

  pvals <- as.numeric(GWAS$P.value); pvals <- pvals[!is.na(pvals)]
  minP  <- min(pvals)
  N_sig <- sum(pvals < bonf_thr)
  lambda_GC <- stats::median(stats::qchisq(1 - pmin(pvals, 1 - 1e-16), 1)) /
               stats::qchisq(0.5, 1)

  Power <- FDP <- NA
  if (do_sim_eval) {
    sig_snps <- as.character(GWAS$SNP[pvals < bonf_thr])
    hit  <- sum(sig_snps %in% qtn_snps)
    Power <- hit / length(qtn_snps)
    FDP   <- if (length(sig_snps) > 0) (length(sig_snps) - hit) / length(sig_snps) else 0
  }

  summary_tbl <- rbind(summary_tbl, data.frame(Model = m, minP = minP,
    N_sig = N_sig, lambda_GC = lambda_GC, Power = Power, FDP = FDP))
  gwas_store[[m]] <- data.frame(SNP = GWAS$SNP, Chr = GWAS$Chr,
                                Pos = GWAS$Pos, P.value = pvals)
  cat("  Model", m, ": minP =", format(minP, scientific = TRUE),
      "| N_sig =", N_sig, "| lambda =", round(lambda_GC, 3), "\n")
}

write.csv(summary_tbl, "GWAS_multi_model_summary.csv", row.names = FALSE)
cat("\nSummary table:\n"); print(summary_tbl, row.names = FALSE)

## =============================================================================
## 7. Side-by-side Manhattan grid (unified y-axis)
## =============================================================================
if (length(gwas_store) > 0) {
  max_pos <- tapply(myGM$Position, myGM$Chromosome, max)
  chr_ord <- order(as.numeric(names(max_pos)))
  chr_len <- max_pos[chr_ord]
  chr_offset <- cumsum(c(0, chr_len[-length(chr_len)]))

  logp_all <- -log10(unlist(lapply(gwas_store, function(d) d$P.value), use.names = FALSE))
  y_max <- max(logp_all[is.finite(logp_all)], na.rm = TRUE) * 1.05

  n_mod <- length(gwas_store)
  n_col <- min(3, n_mod); n_row <- ceiling(n_mod / n_col)

  grDevices::pdf("GWAS_multi_manhattan_grid.pdf",
                 width = 3.5 * n_col, height = 3 * n_row, pointsize = 8)
  old_par <- graphics::par(mfrow = c(n_row, n_col), mar = c(4, 4, 3, 1))
  on.exit(graphics::par(old_par), add = TRUE)

  for (i in seq_along(gwas_store)) {
    m <- names(gwas_store)[i]
    d <- gwas_store[[m]]
    chr_idx <- match(as.character(d$Chr), names(max_pos))
    x <- chr_offset[chr_idx] + d$Pos
    logp <- -log10(d$P.value)
    graphics::plot(x, logp, pch = 20, cex = 0.4, col = "grey40",
                   xlab = "Chromosome", ylab = expression(-log[10](P)),
                   main = m, ylim = c(0, y_max), xaxt = "n", las = 1)
    graphics::axis(1, at = chr_offset + chr_len / 2, labels = names(max_pos),
                   cex.axis = 0.7)
    graphics::abline(h = -log10(bonf_thr), col = "red", lty = 2)
  }
  grDevices::dev.off()
}

cat("\nDone. Outputs written to:", out_dir, "\n")
