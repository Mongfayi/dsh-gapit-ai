/**
 * DSH bundle that publishes the GAPIT AI skill from upstream.
 *
 * The bundle itself carries no upstream content. It downloads the self-contained
 * marketplace skill package from jiabowang/GAPIT-AI into a per-process directory
 * under the OS temporary directory, serves it through a skill provider, and
 * keeps a timer that swaps in new upstream commits without reinstalling the
 * plugin. That directory is removed when the plugin is unloaded (including
 * uninstall), when this process exits, and it is swept on the next start if a
 * previous process died. Nothing is written under $DSH_HOME.
 */

import { rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'

const PROVIDER_NAME = 'gapit-ai'
const SKILL_RANK = 300 // same order as "custom" skill roots: above user roots, below project roots
const DEFAULT_REPO = 'jiabowang/GAPIT-AI'
const DEFAULT_BRANCH = 'main'

/** Files of the upstream marketplace skill package, relative to its root. */
const PACKAGE_FILES = [
  'SKILL.md',
  'resources/gapit_functions.txt',
  'resources/question_bank_public.jsonl',
  'resources/GAPIT AI coding/GAPIT_AI_GWAS_template.R',
  'resources/GAPIT AI coding/GAPIT_AI_GS_template.R',
  'resources/GAPIT AI coding/GAPIT_AI_GWAS_multi_template.R',
]

const PACKAGE_PREFIX = 'marketplace/gapit-ai/'
const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const RETRY_AFTER_MS = 60_000
const STARTUP_DELAY_MS = 1_500
const MAX_CACHED_COMMITS = 2

/** Resolve settings from the loader row config, environment variables, or defaults. */
function resolveConfig(config) {
  const number = (value, fallback) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
  }
  const repo = String(config?.repo ?? process.env.GAPIT_AI_REPO ?? DEFAULT_REPO).trim()
  if (!REPO_PATTERN.test(repo)) throw new Error(`invalid upstream repository: "${repo}"`)
  return {
    repo,
    branch: String(config?.branch ?? process.env.GAPIT_AI_BRANCH ?? DEFAULT_BRANCH).trim(),
    cacheDir: config?.cacheDir ?? process.env.GAPIT_AI_CACHE_DIR ?? null,
    autoUpdate: config?.autoUpdate ?? process.env.GAPIT_AI_AUTO_UPDATE !== '0',
    checkHours: number(config?.checkIntervalHours ?? process.env.GAPIT_AI_CHECK_HOURS, 6),
    timeoutMs: number(config?.timeoutMs ?? process.env.GAPIT_AI_TIMEOUT_MS, 30_000),
  }
}

/** Temp caches owned by this process; removed on unload and again on exit. */
const ephemeralCaches = new Set()

process.once('exit', () => {
  for (const dir of ephemeralCaches) {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
})

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (error) { return error?.code === 'EPERM' }
}

