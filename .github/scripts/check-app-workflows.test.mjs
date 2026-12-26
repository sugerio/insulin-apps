import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { checkAppWorkflows } from './check-app-workflows.mjs'

const temporary = []
// The repository's own Gateway workflow, which the gateway's checks below start from.
const GATEWAY = await readFile(new URL('../workflows/gateway.yml', import.meta.url), 'utf8')
after(async () => Promise.all(temporary.map((directory) => rm(directory, { recursive: true, force: true }))))

async function repository(appNames = ['alpha-app'], released = appNames) {
  const root = await mkdtemp(join(tmpdir(), 'app-workflows-'))
  temporary.push(root)
  await mkdir(join(root, '.github', 'workflows'), { recursive: true })
  await writeFile(join(root, '.github', 'workflows', 'release.yml'), release(released))
  for (const name of appNames) {
    await mkdir(join(root, name, 'src'), { recursive: true })
    await writeFile(join(root, name, 'package.json'), '{}\n')
    await writeFile(join(root, name, 'src', 'api.ts'), 'export default {}\n')
  }
  return root
}

function workflow(app, { path = `${app}/**`, configuredApp = app, template = './.github/workflows/app.yml', name = app } = {}) {
  return `name: ${name}\n\non:\n  push:\n    branches: [main]\n    paths:\n      - ${path}\n  pull_request:\n    paths:\n      - ${path}\n\njobs:\n  app:\n    uses: ${template}\n    with:\n      app: ${configuredApp}\n`
}

function release(names) {
  return `name: Release\n\non:\n  workflow_run:\n    workflows: [${names.join(', ')}]\n    types: [completed]\n    branches: [main]\n  schedule:\n    - cron: "23 * * * *"\n`
}

const CI = 'name: CI\n\non:\n  push:\n    branches: [main]\n  pull_request:\n\njobs: {}\n'

test('accepts one tiny shared-template workflow per discovered app', async () => {
  const root = await repository(['alpha-app', 'beta'])
  await writeFile(join(root, '.github', 'workflows', 'alpha-app.yml'), workflow('alpha-app'))
  await writeFile(join(root, '.github', 'workflows', 'beta.yml'), workflow('beta'))

  const result = await checkAppWorkflows(root)
  assert.deepEqual(result.apps, ['alpha-app', 'beta'])
})

test('reports a missing app workflow clearly', async () => {
  const root = await repository()
  await assert.rejects(
    () => checkAppWorkflows(root),
    /Missing workflow for app "alpha-app": \.github\/workflows\/alpha-app\.yml/,
  )
})

test('requires the shared template, matching app input, and app path filter', async () => {
  const root = await repository()
  await writeFile(
    join(root, '.github', 'workflows', 'alpha-app.yml'),
    workflow('alpha-app', { path: 'other/**', configuredApp: 'beta', template: './other.yml' }),
  )

  await assert.rejects(async () => checkAppWorkflows(root), (error) => {
    assert.match(error.message, /must call \.\/\.github\/workflows\/app\.yml/)
    assert.match(error.message, /must set app: alpha-app/)
    assert.match(error.message, /must include the path filter alpha-app\/\*\*/)
    return true
  })
})

test('rejects an app workflow that points at a missing app', async () => {
  const root = await repository()
  await writeFile(join(root, '.github', 'workflows', 'alpha-app.yml'), workflow('alpha-app'))
  await writeFile(join(root, '.github', 'workflows', 'removed.yml'), workflow('removed'))

  await assert.rejects(() => checkAppWorkflows(root), /removed\.yml points at missing app "removed"/)
})

test('requires release.yml to start after every workflow that runs on a push', async () => {
  const root = await repository(['alpha-app', 'beta'], ['CI', 'alpha-app'])
  await writeFile(join(root, '.github', 'workflows', 'alpha-app.yml'), workflow('alpha-app'))
  await writeFile(join(root, '.github', 'workflows', 'beta.yml'), workflow('beta'))
  await writeFile(join(root, '.github', 'workflows', 'ci.yml'), CI)
  // A reusable pipeline runs inside its callers' runs, so release.yml needn't name it.
  await writeFile(join(root, '.github', 'workflows', 'pipeline.yml'), 'name: Pipeline\non:\n  workflow_call:\n')

  await assert.rejects(async () => checkAppWorkflows(root), (error) => {
    assert.equal(
      error.message,
      'Workflow .github/workflows/beta.yml runs on a push, so release.yml must start after it: add "beta" to its workflow_run workflows',
    )
    return true
  })
})

test('rejects a release.yml trigger that names no workflow', async () => {
  const root = await repository(['alpha-app'], ['alpha-app', 'Gatewy'])
  await writeFile(join(root, '.github', 'workflows', 'alpha-app.yml'), workflow('alpha-app'))

  await assert.rejects(() => checkAppWorkflows(root), /release\.yml starts after "Gatewy", but no workflow has that name/)
})

test('reads inline triggers and a block list of release workflows', async () => {
  const root = await repository(['alpha-app'])
  await writeFile(join(root, '.github', 'workflows', 'alpha-app.yml'), workflow('alpha-app'))
  await writeFile(join(root, '.github', 'workflows', 'ci.yml'), "name: 'CI'\non: [push, pull_request]\n")
  await writeFile(join(root, '.github', 'workflows', 'nightly.yml'), 'name: Nightly\non: schedule # not a push\n')
  await writeFile(
    join(root, '.github', 'workflows', 'release.yml'),
    'name: Release\non:\n  workflow_run:\n    workflows:\n      - CI\n      - "alpha-app"\n    types: [completed]\n',
  )

  const result = await checkAppWorkflows(root)
  assert.deepEqual(result.apps, ['alpha-app'])
})

