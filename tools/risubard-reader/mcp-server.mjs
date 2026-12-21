#!/usr/bin/env node
import {
    getActiveChat,
    inspectBot,
    listRecentChats,
    readBardWiki,
    readChat,
    searchChat,
} from './reader.mjs';

const SERVER_INFO = {
    name: 'risubard-reader',
    version: '1.0.0',
};

const TOOLS = [
    {
        name: 'get_active_chat',
        description: 'Returns the currently open RisuBard chat (from cache/active-chat.json) or falls back to the most recently modified chat, with turn count and BardWiki availability. Use this first when the user refers to their current chat.',
        inputSchema: {
            type: 'object',
            properties: {},
            additionalProperties: false,
        },
    },
    {
        name: 'list_recent_chats',
        description: 'Lists recently updated RisuBard chats across all bots (or filtered by bot name/id) with turn counts, file sizes, active marker, and BardWiki status.',
        inputSchema: {
            type: 'object',
            properties: {
                limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum number of chats to return (default 10).' },
                bot: { type: 'string', description: 'Optional bot name or ID filter (substring match supported).' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'read_chat',
        description: 'Reads clean dialogue turns from a RisuBard chat as Markdown, automatically stripping ~90% internal metadata (checkpoints, swipes, receipts, generationInfo) and optional Thoughts/markup to minimize tokens. Defaults to the active/most recent chat when bot/chat are omitted.',
        inputSchema: {
            type: 'object',
            properties: {
                bot: { type: 'string', description: 'Optional bot name or ID. Omit to use active/recent chat.' },
                chat: { type: 'string', description: 'Optional chat name or ID. Omit to use active/recent chat.' },
                last_n: { type: 'integer', minimum: 1, maximum: 100, description: 'Number of most recent turns to read when start_turn/end_turn are omitted (default 8).' },
                start_turn: { type: 'integer', minimum: 1, description: '1-based start turn number for range reading.' },
                end_turn: { type: 'integer', minimum: 1, description: '1-based end turn number (inclusive) for range reading.' },
                include_first_message: { type: 'boolean', description: 'Include Turn 0 firstMessage / selected alternate greeting.' },
                strip_thoughts: { type: 'boolean', description: 'Remove <Thoughts>/<thinking>/<cot> blocks (default true).' },
                strip_markup: { type: 'boolean', description: 'Remove noisy <style>/<script>/HTML attributes and asset macros (default true).' },
                include_debug: { type: 'boolean', description: 'Include compact model/token/scriptstate/swipe debug summary per turn (default false).' },
                include_swipes: { type: 'boolean', description: 'Include previews of unselected swipes for each turn (default false).' },
                max_chars_per_turn: { type: 'integer', minimum: 100, description: 'Optional character cap per turn.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'search_chat',
        description: 'Searches cleaned dialogue turns in a RisuBard chat for a keyword and returns matching 1-based turn numbers with short snippets.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Case-insensitive search keyword.' },
                bot: { type: 'string', description: 'Optional bot name or ID. Omit for active/recent chat.' },
                chat: { type: 'string', description: 'Optional chat name or ID. Omit for active/recent chat.' },
                limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Max matches to return (default 15).' },
                context_chars: { type: 'integer', minimum: 40, maximum: 500, description: 'Snippet length around match (default 160).' },
            },
            required: ['query'],
            additionalProperties: false,
        },
    },
    {
        name: 'read_bardwiki',
        description: 'Reads BardWiki Markdown notes for a chat (index.md, page list, specific page, or keyword search across pages). Prefer this over reading dozens of old turns when catching up on story context.',
        inputSchema: {
            type: 'object',
            properties: {
                bot: { type: 'string', description: 'Optional bot name or ID. Omit for active/recent chat.' },
                chat: { type: 'string', description: 'Optional chat name or ID. Omit for active/recent chat.' },
                page: { type: 'string', description: 'Specific relative wiki page path or substring (e.g. "index.md" or a character filename).' },
                query: { type: 'string', description: 'Search keyword across all BardWiki markdown pages.' },
                list_only: { type: 'boolean', description: 'Only list wiki pages without returning index.md body (default false).' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'inspect_bot',
        description: 'Selectively inspects parts of a RisuBard bot card and chat metadata without dumping the entire metadata.json. Useful for bot authoring, lore review, and debugging.',
        inputSchema: {
            type: 'object',
            properties: {
                bot: { type: 'string', description: 'Optional bot name or ID. Omit for active/recent bot.' },
                chat: { type: 'string', description: 'Optional chat name or ID (used by section="chat_meta").' },
                section: {
                    type: 'string',
                    enum: ['summary', 'first_message', 'lore_index', 'lore_entry', 'scripts', 'chat_meta'],
                    description: 'Which slice of bot data to inspect (default "summary").',
                },
                lore_index: { type: 'integer', minimum: 0, description: '0-based entry index for lore_entry or greeting index for first_message.' },
                lore_query: { type: 'string', description: 'Filter/search keyword for lore_index or lore_entry.' },
                include_triggers: { type: 'boolean', description: 'Include full trigger script JSON when section="scripts" (default false).' },
                include_scriptstate: { type: 'boolean', description: 'Include full chat scriptstate JSON when section="chat_meta" (default false).' },
            },
            additionalProperties: false,
        },
    },
];

function sendMessage(msg) {
    process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
    sendMessage({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
    sendMessage({ jsonrpc: '2.0', id, error: { code, message } });
}

function handleToolCall(name, args = {}) {
    switch (name) {
        case 'get_active_chat':
            return JSON.stringify(getActiveChat(), null, 2);
        case 'list_recent_chats':
            return JSON.stringify(listRecentChats({ limit: args.limit, bot: args.bot }), null, 2);
        case 'read_chat':
            return readChat({
                bot: args.bot,
                chat: args.chat,
                lastN: args.last_n,
                startTurn: args.start_turn,
                endTurn: args.end_turn,
                includeFirstMessage: args.include_first_message,
                stripThoughts: args.strip_thoughts,
                stripMarkup: args.strip_markup,
                includeDebug: args.include_debug,
                includeSwipes: args.include_swipes,
                maxCharsPerTurn: args.max_chars_per_turn,
            }).markdown;
        case 'search_chat':
            return JSON.stringify(searchChat({
                query: args.query,
                bot: args.bot,
                chat: args.chat,
                limit: args.limit,
                contextChars: args.context_chars,
            }), null, 2);
        case 'read_bardwiki':
            return readBardWiki({
                bot: args.bot,
                chat: args.chat,
                page: args.page,
                query: args.query,
                listOnly: args.list_only,
            }).markdown;
        case 'inspect_bot':
            return inspectBot({
                bot: args.bot,
                chat: args.chat,
                section: args.section,
                loreIndex: args.lore_index,
                loreQuery: args.lore_query,
                includeTriggers: args.include_triggers,
                includeScriptstate: args.include_scriptstate,
            }).markdown;
        default:
            throw new Error(`Unknown tool: ${name}`);
    }
}

function handleRequest(req) {
    if (!req || typeof req !== 'object') return;
    const { id, method, params } = req;

    // Notifications (no id) require no response
    if (id === undefined || id === null) {
        return;
    }

    if (method === 'initialize') {
        const protocolVersion = typeof params?.protocolVersion === 'string' && params.protocolVersion
            ? params.protocolVersion
            : '2024-11-05';
        sendResult(id, {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
        });
        return;
    }

    if (method === 'ping') {
        sendResult(id, {});
        return;
    }

    if (method === 'tools/list') {
        sendResult(id, { tools: TOOLS });
        return;
    }

    if (method === 'tools/call') {
        try {
            const text = handleToolCall(params?.name, params?.arguments || {});
            sendResult(id, {
                content: [{ type: 'text', text }],
            });
        } catch (error) {
            sendResult(id, {
                isError: true,
                content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
            });
        }
        return;
    }

    sendError(id, -32601, `Method not found: ${method}`);
}

let buffer = Buffer.alloc(0);

function processBuffer() {
    while (buffer.length > 0) {
        // Support optional Content-Length framing as well as standard newline-delimited JSON
        const headerPreview = buffer.subarray(0, Math.min(32, buffer.length)).toString('ascii');
        if (headerPreview.startsWith('Content-Length:')) {
            const sepIdx = buffer.indexOf('\r\n\r\n');
            if (sepIdx === -1) return;
            const headerStr = buffer.subarray(0, sepIdx).toString('ascii');
            const match = headerStr.match(/Content-Length:\s*(\d+)/i);
            if (!match) {
                buffer = buffer.subarray(sepIdx + 4);
                continue;
            }
            const length = Number(match[1]);
            const bodyStart = sepIdx + 4;
            if (buffer.length < bodyStart + length) return;
            const body = buffer.subarray(bodyStart, bodyStart + length).toString('utf8');
            buffer = buffer.subarray(bodyStart + length);
            try {
                handleRequest(JSON.parse(body));
            } catch (error) {
                process.stderr.write(`[risubard-reader] Parse error: ${error?.message || error}\n`);
            }
            continue;
        }

        const newlineIdx = buffer.indexOf(0x0a);
        if (newlineIdx === -1) return;
        const line = buffer.subarray(0, newlineIdx).toString('utf8').trim();
        buffer = buffer.subarray(newlineIdx + 1);
        if (!line) continue;
        try {
            handleRequest(JSON.parse(line));
        } catch (error) {
            process.stderr.write(`[risubard-reader] Parse error: ${error?.message || error}\n`);
        }
    }
}

process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    processBuffer();
});

process.stdin.on('error', (error) => {
    process.stderr.write(`[risubard-reader] stdin error: ${error?.message || error}\n`);
});