/** Remove per-process caches left behind by crashed hosts. */
async function sweepStaleCaches() {
  let entries
  try { entries = await readdir(os.tmpdir(), { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const match = /^dsh-gapit-ai-(\d+)-[0-9a-f]+$/.exec(entry.name)
    if (match === null) continue
    const pid = Number(match[1])
    if (pid === process.pid || processAlive(pid)) continue
    await rm(path.join(os.tmpdir(), entry.name), { recursive: true, force: true }).catch(() => {})
  }
}

/** Delete the 2.0.0 cache under $DSH_HOME so upgrades leave nothing behind. */
async function removeLegacyCache(dshHome, log) {
  const legacy = path.join(dshHome, 'plugin-data', 'gapit-ai')
  try {
    if (!(await stat(legacy)).isDirectory()) return
    await rm(legacy, { recursive: true, force: true })
    log('removed legacy cache at $DSH_HOME/plugin-data/gapit-ai')
  } catch { return }
  try {
    const parent = path.join(dshHome, 'plugin-data')
    if ((await readdir(parent)).length === 0) await rm(parent, { recursive: true, force: true })
  } catch { /* ignore */ }
}

/** Unquote a single YAML scalar. */
function scalar(raw) {
  const value = raw.trim()
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if (first === '"' && last === '"') return JSON.parse(value)
    if (first === "'" && last === "'") return value.slice(1, -1).replaceAll("''", "'")
  }
  return value
}

/**
 * Parse the small YAML subset used by skill frontmatter: top-level scalars,
 * `>`/`|` block scalars, and one level of nested key/value metadata.
 * @param {string} text raw SKILL.md content.
 * @returns {{ data: Record<string, unknown>, body: string }}
 */
function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(text)
  if (match === null) throw new Error('SKILL.md has no YAML frontmatter')
  const source = match[1]
  const body = text.slice(match[0].length)
  const data = {}
  const lines = source.split(/\r?\n/)

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const keyMatch = /^([A-Za-z0-9_.-]+):(?:[ \t]+(.*))?$/.exec(line)
    if (keyMatch === null) throw new Error(`unsupported frontmatter line: ${line}`)

    const key = keyMatch[1]
    const rest = (keyMatch[2] ?? '').trim()

    if (rest === '>' || rest === '|' || /^[>|][+-]?$/.test(rest)) {
      const block = []
      let j = i + 1
      for (; j < lines.length; j += 1) {
        if (lines[j].trim() !== '' && !/^\s+/.test(lines[j])) break
        block.push(lines[j])
      }
      const indents = block.filter(line => line.trim() !== '').map(line => /^\s*/.exec(line)[0].length)
      const cut = indents.length > 0 ? Math.min(...indents) : 0
      const stripped = block.map(line => line.slice(cut))
      data[key] = rest.startsWith('|') ? stripped.join('\n').trim() : stripped.join('\n').trim().replace(/\s*\n\s*/g, ' ')
      i = j - 1
      continue
    }

    if (rest === '') {
      const nested = {}
      let j = i + 1
      for (; j < lines.length; j += 1) {
        const child = lines[j]
        if (child.trim() === '') continue
        if (!/^\s+/.test(child)) break
        const childMatch = /^\s+([A-Za-z0-9_.-]+):(?:[ \t]+(.*))?$/.exec(child)
        if (childMatch === null) throw new Error(`unsupported nested frontmatter line: ${child}`)
        nested[childMatch[1]] = scalar(childMatch[2] ?? '')
      }
      data[key] = nested
      i = j - 1
      continue
    }

    data[key] = scalar(rest)
  }

  return { data, body }
}

/** Turn raw SKILL.md text into the fields the skill registry consumes. */
function parseSkill(text) {
  const { data, body } = parseFrontmatter(text)
  const name = typeof data.name === 'string' ? data.name.trim() : ''
  const description = typeof data.description === 'string' ? data.description.replace(/\s+/g, ' ').trim() : ''
  if (!NAME_PATTERN.test(name)) throw new Error(`invalid upstream skill name: "${name}"`)
  if (description === '') throw new Error('upstream SKILL.md has no description')
  const metadata = data.metadata !== null && typeof data.metadata === 'object' && !Array.isArray(data.metadata)
    ? data.metadata
    : undefined
  return {
    name,
    description,
    whenToUse: typeof data.whenToUse === 'string' ? data.whenToUse.trim() : undefined,
    metadata,
    content: body.trim(),
  }
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function safeRef(value) {
  return String(value).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80)
}

function encodePath(relative) {
  return relative.split('/').map(segment => encodeURIComponent(segment)).join('/')
}

