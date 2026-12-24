import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'

const require = createRequire(import.meta.url)
const {
    nodeBinaryName,
    resolveExtractedRoot,
    prepareStagingDirectory,
    validatePackage,
    waitForExit,
    restoreEntries,
    installStaged,
    isPortInUse,
    runUnixRestartFallback,
    applyUnixPortableUpdate,
    stagePortableUpdate,
    stageWindowsUpdate,
    cleanupUpdateLeftovers,
    buildWindowsConsoleStartCommand,
} = require('./portable-update.cjs')
const temporaryRoots: string[] = []

function temporaryRoot() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'risubard-update-test-'))
    temporaryRoots.push(root)
    return root
}

function write(root: string, name: string, content: string) {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
}

function packageFixture(root: string, version = '0.9.35') {
    write(root, 'package.json', JSON.stringify({ version, dependencies: { express: '*' } }))
    write(root, 'dist/index.html', version)
    write(root, 'server/node/server.cjs', "require('express')")
    write(root, 'node_modules/express/package.json', JSON.stringify({ name: 'express', main: 'index.js' }))
    write(root, 'node_modules/express/index.js', 'module.exports = function express() {}')
}

function installationFixture() {
    const root = temporaryRoot()
    packageFixture(root, '0.9.34')
    packageFixture(path.join(root, '.update-tmp/staged'))
    write(root, 'save/characters.json', 'keep my characters')
    write(root, '.installed-version', 'v0.9.34')
    return root
}

const readVersion = (root: string) => JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version

afterEach(() => {
    vi.restoreAllMocks()
    for (const root of temporaryRoots.splice(0)) {
        if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('risubard-update-test-')) {
            throw new Error('Refusing to remove unexpected fixture path')
        }
        fs.rmSync(root, { recursive: true, force: true })
    }
})

describe('portable package verification', () => {
    test('loads express in a real subprocess and returns the packaged version', () => {
        const root = temporaryRoot()
        packageFixture(root)
        expect(validatePackage(root)).toBe('0.9.35')
    })

    test('rejects a missing runtime dependency', () => {
        const root = temporaryRoot()
        packageFixture(root)
        fs.rmSync(path.join(root, 'node_modules/express'), { recursive: true })
        expect(() => validatePackage(root)).toThrow(/express/)
    })

    test('rejects express resolved from a parent installation', () => {
        const parent = temporaryRoot()
        packageFixture(parent)
        const root = path.join(parent, 'nested-installation')
        packageFixture(root)
        fs.rmSync(path.join(root, 'node_modules/express'), { recursive: true })
        expect(() => validatePackage(root)).toThrow(/express/)
    })

    test('rejects a dependency whose entry exists but cannot actually load', () => {
        const root = temporaryRoot()
        packageFixture(root)
        write(root, 'node_modules/express/index.js', "require('./missing-transitive-dependency')")
        expect(() => validatePackage(root)).toThrow(/missing-transitive-dependency/)
    })
})

