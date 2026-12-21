import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function resolveDataRoot(options = {}) {
    const explicit = typeof options.dataRoot === 'string' && options.dataRoot.trim()
        ? options.dataRoot.trim()
        : (typeof process.env.RISUBARD_DATA_ROOT === 'string' && process.env.RISUBARD_DATA_ROOT.trim()
            ? process.env.RISUBARD_DATA_ROOT.trim()
            : '');
    if (explicit) {
        return path.resolve(explicit);
    }
    if (process.platform === 'android' || String(process.env.PREFIX || '').includes('com.termux')) {
        const home = process.env.HOME || os.homedir();
        const xdg = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
        return path.resolve(xdg, 'risubard');
    }
    return path.resolve(options.cwd || process.cwd(), 'save');
}

function readJsonSafe(filePath) {
    try {
        if (!fs.existsSync(filePath)) return null;
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return null;
    }
}

function statSafe(filePath) {
    try {
        return fs.statSync(filePath);
    } catch {
        return null;
    }
}

function encodeMemoryId(id) {
    return `id-${Buffer.from(String(id), 'utf8').toString('base64url')}`;
}

function countLinesFast(filePath) {
    try {
        const buf = fs.readFileSync(filePath);
        if (buf.length === 0) return 0;
        let lines = 0;
        for (let i = 0; i < buf.length; i++) {
            if (buf[i] === 0x0a) lines++;
        }
        if (buf[buf.length - 1] !== 0x0a) lines++;
        return lines;
    } catch {
        return 0;
    }
}

