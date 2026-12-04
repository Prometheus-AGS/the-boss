import { execFile } from 'node:child_process'
import type * as NodeUtil from 'node:util'

import { expect, it, vi } from 'vitest'

const execute = vi.hoisted(() => vi.fn())

vi.mock('node:util', async (importOriginal) => {
  const original = await importOriginal<typeof NodeUtil>()
  return {
    ...original,
    promisify: (fn: typeof execFile) => (fn === execFile ? execute : original.promisify(fn))
  }
})

vi.mock('../integrationProcess', () => ({
  runIntegrationProcess: vi.fn(async () => '#< CLIXML\r\n{"added":true,"first":true,"conflicts":[]}\r\n')
}))

import { updateWindowsCommandPath } from '../windowsCommandPath'

it('reads the PATH state from stdout when PowerShell also writes diagnostic output', async () => {
  const state = { added: true, first: true, conflicts: [] }
  execute.mockResolvedValue({ stdout: JSON.stringify(state), stderr: '#< CLIXML\r\n<Objs/>\r\n' })

  await expect(updateWindowsCommandPath('C:\\Users\\test\\.the-boss\\commands', 'install')).resolves.toEqual(state)
})
