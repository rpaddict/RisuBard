#!/usr/bin/env node
import {
    getActiveChat,
    inspectBot,
    listRecentChats,
    readBardWiki,
    readChat,
    searchChat,
} from './reader.mjs';

function parseArgs(argv) {
    const positionals = [];
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg.startsWith('--')) {
            const eq = arg.indexOf('=');
            if (eq !== -1) {
                flags[arg.slice(2, eq)] = arg.slice(eq + 1);
            } else {
                const key = arg.slice(2);
                const next = argv[i + 1];
                if (next !== undefined && !next.startsWith('--')) {
                    flags[key] = next;
                    i++;
                } else {
                    flags[key] = true;
                }
            }
        } else {
            positionals.push(arg);
        }
    }
    return { command: positionals[0] || 'active', positionals: positionals.slice(1), flags };
}

function asBool(value, defaultValue) {
    if (value === undefined) return defaultValue;
    if (typeof value === 'boolean') return value;
    const lower = String(value).toLowerCase();
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
    return true;
}

const { command, positionals, flags } = parseArgs(process.argv.slice(2));
const dataRoot = typeof flags['data-root'] === 'string' ? flags['data-root'] : undefined;

try {
    switch (command) {
        case 'active':
            console.log(JSON.stringify(getActiveChat({ dataRoot }), null, 2));
            break;
        case 'recent':
            console.log(JSON.stringify(listRecentChats({
                dataRoot,
                limit: flags.limit ? Number(flags.limit) : 10,
                bot: typeof flags.bot === 'string' ? flags.bot : undefined,
            }), null, 2));
            break;
        case 'read': {
            const res = readChat({
                dataRoot,
                bot: typeof flags.bot === 'string' ? flags.bot : undefined,
                chat: typeof flags.chat === 'string' ? flags.chat : undefined,
                lastN: flags.last ? Number(flags.last) : undefined,
                startTurn: flags.start ? Number(flags.start) : undefined,
                endTurn: flags.end ? Number(flags.end) : undefined,
                includeFirstMessage: asBool(flags['first-message'], undefined),
                stripThoughts: asBool(flags['strip-thoughts'], true),
                stripMarkup: asBool(flags['strip-markup'], true),
                includeDebug: asBool(flags.debug, false),
                includeSwipes: asBool(flags.swipes, false),
                maxCharsPerTurn: flags['max-chars'] ? Number(flags['max-chars']) : undefined,
            });
            console.log(res.markdown);
            break;
        }
        case 'search': {
            const query = typeof flags.query === 'string' ? flags.query : positionals.join(' ');
            console.log(JSON.stringify(searchChat({
                dataRoot,
                query,
                bot: typeof flags.bot === 'string' ? flags.bot : undefined,
                chat: typeof flags.chat === 'string' ? flags.chat : undefined,
                limit: flags.limit ? Number(flags.limit) : 15,
            }), null, 2));
            break;
        }
        case 'wiki': {
            const res = readBardWiki({
                dataRoot,
                bot: typeof flags.bot === 'string' ? flags.bot : undefined,
                chat: typeof flags.chat === 'string' ? flags.chat : undefined,
                page: typeof flags.page === 'string' ? flags.page : undefined,
                query: typeof flags.query === 'string' ? flags.query : undefined,
                listOnly: asBool(flags['list-only'], false),
            });
            console.log(res.markdown);
            break;
        }
        case 'bot': {
            const res = inspectBot({
                dataRoot,
                bot: typeof flags.bot === 'string' ? flags.bot : undefined,
                chat: typeof flags.chat === 'string' ? flags.chat : undefined,
                section: typeof flags.section === 'string' ? flags.section : 'summary',
                loreIndex: flags['lore-index'] !== undefined ? Number(flags['lore-index']) : undefined,
                loreQuery: typeof flags['lore-query'] === 'string' ? flags['lore-query'] : undefined,
                includeTriggers: asBool(flags.triggers, false),
                includeScriptstate: asBool(flags.scriptstate, false),
            });
            console.log(res.markdown);
            break;
        }
        default:
            console.error(`Unknown command: ${command}`);
            console.error('Usage: node cli.mjs <active|recent|read|search|wiki|bot> [--data-root PATH] [--bot NAME] [--chat NAME] ...');
            process.exit(1);
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
}