export function cleanMessageText(rawText, options = {}) {
    const {
        stripThoughts = true,
        stripMarkup = true,
        maxChars = 0,
    } = options;

    let text = typeof rawText === 'string' ? rawText : '';
    if (!text) return '';

    if (stripThoughts) {
        text = text.replace(/<(?:thoughts?|thinking|think|cot)\b[^>]*>[\s\S]*?<\/(?:thoughts?|thinking|think|cot)>/gi, '');
    }

    if (stripMarkup) {
        text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
        text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
        text = text.replace(/<!--[\s\S]*?-->/g, '');
        text = text.replace(/<img\b[^>]*>/gi, '[image]');
        text = text.replace(/\{\{(?:raw|img|image|asset|inlay|inlayed|video|audio|bgm)::[^{}]*\}\}/gi, '[asset]');
        text = text.replace(/\s+(?:style|class|data-[a-z0-9_-]+)=(?:"[^"]*"|'[^']*')/gi, '');
        text = text.replace(/(?:\[(?:image|asset)\]\s*){2,}/g, '[asset]\n');
    }

    text = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

    if (maxChars > 0 && text.length > maxChars) {
        text = `${text.slice(0, maxChars)}\n... (truncated ${text.length - maxChars} chars)`;
    }
    return text;
}

export function loadInventory(dataRoot) {
    const root = resolveDataRoot({ dataRoot });
    const sidebar = readJsonSafe(path.join(root, 'index', 'sidebar.json'));
    const dirMapRaw = readJsonSafe(path.join(root, 'index', 'character-directories.json'));
    const activeCache = readJsonSafe(path.join(root, 'cache', 'active-chat.json'));

    const charDirById = new Map();
    const chatDirByPair = new Map();
    if (Array.isArray(dirMapRaw?.characters)) {
        for (const entry of dirMapRaw.characters) {
            if (entry?.id && entry?.directory) {
                charDirById.set(entry.id, entry.directory);
            }
            if (entry?.id && Array.isArray(entry.chats)) {
                for (const c of entry.chats) {
                    if (c?.id && c?.directory) {
                        chatDirByPair.set(`${entry.id}\0${c.id}`, c.directory);
                    }
                }
            }
        }
    }

    const charsRoot = path.join(root, 'characters');
    const bots = [];
    const seenBotIds = new Set();

    function resolveCharDir(charId) {
        const mapped = charDirById.get(charId);
        if (mapped) {
            const p = path.join(charsRoot, mapped);
            if (fs.existsSync(p)) return p;
        }
        const direct = path.join(charsRoot, charId);
        if (fs.existsSync(direct)) return direct;
        return null;
    }

    function resolveChatDir(charDir, charId, chatId) {
        if (!charDir) return null;
        const chatsRoot = path.join(charDir, 'chats');
        const mapped = chatDirByPair.get(`${charId}\0${chatId}`);
        if (mapped) {
            const p = path.join(chatsRoot, mapped);
            if (fs.existsSync(p)) return p;
        }
        const direct = path.join(chatsRoot, chatId);
        if (fs.existsSync(direct)) return direct;
        return null;
    }

    const sidebarChars = Array.isArray(sidebar?.characters) ? sidebar.characters : [];
    for (const sc of sidebarChars) {
        if (!sc?.id) continue;
        seenBotIds.add(sc.id);
        const charDir = resolveCharDir(sc.id);
        const chats = [];
        const seenChatIds = new Set();

        for (const ch of Array.isArray(sc.chats) ? sc.chats : []) {
            if (!ch?.id) continue;
            seenChatIds.add(ch.id);
            const chatDir = resolveChatDir(charDir, sc.id, ch.id);
            const messagesPath = chatDir ? path.join(chatDir, 'messages.jsonl') : null;
            const metaPath = chatDir ? path.join(chatDir, 'metadata.json') : null;
            const st = messagesPath ? statSafe(messagesPath) : null;
            chats.push({
                id: ch.id,
                name: ch.name || ch.id,
                chatDir,
                messagesPath,
                metaPath,
                mtimeMs: st ? st.mtimeMs : 0,
                sizeBytes: st ? st.size : 0,
            });
        }

        // Include any chat folders on disk that aren't in sidebar.json
        if (charDir && fs.existsSync(path.join(charDir, 'chats'))) {
            for (const ent of fs.readdirSync(path.join(charDir, 'chats'), { withFileTypes: true })) {
                if (!ent.isDirectory()) continue;
                const chatDir = path.join(charDir, 'chats', ent.name);
                const meta = readJsonSafe(path.join(chatDir, 'metadata.json'));
                const id = meta?.id || ent.name;
                if (seenChatIds.has(id)) continue;
                seenChatIds.add(id);
                const messagesPath = path.join(chatDir, 'messages.jsonl');
                const st = statSafe(messagesPath);
                chats.push({
                    id,
                    name: meta?.name || ent.name,
                    chatDir,
                    messagesPath,
                    metaPath: path.join(chatDir, 'metadata.json'),
                    mtimeMs: st ? st.mtimeMs : 0,
                    sizeBytes: st ? st.size : 0,
                });
            }
        }

        bots.push({
            id: sc.id,
            name: sc.name || sc.id,
            updatedAt: sc.updatedAt || 0,
            charDir,
            metaPath: charDir ? path.join(charDir, 'metadata.json') : null,
            chats,
        });
    }

    // Fallback scan for any characters present on disk without sidebar.json entries
    if (fs.existsSync(charsRoot)) {
        for (const ent of fs.readdirSync(charsRoot, { withFileTypes: true })) {
            if (!ent.isDirectory()) continue;
            const charDir = path.join(charsRoot, ent.name);
            const meta = readJsonSafe(path.join(charDir, 'metadata.json'));
            const id = meta?.chaId || ent.name;
            if (seenBotIds.has(id)) continue;
            seenBotIds.add(id);
            const chats = [];
            const chatsRoot = path.join(charDir, 'chats');
            if (fs.existsSync(chatsRoot)) {
                for (const chent of fs.readdirSync(chatsRoot, { withFileTypes: true })) {
                    if (!chent.isDirectory()) continue;
                    const chatDir = path.join(chatsRoot, chent.name);
                    const cmeta = readJsonSafe(path.join(chatDir, 'metadata.json'));
                    const messagesPath = path.join(chatDir, 'messages.jsonl');
                    const st = statSafe(messagesPath);
                    chats.push({
                        id: cmeta?.id || chent.name,
                        name: cmeta?.name || chent.name,
                        chatDir,
                        messagesPath,
                        metaPath: path.join(chatDir, 'metadata.json'),
                        mtimeMs: st ? st.mtimeMs : 0,
                        sizeBytes: st ? st.size : 0,
                    });
                }
            }
            bots.push({
                id,
                name: meta?.name || ent.name,
                updatedAt: 0,
                charDir,
                metaPath: path.join(charDir, 'metadata.json'),
                chats,
            });
        }
    }

    return {
        dataRoot: root,
        bots,
        activeCache: activeCache?.characterId && activeCache?.chatId ? activeCache : null,
    };
}

function findWikiDirectory(dataRoot, botId, chatId, chatMeta) {
    const charWikiRoot = path.join(dataRoot, 'risubard', 'characters', encodeMemoryId(botId), 'chats');
    if (!fs.existsSync(charWikiRoot)) {
        return { wikiDir: null, source: null, availableCount: 0 };
    }

    const candidates = [
        { id: chatId, label: 'chat' },
    ];
    if (chatMeta?.risuBardActiveSaveId) {
        candidates.push({ id: `save-slot:${chatMeta.risuBardActiveSaveId}`, label: 'active-save-slot' });
        candidates.push({ id: chatMeta.risuBardActiveSaveId, label: 'active-save-slot-raw' });
    }

    for (const cand of candidates) {
        const dir = path.join(charWikiRoot, encodeMemoryId(cand.id), 'wiki');
        if (fs.existsSync(dir)) {
            return { wikiDir: dir, source: cand.label, availableCount: 1 };
        }
    }

    // Fallback: pick most recently modified wiki folder under this character if any exists
    let bestDir = null;
    let bestMtime = 0;
    let count = 0;
    for (const ent of fs.readdirSync(charWikiRoot, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const candidateWiki = path.join(charWikiRoot, ent.name, 'wiki');
        if (!fs.existsSync(candidateWiki)) continue;
        count++;
        const indexStat = statSafe(path.join(candidateWiki, 'index.md')) || statSafe(candidateWiki);
        const mtime = indexStat ? indexStat.mtimeMs : 0;
        if (mtime >= bestMtime) {
            bestMtime = mtime;
            bestDir = candidateWiki;
        }
    }
    return {
        wikiDir: bestDir,
        source: bestDir ? 'character-latest-wiki' : null,
        availableCount: count,
    };
}

function listWikiFiles(wikiDir) {
    if (!wikiDir || !fs.existsSync(wikiDir)) return [];
    const results = [];
    function walk(dir, relPrefix) {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (ent.name.startsWith('.')) continue; // skip .risubard-history etc.
            const full = path.join(dir, ent.name);
            const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
            if (ent.isDirectory()) {
                walk(full, rel);
            } else if (ent.name.toLowerCase().endsWith('.md')) {
                const st = statSafe(full);
                results.push({
                    page: rel,
                    fullPath: full,
                    sizeBytes: st ? st.size : 0,
                    mtimeMs: st ? st.mtimeMs : 0,
                });
            }
        }
    }
    walk(wikiDir, '');
    results.sort((a, b) => {
        if (a.page === 'index.md') return -1;
        if (b.page === 'index.md') return 1;
        return a.page.localeCompare(b.page);
    });
    return results;
}

function flattenChats(inventory) {
    const list = [];
    for (const bot of inventory.bots) {
        for (const chat of bot.chats) {
            list.push({ bot, chat });
        }
    }
    list.sort((a, b) => b.chat.mtimeMs - a.chat.mtimeMs);
    return list;
}

function matchByQuery(items, query, getId, getName) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const exactId = items.filter((item) => String(getId(item) || '').toLowerCase() === q);
    if (exactId.length > 0) return exactId;
    const exactName = items.filter((item) => String(getName(item) || '').toLowerCase() === q);
    if (exactName.length > 0) return exactName;
    return items.filter((item) =>
        String(getName(item) || '').toLowerCase().includes(q)
        || String(getId(item) || '').toLowerCase().includes(q)
    );
}

