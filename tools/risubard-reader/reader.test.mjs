import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    cleanMessageText,
    getActiveChat,
    inspectBot,
    listRecentChats,
    readBardWiki,
    readChat,
    searchChat,
} from './reader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tempDirs = [];

function makeFixtureRoot() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'risubard-reader-test-'));
    tempDirs.push(root);

    fs.mkdirSync(path.join(root, 'index'), { recursive: true });
    fs.mkdirSync(path.join(root, 'cache'), { recursive: true });

    // Bot 1: V3 named directory
    const bot1Dir = path.join(root, 'characters', 'My Hero Bot');
    const bot1ChatDir = path.join(bot1Dir, 'chats', 'Main Story');
    fs.mkdirSync(bot1ChatDir, { recursive: true });

    // Bot 2: UUID directory
    const bot2Dir = path.join(root, 'characters', 'bot-uuid-2');
    const bot2ChatDir = path.join(bot2Dir, 'chats', 'chat-uuid-2');
    fs.mkdirSync(bot2ChatDir, { recursive: true });

    fs.writeFileSync(path.join(root, 'index', 'sidebar.json'), JSON.stringify({
        schemaVersion: 1,
        characters: [
            {
                id: 'bot-v3-1',
                name: 'My Hero Bot',
                updatedAt: 2000,
                chats: [{ id: 'chat-v3-1', name: 'Main Story' }],
            },
            {
                id: 'bot-uuid-2',
                name: 'Fantasy World',
                updatedAt: 1000,
                chats: [{ id: 'chat-uuid-2', name: 'Dungeon Run' }],
            },
        ],
    }));

    fs.writeFileSync(path.join(root, 'index', 'character-directories.json'), JSON.stringify({
        schemaVersion: 1,
        characters: [
            {
                id: 'bot-v3-1',
                directory: 'My Hero Bot',
                chats: [{ id: 'chat-v3-1', directory: 'Main Story' }],
            },
        ],
    }));

    fs.writeFileSync(path.join(bot1Dir, 'metadata.json'), JSON.stringify({
        chaId: 'bot-v3-1',
        name: 'My Hero Bot',
        creator: 'tester',
        desc: 'Hero academy world.',
        firstMessage: 'Welcome to the academy!',
        alternateGreetings: ['Alt greeting 1'],
        globalLore: [
            { comment: 'Academy Rules', key: 'rules,academy', alwaysActive: true, content: 'No fighting in hallways.' },
            { comment: 'Secret Boss', key: 'boss', alwaysActive: false, content: 'Hidden in basement.' },
        ],
        customscript: [{ comment: 'Trim', type: 'editoutput', in: 'foo', out: 'bar', flag: 'g' }],
        triggerscript: [{ comment: 'HeavyTrigger', type: 'manual', effect: [{ type: 'v2' }] }],
    }));

    fs.writeFileSync(path.join(bot1ChatDir, 'metadata.json'), JSON.stringify({
        id: 'chat-v3-1',
        name: 'Main Story',
        note: 'Keep pacing tight.',
        scriptstate: { hp: 100, day: 3 },
    }));

    const heavyCheckpoint = { huge: 'x'.repeat(5000) };
    const msgs = [
        { role: 'user', data: 'I open the heavy iron gate.', chatId: 'm1', scriptstateCheckpoint: heavyCheckpoint },
        {
            role: 'char',
            data: '<Thoughts>internal reasoning</Thoughts><style>.x{color:red}</style><div class="box" style="color:blue">A silver owl lands on the wall.</div><img src="data:image/png;base64,AAA">',
            chatId: 'm2',
            scriptstateSwipeCheckpoints: [heavyCheckpoint, heavyCheckpoint],
            swipes: ['old swipe text', 'current text'],
            swipeId: 1,
            generationInfo: { model: 'test-model' },
        },
        { role: 'user', data: 'I ask the owl about the hidden artifact.', chatId: 'm3' },
    ];
    fs.writeFileSync(path.join(bot1ChatDir, 'messages.jsonl'), `${msgs.map((m) => JSON.stringify(m)).join('\n')}\n`);

    fs.writeFileSync(path.join(bot2Dir, 'metadata.json'), JSON.stringify({
        chaId: 'bot-uuid-2',
        name: 'Fantasy World',
        desc: 'Classic dungeon.',
    }));
    fs.writeFileSync(path.join(bot2ChatDir, 'metadata.json'), JSON.stringify({
        id: 'chat-uuid-2',
        name: 'Dungeon Run',
    }));
    fs.writeFileSync(path.join(bot2ChatDir, 'messages.jsonl'), `${JSON.stringify({ role: 'char', data: 'The torch flickers.' })}\n`);

    const older = new Date(Date.now() - 60_000);
    const newer = new Date(Date.now() - 5_000);
    fs.utimesSync(path.join(bot1ChatDir, 'messages.jsonl'), older, older);
    fs.utimesSync(path.join(bot2ChatDir, 'messages.jsonl'), newer, newer);

    const encChar = `id-${Buffer.from('bot-v3-1', 'utf8').toString('base64url')}`;
    const encChat = `id-${Buffer.from('chat-v3-1', 'utf8').toString('base64url')}`;
    const wikiDir = path.join(root, 'risubard', 'characters', encChar, 'chats', encChat, 'wiki');
    fs.mkdirSync(path.join(wikiDir, 'characters'), { recursive: true });
    fs.mkdirSync(path.join(wikiDir, '.risubard-history'), { recursive: true });
    fs.writeFileSync(path.join(wikiDir, 'index.md'), '# Story Overview\nThe protagonist arrived at the academy.\n');
    fs.writeFileSync(path.join(wikiDir, 'characters', 'owl.md'), '# Silver Owl\nGuardian of the gate.\n');
    fs.writeFileSync(path.join(wikiDir, '.risubard-history', 'old.md'), 'should be ignored');

    return root;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
});

