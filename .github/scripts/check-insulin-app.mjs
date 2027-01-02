#!/usr/bin/env node
// Checks that an app directory keeps the shape Insulin's AppBuilder expects, so the
// console can seed, preview and publish it. Run it from the repository root:
//
//   node .github/scripts/check-insulin-app.mjs captable           # source checks
//   node .github/scripts/check-insulin-app.mjs captable --built   # also check `npm run build` output
//
// The limits mirror the platform's: at most 2,000 stored files of 1 MiB each and
// 10 MiB in total, text files only, one npm package with an exact, registry-only
// lockfile, and only the D1 binding and static assets at runtime. An app may declare
// more files and bytes, up to 3,000 and 40 MiB (`insulin.storage`, readStorage in
// list-apps.mjs). One that stores more than 2,000 files or 10 MiB can't be copied into
// the Insulin console until its AppBuilder allows as much.
//
// An app's engine (`insulin.engine`, .github/hosting/DESIGN.md §8.7) is a second Worker in
// its own directory: it is left out of the app's rules and checked with its own (engine.mjs).
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { ENGINE_BUNDLE, engineProblems } from './engine.mjs'
import { STORAGE_DEFAULT, readAgentAccess, readClientSettings, readCredentialKey, readEngine, readLimits, readMailSender, readNavigation, readPermissions, readPersonal, readPublicPaths, readScheduled, readSecretNames, readStorage } from './list-apps.mjs'

const [appArg, ...flags] = process.argv.slice(2)
if (!appArg) {
  console.error('usage: node .github/scripts/check-insulin-app.mjs <app-dir> [--built]')
  process.exit(64)
}
const app = appArg.replace(/\/+$/, '')
const built = flags.includes('--built')
const problems = []
const fail = (message) => problems.push(message)

const MAX_FILE_BYTES = 1024 * 1024
const MAX_PATH = 512
// Never stored by the platform, so never counted.
const SKIPPED_DIRS = new Set(['node_modules', '.output', '.nitro', '.wrangler', 'dist', '.tanstack', '.git'])
const SKIPPED_PATHS = new Set(['.suger/data', '.suger/runtime'])

const REQUIRED_FILES = [
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'drizzle.config.ts',
  'src/main.tsx',
  'src/api.ts',
  'src/platform.local.ts',
  'src/platform.worker.ts',
  'src/local-d1.ts',
  'src/suger-app-builder-runtime.tsx',
  'src/app/App.tsx',
  'src/app/server/router.ts',
  'src/app/db/schema.ts',
  'src/app/db/client.ts',
  'src/app/db/migrations/meta/_journal.json',
]
const BINDING_KEYS = [
  'd1_databases', 'r2_buckets', 'kv_namespaces', 'queues', 'durable_objects', 'services', 'send_email', 'triggers', 'ai',
  'vectorize', 'hyperdrive', 'analytics_engine_datasets', 'browser', 'workflows', 'dispatch_namespaces',
  'mtls_certificates', 'unsafe', 'tail_consumers', 'images', 'secrets_store_secrets', 'ratelimits', 'version_metadata',
]
const FORBIDDEN_FILES = [
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'npm-shrinkwrap.json',
  'wrangler.toml',
  'wrangler.json',
  'wrangler.jsonc',
  'src/routeTree.gen.ts',
  'public/sandbox-bundle.js',
]

const read = (path) => readFileSync(join(app, path), 'utf8')

// The manifest first: it says where the engine is, which the app's own rules leave out.
let manifest = {}
try {
  manifest = JSON.parse(read('package.json'))
} catch (error) {
  fail(`package.json is not valid JSON: ${error.message}`)
}
const appName = basename(resolve(app))
let engine = null
let engineApi = null
try {
  ;({ engine, engineApi } = readEngine(appName, manifest.insulin?.engine, manifest.insulin?.engineApi))
} catch (error) {
  fail(error.message)
}
// How many files and bytes the app may store: the platform's, or what its insulin.storage allows.
let storage = { ...STORAGE_DEFAULT }
try {
  storage = readStorage(appName, manifest.insulin?.storage)
} catch (error) {
  fail(error.message)
}
const maxFiles = storage.maxFiles
const maxTotalBytes = storage.maxMiB * 1024 * 1024

for (const file of REQUIRED_FILES) {
  if (!existsSync(join(app, file))) fail(`missing required file ${file}`)
}
for (const file of FORBIDDEN_FILES) {
  if (existsSync(join(app, file))) fail(`${file} must not exist: the platform owns it or cannot use it`)
}
if (existsSync(join(app, 'public/vendor'))) fail('public/vendor/ is reserved for the console runtime')