export function resolveTarget(inventory, { bot: botQuery, chat: chatQuery } = {}) {
    const active = inventory.activeCache;
    let activePair = null;
    if (active) {
        const b = inventory.bots.find((x) => x.id === active.characterId);
        const c = b?.chats.find((x) => x.id === active.chatId);
        if (b && c) activePair = { bot: b, chat: c };
    }

    if (!botQuery && !chatQuery) {
        if (activePair) {
            return { ...activePair, source: 'active-chat', activeUpdatedAt: active.updatedAt || null };
        }
        const all = flattenChats(inventory);
        if (all.length === 0) {
            throw new Error(`No chats found under data root: ${inventory.dataRoot}`);
        }
        return { ...all[0], source: 'most-recent-file', activeUpdatedAt: null };
    }

    if (botQuery) {
        const matchedBots = matchByQuery(inventory.bots, botQuery, (b) => b.id, (b) => b.name);
        if (matchedBots.length === 0) {
            throw new Error(`Bot not found matching "${botQuery}"`);
        }
        // Sort matching bots by most recent chat activity (prefer active bot on tie)
        matchedBots.sort((a, b) => {
            if (activePair?.bot.id === a.id) return -1;
            if (activePair?.bot.id === b.id) return 1;
            const maxA = Math.max(0, ...a.chats.map((c) => c.mtimeMs));
            const maxB = Math.max(0, ...b.chats.map((c) => c.mtimeMs));
            return maxB - maxA;
        });
        const bot = matchedBots[0];
        if (!chatQuery) {
            if (activePair && activePair.bot.id === bot.id) {
                return { bot, chat: activePair.chat, source: 'bot-active-chat', activeUpdatedAt: active.updatedAt || null };
            }
            const sortedChats = [...bot.chats].sort((a, b) => b.mtimeMs - a.mtimeMs);
            if (sortedChats.length === 0) {
                return { bot, chat: null, source: 'bot-only', activeUpdatedAt: null };
            }
            return { bot, chat: sortedChats[0], source: 'bot-most-recent', activeUpdatedAt: null };
        }
        const matchedChats = matchByQuery(bot.chats, chatQuery, (c) => c.id, (c) => c.name);
        if (matchedChats.length === 0) {
            throw new Error(`Chat not found matching "${chatQuery}" in bot "${bot.name}"`);
        }
        matchedChats.sort((a, b) => b.mtimeMs - a.mtimeMs);
        return { bot, chat: matchedChats[0], source: 'explicit', activeUpdatedAt: null };
    }

    // chatQuery only: search across all bots (prefer active bot first, then newest mtime)
    const all = flattenChats(inventory);
    const matched = matchByQuery(all, chatQuery, (p) => p.chat.id, (p) => p.chat.name);
    if (matched.length === 0) {
        throw new Error(`Chat not found matching "${chatQuery}"`);
    }
    matched.sort((a, b) => {
        if (activePair?.bot.id === a.bot.id && activePair?.bot.id !== b.bot.id) return -1;
        if (activePair?.bot.id === b.bot.id && activePair?.bot.id !== a.bot.id) return 1;
        return b.chat.mtimeMs - a.chat.mtimeMs;
    });
    return { ...matched[0], source: 'chat-query', activeUpdatedAt: null };
}

