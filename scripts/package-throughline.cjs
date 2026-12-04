const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const buildDir = path.resolve(__dirname, '../build')
const releaseDir = path.join(buildDir, 'throughline-release')
const release = require('../build/throughline-release/manifest.json')
const payloadDir = path.join(buildDir, 'throughline-payload')

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function readRelease() {
  const archive = fs.readFileSync(path.join(releaseDir, 'throughline.pack.json'))
  assert.equal(digest(archive), release.archiveSha256, 'Throughline release archive checksum mismatch')
  const pack = JSON.parse(archive)
  assert.equal(pack.format, 'throughline.local-pack/v1', 'Unexpected Throughline pack format')
  assert.equal(pack.revision, release.revision, 'Throughline release revision mismatch')
  assert(
    Array.isArray(pack.files) && pack.files.length === release.fileCount,
    'Throughline release file count mismatch'
  )

  const seen = new Set()
  return pack.files.map(({ name, sha256, data }) => {
    const segments = name.split('/')
    assert(
      segments.every((segment) => /^[A-Za-z0-9_.-]+$/.test(segment) && !segment.endsWith('.')),
      `Invalid Throughline release path: ${name}`
    )
    const normalized = name.toLowerCase()
    assert(!seen.has(normalized), `Duplicate Throughline release path: ${name}`)
    seen.add(normalized)
    const bytes = Buffer.from(data, 'base64')
    assert.equal(digest(bytes), sha256, `Throughline release file checksum mismatch: ${name}`)
    return { name, sha256, bytes }
  })
}

function packagedManifest(files) {
  return {
    schema: release.schema,
    version: release.version,
    repository: release.repository,
    revision: release.revision,
    archiveSha256: release.archiveSha256,
    files: files.map(({ name, sha256 }) => ({ path: name, sha256 }))
  }
}

function packageThroughline() {
  const files = readRelease()
  const staging = fs.mkdtempSync(path.join(buildDir, 'throughline-payload-'))
  try {
    for (const { name, bytes } of files) {
      const destination = path.join(staging, name)
      fs.mkdirSync(path.dirname(destination), { recursive: true })
      fs.writeFileSync(destination, bytes)
    }
    fs.writeFileSync(
      path.join(staging, 'release-manifest.json'),
      JSON.stringify(packagedManifest(files), null, 2) + '\n'
    )
    fs.rmSync(payloadDir, { recursive: true, force: true })
    fs.renameSync(staging, payloadDir)
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
  console.log(`Packaged Throughline ${release.version} from ${release.revision} (${files.length} files)`)
}

function verifyPackagedThroughline(directory) {
  const files = readRelease()
  const actual = JSON.parse(fs.readFileSync(path.join(directory, 'release-manifest.json'), 'utf8'))
  assert.deepStrictEqual(
    actual,
    packagedManifest(files),
    'Packaged Throughline manifest does not match the release pin'
  )
  for (const { name, sha256 } of files) {
    assert.equal(
      digest(fs.readFileSync(path.join(directory, name))),
      sha256,
      `Packaged Throughline file mismatch: ${name}`
    )
  }
}

module.exports = { packageThroughline, verifyPackagedThroughline }
if (require.main === module) packageThroughline()
