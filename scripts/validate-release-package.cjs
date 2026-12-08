const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')

const { verifyPackagedThroughline } = require('./package-throughline.cjs')
const { RETAINED_NATIVE_TOOLS, resolveReleaseProfile } = require('./release-profile.cjs')
const {
  assertPackagedUarPayloadAbsent,
  getPackagedBinaryDirectory,
  verifyAndProbePackagedUarPayload
} = require('./uar-payload-integrity.cjs')

const root = path.resolve(__dirname, '..')
const platformKey = process.argv[2]
const nativePlatformKey = `${process.platform}-${process.arch}`
const version = require('../package.json').version
const profile = resolveReleaseProfile()
const artifacts = require('../build/integration-artifacts.json')
const prometheusVersion = artifacts.tools.find(({ name }) => name === 'prometheus').version
const requireNotarization = process.env.HAS_NOTARIZATION === 'true'
const nativeLaunchTimeout = platformKey.startsWith('darwin-') ? 120_000 : 30_000

if (!profile.supportedPlatforms.includes(platformKey)) {
  throw new Error(`usage: node scripts/validate-release-package.cjs <${profile.supportedPlatforms.join('|')}>`)
}
if (platformKey !== nativePlatformKey) {
  throw new Error(`Release package ${platformKey} must be validated on its native ${nativePlatformKey} runner`)
}

function findArtifact(suffix) {
  const matches = fs
    .readdirSync(path.join(root, 'dist'))
    .filter((name) => name.includes(version) && name.toLowerCase().endsWith(suffix.toLowerCase()))
  if (matches.length !== 1) throw new Error(`Expected one ${platformKey} ${suffix} artifact, found ${matches.length}`)
  return path.join(root, 'dist', matches[0])
}

function verifyPackagedApplication(resourcesDir) {
  const appAsar = path.join(resourcesDir, 'app.asar')
  const appAsarStat = fs.statSync(appAsar, { throwIfNoEntry: false })
  if (!appAsarStat?.isFile() || appAsarStat.size === 0) {
    throw new Error('Packaged application is missing its app.asar payload')
  }

  const swiftBuildCache = path.join(
    resourcesDir, 'app.asar.unpacked', 'node_modules', '@cherrystudio', 'system-speech', 'native', '.build'
  )
  if (fs.existsSync(swiftBuildCache)) throw new Error('Packaged System Speech contains a Swift compiler cache')

  const throughline = path.join(resourcesDir, 'app.asar.unpacked', 'resources', 'prometheus-throughline')
  verifyPackagedThroughline(throughline)

  const binaryDirectory = getPackagedBinaryDirectory(resourcesDir, platformKey)
  for (const name of RETAINED_NATIVE_TOOLS) {
    const tool = artifacts.tools.find((candidate) => candidate.name === name)
    const artifact = tool?.packages?.[platformKey]
    if (!tool || !artifact) throw new Error(`Release manifest is missing ${name} for ${platformKey}`)
    for (const filename of artifact.binaries) {
      const packaged = path.join(binaryDirectory, ...filename.split('/'))
      const stat = fs.statSync(packaged, { throwIfNoEntry: false })
      if (!stat?.isFile() || stat.size === 0) throw new Error(`Packaged ${name} payload is missing: ${filename}`)
    }
    if (name === 'prometheus') {
      const filename = platformKey.startsWith('win32-') ? 'prometheus.exe' : 'prometheus'
      const reported = execFileSync(path.join(binaryDirectory, filename), ['--version'], {
        encoding: 'utf8',
        timeout: nativeLaunchTimeout
      }).trim()
      if (reported !== `prometheus ${tool.version}`) {
        throw new Error(`Packaged Prometheus reported ${reported}, expected ${tool.version}`)
      }
    }
    const marker = path.join(binaryDirectory, `.${name}-version`)
    if (fs.readFileSync(marker, 'utf8').trim() !== tool.version) {
      throw new Error(`Packaged ${name} version marker does not match ${tool.version}`)
    }
  }

  const bundledNode = path.join(binaryDirectory, process.platform === 'win32' ? 'node.exe' : 'node')
  const throughlineCli = path.join(throughline, 'bin', 'throughline.mjs')
  for (const args of [['--help'], ['wiring', 'help']]) {
    execFileSync(bundledNode, [throughlineCli, ...args], { timeout: nativeLaunchTimeout })
  }

  if (profile.uarEnabled) {
    verifyAndProbePackagedUarPayload(resourcesDir, platformKey, {
      allowPlatformSigning: true,
      localUar: profile.localUar
    })
  } else assertPackagedUarPayloadAbsent(resourcesDir, platformKey)
}