function parseJsonlMessages(messagesPath) {
    if (!messagesPath || !fs.existsSync(messagesPath)) return [];
    const raw = fs.readFileSync(messagesPath, 'utf8');
    if (!raw.trim()) return [];
    const lines = raw.split(/\r?\n/);
    const messages = [];
    for (const line of lines) {
        if (!line.trim()) continue;
        try {
            messages.push(JSON.parse(line));
        } catch {
            // Skip malformed trailing line
        }
    }
    return messages;
}

function formatIso(ms) {
    if (!ms || !Number.isFinite(ms)) return null;
    return new Date(ms).toISOString();
}

export function getActiveChat(options = {}) {
    const inventory = loadInventory(options.dataRoot);
    const resolved = resolveTarget(inventory, {});
    const chatMeta = resolved.chat?.metaPath ? readJsonSafe(resolved.chat.metaPath) : null;
    const wiki = resolved.chat ? findWikiDirectory(inventory.dataRoot, resolved.bot.id, resolved.chat.id, chatMeta) : { wikiDir: null };
    return {
        dataRoot: inventory.dataRoot,
        source: resolved.source,
        activeUpdatedAt: resolved.activeUpdatedAt,
        botId: resolved.bot.id,
        botName: resolved.bot.name,
        chatId: resolved.chat?.id || null,
        chatName: resolved.chat?.name || null,
        totalTurns: resolved.chat?.messagesPath ? countLinesFast(resolved.chat.messagesPath) : 0,
        messageFileKB: resolved.chat ? Number((resolved.chat.sizeBytes / 1024).toFixed(1)) : 0,
        lastModified: formatIso(resolved.chat?.mtimeMs),
        hasBardWiki: Boolean(wiki.wikiDir),
        bardWikiSource: wiki.source,
    };
}

export function listRecentChats(options = {}) {
    const inventory = loadInventory(options.dataRoot);
    const limit = Math.max(1, Math.min(50, Number(options.limit) || 10));
    const active = inventory.activeCache;

    let pairs = flattenChats(inventory);
    if (options.bot) {
        const matchedBots = new Set(matchByQuery(inventory.bots, options.bot, (b) => b.id, (b) => b.name).map((b) => b.id));
        pairs = pairs.filter((p) => matchedBots.has(p.bot.id));
    }

    const items = pairs.slice(0, limit).map(({ bot, chat }) => {
        const chatMeta = chat.metaPath ? readJsonSafe(chat.metaPath) : null;
        const wiki = findWikiDirectory(inventory.dataRoot, bot.id, chat.id, chatMeta);
        return {
            botId: bot.id,
            botName: bot.name,
            chatId: chat.id,
            chatName: chat.name,
            turns: chat.messagesPath ? countLinesFast(chat.messagesPath) : 0,
            fileKB: Number((chat.sizeBytes / 1024).toFixed(1)),
            lastModified: formatIso(chat.mtimeMs),
            isActive: Boolean(active && active.characterId === bot.id && active.chatId === chat.id),
            hasBardWiki: Boolean(wiki.wikiDir),
        };
    });

    return {
        dataRoot: inventory.dataRoot,
        activeCachePresent: Boolean(active),
        count: items.length,
        chats: items,
    };
}