// Files: count, size, text-only, no links.
let fileCount = 0
let totalBytes = 0
const sourceFiles = []
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    const rel = relative(app, full).split(sep).join('/')
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name) || SKIPPED_PATHS.has(rel) || rel === engine) continue
      walk(full)
      continue
    }
    const stat = lstatSync(full)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      fail(`${rel} is not a regular file (links and special files are removed by the platform)`)
      continue
    }
    fileCount += 1
    totalBytes += stat.size
    if (rel.length > MAX_PATH) fail(`${rel} has a path longer than ${MAX_PATH} characters`)
    if (stat.size > MAX_FILE_BYTES) fail(`${rel} is ${stat.size} bytes; the limit is ${MAX_FILE_BYTES}`)
    const bytes = readFileSync(full)
    if (bytes.includes(0) || !isUtf8(bytes)) fail(`${rel} is not UTF-8 text; the template seed stores text only`)
    if (/\.(ts|tsx|mts|js|mjs)$/.test(rel)) sourceFiles.push(rel)
  }
}
walk(app)
if (fileCount > maxFiles) fail(`${fileCount} files; the limit is ${maxFiles}`)
if (totalBytes > maxTotalBytes) fail(`${totalBytes} bytes in total; the limit is ${maxTotalBytes}`)

// The manifest's lockfile and fields.
if (manifest.workspaces) fail('package.json must not declare workspaces: one package per app')
// What the app tells the hosting gateway (.github/hosting/DESIGN.md §2.3, §3.2, §8): checked as the deploy will check it.
const declared = {}
for (const [field, readField] of [['permissions', readPermissions], ['publicPaths', readPublicPaths], ['secrets', readSecretNames], ['mailSender', readMailSender], ['navigation', readNavigation], ['limits', readLimits]]) {
  try {
    declared[field] = readField(appName, manifest.insulin?.[field])
  } catch (error) {
    fail(error.message)
  }
}
// The credential key (§8.3, §8.4) follows the secrets' rules and is never one of them.
try {
  readCredentialKey(appName, manifest.insulin?.credentialKey, declared.secrets ?? [])
} catch (error) {
  fail(error.message)
}
// The scheduled path (§8.5) must not be public, so it is checked against the public paths (as declared, when the list
// itself was refused above).
const declaredPublicPaths = declared.publicPaths ?? (Array.isArray(manifest.insulin?.publicPaths) ? manifest.insulin.publicPaths.filter((entry) => typeof entry === 'string') : [])
try {
  readScheduled(appName, manifest.insulin?.scheduled, declaredPublicPaths)
} catch (error) {
  fail(error.message)
}
let declaredClientSettings = null
try {
  declaredClientSettings = readClientSettings(appName, manifest.insulin?.clientSettings, declaredPublicPaths)
} catch (error) {
  fail(error.message)
}
// A personal app (§2.6) belongs to no organization: no custom roles, API clients or limits.
let personal = manifest.insulin?.personal === true
try {
  personal = readPersonal(appName, manifest.insulin?.personal, { permissions: declared.permissions ?? [], clientSettings: declaredClientSettings, limits: declared.limits ?? [] })
} catch (error) {
  fail(error.message)
}
// Only a personal app may let the person connect their own AI agents (personal as declared, when refused above).
try {
  readAgentAccess(appName, manifest.insulin?.agentAccess, { personal })
} catch (error) {
  fail(error.message)
}
const scripts = manifest.scripts ?? {}
for (const name of ['dev', 'build', 'db:generate', 'typecheck']) {
  if (!scripts[name]) fail(`package.json is missing the "${name}" script`)
}
if (scripts.dev && !(scripts.dev.includes('--port 3000') && scripts.dev.includes('--configLoader native'))) {
  fail('the "dev" script must keep "vite --configLoader native --host 0.0.0.0 --port 3000"')
}
const EXACT = /^(npm:(@?[^@\s]+)@)?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/
for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
  for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
    if (!EXACT.test(spec)) fail(`${field}.${name} is "${spec}"; pin an exact registry version`)
  }
}
let lock = { packages: {} }
try {
  lock = JSON.parse(read('package-lock.json'))
} catch (error) {
  fail(`package-lock.json is not valid JSON: ${error.message}`)
}
if (![2, 3].includes(lock.lockfileVersion)) fail(`package-lock.json lockfileVersion is ${lock.lockfileVersion}; use 2 or 3`)
const lockBytes = existsSync(join(app, 'package-lock.json')) ? lstatSync(join(app, 'package-lock.json')).size : 0
if (lockBytes > MAX_FILE_BYTES) fail(`package-lock.json is ${lockBytes} bytes; the limit is ${MAX_FILE_BYTES}`)
for (const [path, entry] of Object.entries(lock.packages ?? {})) {
  if (!path) continue
  if (entry.link) fail(`${path} is a linked package`)
  if (entry.resolved && !entry.resolved.startsWith('https://registry.npmjs.org/')) {
    fail(`${path} resolves outside registry.npmjs.org: ${entry.resolved}`)
  }
}
const rolldown = lock.packages?.['node_modules/rolldown']?.version
const binding = lock.packages?.['node_modules/@rolldown/binding-wasm32-wasi']?.version
if (rolldown && binding !== rolldown) {
  fail(`@rolldown/binding-wasm32-wasi is ${binding ?? 'missing'} but rolldown is ${rolldown}; the browser preview needs them equal`)
}
if (manifest.devDependencies?.lightningcss && !String(manifest.devDependencies.lightningcss).startsWith('npm:lightningcss-wasm@')) {
  fail('lightningcss must stay aliased to lightningcss-wasm for the browser preview')
}

