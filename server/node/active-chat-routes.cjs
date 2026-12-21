'use strict';

const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const path = require('path');

const MAX_FIELD_LENGTH = 512;

function normalizeBoundedString(value, { required = false } = {}) {
    if (typeof value !== 'string') {
        return required ? null : '';
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) {
        return required ? null : '';
    }
    return trimmed.slice(0, MAX_FIELD_LENGTH);
}

function createActiveChatStore({ dataRoot }) {
    if (typeof dataRoot !== 'string' || !dataRoot.trim()) {
        throw new Error('dataRoot must be a non-empty string');
    }
    const cacheDir = path.join(dataRoot, 'cache');
    const filePath = path.join(cacheDir, 'active-chat.json');

    function read() {
        try {
            const raw = fs.readFileSync(filePath, 'utf8');
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
            const characterId = normalizeBoundedString(parsed.characterId, { required: true });
            const chatId = normalizeBoundedString(parsed.chatId, { required: true });
            if (!characterId || !chatId) return null;
            return {
                schemaVersion: 1,
                characterId,
                characterName: normalizeBoundedString(parsed.characterName),
                chatId,
                chatName: normalizeBoundedString(parsed.chatName),
                updatedAt: typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim()
                    ? parsed.updatedAt.trim()
                    : null,
            };
        } catch {
            return null;
        }
    }

    function write(payload) {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return { error: 'Invalid active chat payload' };
        }
        const characterId = normalizeBoundedString(payload.characterId, { required: true });
        const chatId = normalizeBoundedString(payload.chatId, { required: true });
        if (!characterId || !chatId) {
            return { error: 'characterId and chatId are required non-empty strings' };
        }

        const record = {
            schemaVersion: 1,
            characterId,
            characterName: normalizeBoundedString(payload.characterName),
            chatId,
            chatName: normalizeBoundedString(payload.chatName),
            updatedAt: new Date().toISOString(),
        };

        fs.mkdirSync(cacheDir, { recursive: true });
        const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        try {
            fs.writeFileSync(tmpPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
            fs.renameSync(tmpPath, filePath);
        } catch (error) {
            try { fs.rmSync(tmpPath, { force: true }); } catch {}
            throw error;
        }
        return { active: record };
    }

    return { filePath, read, write };
}

function registerActiveChatRoutes(app, { auth, dataRoot }) {
    const store = createActiveChatStore({ dataRoot });
    const jsonParser = express.json({ limit: '16kb' });

    app.get('/api/active-chat', async (req, res, next) => {
        try {
            if (!await auth(req, res)) return;
            res.json({ active: store.read() });
        } catch (error) {
            next(error);
        }
    });

    app.post('/api/active-chat', jsonParser, async (req, res, next) => {
        try {
            if (!await auth(req, res)) return;
            const result = store.write(req.body);
            if (result.error) {
                res.status(400).json({ error: result.error });
                return;
            }
            res.json({ ok: true, active: result.active });
        } catch (error) {
            next(error);
        }
    });

    return store;
}

module.exports = {
    createActiveChatStore,
    registerActiveChatRoutes,
};