export function readChat(options = {}) {
    const inventory = loadInventory(options.dataRoot);
    const resolved = resolveTarget(inventory, { bot: options.bot, chat: options.chat });
    if (!resolved.chat) {
        throw new Error(`Bot "${resolved.bot.name}" has no chats`);
    }

    const messages = parseJsonlMessages(resolved.chat.messagesPath);
    const totalTurns = messages.length;
    const stripThoughts = options.stripThoughts !== false;
    const stripMarkup = options.stripMarkup !== false;
    const includeDebug = Boolean(options.includeDebug);
    const includeSwipes = Boolean(options.includeSwipes);
    const maxCharsPerTurn = Number(options.maxCharsPerTurn) > 0 ? Number(options.maxCharsPerTurn) : 0;

    let startIdx;
    let endIdx;
    if (options.startTurn !== undefined || options.endTurn !== undefined) {
        const s = Math.max(1, Number(options.startTurn) || 1);
        const e = Math.min(totalTurns, Number(options.endTurn) || totalTurns);
        startIdx = Math.max(0, s - 1);
        endIdx = Math.max(startIdx, e);
    } else {
        const lastN = Math.max(1, Math.min(100, Number(options.lastN) || 8));
        startIdx = Math.max(0, totalTurns - lastN);
        endIdx = totalTurns;
    }

    const parts = [];
    parts.push(`# ${resolved.bot.name} / ${resolved.chat.name}`);
    parts.push(`- Source: ${resolved.source} | Total turns: ${totalTurns} | Showing: ${totalTurns === 0 ? '0' : `${startIdx + 1}..${endIdx}`}`);
    parts.push(`- IDs: bot=\`${resolved.bot.id}\`, chat=\`${resolved.chat.id}\``);

    if (options.includeFirstMessage || (startIdx === 0 && options.includeFirstMessage !== false && totalTurns <= 5)) {
        const charMeta = resolved.bot.metaPath ? readJsonSafe(resolved.bot.metaPath) : null;
        const chatMeta = resolved.chat.metaPath ? readJsonSafe(resolved.chat.metaPath) : null;
        if (charMeta) {
            const fmIdx = typeof chatMeta?.fmIndex === 'number' ? chatMeta.fmIndex : -1;
            const fmRaw = fmIdx >= 0 && Array.isArray(charMeta.alternateGreetings) && charMeta.alternateGreetings[fmIdx]
                ? charMeta.alternateGreetings[fmIdx]
                : charMeta.firstMessage;
            if (fmRaw) {
                parts.push('');
                parts.push(`## [Turn 0 | firstMessage]`);
                parts.push(cleanMessageText(fmRaw, { stripThoughts, stripMarkup, maxChars: maxCharsPerTurn }));
            }
        }
    }

    for (let i = startIdx; i < endIdx; i++) {
        const msg = messages[i];
        const turnNum = i + 1;
        const role = msg.role || 'unknown';
        const speaker = msg.name ? `${role} (${msg.name})` : role;
        const cleaned = cleanMessageText(msg.data, { stripThoughts, stripMarkup, maxChars: maxCharsPerTurn });
        parts.push('');
        parts.push(`## [Turn ${turnNum} | ${speaker}]`);
        parts.push(cleaned || '(empty)');

        if (includeDebug) {
            const debugLines = [];
            if (msg.generationInfo && typeof msg.generationInfo === 'object') {
                const gi = msg.generationInfo;
                const tokens = gi.generationTokens || gi.usage || null;
                debugLines.push(`model=${gi.model || 'unknown'}${tokens ? ` tokens=${JSON.stringify(tokens)}` : ''}`);
            }
            if (msg.scriptstateCheckpoint && typeof msg.scriptstateCheckpoint === 'object') {
                const keys = Object.keys(msg.scriptstateCheckpoint);
                debugLines.push(`scriptstateKeys(${keys.length})=${keys.slice(0, 20).join(', ')}`);
            }
            if (Array.isArray(msg.swipes)) {
                debugLines.push(`swipes=${msg.swipes.length} (active=${msg.swipeId ?? 0})`);
            }
            if (debugLines.length > 0) {
                parts.push(`> Debug: ${debugLines.join(' | ')}`);
            }
        }

        if (includeSwipes && Array.isArray(msg.swipes) && msg.swipes.length > 1) {
            parts.push(`> Swipes (${msg.swipes.length}, active=${msg.swipeId ?? 0}):`);
            msg.swipes.forEach((sw, idx) => {
                const preview = cleanMessageText(sw, { stripThoughts, stripMarkup, maxChars: 400 }).replace(/\n/g, ' ');
                parts.push(`> - [${idx}] ${preview}`);
            });
        }
    }

    return {
        meta: {
            source: resolved.source,
            botId: resolved.bot.id,
            botName: resolved.bot.name,
            chatId: resolved.chat.id,
            chatName: resolved.chat.name,
            totalTurns,
            shownStart: totalTurns === 0 ? 0 : startIdx + 1,
            shownEnd: endIdx,
        },
        markdown: parts.join('\n'),
    };
}

export function searchChat(options = {}) {
    const query = String(options.query || '').trim();
    if (!query) throw new Error('query is required');
    const inventory = loadInventory(options.dataRoot);
    const resolved = resolveTarget(inventory, { bot: options.bot, chat: options.chat });
    if (!resolved.chat) throw new Error(`Bot "${resolved.bot.name}" has no chats`);

    const messages = parseJsonlMessages(resolved.chat.messagesPath);
    const limit = Math.max(1, Math.min(50, Number(options.limit) || 15));
    const contextChars = Math.max(40, Math.min(500, Number(options.contextChars) || 160));
    const lowerQuery = query.toLowerCase();

    const hits = [];
    for (let i = 0; i < messages.length; i++) {
        const msg = messages[i];
        const cleaned = cleanMessageText(msg.data, { stripThoughts: options.stripThoughts !== false, stripMarkup: true });
        const idx = cleaned.toLowerCase().indexOf(lowerQuery);
        if (idx === -1) continue;
        const from = Math.max(0, idx - Math.floor(contextChars / 2));
        const to = Math.min(cleaned.length, idx + query.length + Math.floor(contextChars / 2));
        const snippet = `${from > 0 ? '...' : ''}${cleaned.slice(from, to).replace(/\n+/g, ' ')}${to < cleaned.length ? '...' : ''}`;
        hits.push({
            turn: i + 1,
            role: msg.role || 'unknown',
            snippet,
        });
        if (hits.length >= limit) break;
    }

    return {
        botName: resolved.bot.name,
        chatName: resolved.chat.name,
        source: resolved.source,
        totalTurns: messages.length,
        query,
        matchCount: hits.length,
        hits,
    };
}