async function exists(target) {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

async function readState(cacheDir) {
  try {
    const parsed = JSON.parse(await readFile(path.join(cacheDir, 'state.json'), 'utf8'))
    if (typeof parsed !== 'object' || parsed === null) return null
    if (typeof parsed.ref !== 'string' || !/^[A-Za-z0-9._-]+$/.test(parsed.ref)) return null
    return parsed
  } catch {
    return null
  }
}

async function writeState(cacheDir, state) {
  await mkdir(cacheDir, { recursive: true })
  const target = path.join(cacheDir, 'state.json')
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`)
  await rename(temporary, target)
}

function rawUrl(repo, ref, relative) {
  return `https://raw.githubusercontent.com/${repo}/${encodePath(ref)}/${encodePath(PACKAGE_PREFIX + relative)}`
}

function curlOnce(binary, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout = []
    const stderr = []
    child.stdout.on('data', chunk => stdout.push(chunk))
    child.stderr.on('data', chunk => stderr.push(chunk))
    child.on('error', reject)
    child.on('close', code => {
      if (code !== 0) {
        reject(new Error(`curl exited ${code}: ${Buffer.concat(stderr).toString().trim()}`))
        return
      }
      const output = Buffer.concat(stdout)
      const newline = output.lastIndexOf(0x0a)
      if (newline < 0) {
        reject(new Error('curl produced no HTTP status code'))
        return
      }
      resolve({ status: Number(output.subarray(newline + 1).toString().trim()), body: output.subarray(0, newline) })
    })
  })
}

/**
 * HTTP GET through the system curl, which follows the operating system trust
 * store (Node's bundled CA store rejects the local TLS interception chain).
 * Falls back to fetch when curl is unavailable.
 */