describe('portable installation transaction', () => {
    test('does not roll back a running server if writing the version marker fails', async () => {
        const root = installationFixture()
        const child = { pid: 123 }
        const originalWrite = fs.writeFileSync
        const logs: string[] = []
        const result = await installStaged(root, {
            verify: readVersion,
            start: async () => {
                vi.spyOn(fs, 'writeFileSync').mockImplementation((file, ...args) => {
                    if (String(file) === path.join(root, '.installed-version')) throw new Error('metadata write denied')
                    return originalWrite(file, ...args)
                })
                return child
            },
            log: (line: string) => logs.push(line),
        })
        expect(result).toBe(child)
        expect(readVersion(root)).toBe('0.9.35')
        expect(fs.existsSync(path.join(root, '.update-tmp/backup/package.json'))).toBe(true)
        expect(logs.join('\n')).toContain('metadata write denied')
    })

    test('marks success and removes the backup only after the new server starts', async () => {
        const root = installationFixture()
        write(root, '아치브 센터/nested/archive.bin', 'user archive')
        write(root, 'personal.txt', 'user notes')
        const child = { pid: 123 }
        const start = vi.fn(async () => {
            expect(readVersion(root)).toBe('0.9.35')
            expect(fs.existsSync(path.join(root, '.update-tmp/backup/package.json'))).toBe(true)
            expect(fs.readFileSync(path.join(root, '.installed-version'), 'utf8')).toBe('v0.9.34')
            return child
        })
        expect(await installStaged(root, { verify: readVersion, start })).toBe(child)
        expect(start).toHaveBeenCalledOnce()
        expect(fs.readFileSync(path.join(root, '.installed-version'), 'utf8')).toBe('v0.9.35')
        expect(fs.readFileSync(path.join(root, 'save/characters.json'), 'utf8')).toBe('keep my characters')
        expect(fs.existsSync(path.join(root, '.update-tmp'))).toBe(false)
        expect(fs.readFileSync(path.join(root, '아치브 센터/nested/archive.bin'), 'utf8')).toBe('user archive')
        expect(fs.readFileSync(path.join(root, 'personal.txt'), 'utf8')).toBe('user notes')
    })

    test('rejects an invalid staged package before moving any installed file', async () => {
        const root = installationFixture()
        const start = vi.fn()
        await expect(installStaged(root, {
            verify: () => { throw new Error('Missing express') }, start,
        })).rejects.toThrow('Missing express')
        expect(readVersion(root)).toBe('0.9.34')
        expect(fs.existsSync(path.join(root, '.update-tmp/backup'))).toBe(false)
        expect(start).not.toHaveBeenCalled()
    })

    test('restores old files after startup failure and preserves saves and diagnostics', async () => {
        const root = installationFixture()
        write(root, '.update-tmp/staged/new-file.txt', 'new version only')
        const logs: string[] = []
        await expect(installStaged(root, {
            verify: readVersion,
            start: async () => { throw new Error('server failed to start') },
            log: (line: string) => logs.push(line),
        })).rejects.toThrow('server failed to start')
        expect(readVersion(root)).toBe('0.9.34')
        expect(fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')).toBe('0.9.34')
        expect(fs.readFileSync(path.join(root, '.installed-version'), 'utf8')).toBe('v0.9.34')
        expect(fs.readFileSync(path.join(root, 'save/characters.json'), 'utf8')).toBe('keep my characters')
        expect(fs.existsSync(path.join(root, 'new-file.txt'))).toBe(false)
        expect(JSON.parse(fs.readFileSync(path.join(root, '.update-tmp/install-state.json'), 'utf8')).phase).toBe('rolled-back')
        expect(logs.join('\n')).toContain('server failed to start')
    })

    test('refuses to overwrite an earlier recovery backup', async () => {
        const root = installationFixture()
        write(root, '.update-tmp/backup/precious.txt', 'earlier installation')
        await expect(installStaged(root, { verify: readVersion })).rejects.toThrow('Previous backup exists')
        expect(fs.readFileSync(path.join(root, '.update-tmp/backup/precious.txt'), 'utf8')).toBe('earlier installation')
        expect(readVersion(root)).toBe('0.9.34')
    })

    test('retains the only backup when recovery cannot rename a locked entry', () => {
        const root = temporaryRoot()
        const backup = path.join(root, '.update-tmp/backup')
        write(backup, 'package.json', 'original package')
        write(root, 'package.json', 'new package')
        const rename = fs.renameSync
        vi.spyOn(fs, 'renameSync').mockImplementation((source, destination) => {
            if (String(source) === path.join(backup, 'package.json')) throw new Error('EPERM: locked entry')
            return rename(source, destination)
        })
        expect(() => restoreEntries(root, backup, ['package.json'])).toThrow('Recovery incomplete')
        expect(fs.readFileSync(path.join(backup, 'package.json'), 'utf8')).toBe('original package')
    })
})

describe('Windows update staging failures', () => {
    test('removes incomplete staging after a copy failure so the update can be retried', async () => {
        const root = temporaryRoot()
        vi.spyOn(fs.promises, 'cp').mockRejectedValueOnce(new Error('copy failed'))
        await expect(stageWindowsUpdate(root, path.join(root, 'source'), process.pid)).rejects.toThrow('copy failed')
        expect(fs.existsSync(path.join(root, '.update-tmp'))).toBe(false)
    })

    test('removes staging after package validation fails without touching installed files', async () => {
        const root = temporaryRoot()
        packageFixture(root, '0.9.34')
        const source = temporaryRoot()
        packageFixture(source)
        // A missing bundled Node prevents package validation before any helper is launched.
        await expect(stageWindowsUpdate(root, source, process.pid)).rejects.toThrow()
        expect(fs.existsSync(path.join(root, '.update-tmp'))).toBe(false)
        expect(readVersion(root)).toBe('0.9.34')
    })

    test('preserves an existing recovery directory when staging is requested again', async () => {
        const root = temporaryRoot()
        write(root, '.update-tmp/backup/precious.txt', 'only recovery copy')
        await expect(stageWindowsUpdate(root, root, process.pid)).rejects.toThrow()
        expect(fs.readFileSync(path.join(root, '.update-tmp/backup/precious.txt'), 'utf8')).toBe('only recovery copy')
    })
})

describe('update temp folder cleanup', () => {
    const DAY = 24 * 60 * 60 * 1000

    function leftovers() {
        const tmp = temporaryRoot()
        write(tmp, 'risu-update-1700000000000/extracted/app/file.js', 'x')
        write(tmp, 'risubard-updater-Ab12Cd/node.exe', 'x')
        write(tmp, 'risu-update-backup/keep.txt', 'not ours')
        write(tmp, 'risubard-updater-toolong/keep.txt', 'not ours')
        write(tmp, 'risu-update-1700000000001', 'a file, not a folder')
        return tmp
    }

    test('keeps folders that may belong to an update still in progress', () => {
        const tmp = leftovers()
        expect(cleanupUpdateLeftovers(tmp, Date.now())).toEqual([])
        expect(fs.existsSync(path.join(tmp, 'risu-update-1700000000000/extracted/app/file.js'))).toBe(true)
    })

    test('removes only day-old self-update folders', () => {
        const tmp = leftovers()
        expect(cleanupUpdateLeftovers(tmp, Date.now() + 2 * DAY).sort())
            .toEqual(['risu-update-1700000000000', 'risubard-updater-Ab12Cd'])
        expect(fs.readdirSync(tmp).sort())
            .toEqual(['risu-update-1700000000001', 'risu-update-backup', 'risubard-updater-toolong'])
    })

    test('treats a recently written download as active even in an old folder', () => {
        const tmp = temporaryRoot()
        const dir = path.join(tmp, 'risu-update-1')
        write(dir, 'RisuBard.zip', 'partial')
        const old = new Date(Date.now() - 2 * DAY)
        fs.utimesSync(dir, old, old)
        expect(cleanupUpdateLeftovers(tmp, Date.now())).toEqual([])
        expect(fs.existsSync(path.join(dir, 'RisuBard.zip'))).toBe(true)
    })

    test('leaves a running helper folder whole when its node.exe is locked', () => {
        const tmp = leftovers()
        const rm = fs.rmSync
        vi.spyOn(fs, 'rmSync').mockImplementation((target, options) => {
            if (path.basename(String(target)) === 'node.exe') throw new Error('EBUSY: locked')
            return rm(target, options)
        })
        expect(cleanupUpdateLeftovers(tmp, Date.now() + 2 * DAY)).toEqual(['risu-update-1700000000000'])
        expect(fs.existsSync(path.join(tmp, 'risubard-updater-Ab12Cd/node.exe'))).toBe(true)
    })

    test('the install helper removes the download after the server exits, even when installation stops', async () => {
        const root = temporaryRoot()
        const download = path.join(root, 'risu-update-1')
        write(download, 'extracted/app/file.js', 'x')
        const exited = spawn(process.execPath, ['-e', ''])
        await new Promise(resolve => exited.once('exit', resolve))
        const helper = spawn(process.execPath, [require.resolve('./portable-update.cjs'), '--install', root, String(exited.pid), download])
        expect(await new Promise(resolve => helper.once('exit', resolve))).toBe(1)
        expect(fs.existsSync(download)).toBe(false)
        expect(fs.readFileSync(path.join(root, 'update.log'), 'utf8')).toContain('Update stopped')
    })
})

describe('server exit gate', () => {
    test('times out while the parent process is still alive', async () => {
        await expect(waitForExit(process.pid, 1)).rejects.toThrow('Server did not exit; installation was not changed')
    })

    test('rejects invalid process IDs', async () => {
        await expect(waitForExit(0)).rejects.toThrow('Invalid server process ID')
    })
})

describe('Windows replacement console command', () => {
    test('launches a visible console window by default and hides it only when requested', () => {
        const visible = buildWindowsConsoleStartCommand(false)
        expect(visible).toContain('Start-Process')
        expect(visible).not.toContain('-WindowStyle Hidden')
        expect(buildWindowsConsoleStartCommand(true)).toContain('-WindowStyle Hidden')
    })
})

describe('cross-platform portable self-update hardening', () => {
    test('selects the platform bundled node binary name', () => {
        expect(nodeBinaryName('win32')).toBe('node.exe')
        expect(nodeBinaryName('darwin')).toBe('node')
        expect(nodeBinaryName('linux')).toBe('node')
    })

    test('resolveExtractedRoot ignores macOS metadata entries next to the release folder', () => {
        const extracted = temporaryRoot()
        write(extracted, 'RisuBard-v1.1.9-macos-arm64/package.json', '{}')
        write(extracted, '._RisuBard-v1.1.9-macos-arm64', 'appledouble')
        write(extracted, '.DS_Store', 'finder')
        write(extracted, '__MACOSX/RisuBard-v1.1.9-macos-arm64/._package.json', 'appledouble')
        expect(resolveExtractedRoot(extracted)).toBe(path.join(extracted, 'RisuBard-v1.1.9-macos-arm64'))
    })

    test('clears a stale half-deleted backup left behind by an already finalized installation without restoring it over node_modules', async () => {
        const root = temporaryRoot()
        packageFixture(root, '1.1.8')
        write(root, '.installed-version', 'v1.1.8')
        // Simulates old Unix self-update where unawaited fs.rm(.update-tmp) was cut short by process.exit(0)
        // leaving a half-deleted backup with missing node_modules.
        write(root, '.update-tmp/backup/package.json', JSON.stringify({ version: '1.1.7' }))
        write(root, '.update-tmp/backup/node_modules/.partial', 'broken')

        const tmp = await prepareStagingDirectory(root)
        expect(tmp).toBe(path.join(root, '.update-tmp'))
        expect(fs.existsSync(path.join(tmp, 'backup'))).toBe(false)
        expect(readVersion(root)).toBe('1.1.8')
        expect(fs.existsSync(path.join(root, 'node_modules/express/package.json'))).toBe(true)
        expect(fs.readdirSync(root).some(name => name.startsWith('.update-stale-'))).toBe(false)
    })

    test('clears .update-tmp after a completed or cleanly rolled-back update when the installed package is healthy', async () => {
        for (const phase of ['complete', 'rolled-back'] as const) {
            const root = temporaryRoot()
            packageFixture(root, '1.1.8')
            write(root, '.installed-version', 'v1.1.8')
            fs.mkdirSync(path.join(root, '.update-tmp/backup'), { recursive: true })
            write(root, '.update-tmp/install-state.json', JSON.stringify({ version: '1.1.9', phase }))
            if (phase === 'complete') {
                write(root, '.update-tmp/backup/package.json', JSON.stringify({ version: '1.1.7' }))
            }
            await prepareStagingDirectory(root)
            expect(fs.existsSync(path.join(root, '.update-tmp/backup'))).toBe(false)
            expect(fs.existsSync(path.join(root, '.update-tmp/install-state.json'))).toBe(false)
        }
    })

    test('refuses to discard an unfinalized or non-empty rolled-back backup', async () => {
        const root = temporaryRoot()
        packageFixture(root, '1.1.8')
        write(root, '.installed-version', 'v1.1.7')
        write(root, '.update-tmp/backup/package.json', JSON.stringify({ version: '1.1.7' }))
        await expect(prepareStagingDirectory(root)).rejects.toThrow('Previous update backup exists')
        expect(fs.existsSync(path.join(root, '.update-tmp/backup/package.json'))).toBe(true)

        const partialRollback = temporaryRoot()
        packageFixture(partialRollback, '1.1.8')
        write(partialRollback, '.installed-version', 'v1.1.8')
        write(partialRollback, '.update-tmp/backup/node_modules/express/package.json', '{}')
        write(partialRollback, '.update-tmp/install-state.json', JSON.stringify({ version: '1.1.9', phase: 'rolled-back' }))
        await expect(prepareStagingDirectory(partialRollback)).rejects.toThrow('Previous update backup exists')
        expect(fs.existsSync(path.join(partialRollback, '.update-tmp/backup/node_modules/express/package.json'))).toBe(true)
    })

    test('stagePortableUpdate copies staged packages with verbatimSymlinks enabled', async () => {
        const root = temporaryRoot()
        const source = temporaryRoot()
        packageFixture(source, '1.1.9')
        const cpSpy = vi.spyOn(fs.promises, 'cp').mockRejectedValueOnce(new Error('stop after cp check'))
        await expect(stagePortableUpdate(root, source, process.pid)).rejects.toThrow('stop after cp check')
        expect(cpSpy).toHaveBeenCalledWith(
            source,
            path.join(root, '.update-tmp', 'staged'),
            expect.objectContaining({ recursive: true, verbatimSymlinks: true }),
        )
        expect(fs.existsSync(path.join(root, '.update-tmp'))).toBe(false)
    })

    test('rejects a syntax-corrupted server.cjs before replacing files', () => {
        const root = temporaryRoot()
        packageFixture(root)
        write(root, 'server/node/server.cjs', 'function broken( {')
        expect(() => validatePackage(root)).toThrow()
    })

    test('applyUnixPortableUpdate swaps staged files atomically before exit, preserves user files/certs, and removes .update-tmp', async () => {
        const root = temporaryRoot()
        const source = temporaryRoot()
        packageFixture(root, '1.1.9')
        write(root, '.installed-version', 'v1.1.9')
        write(root, 'save/characters.json', 'keep saves')
        write(root, 'personal.txt', 'keep user file')
        write(root, 'server/node/ssl/certificate/cert.pem', 'keep cert')
        packageFixture(source, '1.1.10')
        write(source, 'bin/node', 'new-node-binary')

        const result = await applyUnixPortableUpdate(root, source, { verify: readVersion })
        expect(result.version).toBe('1.1.10')
        expect(readVersion(root)).toBe('1.1.10')
        expect(fs.readFileSync(path.join(root, '.installed-version'), 'utf8')).toBe('v1.1.10')
        expect(fs.readFileSync(path.join(root, 'save/characters.json'), 'utf8')).toBe('keep saves')
        expect(fs.readFileSync(path.join(root, 'personal.txt'), 'utf8')).toBe('keep user file')
        expect(fs.readFileSync(path.join(root, 'server/node/ssl/certificate/cert.pem'), 'utf8')).toBe('keep cert')
        expect(fs.existsSync(path.join(root, '.update-tmp'))).toBe(false)
        expect(fs.readFileSync(path.join(root, 'update.log'), 'utf8')).toContain('Update complete: v1.1.10')
    })

    test('applyUnixPortableUpdate rolls back cleanly when post-swap verification fails', async () => {
        const root = temporaryRoot()
        const source = temporaryRoot()
        packageFixture(root, '1.1.9')
        write(root, '.installed-version', 'v1.1.9')
        write(root, 'save/characters.json', 'keep saves')
        packageFixture(source, '1.1.10')
        write(source, 'new-only.txt', 'should be removed on rollback')

        let calls = 0
        await expect(applyUnixPortableUpdate(root, source, {
            verify: (dir: string) => {
                calls += 1
                if (calls >= 3) throw new Error('post-install verification failed')
                return readVersion(dir)
            },
        })).rejects.toThrow('post-install verification failed')

        expect(readVersion(root)).toBe('1.1.9')
        expect(fs.readFileSync(path.join(root, '.installed-version'), 'utf8')).toBe('v1.1.9')
        expect(fs.readFileSync(path.join(root, 'save/characters.json'), 'utf8')).toBe('keep saves')
        expect(fs.existsSync(path.join(root, 'new-only.txt'))).toBe(false)
        expect(JSON.parse(fs.readFileSync(path.join(root, '.update-tmp/install-state.json'), 'utf8')).phase).toBe('rolled-back')
    })

    test('isPortInUse detects occupied and free TCP ports', async () => {
        const server = net.createServer()
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
        const addr = server.address() as net.AddressInfo
        try {
            expect(await isPortInUse(addr.port, '127.0.0.1')).toBe(true)
        } finally {
            await new Promise<void>(resolve => server.close(() => resolve()))
        }
        expect(await isPortInUse(addr.port, '127.0.0.1')).toBe(false)
    })

    test('runUnixRestartFallback yields without spawning when a process manager already bound the port', async () => {
        const root = temporaryRoot()
        const download = path.join(root, 'risu-update-123')
        write(download, 'archive.tar.gz', 'x')
        const startServer = vi.fn()
        const logs: string[] = []
        const res = await runUnixRestartFallback(root, 99999, 7777, '127.0.0.1', 0, download, {
            log: (msg: string) => logs.push(msg),
            waitForExit: async () => {},
            isPortInUse: async () => true,
            startServer,
        })
        expect(res).toEqual({ started: false, managed: true })
        expect(startServer).not.toHaveBeenCalled()
        expect(fs.existsSync(download)).toBe(false)
        expect(logs.join('\n')).toContain('Port already in use')
    })

    test('runUnixRestartFallback launches the updated server when no process manager restarted it', async () => {
        const root = temporaryRoot()
        const startServer = vi.fn(async () => ({ pid: 4321, alreadyRunning: false }))
        const res = await runUnixRestartFallback(root, 99999, 7777, '127.0.0.1', 0, '', {
            log: () => {},
            waitForExit: async () => {},
            isPortInUse: async () => false,
            startServer,
        })
        expect(res).toEqual({ started: true, managed: false, pid: 4321 })
        expect(startServer).toHaveBeenCalledWith(root)
    })

    test('server.cjs uses stagePortableUpdate on Windows and atomic pre-exit swap + restart fallback on Unix', () => {
        const serverSource = fs.readFileSync(require.resolve('./server.cjs'), 'utf8')
        expect(serverSource).toContain('stagePortableUpdate(process.cwd(), sourceDir, process.pid, tmpDir)')
        expect(serverSource).toContain('applyUnixPortableUpdate(process.cwd(), sourceDir)')
        expect(serverSource).toContain('spawnUnixRestartFallback(process.cwd(), process.pid')
        expect(serverSource).toContain("req.query.local === '1'")
        expect(serverSource).toContain('bootId: SERVER_BOOT_ID')
        expect(serverSource).not.toContain('moveAcrossVolumes(')
        expect(serverSource).not.toContain('fs.rm(updateTmp')
        expect(serverSource).not.toContain('risu-restart-')
    })
})
