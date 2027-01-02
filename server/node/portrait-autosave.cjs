'use strict';

// Local folder auto-save for Persona AI Portraits.
// Writes generated PNG portraits directly into a user-chosen absolute folder with
// sequential numbering and exclusive file creation (`wx`) so existing files are never overwritten.

const fs = require('fs');
const path = require('path');
const { atomicWriteJson } = require('./file-store.cjs');

const CONFIG_FILE = 'settings/persona-portrait-autosave.json';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PORTRAIT_BYTES = 50 * 1024 * 1024;
const MAX_ALLOCATE_ATTEMPTS = 1000;

function sanitizePortraitBase(name) {
    const cleaned = typeof name === 'string'
        ? name
            .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/^\.+|\.+$/g, '')
            .trim()
            .slice(0, 60)
        : '';
    return cleaned || 'persona';
}

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isPngBuffer(buf) {
    return Buffer.isBuffer(buf)
        && buf.length >= PNG_SIGNATURE.length
        && buf.length <= MAX_PORTRAIT_BYTES
        && buf.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

function normalizeInputPath(raw) {
    if (typeof raw !== 'string') return '';
    return raw.trim().replace(/^"(.*)"$/, '$1').trim();
}

function formatPortraitNumber(num) {
    return String(num).padStart(3, '0');
}

function createPortraitAutoSave(dataRoot, { fsImpl = fs } = {}) {
    const absoluteFile = path.join(dataRoot, CONFIG_FILE);

    function getConfig() {
        try {
            const parsed = JSON.parse(fsImpl.readFileSync(absoluteFile, 'utf8'));
            const folderPath = typeof parsed?.folderPath === 'string' && path.isAbsolute(parsed.folderPath)
                ? parsed.folderPath
                : '';
            const enabled = Boolean(parsed?.enabled) && Boolean(folderPath);
            return { enabled, folderPath };
        } catch {
            return { enabled: false, folderPath: '' };
        }
    }

    function ensureWritableDir(rawPath) {
        const cleaned = normalizeInputPath(rawPath);
        if (!cleaned || cleaned.includes('\0') || !path.isAbsolute(cleaned)) {
            return { ok: false, reason: 'not-absolute', error: 'Absolute folder path is required.' };
        }
        const resolved = path.resolve(cleaned);
        try {
            if (fsImpl.existsSync(resolved)) {
                if (!fsImpl.statSync(resolved).isDirectory()) {
                    return { ok: false, reason: 'not-directory', error: 'Target path exists and is not a folder.' };
                }
            } else {
                fsImpl.mkdirSync(resolved, { recursive: true });
            }
            const real = fsImpl.realpathSync.native(resolved);
            const probe = path.join(real, `.risubard-portrait-probe-${process.pid}-${Date.now()}`);
            fsImpl.writeFileSync(probe, '');
            fsImpl.unlinkSync(probe);
            return { ok: true, folderPath: real };
        } catch (error) {
            return {
                ok: false,
                reason: 'not-writable',
                error: `Folder is not writable: ${error?.message || String(error)}`,
            };
        }
    }

    function updateConfig(input) {
        const enabled = Boolean(input?.enabled);
        const rawPath = normalizeInputPath(input?.folderPath);

        if (!rawPath) {
            if (enabled) {
                return { ok: false, reason: 'path-required', error: 'Enter a folder path to enable auto-save.' };
            }
            atomicWriteJson(dataRoot, CONFIG_FILE, { schemaVersion: 1, enabled: false, folderPath: '' });
            return { ok: true, config: { enabled: false, folderPath: '' } };
        }

        const checked = ensureWritableDir(rawPath);
        if (!checked.ok) return checked;

        const next = { enabled, folderPath: checked.folderPath };
        atomicWriteJson(dataRoot, CONFIG_FILE, { schemaVersion: 1, ...next });
        return { ok: true, config: next };
    }

    function findNextSequenceNumber(folderPath, baseName) {
        let entries;
        try {
            entries = fsImpl.readdirSync(folderPath);
        } catch {
            return 1;
        }
        const pattern = new RegExp(`^${escapeRegExp(baseName)}-portrait-(\\d+)\\.png$`, 'i');
        let max = 0;
        for (const entry of entries) {
            const match = pattern.exec(entry);
            if (!match) continue;
            const parsed = Number.parseInt(match[1], 10);
            if (Number.isFinite(parsed) && parsed > max) {
                max = parsed;
            }
        }
        return max + 1;
    }

    function savePortrait(personaName, pngBuffer) {
        const config = getConfig();
        if (!config.enabled || !config.folderPath) {
            return { saved: false, reason: 'disabled' };
        }
        if (!isPngBuffer(pngBuffer)) {
            return { saved: false, reason: 'invalid-image', error: 'Invalid PNG image payload.' };
        }

        const checked = ensureWritableDir(config.folderPath);
        if (!checked.ok) {
            return { saved: false, reason: checked.reason, error: checked.error };
        }

        const baseName = sanitizePortraitBase(personaName);
        let seq = findNextSequenceNumber(checked.folderPath, baseName);

        for (let attempt = 0; attempt < MAX_ALLOCATE_ATTEMPTS; attempt++) {
            const filename = `${baseName}-portrait-${formatPortraitNumber(seq)}.png`;
            const target = path.join(checked.folderPath, filename);
            try {
                fsImpl.writeFileSync(target, pngBuffer, { flag: 'wx' });
                return { saved: true, filename, path: target, number: seq };
            } catch (error) {
                if (error && error.code === 'EEXIST') {
                    seq += 1;
                    continue;
                }
                return {
                    saved: false,
                    reason: 'write-failed',
                    error: `Failed to save portrait: ${error?.message || String(error)}`,
                };
            }
        }

        return { saved: false, reason: 'write-failed', error: 'Could not allocate an unused portrait filename.' };
    }

    return { getConfig, updateConfig, savePortrait };
}

function decodeHeaderPersonaName(headerValue) {
    if (typeof headerValue !== 'string' || !headerValue.trim()) return 'persona';
    try {
        return decodeURIComponent(headerValue);
    } catch {
        return headerValue;
    }
}

function registerPortraitAutoSaveRoutes(app, { auth, activeSession, store }) {
    app.get('/api/persona-portrait/autosave', async (req, res) => {
        if (!await auth(req, res)) return;
        res.json(store.getConfig());
    });

    app.put('/api/persona-portrait/autosave', async (req, res, next) => {
        if (!await auth(req, res) || !activeSession(req, res)) return;
        try {
            const result = store.updateConfig(req.body);
            if (!result.ok) {
                return res.status(400).json({ error: result.error, reason: result.reason });
            }
            res.json(result.config);
        } catch (error) {
            next(error);
        }
    });

    app.post('/api/persona-portrait/autosave/save', async (req, res, next) => {
        if (!await auth(req, res) || !activeSession(req, res)) return;
        try {
            const personaName = decodeHeaderPersonaName(req.headers['x-persona-name']);
            const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
            const result = store.savePortrait(personaName, body);
            if (!result.saved && result.reason !== 'disabled') {
                const status = result.reason === 'invalid-image' ? 400 : 500;
                return res.status(status).json(result);
            }
            res.json(result);
        } catch (error) {
            next(error);
        }
    });
}

module.exports = {
    createPortraitAutoSave,
    registerPortraitAutoSaveRoutes,
    sanitizePortraitBase,
};