// Entry points the platform relies on.
if (existsSync(join(app, 'src/main.tsx'))) {
  const main = read('src/main.tsx')
  const bridge = main.indexOf('./suger-app-builder-runtime')
  const root = main.indexOf('./app/App')
  if (bridge < 0 || root < 0 || bridge > root) fail('src/main.tsx must import ./suger-app-builder-runtime before ./app/App')
}
if (existsSync(join(app, 'src/api.ts')) && !read('src/api.ts').includes('withSuger(')) {
  fail('src/api.ts must wrap the router with withSuger from @fours/app/server')
}
if (existsSync(join(app, 'src/app/server/router.ts')) && !/export\s+(async\s+)?(function|const)\s+handleAppRequest\b/.test(read('src/app/server/router.ts'))) {
  fail('src/app/server/router.ts must export handleAppRequest')
}

// Imports: no retired SDKs, no Cloudflare-only modules, platform helpers on the server only.
const SERVER_ONLY = /^src\/(api\.ts|platform\.(local|worker)\.ts|local-d1\.ts|app\/server\/|app\/db\/)/
for (const rel of sourceFiles) {
  const text = read(rel)
  if (/from\s+['"](@sugerinc\/app|@suger\/sdk)/.test(text)) fail(`${rel} imports a retired Suger SDK`)
  if (/from\s+['"]cloudflare:/.test(text) && rel !== 'src/platform.worker.ts' && !rel.endsWith('.d.ts')) {
    fail(`${rel} imports a cloudflare: module; apps get only the D1 binding and static assets`)
  }
  if (rel.startsWith('src/') && !SERVER_ONLY.test(rel) && /from\s+['"]@fours\/app\/server['"]/.test(text)) {
    fail(`${rel} imports @fours/app/server outside server code`)
  }
}

// The engine, with its own rules: its package, lockfile, Wrangler config and image (DESIGN.md §8.7).
if (engine) {
  for (const problem of engineProblems({ app: appName, appDirectory: app, engine, engineApi })) fail(problem)
  if (built && !existsSync(join(app, engine, ENGINE_BUNDLE))) {
    fail(`${engine}/${ENGINE_BUNDLE} is missing: bundle the engine with node .github/scripts/deploy-apps.mjs --build-only --only ${appName}`)
  }
}

// Build output, when asked.
if (built) {
  const wranglerPath = join(app, '.output/server/wrangler.json')
  if (!existsSync(wranglerPath)) {
    fail('.output/server/wrangler.json is missing: build with NITRO_PRESET=cloudflare_module')
  } else {
    const wrangler = JSON.parse(readFileSync(wranglerPath, 'utf8'))
    // Apps get the D1 binding the deploy adds and static assets, nothing else (the platform has no other bindings).
    for (const key of BINDING_KEYS) {
      if (wrangler[key] !== undefined) fail(`wrangler.json declares ${key}; apps get only the D1 binding and static assets`)
    }
    const flagsUsed = wrangler.compatibility_flags ?? []
    for (const flag of flagsUsed) {
      if (flag !== 'nodejs_compat') fail(`compatibility flag ${flag} is not allowed (only nodejs_compat)`)
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(wrangler.compatibility_date ?? '')) fail('wrangler.json has no valid compatibility_date')
    if (!wrangler.main || !existsSync(join(app, '.output/server', wrangler.main))) fail('wrangler.json main module is missing')
    if (!existsSync(join(app, '.output/public'))) fail('.output/public is missing')
  }
}

function isUtf8(bytes) {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

if (problems.length) {
  console.error(`${app}: ${problems.length} problem(s)`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}
console.log(`${app}: ok (${fileCount} files, ${(totalBytes / 1024 / 1024).toFixed(2)} MiB${built ? ', build output checked' : ''})`)
