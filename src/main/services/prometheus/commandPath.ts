import fs from 'node:fs/promises'
import path from 'node:path'

import { application } from '@application'
import { loggerService } from '@logger'
import { mergePathPrefixes } from '@main/utils/binaryEnv'
import { BOSS_PUBLIC_BINARIES, getBossBinaryFilename, getPackagedBossBinary } from '@main/utils/bossCommandBinaries'
import { atomicWriteFile } from '@main/utils/file'
import { installThroughlinePack } from '@main/utils/throughlinePack'
import { AbsoluteFilePathSchema } from '@shared/types/file'

import {
  type CommandDigests,
  commandDigest,
  installPublicBinaries,
  removeOwnedCommandShims,
  retireOldCommandFiles
} from './commandFiles'
import { integrationDirectory } from './integrationConfig'
import { installMiniCommands } from './miniCommands'
import { shellRcContainsBlock, updateShellRcFile, withShellRcLock } from './shellRcFile'
import { updateWindowsCommandPath } from './windowsCommandPath'

const logger = loggerService.withContext('CommandPath')
const marker = '# The Boss managed commands'
const endMarker = '# End The Boss managed commands'
const registrationFile = () => application.getPath('feature.prometheus.commands.registration_file')
const legacyRegistrationFile = () => path.join(integrationDirectory(), 'path-registration.json')
type Registration = {
  directory: string
  added: boolean
  files: string[]
  digests?: CommandDigests
  conflicts?: string[]
}

