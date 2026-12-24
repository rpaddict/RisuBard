'use strict';

// Built-ins only: copied outside the installation and run by a private Node
// executable so neither the running server nor the helper locks bin/node.exe.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawn, execFileSync } = require('node:child_process');

function nodeBinaryName(platform = process.platform) {
    return platform === 'win32' ? 'node.exe' : 'node';
}

function resolveExtractedRoot(extractedDir) {
    const entries = fs.readdirSync(extractedDir, { withFileTypes: true })
        .filter(entry => !entry.name.startsWith('._') && entry.name !== '.DS_Store' && entry.name !== '__MACOSX');
    if (entries.length === 1 && entries[0].isDirectory()) {
        return path.join(extractedDir, entries[0].name);
    }
    return extractedDir;
}

function isFinalizedInstallation(root, verify = validatePackage) {
    try {
        const installed = fs.readFileSync(path.join(root, '.installed-version'), 'utf8').trim();
        const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
        if (!pkg?.version || installed !== `v${pkg.version}`) return false;
        verify(root);
        return true;
    } catch {
        return false;
    }
}

function isBackupEmpty(backupDir) {
    if (!fs.existsSync(backupDir)) return true;
    try {
        return fs.readdirSync(backupDir).length === 0;
    } catch {
        return false;
    }
}

async function prepareStagingDirectory(root, options = {}) {
    const verify = options.verify || validatePackage;
    const tmp = path.join(root, '.update-tmp');
    if (!fs.existsSync(tmp)) {
        await fs.promises.mkdir(tmp);
        return tmp;
    }

    const backup = path.join(tmp, 'backup');
    const statePath = path.join(tmp, 'install-state.json');
    const hasBackup = fs.existsSync(backup);
    const hasState = fs.existsSync(statePath);
    let state = null;
    if (hasState) {
        try {
            state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        } catch {
            throw new Error('Previous update state in .update-tmp is unreadable; recovery is required');
        }
    }

    let safeToDiscard = false;
    if (!hasBackup && !hasState) {
        safeToDiscard = true;
    } else if (state?.phase === 'complete') {
        try {
            verify(root);
            safeToDiscard = true;
        } catch {
            safeToDiscard = false;
        }
    } else if (state?.phase === 'rolled-back' && isBackupEmpty(backup)) {
        try {
            verify(root);
            safeToDiscard = true;
        } catch {
            safeToDiscard = false;
        }
    } else if (!hasState && isFinalizedInstallation(root, verify)) {
        // Older Unix self-updates did not await .update-tmp cleanup before exiting,
        // leaving a partially deleted backup behind a completed installation.
        safeToDiscard = true;
    }

    if (!safeToDiscard) {
        throw new Error('Previous update backup exists in .update-tmp; recovery is required');
    }

    if (hasBackup) {
        const stale = path.join(root, `.update-stale-${Date.now()}`);
        await fs.promises.rename(tmp, stale);
        try {
            await fs.promises.rm(stale, { recursive: true, force: true });
        } catch { /* stale directory is outside .update-tmp so staging can continue */ }
    } else {
        await fs.promises.rm(tmp, { recursive: true, force: true });
    }
    await fs.promises.mkdir(tmp);
    return tmp;
}