export function readBardWiki(options = {}) {
    const inventory = loadInventory(options.dataRoot);
    const resolved = resolveTarget(inventory, { bot: options.bot, chat: options.chat });
    if (!resolved.chat) throw new Error(`Bot "${resolved.bot.name}" has no chats`);

    const chatMeta = resolved.chat.metaPath ? readJsonSafe(resolved.chat.metaPath) : null;
    const wiki = findWikiDirectory(inventory.dataRoot, resolved.bot.id, resolved.chat.id, chatMeta);
    if (!wiki.wikiDir) {
        return {
            botName: resolved.bot.name,
            chatName: resolved.chat.name,
            found: false,
            markdown: `No BardWiki directory found for ${resolved.bot.name} / ${resolved.chat.name}.`,
        };
    }

    const files = listWikiFiles(wiki.wikiDir);

    if (options.page) {
        const targetQuery = String(options.page).trim().toLowerCase().replace(/\\/g, '/');
        const matched = files.find((f) => f.page.toLowerCase() === targetQuery)
            || files.find((f) => f.page.toLowerCase().includes(targetQuery));
        if (!matched) {
            return {
                botName: resolved.bot.name,
                chatName: resolved.chat.name,
                found: true,
                wikiSource: wiki.source,
                markdown: `Page "${options.page}" not found. Available pages:\n${files.map((f) => `- ${f.page} (${(f.sizeBytes / 1024).toFixed(1)} KB)`).join('\n')}`,
            };
        }
        const content = fs.readFileSync(matched.fullPath, 'utf8');
        return {
            botName: resolved.bot.name,
            chatName: resolved.chat.name,
            found: true,
            wikiSource: wiki.source,
            page: matched.page,
            markdown: `# BardWiki: ${resolved.bot.name} / ${resolved.chat.name} — ${matched.page}\n\n${content}`,
        };
    }

    if (options.query) {
        const q = String(options.query).trim().toLowerCase();
        const matches = [];
        for (const f of files) {
            const content = fs.readFileSync(f.fullPath, 'utf8');
            const idx = content.toLowerCase().indexOf(q);
            if (idx === -1 && !f.page.toLowerCase().includes(q)) continue;
            const excerpt = idx >= 0
                ? content.slice(Math.max(0, idx - 120), Math.min(content.length, idx + 280)).replace(/\n+/g, ' ')
                : content.slice(0, 280).replace(/\n+/g, ' ');
            matches.push(`- **${f.page}**: ${excerpt}`);
            if (matches.length >= 15) break;
        }
        return {
            botName: resolved.bot.name,
            chatName: resolved.chat.name,
            found: true,
            wikiSource: wiki.source,
            markdown: matches.length > 0
                ? `# BardWiki search "${options.query}" (${matches.length} matches)\n\n${matches.join('\n')}`
                : `No BardWiki pages matched "${options.query}".`,
        };
    }

    const lines = [
        `# BardWiki: ${resolved.bot.name} / ${resolved.chat.name}`,
        `- Wiki source: ${wiki.source} | Pages: ${files.length}`,
        '',
        '## Pages',
        ...files.map((f) => `- \`${f.page}\` (${(f.sizeBytes / 1024).toFixed(1)} KB)`),
    ];

    if (!options.listOnly) {
        const indexFile = files.find((f) => f.page === 'index.md');
        if (indexFile) {
            const content = fs.readFileSync(indexFile.fullPath, 'utf8');
            lines.push('', '## index.md', '', content.slice(0, 12000));
        }
    }

    return {
        botName: resolved.bot.name,
        chatName: resolved.chat.name,
        found: true,
        wikiSource: wiki.source,
        pageCount: files.length,
        markdown: lines.join('\n'),
    };
}