function validateStapledTicket(app) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = spawnSync('xcrun', ['stapler', 'validate', app], { encoding: 'utf8', timeout: 60_000 })
    if (result.stdout) process.stdout.write(result.stdout)
    if (result.stderr) process.stderr.write(result.stderr)
    if (result.error) throw result.error
    if (result.status === 0) return
    // Apple CloudKit lost the connection after notarization in release run 38227578387.
    const connectionLost = result.status === 68 && /NSURLErrorDomain Code=-1005\b/.test(`${result.stdout}${result.stderr}`)
    if (!connectionLost || attempt === 3) {
      throw new Error(`Stapler validation failed (status ${result.status}, signal ${result.signal || 'none'})`)
    }
    process.stderr.write(`Apple ticket lookup connection lost; retrying validation (${attempt + 1}/3)\n`)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2_000)
  }
}

function verifyApplicationBundle(app) {
  const info = path.join(app, 'Contents', 'Info.plist')
  execFileSync('plutil', ['-lint', info], { stdio: 'inherit' })
  const executableName = execFileSync('plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', info], {
    encoding: 'utf8'
  }).trim()
  const executable = path.join(app, 'Contents', 'MacOS', executableName)
  const executableStat = fs.statSync(executable, { throwIfNoEntry: false })
  if (!executableStat?.isFile() || executableStat.size === 0 || (executableStat.mode & 0o111) === 0) {
    throw new Error('Mounted DMG contains no usable application executable')
  }
  const sealedResources = path.join(app, 'Contents', '_CodeSignature', 'CodeResources')
  const sealedResourcesStat = fs.statSync(sealedResources, { throwIfNoEntry: false })
  if (!sealedResourcesStat?.isFile() || sealedResourcesStat.size === 0) {
    throw new Error('Mounted DMG application is missing its sealed code resources')
  }
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=4', app], { stdio: 'inherit' })
  if (requireNotarization) {
    validateStapledTicket(app)
    execFileSync('spctl', ['--assess', '--type', 'execute', '--verbose=4', app], { stdio: 'inherit' })
  } else {
    process.stdout.write('Notarization validation skipped because HAS_NOTARIZATION is not true\n')
  }
  verifyPackagedApplication(path.join(app, 'Contents', 'Resources'))
}

function detachMountedImage(mount) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      execFileSync('hdiutil', ['detach', mount], { stdio: 'pipe', timeout: 60_000 })
      return
    } catch {
      if (attempt < 4) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_000)
    }
  }
  execFileSync('hdiutil', ['detach', '-force', mount], { stdio: 'inherit', timeout: 60_000 })
}