describe('risubard-reader', () => {
    it('falls back to most recently modified chat when active-chat.json is missing, then prefers active-chat.json when present', () => {
        const root = makeFixtureRoot();

        const recent = getActiveChat({ dataRoot: root });
        assert.equal(recent.source, 'most-recent-file');
        assert.equal(recent.botName, 'Fantasy World');
        assert.equal(recent.chatName, 'Dungeon Run');

        fs.writeFileSync(path.join(root, 'cache', 'active-chat.json'), JSON.stringify({
            schemaVersion: 1,
            characterId: 'bot-v3-1',
            characterName: 'My Hero Bot',
            chatId: 'chat-v3-1',
            chatName: 'Main Story',
            updatedAt: '2026-12-21T09:00:00.000Z',
        }));

        const active = getActiveChat({ dataRoot: root });
        assert.equal(active.source, 'active-chat');
        assert.equal(active.botName, 'My Hero Bot');
        assert.equal(active.chatName, 'Main Story');
        assert.equal(active.totalTurns, 3);
        assert.equal(active.hasBardWiki, true);
    });

    it('strips heavy metadata, thoughts, styles, and image payloads when reading chats', () => {
        const root = makeFixtureRoot();
        const res = readChat({ dataRoot: root, bot: 'My Hero', lastN: 2 });

        assert.equal(res.meta.totalTurns, 3);
        assert.equal(res.meta.shownStart, 2);
        assert.equal(res.meta.shownEnd, 3);
        assert.match(res.markdown, /A silver owl lands on the wall\./);
        assert.doesNotMatch(res.markdown, /internal reasoning/);
        assert.doesNotMatch(res.markdown, /color:red/);
        assert.doesNotMatch(res.markdown, /scriptstateCheckpoint/);
        assert.doesNotMatch(res.markdown, /base64,AAA/);

        const debugRes = readChat({ dataRoot: root, bot: 'My Hero', startTurn: 2, endTurn: 2, includeDebug: true });
        assert.match(debugRes.markdown, /model=test-model/);
        assert.match(debugRes.markdown, /swipes=2/);
    });

    it('searches chat turns, reads BardWiki without hidden history, and inspects bot slices', () => {
        const root = makeFixtureRoot();

        const search = searchChat({ dataRoot: root, bot: 'My Hero', query: 'artifact' });
        assert.equal(search.matchCount, 1);
        assert.equal(search.hits[0].turn, 3);

        const wiki = readBardWiki({ dataRoot: root, bot: 'My Hero' });
        assert.equal(wiki.found, true);
        assert.match(wiki.markdown, /Story Overview/);
        assert.match(wiki.markdown, /characters\/owl\.md/);
        assert.doesNotMatch(wiki.markdown, /\.risubard-history/);

        const wikiPage = readBardWiki({ dataRoot: root, bot: 'My Hero', page: 'owl' });
        assert.match(wikiPage.markdown, /Guardian of the gate\./);

        const loreIdx = inspectBot({ dataRoot: root, bot: 'My Hero', section: 'lore_index' });
        assert.match(loreIdx.markdown, /\[0\] \*\*Academy Rules\*\*/);
        assert.match(loreIdx.markdown, /\[1\] \*\*Secret Boss\*\*/);
        assert.doesNotMatch(loreIdx.markdown, /Hidden in basement\./);

        const loreEntry = inspectBot({ dataRoot: root, bot: 'My Hero', section: 'lore_entry', loreIndex: 1 });
        assert.match(loreEntry.markdown, /Hidden in basement\./);

        const chatMeta = inspectBot({ dataRoot: root, bot: 'My Hero', section: 'chat_meta' });
        assert.match(chatMeta.markdown, /Keep pacing tight\./);
        assert.match(chatMeta.markdown, /hp, day/);
    });

    it('lists recent chats and cleans macros properly', () => {
        const root = makeFixtureRoot();
        const recent = listRecentChats({ dataRoot: root, limit: 5 });
        assert.equal(recent.count, 2);
        assert.equal(recent.chats[0].botName, 'Fantasy World');

        const cleaned = cleanMessageText('Hello {{img::abc}} {{raw::xyz}} world');
        assert.equal(cleaned, 'Hello [asset]\nworld');
    });

    it('responds cleanly to MCP JSON-RPC initialize, tools/list, and tools/call over stdio', async () => {
        const root = makeFixtureRoot();
        const serverPath = path.join(__dirname, 'mcp-server.mjs');

        const responses = await new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [serverPath], {
                env: { ...process.env, RISUBARD_DATA_ROOT: root },
                stdio: ['pipe', 'pipe', 'pipe'],
            });
            const lines = [];
            let buf = '';
            child.stdout.on('data', (chunk) => {
                buf += chunk.toString('utf8');
                let idx;
                while ((idx = buf.indexOf('\n')) !== -1) {
                    const line = buf.slice(0, idx).trim();
                    buf = buf.slice(idx + 1);
                    if (line) lines.push(JSON.parse(line));
                    if (lines.length === 3) {
                        child.kill();
                        resolve(lines);
                    }
                }
            });
            child.on('error', reject);
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } } })}\n`);
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_chat', arguments: { bot: 'My Hero', last_n: 2 } } })}\n`);
            child.stdin.end();
        });

        assert.equal(responses[0].result.serverInfo.name, 'risubard-reader');
        assert.ok(responses[1].result.tools.some((t) => t.name === 'read_chat'));
        assert.match(responses[2].result.content[0].text, /A silver owl lands on the wall\./);
    });
});