export function inspectBot(options = {}) {
    const inventory = loadInventory(options.dataRoot);
    const resolved = resolveTarget(inventory, { bot: options.bot, chat: options.chat });
    const charMeta = resolved.bot.metaPath ? readJsonSafe(resolved.bot.metaPath) : null;
    if (!charMeta) {
        throw new Error(`Character metadata not found for "${resolved.bot.name}"`);
    }

    const section = String(options.section || 'summary').trim().toLowerCase();

    if (section === 'summary') {
        const lore = Array.isArray(charMeta.globalLore) ? charMeta.globalLore : [];
        const regexScripts = Array.isArray(charMeta.customscript) ? charMeta.customscript : [];
        const triggers = Array.isArray(charMeta.triggerscript) ? charMeta.triggerscript : [];
        const altGreetings = Array.isArray(charMeta.alternateGreetings) ? charMeta.alternateGreetings : [];
        const lines = [
            `# Bot Summary: ${charMeta.name || resolved.bot.name}`,
            `- ID: \`${resolved.bot.id}\``,
            `- Creator: ${charMeta.creator || '(none)'} | Version: ${charMeta.characterVersion || '(none)'}`,
            `- Tags: ${Array.isArray(charMeta.tags) && charMeta.tags.length > 0 ? charMeta.tags.join(', ') : '(none)'}`,
            `- Counts: globalLore=${lore.length}, customscript=${regexScripts.length}, triggerscript=${triggers.length}, alternateGreetings=${altGreetings.length}, chats=${resolved.bot.chats.length}`,
        ];
        if (charMeta.desc) lines.push('', '## Description', cleanMessageText(charMeta.desc, { stripThoughts: false, stripMarkup: false, maxChars: 6000 }));
        if (charMeta.personality) lines.push('', '## Personality', String(charMeta.personality).slice(0, 3000));
        if (charMeta.scenario) lines.push('', '## Scenario', String(charMeta.scenario).slice(0, 3000));
        if (charMeta.creatorNotes) lines.push('', '## Creator Notes', String(charMeta.creatorNotes).slice(0, 2000));
        lines.push('', '## Chats', ...resolved.bot.chats.slice(0, 20).map((c) => `- ${c.name} (\`${c.id}\`, ${(c.sizeBytes / 1024).toFixed(1)} KB)`));
        return { botName: resolved.bot.name, section, markdown: lines.join('\n') };
    }

    if (section === 'first_message') {
        const altGreetings = Array.isArray(charMeta.alternateGreetings) ? charMeta.alternateGreetings : [];
        const lines = [`# Greetings: ${charMeta.name || resolved.bot.name}`];
        if (options.loreIndex !== undefined && Number.isInteger(Number(options.loreIndex))) {
            const idx = Number(options.loreIndex);
            const text = idx === 0 ? charMeta.firstMessage : altGreetings[idx - 1];
            lines.push('', `## Greeting #${idx}`, cleanMessageText(text || '(not found)', { stripThoughts: false, stripMarkup: options.stripMarkup !== false }));
        } else {
            lines.push('', '## Greeting #0 (firstMessage)', cleanMessageText(charMeta.firstMessage || '(empty)', { stripThoughts: false, stripMarkup: options.stripMarkup !== false, maxChars: 6000 }));
            if (altGreetings.length > 0) {
                lines.push('', `## Alternate Greetings (${altGreetings.length})`);
                altGreetings.forEach((g, idx) => {
                    const preview = cleanMessageText(g, { stripThoughts: false, stripMarkup: true, maxChars: 180 }).replace(/\n/g, ' ');
                    lines.push(`- #${idx + 1} (${String(g || '').length} chars): ${preview}`);
                });
            }
        }
        return { botName: resolved.bot.name, section, markdown: lines.join('\n') };
    }

    if (section === 'lore_index') {
        const lore = Array.isArray(charMeta.globalLore) ? charMeta.globalLore : [];
        const q = String(options.loreQuery || '').trim().toLowerCase();
        const rows = [];
        lore.forEach((entry, idx) => {
            const title = entry?.comment || entry?.name || `(entry ${idx})`;
            const key = entry?.key || '';
            const contentLen = String(entry?.content || '').length;
            if (q && !title.toLowerCase().includes(q) && !key.toLowerCase().includes(q) && !String(entry?.content || '').toLowerCase().includes(q)) {
                return;
            }
            const flags = [
                entry?.alwaysActive ? 'always' : null,
                entry?.selective ? 'selective' : null,
                entry?.mode === 'folder' ? 'folder' : null,
            ].filter(Boolean).join(',');
            rows.push(`- [${idx}] **${title}** | key=\`${key}\`${flags ? ` | ${flags}` : ''} | ${contentLen} chars`);
        });
        return {
            botName: resolved.bot.name,
            section,
            totalEntries: lore.length,
            matchedEntries: rows.length,
            markdown: `# Global Lore Index: ${charMeta.name || resolved.bot.name} (${rows.length}/${lore.length})\n\n${rows.join('\n') || '(none)'}`,
        };
    }

    if (section === 'lore_entry') {
        const lore = Array.isArray(charMeta.globalLore) ? charMeta.globalLore : [];
        const selected = [];
        if (options.loreIndex !== undefined && options.loreIndex !== null && options.loreIndex !== '') {
            const idx = Number(options.loreIndex);
            if (Number.isInteger(idx) && idx >= 0 && idx < lore.length) {
                selected.push({ idx, entry: lore[idx] });
            }
        } else if (options.loreQuery) {
            const q = String(options.loreQuery).trim().toLowerCase();
            lore.forEach((entry, idx) => {
                const hay = `${entry?.comment || ''}\n${entry?.name || ''}\n${entry?.key || ''}\n${entry?.content || ''}`.toLowerCase();
                if (hay.includes(q) && selected.length < 5) {
                    selected.push({ idx, entry });
                }
            });
        } else {
            throw new Error('lore_entry requires lore_index or lore_query');
        }
        if (selected.length === 0) {
            return { botName: resolved.bot.name, section, markdown: 'No matching lore entry found.' };
        }
        const blocks = selected.map(({ idx, entry }) => [
            `## [${idx}] ${entry?.comment || entry?.name || '(untitled)'}`,
            `- key: \`${entry?.key || ''}\` | secondkey: \`${entry?.secondkey || ''}\` | alwaysActive: ${Boolean(entry?.alwaysActive)} | insertorder: ${entry?.insertorder ?? ''}`,
            '',
            String(entry?.content || '(empty)'),
        ].join('\n'));
        return { botName: resolved.bot.name, section, markdown: blocks.join('\n\n---\n\n') };
    }

    if (section === 'scripts') {
        const regexScripts = Array.isArray(charMeta.customscript) ? charMeta.customscript : [];
        const triggers = Array.isArray(charMeta.triggerscript) ? charMeta.triggerscript : [];
        const lines = [
            `# Scripts: ${charMeta.name || resolved.bot.name}`,
            `## Regex Scripts (customscript: ${regexScripts.length})`,
        ];
        regexScripts.forEach((s, idx) => {
            lines.push(`- [${idx}] **${s?.comment || '(unnamed)'}** | type=${s?.type || ''} | flag=${s?.flag || ''}`);
            lines.push(`  - in: \`${String(s?.in || '').slice(0, 200)}\``);
            lines.push(`  - out: \`${String(s?.out || '').slice(0, 200).replace(/\n/g, '\\n')}\``);
        });
        lines.push('', `## Trigger Scripts (triggerscript: ${triggers.length})`);
        triggers.forEach((t, idx) => {
            const effectsCount = Array.isArray(t?.effect) ? t.effect.length : 0;
            lines.push(`- [${idx}] **${t?.comment || '(unnamed)'}** | type=${t?.type || ''} | effects=${effectsCount}`);
            if (options.includeTriggers) {
                lines.push('```json', JSON.stringify(t, null, 2).slice(0, 4000), '```');
            }
        });
        return { botName: resolved.bot.name, section, markdown: lines.join('\n') };
    }

    if (section === 'chat_meta') {
        const chatMeta = resolved.chat?.metaPath ? readJsonSafe(resolved.chat.metaPath) : null;
        if (!chatMeta) {
            return { botName: resolved.bot.name, section, markdown: 'Chat metadata not found.' };
        }
        const scriptstateKeys = chatMeta.scriptstate && typeof chatMeta.scriptstate === 'object'
            ? Object.keys(chatMeta.scriptstate)
            : [];
        const lines = [
            `# Chat Metadata: ${resolved.bot.name} / ${resolved.chat.name}`,
            `- ID: \`${resolved.chat.id}\` | fmIndex: ${chatMeta.fmIndex ?? -1}`,
            `- bindedPersona: ${chatMeta.bindedPersona || '(none)'} | bindedBotPreset: ${chatMeta.bindedBotPreset || '(none)'}`,
            `- localLore count: ${Array.isArray(chatMeta.localLore) ? chatMeta.localLore.length : 0}`,
            `- scriptstate keys (${scriptstateKeys.length}): ${scriptstateKeys.slice(0, 40).join(', ')}`,
        ];
        if (chatMeta.note) lines.push('', '## Author Note', String(chatMeta.note));
        if (chatMeta.risuBardWikiGuide) lines.push('', '## BardWiki Guide', String(chatMeta.risuBardWikiGuide));
        if (chatMeta.GLGlobalVariables && Object.keys(chatMeta.GLGlobalVariables).length > 0) {
            lines.push('', '## GLGlobalVariables', '```json', JSON.stringify(chatMeta.GLGlobalVariables, null, 2), '```');
        }
        if (options.includeScriptstate && chatMeta.scriptstate) {
            lines.push('', '## scriptstate', '```json', JSON.stringify(chatMeta.scriptstate, null, 2).slice(0, 12000), '```');
        }
        return { botName: resolved.bot.name, section, markdown: lines.join('\n') };
    }

    throw new Error(`Unknown inspect_bot section "${section}". Expected: summary, first_message, lore_index, lore_entry, scripts, chat_meta`);
}
