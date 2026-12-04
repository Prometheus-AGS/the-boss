import path from 'node:path'

import { application } from '@application'

import { toAsarUnpackedPath } from './asar'

export const BOSS_PUBLIC_BINARIES = ['compass', 'rust-mcp-filesystem', 'prometheus', 'pk'] as const

export function isBossPublicBinary(name: string): boolean {
  return BOSS_PUBLIC_BINARIES.some((binary) => binary === name)
}

export function getBossBinaryFilename(name: string): string {
  return process.platform === 'win32' ? `${name}.exe` : name
}

export function getPackagedBossBinary(name: string): string {
  return path.join(
    toAsarUnpackedPath(application.getPath('app.root.resources.binaries')),
    `${process.platform}-${process.arch}`,
    getBossBinaryFilename(name)
  )
}