async function httpGet(url, { timeoutMs, headers = {} }) {
  const seconds = Math.max(1, Math.ceil(timeoutMs / 1000))
  const args = [
    '-sS', '-L',
    '--max-time', String(seconds),
    '--connect-timeout', String(Math.min(seconds, 15)),
  ]
  for (const [name, value] of Object.entries({ 'user-agent': 'dsh-gapit-ai', ...headers })) {
    args.push('-H', `${name}: ${value}`)
  }
  args.push('-w', '\n%{http_code}', url)

  const binaries = ['curl', '/usr/bin/curl', '/opt/homebrew/bin/curl', '/usr/local/bin/curl']
  for (const binary of binaries) {
    try {
      return await curlOnce(binary, args)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
  }

  try {
    const response = await fetch(url, {
      headers: { 'user-agent': 'dsh-gapit-ai', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    })
    return { status: response.status, body: Buffer.from(await response.arrayBuffer()) }
  } catch (fetchError) {
    throw new Error(`no HTTPS transport available: curl missing, fetch failed (${fetchError instanceof Error ? fetchError.message : String(fetchError)})`)
  }
}

/** Latest commit sha on the tracked branch. */
async function latestSha(cfg) {
  const url = `https://api.github.com/repos/${cfg.repo}/commits/${encodeURIComponent(cfg.branch)}`
  const headers = { accept: 'application/vnd.github+json' }
  if (process.env.GAPIT_AI_GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GAPIT_AI_GITHUB_TOKEN}`
  const { status, body } = await httpGet(url, { timeoutMs: cfg.timeoutMs, headers })
  if (status !== 200) throw new Error(`GitHub API HTTP ${status}`)
  const sha = JSON.parse(body.toString('utf8')).sha
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('GitHub API returned no commit sha')
  return sha
}

async function remoteSkillText(cfg, ref = cfg.branch) {
  const { status, body } = await httpGet(rawUrl(cfg.repo, ref, 'SKILL.md'), { timeoutMs: cfg.timeoutMs })
  if (status !== 200) throw new Error(`upstream SKILL.md HTTP ${status}`)
  return body.toString('utf8')
}

/** Download the upstream package into a fresh temporary directory. */
async function downloadPackage(cfg, ref, log) {
  const temporary = path.join(cfg.cacheDir, `.tmp-${process.pid}-${Date.now()}`)
  await mkdir(temporary, { recursive: true })
  try {
    for (const relative of PACKAGE_FILES) {
      const url = rawUrl(cfg.repo, ref, relative)
      const { status, body } = await httpGet(url, { timeoutMs: cfg.timeoutMs })
      if (status !== 200) throw new Error(`download ${relative} failed: HTTP ${status}`)
      const target = path.join(temporary, ...relative.split('/'))
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, body)
    }
    const text = await readFile(path.join(temporary, 'SKILL.md'), 'utf8')
    const skill = parseSkill(text)
    return { temporary, skill, skillHash: sha256(text) }
  } catch (error) {
    await rm(temporary, { recursive: true, force: true }).catch(() => {})
    log(`download failed: ${error instanceof Error ? error.message : String(error)}`)
    throw error
  }
}

async function pruneCommits(cfg, keepRef) {
  const root = path.join(cfg.cacheDir, 'commits')
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return
  }
  const keep = new Set([keepRef])
  const candidates = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    if (keep.has(entry.name)) continue
    try {
      candidates.push({ name: entry.name, mtime: (await stat(path.join(root, entry.name))).mtimeMs })
    } catch { /* raced with cleanup */ }
  }
  candidates.sort((a, b) => b.mtime - a.mtime)
  for (const candidate of candidates.slice(MAX_CACHED_COMMITS - 1)) {
    await rm(path.join(root, candidate.name), { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * @param {string} entry Loader row id for logs.
 * @param {import('@deepseek-ai/cordis').Context} ctx Host context.
 */
export const inject = ['skills']

export function apply(ctx, config) {
  const cfg = resolveConfig(config)
  const log = (message) => ctx.logger?.info?.(`[gapit-ai] ${message}`)
  const warn = (message) => ctx.logger?.warn?.(`[gapit-ai] ${message}`)

  // Default to an ephemeral per-process cache: nothing under $DSH_HOME survives an
  // uninstall, and the directory dies with the process. An explicit cacheDir /
  // GAPIT_AI_CACHE_DIR opts into a persistent cache the user owns.
  const ephemeral = cfg.cacheDir === null
  if (ephemeral) {
    cfg.cacheDir = path.join(os.tmpdir(), `dsh-gapit-ai-${process.pid}-${crypto.randomBytes(4).toString('hex')}`)
    ephemeralCaches.add(cfg.cacheDir)
    ctx.effect(() => () => {
      ephemeralCaches.delete(cfg.cacheDir)
      try { rmSync(cfg.cacheDir, { recursive: true, force: true }) } catch (error) {
        warn(`cache cleanup failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
    void sweepStaleCaches()
    void removeLegacyCache(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), log)
  }

  const commitsDir = path.join(cfg.cacheDir, 'commits')
  let control = null
  let busy = null
  let lastFailureAt = 0

  async function commitDirFor(ref) {
    return path.join(commitsDir, safeRef(ref))
  }

  async function serve() {
    const state = await readState(cfg.cacheDir)
    if (state === null) return null
    const dir = await commitDirFor(state.ref)
    const skillFile = path.join(dir, 'SKILL.md')
    if (!(await exists(skillFile))) return null
    const skill = parseSkill(await readFile(skillFile, 'utf8'))
    return { state, dir, skillFile, skill }
  }

  async function install(ref, { sha }) {
    const target = await commitDirFor(ref)
    const { temporary, skill, skillHash } = await downloadPackage(cfg, ref, warn)
    if (await exists(target)) {
      await rm(temporary, { recursive: true, force: true })
    } else {
      await mkdir(commitsDir, { recursive: true })
      await rename(temporary, target)
    }
    const state = {
      ref: safeRef(ref),
      sha: sha ?? null,
      skillHash,
      repo: cfg.repo,
      fetchedAt: new Date().toISOString(),
      checkedAt: new Date().toISOString(),
    }
    await writeState(cfg.cacheDir, state)
    await pruneCommits(cfg, state.ref)
    log(`installed upstream ${sha ? sha.slice(0, 12) : ref} (${PACKAGE_FILES.length} files, ${skill.description.length} char description)`)
    return { state, dir: target, skillFile: path.join(target, 'SKILL.md'), skill }
  }

  /** Make sure a cached package exists, downloading the latest commit if not. */
  async function ensureContent() {
    const served = await serve()
    if (served !== null) return served
    if (Date.now() - lastFailureAt < RETRY_AFTER_MS) throw new Error('waiting before retrying upstream download')

    let sha = null
    try {
      sha = await latestSha(cfg)
    } catch (error) {
      warn(`commit lookup failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (sha !== null) return install(sha, { sha })

    // GitHub API unavailable (rate limit, offline): fall back to the branch head.
    const previous = await readState(cfg.cacheDir)
    if (previous?.ref) return install(previous.ref, { sha: previous.sha })
    return install(cfg.branch, { sha: null })
  }

  /** Reuse one in-flight operation so catalog refreshes do not stampede. */
  function once(operation) {
    if (busy !== null) return busy
    busy = operation().finally(() => { busy = null })
    return busy
  }

  async function refreshIfChanged() {
    const served = await serve()
    if (served === null) {
      const result = await ensureContent()
      control?.invalidate()
      return result
    }

    let sha = null
    try {
      sha = await latestSha(cfg)
    } catch (error) {
      warn(`commit lookup failed: ${error instanceof Error ? error.message : String(error)}`)
    }

    if (sha !== null) {
      if (served.state.sha === sha) {
        await writeState(cfg.cacheDir, { ...served.state, checkedAt: new Date().toISOString() })
        return served
      }
      const result = await install(sha, { sha })
      log(`upstream moved ${String(served.state.sha).slice(0, 12)} -> ${sha.slice(0, 12)}`)
      control?.invalidate()
      return result
    }

    // API unavailable: compare the branch-head SKILL.md instead.
    const hash = sha256(await remoteSkillText(cfg))
    if (hash === served.state.skillHash) {
      await writeState(cfg.cacheDir, { ...served.state, checkedAt: new Date().toISOString() })
      return served
    }
    const result = await install(cfg.branch, { sha: null })
    log(`upstream branch changed (SKILL.md hash ${hash.slice(0, 12)})`)
    control?.invalidate()
    return result
  }

  function metadataFor(served) {
    return {
      upstream: cfg.repo,
      commit: served.state.sha ?? served.state.ref,
      cachedAt: served.state.fetchedAt,
      ...(served.skill.metadata ?? {}),
    }
  }

  function candidate(served) {
    return {
      path: served.skillFile,
      name: PROVIDER_NAME,
      description: served.skill.description,
      ...(served.skill.whenToUse === undefined ? {} : { whenToUse: served.skill.whenToUse }),
      invocation: { modelInvocable: true, userInvocable: true },
      source: 'custom',
      provider: PROVIDER_NAME,
      rank: SKILL_RANK,
      locator: { skillFile: served.skillFile, skillDir: served.dir },
      resourceBase: { kind: 'directory', path: served.dir },
      metadata: metadataFor(served),
    }
  }

  function definition(served) {
    return {
      path: served.skillFile,
      name: PROVIDER_NAME,
      description: served.skill.description,
      ...(served.skill.whenToUse === undefined ? {} : { whenToUse: served.skill.whenToUse }),
      invocation: { modelInvocable: true, userInvocable: true },
      source: 'custom',
      provider: PROVIDER_NAME,
      resourceBase: { kind: 'directory', path: served.dir },
      metadata: metadataFor(served),
      content: served.skill.content,
    }
  }

  ctx.effect(() => ctx.skills.registerProvider((providerControl) => {
    control = providerControl
    return {
      name: PROVIDER_NAME,
      async list() {
        try {
          const served = await once(ensureContent)
          return [candidate(served)]
        } catch (error) {
          lastFailureAt = Date.now()
          warn(`skill unavailable: ${error instanceof Error ? error.message : String(error)}`)
          return []
        }
      },
      async get(loaded) {
        if (typeof loaded?.locator?.skillFile !== 'string') return undefined
        const served = await serve()
        if (served === null || loaded.locator.skillFile !== served.skillFile) return undefined
        return definition(served)
      },
    }
  }))

  if (cfg.autoUpdate) {
    ctx.effect(() => {
      const kick = setTimeout(() => {
        once(refreshIfChanged).catch(error => warn(`startup update check failed: ${error instanceof Error ? error.message : String(error)}`))
      }, STARTUP_DELAY_MS)
      const interval = setInterval(() => {
        once(refreshIfChanged).catch(error => warn(`periodic update check failed: ${error instanceof Error ? error.message : String(error)}`))
      }, cfg.checkHours * 3_600_000)
      return () => {
        clearTimeout(kick)
        clearInterval(interval)
      }
    })
  }
}