async function readRegistration(file: string): Promise<Registration | undefined> {
  try {
    const value: unknown = JSON.parse(await fs.readFile(file, 'utf8'))
    const record = value as Partial<Registration> | null
    const expected = application.getPath(
      file === registrationFile() ? 'feature.prometheus.commands' : 'feature.prometheus.commands.legacy'
    )
    const normalize = (directory: string) =>
      process.platform === 'win32' ? path.resolve(directory).toLowerCase() : path.resolve(directory)
    if (
      !record ||
      typeof record.directory !== 'string' ||
      !path.isAbsolute(record.directory) ||
      normalize(record.directory) !== normalize(expected) ||
      typeof record.added !== 'boolean' ||
      !Array.isArray(record.files) ||
      !record.files.every((entry) => typeof entry === 'string')
    ) {
      throw new Error('Managed command registration has an invalid or foreign directory; no cleanup performed')
    }
    const digests = record.digests
    if (
      digests !== undefined &&
      (!digests ||
        typeof digests !== 'object' ||
        !Object.entries(digests).every(
          ([name, hash]) =>
            BOSS_PUBLIC_BINARIES.map(getBossBinaryFilename).includes(name) && /^[a-f0-9]{64}$/u.test(hash)
        ))
    ) {
      throw new Error('Managed command registration contains invalid executable checksums')
    }
    return { directory: expected, added: record.added, files: record.files, digests }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

function shellBlocks(directory: string): Map<string, string> {
  const quoted = `'${directory.replace(/'/g, `'"'"'`)}'`
  const shell = `if [ -d ${quoted} ]; then
  _boss_commands=${quoted}
  _boss_path=\${PATH-}:
  _boss_new_path=$_boss_commands
  while [ -n "$_boss_path" ]; do
    _boss_entry=\${_boss_path%%:*}
    _boss_path=\${_boss_path#*:}
    if [ "$_boss_entry" != "$_boss_commands" ]; then
      _boss_new_path="$_boss_new_path:$_boss_entry"
    fi
  done
  export PATH="$_boss_new_path"
  unset _boss_commands _boss_path _boss_new_path _boss_entry
fi`
  const home = application.getPath('external.shell.home')
  return new Map(
    [
      ['.profile', shell],
      ['.bashrc', shell],
      ['.bash_profile', shell],
      ['.zprofile', shell],
      ['.zshrc', shell],
      [
        path.join('.config', 'fish', 'conf.d', 'the-boss.fish'),
        `if test -d ${quoted}\n  fish_add_path --path --move --prepend ${quoted}\nend`
      ]
    ].map(([relative, command]) => [path.join(home, relative), `${marker}\n${command}\n${endMarker}`])
  )
}

async function retireLegacyCleanup(directory: string): Promise<void> {
  const file = path.join(directory, 'remove-registration.cjs')
  let content: string
  try {
    content = await fs.readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  if (
    !content.startsWith("const fs=require('node:fs');") ||
    !content.includes('registration.files') ||
    !content.includes('fs.writeFileSync(filename,text.slice')
  )
    return
  await atomicWriteFile(
    AbsoluteFilePathSchema.parse(file),
    '// Retired: shell startup must never modify user shell files.\nprocess.exit(0);\n',
    { mode: 0o600 }
  )
}

async function assertCommandDirectory(directory: string): Promise<void> {
  const entry = await fs.lstat(directory)
  if (!entry.isDirectory()) throw new Error(`Expected a regular managed command directory: ${directory}`)
}

async function writeRegistration(file: string, registration: Registration): Promise<void> {
  const serialized = JSON.stringify(registration)
  const current = await fs.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (current !== serialized) await atomicWriteFile(AbsoluteFilePathSchema.parse(file), serialized, { mode: 0o600 })
}

export async function commandPathInstalled(): Promise<boolean> {
  try {
    const value = await readRegistration(registrationFile())
    const directory = application.getPath('feature.prometheus.commands')
    if (!value?.digests) return false
    await assertCommandDirectory(directory)
    const current = await Promise.all(
      BOSS_PUBLIC_BINARIES.map(async (name) => {
        const filename = getBossBinaryFilename(name)
        const expected = value.digests?.[filename]
        if (!expected) return false
        const [packaged, installed] = await Promise.all([
          commandDigest(getPackagedBossBinary(name)),
          commandDigest(path.join(directory, filename))
        ])
        return expected === packaged && expected === installed
      })
    )
    if (!current.every(Boolean)) return false
    if (process.platform === 'win32') {
      const state = await updateWindowsCommandPath(directory, 'inspect')
      return state.first && state.conflicts.length === 0
    }
    return (
      await Promise.all([...shellBlocks(directory)].map(([file, block]) => shellRcContainsBlock(file, block)))
    ).every(Boolean)
  } catch {
    return false
  }
}

export async function installCommandPath(options: { strict?: boolean; nativeOnly?: boolean } = {}): Promise<void> {
  const file = registrationFile()
  await withShellRcLock(file, async () => {
    const directory = application.getPath('feature.prometheus.commands')
    await fs.mkdir(directory, { recursive: true, mode: 0o700 })
    await assertCommandDirectory(directory)
    const prior = await readRegistration(file)
    const legacy = await readRegistration(legacyRegistrationFile())
    await retireLegacyCleanup(directory)
    const registration: Registration = prior ?? { directory, added: false, files: [] }
    registration.digests = await installPublicBinaries(directory, prior?.digests, Boolean(prior && !prior.digests))
    await retireOldCommandFiles(directory, {}, { legacy: prior !== undefined, remove: false })
    const failures: Error[] = []
    if (process.platform === 'win32') {
      const state = await updateWindowsCommandPath(
        directory,
        'install',
        legacy?.added && legacy.directory !== directory ? legacy.directory : ''
      )
      registration.added ||= state.added
      registration.conflicts = state.conflicts
      if (state.conflicts.length) {
        failures.push(new Error(`Windows machine PATH takes precedence for: ${state.conflicts.join(', ')}`))
      }
    } else {
      registration.files = [...shellBlocks(directory).keys()]
      for (const [shellFile, block] of shellBlocks(directory)) {
        try {
          await updateShellRcFile(shellFile, block, application.getPath('feature.prometheus.commands.rc_backups'))
        } catch (error) {
          const failure = error as Error
          logger.warn('Shell PATH registration requires repair', { file: shellFile, error: failure.message })
          failures.push(failure)
        }
      }
      registration.added = failures.length === 0
    }
    await writeRegistration(file, registration)
    if (legacy && legacy.directory !== directory) {
      try {
        await assertCommandDirectory(legacy.directory)
        await retireLegacyCleanup(legacy.directory)
        await removeOwnedCommandShims(legacy.directory)
        await retireOldCommandFiles(legacy.directory, legacy.digests ?? {}, { legacy: true, remove: true })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      await fs.rm(legacyRegistrationFile(), { force: true })
    }
    if (!options.nativeOnly) {
      await installMiniCommands(directory)
      await installThroughlinePack()
    }
    Object.assign(
      process.env,
      mergePathPrefixes(
        Object.fromEntries(
          Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)
        ),
        [directory]
      )
    )
    if (failures.length) {
      const detail = failures.map((failure) => failure.message).join('\n')
      if (options.strict) throw new AggregateError(failures, detail)
      logger.warn(detail)
    }
  })
}

export async function removeCommandPath(): Promise<void> {
  await withShellRcLock(registrationFile(), async () => {
    const registrations = (
      await Promise.all([registrationFile(), legacyRegistrationFile()].map(readRegistration))
    ).filter((value): value is Registration => value !== undefined)
    for (const registration of registrations) {
      if (process.platform === 'win32' && registration.added) {
        await updateWindowsCommandPath(registration.directory, 'remove')
      }
      try {
        await assertCommandDirectory(registration.directory)
        await retireLegacyCleanup(registration.directory)
        await removeOwnedCommandShims(registration.directory)
        await retireOldCommandFiles(registration.directory, registration.digests ?? {}, { legacy: true, remove: true })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    if (registrations.length) {
      const privateBin = application.getPath('cherry.bin')
      try {
        await assertCommandDirectory(privateBin)
        await removeOwnedCommandShims(privateBin)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    if (process.platform !== 'win32' && registrations.length) {
      for (const shellFile of shellBlocks(application.getPath('feature.prometheus.commands')).keys()) {
        await updateShellRcFile(shellFile, null, application.getPath('feature.prometheus.commands.rc_backups'))
      }
    }
    await fs.rm(registrationFile(), { force: true })
    await fs.rm(legacyRegistrationFile(), { force: true })
  })
}
