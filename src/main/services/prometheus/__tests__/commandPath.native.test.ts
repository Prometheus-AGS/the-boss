import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const paths = vi.hoisted(() => ({ root: '' }))

vi.mock('@application', () => ({
  application: {
    getPath: (key: string) => {
      const map: Record<string, string> = {
        'feature.prometheus.commands': `${paths.root}/commands`,
        'feature.prometheus.commands.legacy': `${paths.root}/legacy-commands`,
        'feature.prometheus.commands.registration_file': `${paths.root}/config/path-registration.json`,
        'feature.prometheus.commands.rc_backups': `${paths.root}/rc-backups`,
        'app.root.resources.binaries': `${paths.root}/bundle`,
        'cherry.bin': `${paths.root}/bin`,
        'sys.home': `${paths.root}/home`,
        'external.shell.home': `${paths.root}/home`,
        'app.exe_file': `${paths.root}/app/The Boss`
      }
      return map[key]
    }
  }
}))
vi.mock('../miniCommands', () => ({ installMiniCommands: vi.fn(async () => undefined) }))
vi.mock('../integrationConfig', () => ({ integrationDirectory: () => `${paths.root}/integration` }))
vi.mock('../integrationProcess', () => ({ runIntegrationProcess: vi.fn() }))

import { commandPathInstalled, installCommandPath } from '../commandPath'

const tools = ['compass', 'rust-mcp-filesystem', 'prometheus', 'pk']
const bundled = () => path.join(paths.root, 'bundle', `${process.platform}-${process.arch}`)

describe.skipIf(process.platform === 'win32')('installCommandPath', { tags: ['native/macos'] }, () => {
  const originalPath = process.env.PATH

  beforeEach(async () => {
    paths.root = await fs.mkdtemp(path.join(os.tmpdir(), 'boss-command-path-'))
    await fs.mkdir(path.join(paths.root, 'bin'), { recursive: true })
    await fs.mkdir(path.join(paths.root, 'home'), { recursive: true })
    await fs.mkdir(bundled(), { recursive: true })
    for (const tool of [...tools, 'node']) {
      await fs.writeFile(path.join(paths.root, 'bin', tool), '#!/bin/sh\necho stale\n')
      await fs.writeFile(path.join(bundled(), tool), `#!/bin/sh\necho ${tool}\n`)
    }
  })

  afterEach(async () => {
    process.env.PATH = originalPath
    await fs.rm(paths.root, { recursive: true, force: true })
  })

  it('installs every tool as an executable file', async () => {
    await installCommandPath()

    for (const tool of tools) {
      const stat = await fs.stat(path.join(paths.root, 'commands', tool))
      expect(stat.mode & 0o111).not.toBe(0)
    }
  })

  it('leaves current executables intact when bytes match', async () => {
    await installCommandPath()
    const before = await Promise.all(
      tools.map(async (tool) => (await fs.stat(path.join(paths.root, 'commands', tool))).ino)
    )

    await installCommandPath()
    const after = await Promise.all(
      tools.map(async (tool) => (await fs.stat(path.join(paths.root, 'commands', tool))).ino)
    )

    after.forEach((inode, index) => expect(inode, tools[index]).toBe(before[index]))
  })

  it('replaces the installed content with the bundled content on reinstall', async () => {
    await installCommandPath()
    await fs.writeFile(path.join(bundled(), 'prometheus'), '#!/bin/sh\necho updated\n')

    await installCommandPath()

    expect(await fs.readFile(path.join(paths.root, 'commands', 'prometheus'), 'utf8')).toContain('updated')
  })

  it('reports a stale registration and preserves a separately replaced command file', async () => {
    await installCommandPath()
    const target = path.join(paths.root, 'commands', 'prometheus')
    await fs.writeFile(target, '#!/bin/sh\necho independent\n')
    expect(await commandPathInstalled()).toBe(false)
    await expect(installCommandPath()).rejects.toThrow('Unregistered command')
    expect(await fs.readFile(target, 'utf8')).toContain('independent')
  })

  it('leaves no temporary files in the commands directory', async () => {
    await installCommandPath()
    await installCommandPath()

    const entries = await fs.readdir(path.join(paths.root, 'commands'))
    expect(entries.filter((entry) => entry.endsWith('.tmp'))).toEqual([])
  })

  it('puts the packaged executable first when the managed directory was already late on PATH', async () => {
    const home = path.join(paths.root, 'home')
    const external = path.join(paths.root, 'external')
    const commands = path.join(paths.root, 'commands')
    await fs.mkdir(external)
    await fs.writeFile(path.join(external, 'prometheus'), '#!/bin/sh\necho external\n', { mode: 0o755 })
    await fs.writeFile(path.join(external, 'node'), '#!/bin/sh\necho external-node\n', { mode: 0o755 })
    await installCommandPath()
    const output = execFileSync(
      '/bin/bash',
      ['--noprofile', '--norc', '-c', '. "$1"; prometheus; node', 'bash', path.join(home, '.bashrc')],
      { env: { PATH: `${external}:${commands}:/usr/bin:/bin` }, encoding: 'utf8' }
    )
    expect(output.trim()).toBe('prometheus\nexternal-node')
  })

  it('writes the PATH block into the redirected home directory only', async () => {
    await installCommandPath()

    const zshrc = await fs.readFile(path.join(paths.root, 'home', '.zshrc'), 'utf8')
    expect(zshrc).toContain('# The Boss managed commands')
    expect(zshrc).toContain(path.join(paths.root, 'commands'))
  })
})