function verifyMacCommandPath(app, temporary) {
  const profileRoot = path.join(temporary, 'profile')
  const external = path.join(temporary, 'external')
  fs.mkdirSync(profileRoot)
  fs.mkdirSync(external)
  fs.writeFileSync(path.join(external, 'prometheus'), '#!/bin/sh\necho stale\n', { mode: 0o755 })
  fs.writeFileSync(path.join(external, 'node'), '#!/bin/sh\necho user-node\n', { mode: 0o755 })
  const commands = path.join(fs.realpathSync(profileRoot), 'config', 'commands')
  const env = { ...process.env, THE_BOSS_PROFILE_ROOT: profileRoot }
  const executable = path.join(app, 'Contents', 'MacOS', 'The Boss')
  execFileSync(executable, ['--install-managed-path'], { env, timeout: nativeLaunchTimeout })
  const output = execFileSync('/bin/bash', [
    '--noprofile', '--norc', '-c', 'set -e; . "$1"; command -v prometheus; prometheus --version; node',
    'bash', path.join(profileRoot, 'home', '.bashrc')
  ], {
    env: { ...env, PATH: [external, commands, '/usr/bin', '/bin'].join(':') },
    encoding: 'utf8',
    timeout: nativeLaunchTimeout
  }).trim().split('\n')
  if (output.join('\n') !== [path.join(commands, 'prometheus'), `prometheus ${prometheusVersion}`, 'user-node'].join('\n')) {
    throw new Error(`Unexpected installed shell command resolution: ${output.join(', ')}`)
  }
  execFileSync(executable, ['--remove-managed-path'], { env, timeout: nativeLaunchTimeout })
  if (fs.existsSync(path.join(commands, 'prometheus'))) throw new Error('Managed Prometheus was retained on uninstall')
  process.stdout.write('macOS installed shell PATH and command cleanup verified\n')
}

function validateDmg() {
  const artifact = findArtifact(`-${process.arch}.dmg`)
  execFileSync('hdiutil', ['verify', artifact], { stdio: 'inherit', timeout: 120_000 })
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'the-boss-dmg-'))
  const mount = path.join(temporary, 'mounted')
  fs.mkdirSync(mount)
  let mounted = false
  try {
    execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, artifact], {
      stdio: 'inherit',
      timeout: 120_000
    })
    mounted = true
    const apps = fs
      .readdirSync(mount)
      .filter((name) => name.endsWith('.app'))
      .map((name) => path.join(mount, name))
      .filter((filename) => fs.statSync(filename).isDirectory())
    if (apps.length !== 1) throw new Error(`Expected one application bundle in the DMG, found ${apps.length}`)
    verifyApplicationBundle(apps[0])
    verifyMacCommandPath(apps[0], temporary)
  } finally {
    try {
      if (mounted) detachMountedImage(mount)
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true })
    }
  }
}

function validateWindowsInstaller() {
  const artifact = findArtifact(`-${process.arch}-setup.exe`)
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'the-boss-installer-'))
  const installation = path.join(temporary, 'The Boss')
  try {
    const upgrade = process.env.BOSS_VERIFY_WINDOWS_UPGRADE === 'true' && platformKey === 'win32-x64'
    const previousFilename = 'The-Boss-2.2.53-win-x64-setup.exe'
    const previous = path.join(temporary, previousFilename)
    if (upgrade) {
      execFileSync('gh', [
        'release', 'download', 'v2.2.53', '--repo', 'Prometheus-AGS/the-boss', '--pattern', previousFilename,
        '--dir', temporary
      ], { stdio: 'inherit', timeout: 300_000 })
    }
    const wiring = path.join(__dirname, 'validation', 'verify-windows-installed-commands.ps1')
    const args = [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', wiring,
      '-Installer', artifact, '-Installation', installation, '-PrometheusVersion', prometheusVersion,
      '-NodeExecutable', process.execPath, '-Validator', __filename, '-PlatformKey', platformKey
    ]
    if (upgrade) args.push('-PreviousInstaller', previous)
    execFileSync('powershell.exe', args, { stdio: 'inherit', timeout: 600_000 })
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true })
  }
}

if (process.argv[3]) verifyPackagedApplication(process.argv[3])
else if (platformKey.startsWith('darwin-')) validateDmg()
else validateWindowsInstaller()

process.stdout.write(`Validated ${platformKey} installer and ${profile.id} application image\n`)
