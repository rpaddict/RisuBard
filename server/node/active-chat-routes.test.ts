import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createActiveChatStore, registerActiveChatRoutes } = require('./active-chat-routes.cjs');

const tempDirs: string[] = [];

function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'risubard-active-chat-'));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()!;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

describe('active-chat-routes', () => {
    it('reads null when cache/active-chat.json does not exist and writes atomically', () => {
        const dataRoot = makeTempDir();
        const store = createActiveChatStore({ dataRoot });

        expect(store.read()).toBeNull();

        const written = store.write({
            characterId: 'char-1',
            characterName: '테스트 봇',
            chatId: 'chat-1',
            chatName: '메인 챗',
        });

        expect(written.error).toBeUndefined();
        expect(written.active).toMatchObject({
            schemaVersion: 1,
            characterId: 'char-1',
            characterName: '테스트 봇',
            chatId: 'chat-1',
            chatName: '메인 챗',
        });
        expect(typeof written.active.updatedAt).toBe('string');

        const persisted = JSON.parse(fs.readFileSync(path.join(dataRoot, 'cache', 'active-chat.json'), 'utf8'));
        expect(persisted).toEqual(written.active);
        expect(store.read()).toEqual(written.active);
    });

    it('rejects missing characterId or chatId and enforces auth over HTTP', async () => {
        const dataRoot = makeTempDir();
        const app = express();
        registerActiveChatRoutes(app, {
            dataRoot,
            auth: async (req: express.Request, res: express.Response) => {
                if (req.headers['risu-auth'] !== 'valid-token') {
                    res.status(401).json({ error: 'unauthorized' });
                    return false;
                }
                return true;
            },
        });

        const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s));
        });
        try {
            const { port } = server.address() as AddressInfo;
            const base = `http://127.0.0.1:${port}`;

            const unauth = await fetch(`${base}/api/active-chat`);
            expect(unauth.status).toBe(401);

            const invalid = await fetch(`${base}/api/active-chat`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'risu-auth': 'valid-token' },
                body: JSON.stringify({ characterId: 'only-char' }),
            });
            expect(invalid.status).toBe(400);

            const ok = await fetch(`${base}/api/active-chat`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'risu-auth': 'valid-token' },
                body: JSON.stringify({
                    characterId: 'char-42',
                    characterName: '봇 A',
                    chatId: 'chat-99',
                    chatName: '챗 B',
                }),
            });
            expect(ok.status).toBe(200);
            const postBody = await ok.json();
            expect(postBody.ok).toBe(true);
            expect(postBody.active.chatId).toBe('chat-99');

            const getRes = await fetch(`${base}/api/active-chat`, {
                headers: { 'risu-auth': 'valid-token' },
            });
            expect(getRes.status).toBe(200);
            const getBody = await getRes.json();
            expect(getBody.active).toEqual(postBody.active);
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    });
});