function validatePackage(root, node = process.execPath) {
    const script = String.raw`
        const fs = require('node:fs'), path = require('node:path');
        const root = fs.realpathSync(process.argv[1]);
        for (const file of ['dist/index.html', 'server/node/server.cjs', 'package.json', 'node_modules']) {
            if (!fs.existsSync(path.join(root, file))) throw new Error('Missing package file: ' + file);
        }
        const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
        new (require('node:vm').Script)(
            fs.readFileSync(path.join(root, 'server/node/server.cjs'), 'utf8'),
            { filename: 'server/node/server.cjs' },
        );
        const r = require('node:module').createRequire(path.join(root, 'server/node/server.cjs'));
        for (const name of new Set(['express', ...Object.keys(pkg.dependencies || {})])) {
            const resolved = fs.realpathSync(path.join(root, 'node_modules', name, 'package.json'));
            const relative = path.relative(root, resolved);
            if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Dependency outside package: ' + name);
        }
        for (const name of ['express', 'compression', 'node-html-parser', 'express-rate-limit', 'ws', 'wasm-vips', 'msgpackr']) {
            if (pkg.dependencies?.[name] || name === 'express') r(name);
        }
        process.stdout.write(pkg.version);
    `;
    return execFileSync(node, ['-e', script, path.resolve(root)], {
        encoding: 'utf8', timeout: 60000, windowsHide: true,
        env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' },
        stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitForExit(pid, timeoutMs = 60000) {
    if (!Number.isInteger(pid) || pid < 1) throw new Error('Invalid server process ID');
    const deadline = Date.now() + timeoutMs;
    while (true) {
        try { process.kill(pid, 0); }
        catch (error) { if (error.code === 'ESRCH') return; throw error; }
        if (Date.now() >= deadline) throw new Error('Server did not exit; installation was not changed');
        await sleep(100);
    }
}

function writeState(file, state) {
    const fd = fs.openSync(file + '.tmp', 'w');
    try { fs.writeFileSync(fd, JSON.stringify(state)); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(file + '.tmp', file);
}

function restoreEntries(root, backup, names) {
    const failures = [];
    for (const name of names) {
        const source = path.join(backup, name);
        if (!fs.existsSync(source)) continue;
        try {
            fs.rmSync(path.join(root, name), { recursive: true, force: true });
            fs.renameSync(source, path.join(root, name));
        } catch (error) { failures.push(`${name}: ${error.message}`); }
    }
    if (failures.length) throw new Error('Recovery incomplete; keep .update-tmp: ' + failures.join('; '));
}

const READY_PATTERN = /\[Server\] (HTTP|HTTPS) server is running\./;

function buildWindowsConsoleStartCommand(hideWindow = false) {
    const windowStyle = hideWindow ? ' -WindowStyle Hidden' : '';
    return [
        `$args = @('-r', ('"{0}"' -f $env:RISUBARD_READY_HOOK), '"server/node/server.cjs"')`,
        `$p = Start-Process -FilePath $env:RISUBARD_NODE -ArgumentList $args -WorkingDirectory $env:RISUBARD_ROOT${windowStyle} -PassThru`,
        '$p.Id',
    ].join('; ');
}

function installReadyHook() {
    const readyFile = process.env.RISUBARD_READY_FILE;
    if (!readyFile) return;
    delete process.env.RISUBARD_READY_FILE;
    if (process.env.RISUBARD_CONSOLE_TITLE) {
        process.title = process.env.RISUBARD_CONSOLE_TITLE;
        delete process.env.RISUBARD_CONSOLE_TITLE;
    }
    const origStdoutWrite = process.stdout.write;
    const origStderrWrite = process.stderr.write;
    let settled = false;
    let output = '';
    const restoreStreams = () => {
        process.stdout.write = origStdoutWrite;
        process.stderr.write = origStderrWrite;
    };
    const writeReadyState = state => {
        try { writeState(readyFile, state); } catch {}
    };
    const inspect = chunk => {
        if (settled || chunk == null) return;
        const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
        output = (output + text).slice(-8192);
        if (READY_PATTERN.test(output)) {
            settled = true;
            restoreStreams();
            writeReadyState({ pid: process.pid, ready: true });
        }
    };
    process.stdout.write = function (...args) {
        inspect(args[0]);
        return origStdoutWrite.apply(this, args);
    };
    process.stderr.write = function (...args) {
        inspect(args[0]);
        return origStderrWrite.apply(this, args);
    };
    process.on('exit', code => {
        if (settled) return;
        settled = true;
        restoreStreams();
        writeReadyState({ pid: process.pid, ready: false, exitCode: code, output });
    });
}

function readReadyFile(file) {
    try {
        if (!fs.existsSync(file)) return null;
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch { return null; }
}

function isProcessAlive(pid) {
    try { process.kill(pid, 0); return true; }
    catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

function createDetachedServerHandle(pid) {
    const handle = new EventEmitter();
    handle.pid = pid;
    handle.detachedConsole = true;
    handle.exitCode = null;
    let closing = false;
    handle.kill = (signal) => {
        if (closing) return true;
        closing = true;
        try { process.kill(pid, signal); }
        catch (error) { if (error.code !== 'ESRCH') throw error; }
        waitForExit(pid, 15000).catch(() => {}).finally(() => {
            handle.exitCode = 0;
            handle.emit('exit', 0, signal || null);
            handle.emit('close', 0, signal || null);
        });
        return true;
    };
    return handle;
}

async function startAndVerifyWindows(root, env = process.env, timeoutMs = 60000, log = () => {}) {
    const node = path.join(root, 'bin', 'node.exe');
    const readyFile = path.join(require('node:os').tmpdir(), `risubard-ready-${process.pid}-${Date.now()}.json`);
    const hideWindow = env.RISUBARD_UPDATE_HIDE_CONSOLE === '1';
    let pid = 0;
    try {
        const pidText = execFileSync('powershell.exe', [
            '-NoProfile', '-NonInteractive', '-Command', buildWindowsConsoleStartCommand(hideWindow),
        ], {
            encoding: 'utf8',
            timeout: 30000,
            windowsHide: true,
            env: {
                ...env,
                OPEN_BROWSER: '0',
                RISUBARD_NODE: node,
                RISUBARD_ROOT: root,
                RISUBARD_READY_HOOK: __filename,
                RISUBARD_READY_FILE: readyFile,
                RISUBARD_CONSOLE_TITLE: 'RisuBard',
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        }).trim();
        pid = Number(pidText);
        if (!Number.isInteger(pid) || pid < 1) {
            throw new Error(`Failed to launch updated server console (PID: ${pidText || 'empty'})`);
        }
        const deadline = Date.now() + timeoutMs;
        while (true) {
            const state = readReadyFile(readyFile);
            if (state?.ready === true) return createDetachedServerHandle(state.pid || pid);
            if (state?.ready === false) {
                if (state.output) log(String(state.output).trim());
                throw new Error(`Updated server exited (${state.exitCode}) before readiness`);
            }
            if (!isProcessAlive(pid)) {
                const finalState = readReadyFile(readyFile);
                if (finalState?.ready === true) return createDetachedServerHandle(finalState.pid || pid);
                if (finalState?.output) log(String(finalState.output).trim());
                throw new Error(`Updated server exited (${finalState?.exitCode ?? 'unknown'}) before readiness`);
            }
            if (Date.now() >= deadline) {
                throw new Error('Updated server did not become ready');
            }
            await sleep(100);
        }
    } catch (error) {
        if (pid > 0 && isProcessAlive(pid)) {
            try { process.kill(pid); } catch {}
            try { await waitForExit(pid, 15000); } catch {}
        }
        throw error;
    } finally {
        try { fs.rmSync(readyFile, { force: true }); } catch {}
    }
}

function isPortInUse(port, host = '127.0.0.1') {
    const portNum = Number(port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
        return Promise.resolve(false);
    }
    return new Promise(resolve => {
        const probe = net.createServer();
        probe.unref();
        probe.once('error', error => {
            resolve(error && error.code === 'EADDRINUSE');
        });
        probe.once('listening', () => {
            probe.close(() => resolve(false));
        });
        try {
            probe.listen(portNum, host);
        } catch (error) {
            resolve(Boolean(error && error.code === 'EADDRINUSE'));
        }
    });
}

async function startDetachedUnixServer(root, env = process.env, timeoutMs = 120000, log = () => {}) {
    const bundled = path.join(root, 'bin', nodeBinaryName());
    const node = fs.existsSync(bundled) ? bundled : process.execPath;
    const readyFile = path.join(require('node:os').tmpdir(), `risubard-ready-${process.pid}-${Date.now()}.json`);
    let pid = 0;
    try {
        const child = spawn(node, ['-r', __filename, 'server/node/server.cjs'], {
            cwd: root,
            detached: true,
            windowsHide: true,
            stdio: 'ignore',
            env: {
                ...env,
                OPEN_BROWSER: '0',
                RISUBARD_READY_FILE: readyFile,
            },
        });
        child.unref();
        pid = child.pid || 0;
        if (!Number.isInteger(pid) || pid < 1) {
            throw new Error('Failed to launch updated server process');
        }
        const deadline = Date.now() + timeoutMs;
        while (true) {
            const state = readReadyFile(readyFile);
            if (state?.ready === true) {
                log(`Updated server is running (PID ${state.pid || pid})`);
                return { pid: state.pid || pid, alreadyRunning: false };
            }
            if (state?.ready === false) {
                const output = state.output ? String(state.output).trim() : '';
                if (output) log(output);
                if (output.includes('EADDRINUSE')) {
                    log('Port became busy during startup; assuming process manager restarted the server');
                    return { pid: 0, alreadyRunning: true };
                }
                throw new Error(`Updated server exited (${state.exitCode}) before readiness`);
            }
            if (!isProcessAlive(pid)) {
                const finalState = readReadyFile(readyFile);
                if (finalState?.ready === true) {
                    log(`Updated server is running (PID ${finalState.pid || pid})`);
                    return { pid: finalState.pid || pid, alreadyRunning: false };
                }
                const output = finalState?.output ? String(finalState.output).trim() : '';
                if (output) log(output);
                if (output.includes('EADDRINUSE')) {
                    log('Port became busy during startup; assuming process manager restarted the server');
                    return { pid: 0, alreadyRunning: true };
                }
                throw new Error(`Updated server exited (${finalState?.exitCode ?? 'unknown'}) before readiness`);
            }
            if (Date.now() >= deadline) {
                throw new Error('Updated server did not become ready');
            }
            await sleep(100);
        }
    } finally {
        try { fs.rmSync(readyFile, { force: true }); } catch {}
    }
}

function startAndVerify(root, env = process.env, timeoutMs = 60000, log = () => {}) {
    if (process.platform === 'win32') {
        return startAndVerifyWindows(root, env, timeoutMs, log);
    }
    return new Promise((resolve, reject) => {
        const node = path.join(root, 'bin', 'node');
        const child = spawn(node, ['server/node/server.cjs'], {
            cwd: root, env: { ...env, OPEN_BROWSER: '0' },
            detached: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        });
        let settled = false, output = '';
        const timer = setTimeout(() => fail(new Error('Updated server did not become ready')), timeoutMs);
        function fail(error) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (child.exitCode !== null || !child.pid) { reject(error); return; }
            // Wait until the process releases files before restoring the backup.
            child.once('exit', () => reject(error));
            child.kill();
        }
        child.on('error', fail);
        child.on('exit', code => fail(new Error(`Updated server exited (${code}) before readiness`)));
        const consume = chunk => {
            if (settled) return;
            const text = chunk.toString();
            log(text.trim());
            output = (output + text).slice(-8192);
            if (READY_PATTERN.test(output)) {
                settled = true;
                clearTimeout(timer);
                // The server keeps its pipe readers while this helper stays alive.
                resolve(child);
            }
        };
        child.stdout.on('data', consume);
        child.stderr.on('data', consume);
    });
}

async function installStaged(root, options = {}) {
    root = path.resolve(root);
    const tmp = path.join(root, '.update-tmp');
    const staged = path.join(tmp, 'staged');
    const backup = path.join(tmp, 'backup');
    const stateFile = path.join(tmp, 'install-state.json');
    const log = options.log || (() => {});
    const verify = options.verify || validatePackage;
    const skipStart = options.skipStart === true;
    const start = options.start || (dir => startAndVerify(dir, process.env, 120000, log));
    if (fs.existsSync(backup)) throw new Error('Previous backup exists; recovery is required');
    const version = verify(staged);
    const keep = new Set(['save', 'backups', '.env', '.npmrc', '.portable', '.installed-version', '.update-tmp', 'update.log']);
    // The portable launcher waits for its child and remains locked at pause.
    // Its stable launch contract does not need replacing during an app update.
    if (process.platform === 'win32' && fs.existsSync(path.join(root, 'RisuBard.exe'))) keep.add('RisuBard.exe');
    const names = fs.readdirSync(staged).filter(name => !keep.has(name));
    fs.mkdirSync(backup);
    const state = { version, phase: 'installing', names, backedUp: [], installed: [] };
    writeState(stateFile, state);
    let child = null;
    try {
        for (const name of names) {
            const destination = path.join(root, name);
            if (fs.existsSync(destination)) {
                fs.renameSync(destination, path.join(backup, name));
                state.backedUp.push(name);
                writeState(stateFile, state);
            }
            fs.renameSync(path.join(staged, name), destination);
            state.installed.push(name);
            writeState(stateFile, state);
        }
        if (verify(root, path.join(root, 'bin', nodeBinaryName())) !== version) {
            throw new Error('Installed version does not match staged version');
        }
        if (skipStart) {
            log('Package verified; finalizing installation before restart');
        } else {
            log('Package verified; starting updated server');
            child = await start(root);
        }
    } catch (error) {
        log('Update failed: ' + error.message);
        state.phase = 'recovering';
        writeState(stateFile, state);
        // Remove only new entries that had no predecessor.
        for (const name of state.installed.filter(name => !state.backedUp.includes(name))) {
            fs.rmSync(path.join(root, name), { recursive: true, force: true });
        }
        restoreEntries(root, backup, state.backedUp);
        state.phase = 'rolled-back';
        writeState(stateFile, state);
        log('Previous files restored; diagnostic files retained in .update-tmp');
        throw error;
    }
    // Once a healthy server owns the files, metadata/cleanup failure must never
    // roll it back. Keep the backup for diagnosis if finalization fails.
    try {
        fs.writeFileSync(path.join(root, '.installed-version'), 'v' + version);
        state.phase = 'complete';
        writeState(stateFile, state);
        log(`Update complete: v${version}`);
        fs.rmSync(tmp, { recursive: true, force: true });
    } catch (error) { log('Server is ready; backup cleanup deferred: ' + error.message); }
    return child;
}

// Temp folder names created by the self-update. Nothing else is ever removed.
const DOWNLOAD_DIR = /^risu-update-\d+$/;
const RUNNER_DIR = /^risubard-updater-[A-Za-z0-9]{6}$/;
const LEFTOVER_AGE_MS = 24 * 60 * 60 * 1000;

async function removeDownload(dir, log) {
    if (!dir || !DOWNLOAD_DIR.test(path.basename(dir))) return;
    try { await fs.promises.rm(dir, { recursive: true, force: true }); }
    catch (error) { log('Download cleanup deferred: ' + error.message); }
}

function newestChange(dir) {
    let newest = fs.statSync(dir).mtimeMs;
    for (const name of fs.readdirSync(dir)) {
        try { newest = Math.max(newest, fs.lstatSync(path.join(dir, name)).mtimeMs); } catch {}
    }
    return newest;
}

// Other installations may be updating through the same temp folder, so only
// folders untouched for a day count as leftovers.
function cleanupUpdateLeftovers(tmp = require('node:os').tmpdir(), now = Date.now()) {
    const removed = [];
    let names;
    try { names = fs.readdirSync(tmp); } catch { return removed; }
    for (const name of names) {
        const runner = RUNNER_DIR.test(name);
        if (!runner && !DOWNLOAD_DIR.test(name)) continue;
        const dir = path.join(tmp, name);
        try {
            if (!fs.lstatSync(dir).isDirectory()) continue;
            if (now - newestChange(dir) < LEFTOVER_AGE_MS) continue;
            // A helper still running from this folder locks node.exe; keep the folder whole.
            if (runner) fs.rmSync(path.join(dir, 'node.exe'), { force: true });
            fs.rmSync(dir, { recursive: true, force: true });
            removed.push(name);
        } catch {}
    }
    return removed;
}

async function runHelper(root, pid, download) {
    const log = message => fs.appendFileSync(path.join(root, 'update.log'), `${new Date().toISOString()} ${message}\n`);
    let exited = false;
    try {
        log('Waiting for server to exit');
        if (process.send) { process.send({ ready: true }); process.disconnect(); }
        await waitForExit(pid);
        exited = true;
        const child = await installStaged(root, { log });
        // Non-Windows pipe mode keeps the helper alive as stdout/stderr reader.
        // Windows launches the replacement server in its own console window, so
        // this helper exits as soon as cleanup finishes.
        if (child && !child.detachedConsole && typeof child.once === 'function') {
            child.once('exit', code => process.exit(code || 0));
        }
    } catch (error) {
        log('Update stopped: ' + error.message);
        process.exitCode = 1;
    }
    // The stopped server no longer reads its download. Removing it after the
    // installation keeps the deletion from slowing the readiness check.
    if (exited) await removeDownload(download, log);
}

async function runUnixRestartFallback(root, pid, port, host, graceMs = 3000, download, options = {}) {
    const log = options.log || (message => fs.appendFileSync(path.join(root, 'update.log'), `${new Date().toISOString()} ${message}\n`));
    const waitExit = options.waitForExit || waitForExit;
    const checkPort = options.isPortInUse || isPortInUse;
    const launchServer = options.startServer || (dir => startDetachedUnixServer(dir, process.env, 120000, log));
    const notifyReady = options.notifyReady || (() => {});
    const waitMs = Number.isFinite(Number(graceMs)) && Number(graceMs) >= 0 ? Number(graceMs) : 3000;
    let exited = false;
    try {
        log('Waiting for server to exit before checking restart');
        notifyReady();
        await waitExit(pid);
        exited = true;
        if (download) await removeDownload(download, log);
        if (waitMs > 0) await sleep(waitMs);
        if (await checkPort(port, host)) {
            log('Port already in use; assuming process manager restarted the server');
            return { started: false, managed: true };
        }
        log('Port is free; launching updated server');
        const launched = await launchServer(root);
        return { started: !launched?.alreadyRunning, managed: Boolean(launched?.alreadyRunning), pid: launched?.pid || 0 };
    } catch (error) {
        log('Restart fallback stopped: ' + error.message);
        process.exitCode = 1;
        throw error;
    } finally {
        if (exited && download) await removeDownload(download, log);
    }
}

async function prepareStagedCopy(root, source, options = {}) {
    root = path.resolve(root);
    const verify = options.verify || validatePackage;
    const tmp = await prepareStagingDirectory(root, { verify });
    try {
        const staged = path.join(tmp, 'staged');
        await fs.promises.cp(source, staged, { recursive: true, verbatimSymlinks: true });
        const certificate = path.join(root, 'server', 'node', 'ssl', 'certificate');
        if (fs.existsSync(certificate)) {
            await fs.promises.cp(certificate, path.join(staged, 'server', 'node', 'ssl', 'certificate'), { recursive: true, verbatimSymlinks: true });
        }
        const nodeName = nodeBinaryName();
        const version = verify(staged, path.join(staged, 'bin', nodeName));
        return { root, tmp, staged, version, nodeName };
    } catch (error) {
        if (!fs.existsSync(path.join(tmp, 'backup')) && !fs.existsSync(path.join(tmp, 'install-state.json'))) {
            await fs.promises.rm(tmp, { recursive: true, force: true });
        }
        throw error;
    }
}

async function applyUnixPortableUpdate(root, source, options = {}) {
    const resolvedRoot = path.resolve(root);
    const log = options.log || (message => fs.appendFileSync(path.join(resolvedRoot, 'update.log'), `${new Date().toISOString()} ${message}\n`));
    const { version } = await prepareStagedCopy(resolvedRoot, source, options);
    await installStaged(resolvedRoot, {
        log,
        verify: options.verify,
        skipStart: true,
    });
    return { version };
}

async function spawnUnixRestartFallback(root, parentPid, options = {}) {
    root = path.resolve(root);
    const port = Number(options.port || 0);
    const host = String(options.host || '127.0.0.1');
    const graceMs = Number.isFinite(Number(options.graceMs)) ? Number(options.graceMs) : 3000;
    const download = options.download || '';
    const candidateHelper = path.join(root, 'server', 'node', 'portable-update.cjs');
    let helper = __filename;
    if (fs.existsSync(candidateHelper)) {
        try {
            if (fs.readFileSync(candidateHelper, 'utf8').includes('--restart-if-needed')) {
                helper = candidateHelper;
            }
        } catch {}
    }
    const candidateNode = path.join(root, 'bin', nodeBinaryName());
    const node = fs.existsSync(candidateNode) ? candidateNode : process.execPath;
    const args = [
        helper,
        '--restart-if-needed',
        root,
        String(parentPid),
        String(port),
        host,
        String(graceMs),
        ...(download ? [download] : []),
    ];
    return await new Promise((resolve, reject) => {
        const child = spawn(node, args, {
            cwd: root,
            detached: true,
            windowsHide: true,
            stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        });
        const timer = setTimeout(() => { child.kill(); reject(new Error('Restart helper did not start')); }, 15000);
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.once('exit', code => { clearTimeout(timer); reject(new Error(`Restart helper exited: ${code}`)); });
        child.once('message', message => {
            if (message?.ready) { clearTimeout(timer); child.unref(); resolve(child); }
        });
    });
}

async function stagePortableUpdate(root, source, parentPid, download) {
    const { root: resolvedRoot, tmp, nodeName } = await prepareStagedCopy(root, source);
    try {
        const runner = await fs.promises.mkdtemp(path.join(require('node:os').tmpdir(), 'risubard-updater-'));
        const helper = path.join(runner, 'portable-update.cjs');
        const node = path.join(runner, nodeName);
        await fs.promises.copyFile(__filename, helper);
        await fs.promises.copyFile(process.execPath, node);
        if (process.platform !== 'win32') {
            await fs.promises.chmod(node, 0o755);
        }
        return await new Promise((resolve, reject) => {
            const child = spawn(node, [helper, '--install', resolvedRoot, String(parentPid), ...(download ? [download] : [])], {
                cwd: runner, detached: true, windowsHide: true,
                stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
            });
            const timer = setTimeout(() => { child.kill(); reject(new Error('Update helper did not start')); }, 15000);
            child.once('error', error => { clearTimeout(timer); reject(error); });
            child.once('exit', code => { clearTimeout(timer); reject(new Error(`Update helper exited: ${code}`)); });
            child.once('message', message => {
                if (message?.ready) { clearTimeout(timer); child.unref(); resolve(child); }
            });
        });
    } catch (error) {
        if (!fs.existsSync(path.join(tmp, 'backup')) && !fs.existsSync(path.join(tmp, 'install-state.json'))) {
            await fs.promises.rm(tmp, { recursive: true, force: true });
        }
        throw error;
    }
}

module.exports = {
    nodeBinaryName,
    resolveExtractedRoot,
    isFinalizedInstallation,
    prepareStagingDirectory,
    validatePackage,
    waitForExit,
    restoreEntries,
    installStaged,
    startAndVerify,
    isPortInUse,
    startDetachedUnixServer,
    runUnixRestartFallback,
    applyUnixPortableUpdate,
    spawnUnixRestartFallback,
    stagePortableUpdate,
    stageWindowsUpdate: stagePortableUpdate,
    cleanupUpdateLeftovers,
    buildWindowsConsoleStartCommand,
};
if (require.main === module) {
    const [mode, root, pid, arg4, arg5, arg6, arg7] = process.argv.slice(2);
    if (mode === '--validate') console.log(validatePackage(root));
    else if (mode === '--install') runHelper(path.resolve(root), Number(pid), arg4);
    else if (mode === '--restart-if-needed') {
        runUnixRestartFallback(path.resolve(root), Number(pid), Number(arg4), arg5 || '127.0.0.1', Number(arg6), arg7, {
            notifyReady: () => { if (process.send) { process.send({ ready: true }); process.disconnect(); } },
        }).catch(() => {});
    }
    else if (mode === '--cleanup') {
        try { require('node:os').setPriority(require('node:os').constants.priority.PRIORITY_LOW); } catch {}
        cleanupUpdateLeftovers();
    }
    else throw new Error('Expected --validate ROOT, --install ROOT PID [DOWNLOAD], --restart-if-needed ROOT PID PORT HOST GRACE [DOWNLOAD], or --cleanup');
} else if (process.env.RISUBARD_READY_FILE) {
    installReadyHook();
}
