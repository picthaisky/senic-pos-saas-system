// Tests for the Jenkins pipeline: the Jenkinsfile as a text, and deploy/jenkins/in-container.sh with
// a docker that only writes down what it was asked. Run with: node --test deploy/*.test.mjs
// They show what the script hands to Docker, not that a given Jenkins runs it: that is the first
// run of the pipeline itself (deploy/README.md, "Release ด้วย Jenkins").
// in-container.sh and its tests are the ones of senic-tenants-platform.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

// A Linux shell reads these paths, also on Windows.
const posix = (path) => path.replaceAll('\\', '/')
const file = (name) => posix(fileURLToPath(new URL(name, import.meta.url)))
const jenkinsfile = readFileSync(file('../Jenkinsfile'))

describe('Jenkinsfile', () => {
  it('is UTF-8 without a BOM and with Linux line endings: Jenkins cannot read it otherwise, and its shell steps break on a CR', () => {
    assert.notDeepEqual([...jenkinsfile.subarray(0, 3)], [0xef, 0xbb, 0xbf])
    assert.ok(!jenkinsfile.includes('\r'))
    const attributes = readFileSync(file('../.gitattributes'), 'utf8')
    assert.match(attributes, /^Jenkinsfile text eol=lf$/m)
    assert.match(attributes, /^deploy\/jenkins\/\* text eol=lf$/m)
  })

  it('runs commands that the workflows of GitHub Actions run too', () => {
    const text = jenkinsfile.toString()
    for (const [workflow, command] of [
      ['ci.yml', 'dotnet test --configuration Release'],
      ['ci.yml', 'npm ci'],
      ['ci.yml', 'npm run lint'],
      ['ci.yml', 'npm run format:check'],
      ['ci.yml', 'npm test'],
      ['ci.yml', 'npm run build'],
      ['ci.yml', 'npm run check:bundle'],
      ['ci.yml', 'npm run check:pwa'],
      ['ci.yml', 'node --test deploy/portainer.test.mjs deploy/compose.test.mjs deploy/jenkins.test.mjs deploy/web-headers.test.mjs'],
      ['ci.yml', 'docker compose -f deploy/docker-compose.yml config --quiet'],
      ['deploy.yml', 'node deploy/portainer.mjs deploy'],
      ['deploy.yml', 'node deploy/portainer.mjs wait-healthy'],
    ]) {
      assert.ok(readFileSync(file(`../.github/workflows/${workflow}`), 'utf8').includes(command), `${workflow} no longer runs: ${command}`)
      assert.ok(text.includes(command), `the Jenkinsfile does not run: ${command}`)
    }
  })

  it('names no server and holds no secret: those are settings and credentials of Jenkins', () => {
    const text = jenkinsfile.toString()
    assert.doesNotMatch(text, /https?:\/\/(?!<jenkins>)/)
    // 127.0.0.1 is the test database asking itself whether it is up.
    assert.deepEqual([...new Set(text.match(/\b\d{1,3}(\.\d{1,3}){3}\b/g))].filter((ip) => ip !== '127.0.0.1'), [])
    // A secret reaches a script as a variable of the shell, never written into its text by Groovy.
    for (const name of ['PORTAINER_API_KEY', 'REGISTRY_PASSWORD', 'REGISTRY_USER']) {
      assert.ok(!text.includes('${' + name + '}') && !text.includes(`env.${name}`), name)
    }
  })

  it('starts no container from a file a check could have changed, and builds the images from the checkout it kept', () => {
    const text = jenkinsfile.toString()
    const checks = text.slice(text.indexOf("stage('Checks and images')"), text.includes("stage('Approve')") ? text.indexOf("stage('Approve')") : text.length)
    // A check's container has the checkout to write in. The launcher that runs as Jenkins is the copy kept in Prepare.
    assert.match(checks, /cp deploy\/jenkins\/in-container\.sh deploy\/jenkins\/Dockerfile "\$dir\/"/)
    assert.doesNotMatch(checks, /sh deploy\/jenkins\/in-container\.sh /)
    assert.ok(checks.split('sh "$CI_TOOLS/in-container.sh" ').length > 2)
    // The images: the kept checkout is put back before anything is built.
    const images = checks.slice(checks.indexOf("stage('Images')"), checks.indexOf("stage('Scan')"))
    const restored = images.indexOf('tar -xf "$CI_TOOLS/checkout.tar"')
    assert.ok(restored > 0, 'the Images stage does not take the kept checkout')
    for (const build of ['docker build', 'build-images.mjs']) {
      if (images.includes(build)) assert.ok(images.indexOf(build) > restored, `${build} runs before the checkout is put back`)
    }
    assert.match(checks, /case "\$\{CI_TOOLS:-\}" in \/tmp\/senic-ci-\*\) rm -rf "\$CI_TOOLS" ;; esac/)
    // Releases do not share downloaded packages with the checks of branches.
    assert.match(text, /env\.CI_CACHE = env\.RELEASE == 'true' \? '[a-z]+-main' : '[a-z]+-branches'/)
  })

  it('echoes no command of a step that holds a secret, and takes only main for a release', () => {
    const text = jenkinsfile.toString()
    const holders = [...text.matchAll(/withCredentials\(\[(usernamePassword|string)\([^\n]*\n\s*sh '{3}\n(\s*#[^\n]*\n)?\s*([^\n]*)\n/g)]
    assert.ok(holders.length >= 1)
    for (const holder of holders) assert.equal(holder[3], 'set +x', holder[0])
    assert.equal(holders.length, text.split(/withCredentials\(\[(?:usernamePassword|string)\(/).length - 1)
    // BRANCH_NAME is the branch's own name: a branch called origin/main is not main. A tag is no release either.
    assert.ok(text.includes("String branch = env.BRANCH_NAME ?: (env.GIT_BRANCH ?: '').replaceFirst('^origin/', '')"))
    assert.ok(text.includes("env.RELEASE = (branch == 'main' && !env.CHANGE_ID && !env.TAG_NAME) ? 'true' : 'false'"))
  })

  it('deploys only after a named person answered, and only what is still set up', () => {
    const text = jenkinsfile.toString()
    assert.match(text, /SENIC_DEPLOY_APPROVERS is not set in Jenkins/)
    assert.match(text, /submitter: env\.SENIC_DEPLOY_APPROVERS, submitterParameter: 'APPROVED_BY'/)
    const deploy = text.slice(text.indexOf("    stage('Deploy')"))
    assert.ok(deploy.indexOf('was removed from Jenkins while this run waited') < deploy.indexOf('portainer.mjs deploy'))
    assert.ok(deploy.indexOf('Nothing was deployed.') < deploy.indexOf('portainer.mjs deploy'))
  })

  it('builds the images the stack runs, each under the tag the stack is given', () => {
    const text = jenkinsfile.toString()
    const compose = readFileSync(file('./docker-compose.yml'), 'utf8')
    const name = text.match(/^ {4}IMAGE_NAME = '([a-z0-9\/-]+)'$/m)?.[1]
    assert.ok(name, 'IMAGE_NAME')
    for (const part of ['api', 'web']) {
      assert.ok(compose.includes(`/${name}-${part}:\${IMAGE_TAG`), `the stack does not run ${name}-${part}`)
      assert.ok(text.includes(`$IMAGE_NAME-${part}:$IMAGE_TAG`) || new RegExp(`for name in [a-z ]*\\b${part}\\b`).test(text), `the Jenkinsfile does not build ${part}`)
    }
  })
})

describe('in-container.sh', () => {
  const script = file('./jenkins/in-container.sh')
  const hasShell = spawnSync('sh', ['-c', 'exit 0']).status === 0
  const temporary = []
  let dir
  let log
  /** The folders as the shell names them (on Windows that is not how Node does). */
  let root
  let workspace

  after(() => temporary.forEach((path) => rmSync(path, { recursive: true, force: true })))

  beforeEach(() => {
    dir = posix(mkdtempSync(join(tmpdir(), 'senic-jenkins-test-')))
    temporary.push(dir)
    log = `${dir}/docker.log`
    mkdirSync(`${dir}/bin`)
    mkdirSync(`${dir}/workspace`)
    if (hasShell) root = spawnSync('sh', ['-c', 'pwd'], { cwd: dir, encoding: 'utf8' }).stdout.trim()
    workspace = `${root}/workspace`
    // Writes down each call, one argument a line. "image inspect" answers as FAKE_IMAGE_STATUS says,
    // and "inspect" of a container with the mounts in FAKE_MOUNTS.
    writeFileSync(`${dir}/bin/docker`, [
      '#!/bin/sh',
      'for argument in "$@"; do printf \'%s\\n\' "$argument"; done >> "$FAKE_DOCKER_LOG"',
      'echo ---- >> "$FAKE_DOCKER_LOG"',
      'if [ "$1" = image ]; then exit "${FAKE_IMAGE_STATUS:-0}"; fi',
      'if [ "$1" = inspect ]; then [ -n "${FAKE_MOUNTS:-}" ] || exit 1; printf \'%s\\n\' "$FAKE_MOUNTS"; fi',
      'exit 0',
      '',
    ].join('\n'), { mode: 0o755 })
  })

  /** Jenkins' home is the volume "jenkins-home", and Docker's socket is there too, as in the company's Jenkins. */
  const home = () => `volume|jenkins-home|/var/lib/docker/volumes/jenkins-home/_data|${root}\nbind||/var/run/docker.sock|/var/run/docker.sock`

  /** Runs the script in the workspace. Returns its exit code, what it printed, and the calls docker got. */
  function run(args, env = {}) {
    const done = spawnSync('sh', [script, ...args], {
      cwd: `${dir}/workspace`,
      encoding: 'utf8',
      env: { PATH: `${dir}/bin${delimiter}${process.env.PATH}`, FAKE_DOCKER_LOG: log, CI_CONTAINER: 'jenkins-1', FAKE_MOUNTS: home(), ...env },
    })
    let calls = []
    try {
      calls = readFileSync(log, 'utf8').split('----\n').filter(Boolean).map((call) => call.split('\n').filter(Boolean))
    } catch {
      // Docker was never called.
    }
    rmSync(log, { force: true })
    return { status: done.status, output: done.stdout + done.stderr, calls }
  }
  /** The value that follows each `option` in a call. */
  const values = (call, option) => call.flatMap((argument, i) => (argument === option ? [call[i + 1]] : []))
  const started = (calls) => calls.find((call) => call[0] === 'run')

  it('runs the command as this user, in the folder it was called from, with the checkout and nothing else of Jenkins', { skip: !hasShell }, () => {
    const { status, output, calls } = run(['--env', 'A_SECRET', '--env', 'OTHER', '--network', 'net-1', 'node:22', 'sh', '-c', 'echo "two words"'], { A_SECRET: 'never-on-a-command-line' })
    assert.equal(status, 0, output)
    assert.deepEqual(calls.map((call) => call[0]), ['inspect', 'run'])
    assert.equal(calls[0].at(-1), 'jenkins-1')
    const call = started(calls)
    assert.deepEqual(call.slice(0, 3), ['run', '--rm', '--init'])
    assert.deepEqual(call.slice(-4), ['node:22', 'sh', '-c', 'echo "two words"'])
    assert.match(values(call, '--user')[0], /^\d+:\d+$/)
    assert.equal(values(call, '--workdir')[0], workspace)
    assert.deepEqual(values(call, '--network'), ['net-1'])
    // The part of the volume the checkout is in, and the run's temporary folder beside it.
    assert.deepEqual(values(call, '--mount').sort(), [
      `type=volume,source=jenkins-home,destination=${workspace},volume-subpath=workspace`,
      `type=volume,source=jenkins-home,destination=${workspace}@tmp,volume-subpath=workspace@tmp`,
    ])
    // Not the rest of Jenkins' home, and not Docker.
    for (const option of ['--volumes-from', '--volume', '--group-add']) assert.deepEqual(values(call, option), [], option)
    assert.deepEqual(values(call, '--env').filter((name) => !name.includes('=')).sort(), ['A_SECRET', 'OTHER'])
    assert.ok(values(call, '--env').includes('HOME=/tmp'))
    assert.ok(!calls.flat().join(' ').includes('never-on-a-command-line'))
  })

  it('finds the folder on the deepest mount that holds it, a volume or a folder of the host', { skip: !hasShell }, () => {
    const mounts = (lines) => values(started(run(['node:22', 'true'], { FAKE_MOUNTS: lines.join('\n') }).calls), '--mount').sort()
    assert.deepEqual(mounts([`volume|home|/x|${root}`, `volume|work|/y|${workspace}`, `volume|tmp|/z|${workspace}@tmp`]),
      [`type=volume,source=tmp,destination=${workspace}@tmp`, `type=volume,source=work,destination=${workspace}`])
    assert.deepEqual(mounts([`bind||/srv/jenkins/|${root}`]),
      [`type=bind,source=/srv/jenkins/workspace,destination=${workspace}`, `type=bind,source=/srv/jenkins/workspace@tmp,destination=${workspace}@tmp`])
    // A folder whose name only starts the same is not a parent.
    const other = run(['node:22', 'true'], { FAKE_MOUNTS: `volume|other|/x|${root}/work` })
    assert.equal(other.status, 1)
    assert.match(other.output, /is not on a volume of container "jenkins-1"/)
    assert.equal(started(other.calls), undefined)
    const unknown = run(['node:22', 'true'], { FAKE_MOUNTS: '' })
    assert.equal(unknown.status, 1)
    assert.match(unknown.output, /Set CI_CONTAINER/)
    assert.equal(started(unknown.calls), undefined)
  })

  it('gives Docker to the command only with --docker, to a user that is not root', { skip: !hasShell }, () => {
    const socket = `${dir}/docker.sock`
    writeFileSync(socket, '')
    const { status, calls } = run(['--docker', 'tools-image', 'docker', 'ps'], { DOCKER_SOCKET: socket })
    assert.equal(status, 0)
    assert.deepEqual(values(started(calls), '--volume'), [`${socket}:/var/run/docker.sock`])
    assert.match(values(started(calls), '--group-add')[0], /^\d+$/)
    assert.notEqual(values(started(calls), '--user')[0], '0:0')

    const missing = run(['--docker', 'tools-image', 'docker', 'ps'], { DOCKER_SOCKET: `${dir}/nothing-here` })
    assert.equal(missing.status, 1)
    assert.match(missing.output, /no Docker socket/)
    assert.deepEqual(missing.calls, [])
  })

  it('builds its own images from their Dockerfile alone, once, each under its own name', { skip: !hasShell }, () => {
    const dockerfile = readFileSync(file('./jenkins/Dockerfile'), 'utf8')
    const names = new Set()
    for (const stage of ['tools', 'dotnet']) {
      assert.match(dockerfile, new RegExp(`^FROM .+ AS ${stage}$`, 'm'))
      const missing = run([stage, 'node', '--version'], { FAKE_IMAGE_STATUS: '1' })
      assert.equal(missing.status, 0, missing.output)
      assert.deepEqual(missing.calls.map((call) => call[0]), ['image', 'build', 'inspect', 'run'])
      const [inspect, build] = missing.calls
      const image = inspect[2]
      names.add(image)
      assert.match(image, new RegExp(`^senic-ci-${stage}:[0-9a-f]{12}$`))
      // "-" is the Dockerfile from standard input: no folder of this checkout is sent to Docker.
      assert.deepEqual(build, ['build', '--quiet', '--target', stage, '--tag', image, '-'])
      assert.deepEqual(started(missing.calls).slice(-3), [image, 'node', '--version'])

      const there = run([stage, 'node', '--version'])
      assert.deepEqual(there.calls.map((call) => call[0]), ['image', 'inspect', 'run'])
      assert.equal(there.calls[0][2], image)
    }
    assert.equal(names.size, 2)
  })

  it('keeps downloaded packages in Jenkins\' home, and mounts by path when Jenkins is not in a container', { skip: !hasShell }, () => {
    const cache = `${root}/home/caches/senic-ci`
    const inside = started(run(['node:22', 'npm', 'ci'], { JENKINS_HOME: `${root}/home` }).calls)
    assert.ok(values(inside, '--mount').includes(`type=volume,source=jenkins-home,destination=${cache},volume-subpath=home/caches/senic-ci`))
    for (const setting of [`npm_config_cache=${cache}/npm`, `NUGET_PACKAGES=${cache}/nuget`]) assert.ok(values(inside, '--env').includes(setting), setting)

    const outside = run(['node:22', 'npm', 'ci'], { CI_CONTAINER: 'none', JENKINS_HOME: `${root}/home`, FAKE_MOUNTS: '' })
    assert.deepEqual(outside.calls.map((call) => call[0]), ['run'])
    assert.deepEqual(values(started(outside.calls), '--mount').sort(), [cache, workspace, `${workspace}@tmp`].map((folder) => `type=bind,source=${folder},destination=${folder}`).sort())
  })

  it('keeps the packages of a named cache apart, and refuses a name that is a path', { skip: !hasShell }, () => {
    const own = `${root}/home/caches/senic-ci/platform-main`
    const call = started(run(['node:22', 'npm', 'ci'], { JENKINS_HOME: `${root}/home`, CI_CACHE: 'platform-main' }).calls)
    assert.ok(values(call, '--mount').includes(`type=volume,source=jenkins-home,destination=${own},volume-subpath=home/caches/senic-ci/platform-main`))
    for (const setting of [`npm_config_cache=${own}/npm`, `NUGET_PACKAGES=${own}/nuget`]) assert.ok(values(call, '--env').includes(setting), setting)
    // The folder of every other job is not in the container.
    assert.ok(!values(call, '--mount').some((mount) => mount.endsWith('volume-subpath=home/caches/senic-ci')))

    for (const name of ['../secrets', 'a/b', 'Main', 'a,b']) {
      const refused = run(['node:22', 'true'], { JENKINS_HOME: `${root}/home`, CI_CACHE: name })
      assert.equal(refused.status, 1, name)
      assert.match(refused.output, /CI_CACHE is /)
      assert.deepEqual(refused.calls, [])
    }
  })

  it('gives every volume of Jenkins only when told to, for a Docker that cannot mount a part of one', { skip: !hasShell }, () => {
    const { status, calls } = run(['node:22', 'true'], { CI_SHARE: 'home' })
    assert.equal(status, 0)
    assert.deepEqual(calls.map((call) => call[0]), ['run'])
    assert.deepEqual([values(calls[0], '--volumes-from'), values(calls[0], '--mount')], [['jenkins-1'], []])
  })

  it('refuses what it does not know, before Docker is asked anything', { skip: !hasShell }, () => {
    for (const args of [['--privileged', 'node:22', 'true'], ['node:22'], [], ['--env'], ['--network', 'net-1']]) {
      const { status, output, calls } = run(args)
      assert.equal(status, 2, args.join(' '))
      assert.match(output, /Usage:/)
      assert.deepEqual(calls, [])
    }
  })
})