test('requires release.yml', async () => {
  const root = await repository()
  await writeFile(join(root, '.github', 'workflows', 'alpha-app.yml'), workflow('alpha-app'))
  await rm(join(root, '.github', 'workflows', 'release.yml'))

  await assert.rejects(() => checkAppWorkflows(root), /Missing \.github\/workflows\/release\.yml/)
})

test("requires an app's workflow to be named after it, since release.yml deploys apps by their workflows' names", async () => {
  const root = await repository(['alpha-app'], ['Alpha'])
  await writeFile(join(root, '.github', 'workflows', 'alpha-app.yml'), workflow('alpha-app', { name: 'Alpha' }))

  await assert.rejects(async () => checkAppWorkflows(root), (error) => {
    assert.match(error.message, /alpha-app\.yml must be named alpha-app, so a release's notes and the Actions list name the app it checks/)
    assert.match(error.message, /alpha-app\.yml runs on a push, but only CI, Gateway and each app's own workflow may: a release waits for every workflow a push runs, so "Alpha" would hold back/)
    return true
  })
})

test('lets only CI, Gateway and the apps\' own workflows run on a push', async () => {
  const root = await repository(['alpha-app'], ['CI', 'Gateway', 'alpha-app', 'Docs'])
  await writeFile(join(root, '.github', 'workflows', 'alpha-app.yml'), workflow('alpha-app'))
  await writeFile(join(root, '.github', 'workflows', 'ci.yml'), CI)
  await writeFile(join(root, '.github', 'workflows', 'gateway.yml'), GATEWAY)
  await writeFile(join(root, '.github', 'workflows', 'docs.yml'), CI.replace('name: CI', 'name: Docs'))

  await assert.rejects(
    () => checkAppWorkflows(root),
    /^Error: Workflow \.github\/workflows\/docs\.yml runs on a push, but only CI, Gateway and each app's own workflow may: a release waits for every workflow a push runs, so "Docs" would hold back every release it fails$/,
  )
})

// What the gateway's docs build reads besides the gateway itself: the public docs, list-apps.mjs, and each app's
// package.json and src/api.ts, from which it lists the apps.
const DOCS_INPUTS = ['.github/hosting/gateway/**', '.github/hosting/docs/**', '*/docs/public/**', '*/package.json', '*/src/api.ts', '.github/scripts/list-apps.mjs']

// A workflow without one item of its on.<event>.paths list, the other event's list as it was.
function withoutPath(text, event, path) {
  const lines = text.split('\n')
  const start = lines.indexOf(`  ${event}:`)
  const end = lines.findIndex((line, index) => index > start && /^ {0,2}\S/.test(line))
  const at = lines.findIndex((line, index) => index > start && (end < 0 || index < end) && line.replace(/^\s+-\s+(['"]?)(.*)\1$/, '$2') === path)
  assert.ok(start >= 0 && at > start, `the workflow lists ${path} under on.${event}.paths`)
  return [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n')
}

async function gatewayRepository(text) {
  const root = await repository(['alpha-app'], ['CI', 'Gateway', 'alpha-app'])
  await writeFile(join(root, '.github', 'workflows', 'alpha-app.yml'), workflow('alpha-app'))
  await writeFile(join(root, '.github', 'workflows', 'ci.yml'), CI)
  await writeFile(join(root, '.github', 'workflows', 'gateway.yml'), text)
  return root
}

const missingInput = (path, event) =>
  `Gateway workflow .github/workflows/gateway.yml must include the path filter ${path} under on.${event}.paths: the gateway's docs build (npm run build:docs) reads it, so a change to it must run the gateway's checks`

test("accepts the repository's gateway.yml, which runs on everything the gateway's docs build reads", async () => {
  const result = await checkAppWorkflows(await gatewayRepository(GATEWAY))
  assert.deepEqual(result.apps, ['alpha-app'])
})

test("requires gateway.yml to run on each input of the docs build, each app's package.json and src/api.ts included, on a push and on a pull request", async () => {
  for (const event of ['push', 'pull_request']) {
    for (const path of DOCS_INPUTS) {
      const root = await gatewayRepository(withoutPath(GATEWAY, event, path))
      await assert.rejects(async () => checkAppWorkflows(root), (error) => {
        assert.equal(error.message, missingInput(path, event))
        return true
      })
    }
  }
})

test("refuses a gateway.yml trigger with no paths to read, and an exclusion, which could undo any item before it", async () => {
  const lines = GATEWAY.split('\n')
  const start = lines.indexOf('  pull_request:')
  const end = lines.findIndex((line, index) => index > start && /^ {0,2}\S/.test(line))
  // The pull_request trigger without its paths: it runs on every change, but its list is what the check reads.
  const unlisted = [...lines.slice(0, start + 1), ...lines.slice(end)].join('\n')
  await assert.rejects(async () => checkAppWorkflows(await gatewayRepository(unlisted)), (error) => {
    assert.equal(error.message, DOCS_INPUTS.map((path) => missingInput(path, 'pull_request')).join('\n'))
    return true
  })

  const excluding = GATEWAY.replace('  pull_request:\n', "      - '!*/package.json'\n  pull_request:\n")
  await assert.rejects(async () => checkAppWorkflows(await gatewayRepository(excluding)), (error) => {
    assert.equal(
      error.message,
      "Gateway workflow .github/workflows/gateway.yml must not exclude !*/package.json under on.push.paths: it could exclude what the gateway's docs build reads, and check-deploy.mjs reads every item as a path the workflow runs on",
    )
    return true
  })
})
