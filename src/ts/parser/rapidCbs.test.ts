import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DBState, selectedCharID } from '../stores.svelte'
import { risuChatParser } from './parser.svelte'
import {
    beginCbsBenchmarkTurn,
    endCbsBenchmarkTurn,
    ensureRapidCbsReady,
    formatCbsBenchmarkMarkdown,
    getCbsBenchmarkSnapshot,
    resetCbsBenchmark,
    resetRapidCbsEngineForTest,
    setCbsCompatMode,
    setCbsEngineMode,
} from './rapidCbs'

const wasmPath = resolve(process.cwd(), 'node_modules/@panpka/rapidcbs/dist/rcbs.wasm')

function createMockDb() {
    const chat = {
        id: 'chat-1',
        name: 'Test Chat',
        note: 'Remember the lantern.',
        fmIndex: -1,
        localLore: [],
        scriptstate: { $hp: '85' } as Record<string, string>,
        message: [
            { role: 'user', data: 'Hello Bob', time: 1700000000000 },
            { role: 'char', data: 'Greetings Alice', time: 1700000060000 },
        ],
    }
    const chara = {
        chaId: 'char-1',
        name: 'Bob',
        nickname: 'Bobby',
        desc: 'A calm guide for {{user}}.',
        personality: 'Steady and sharp',
        scenario: 'At the harbor',
        exampleMessage: '',
        firstMessage: 'Welcome aboard, {{user}}.',
        alternateGreetings: ['Alt hello'],
        globalLore: [],
        defaultVariables: 'gold=10',
        chats: [chat],
        chatPage: 0,
        emotionImages: [['happy', 'happy.png']],
        additionalAssets: [['sword', 'sword.png', 'png']],
        prebuiltAssetCommand: true,
        prebuiltAssetExclude: [],
    }
    const db = {
        username: 'Alice',
        userNote: '',
        personaPrompt: 'Traveler named {{user}}',
        personas: [{ name: 'Alice', personaPrompt: 'Traveler named {{user}}', icon: '', id: 'p1' }],
        selectedPersona: 0,
        characters: [chara],
        mainPrompt: 'Stay in character as {{char}}.',
        jailbreak: '',
        globalNote: '',
        jailbreakToggle: false,
        maxContext: 8192,
        aiModel: 'claude-3-5-sonnet',
        subModel: 'gpt-4o-mini',
        language: 'ko',
        promptTemplate: [],
        globalChatVariables: { world_mode: 'hard' },
        templateDefaultVariables: '',
        disableToggleBinding: false,
        modules: [],
        enabledModules: [],
    }
    return { db: db as any, chara: chara as any, chat: chat as any }
}

describe('RapidCBS integration and A/B benchmark', () => {
    beforeAll(async () => {
        const bytes = readFileSync(wasmPath)
        const ok = await ensureRapidCbsReady(bytes)
        expect(ok).toBe(true)
    })

    beforeEach(() => {
        const { db } = createMockDb()
        DBState.db = db
        selectedCharID.set(0)
        setCbsEngineMode('js')
        setCbsCompatMode('compat')
        resetCbsBenchmark()
    })

    afterEach(() => {
        setCbsEngineMode('js')
        resetCbsBenchmark()
    })

    it('matches legacy risuChatParser output across core CBS templates', () => {
        const { db, chara, chat } = createMockDb()
        DBState.db = db

        const cases: Array<{ template: string, args?: Parameters<typeof risuChatParser>[1] }> = [
            { template: 'Plain text without any CBS macros.' },
            { template: 'Hello {{user}}, I am {{char}} ({{bot}}).' },
            { template: '<user> meets <char>.' },
            { template: 'Desc: {{description}} | Persona: {{persona}}' },
            { template: 'HP={{getvar::hp}}, Gold={{getvar::gold}}, Mode={{getglobalvar::world_mode}}' },
            {
                template: 'Override={{getglobalvar::world_mode}}',
                args: { globalChatVariables: { world_mode: 'story' } },
            },
            { template: '{{#if {{equal::{{getvar::hp}}::85}}}}healthy{{/if}}' },
            { template: '{{#when::{{calc::2+3}}::is::5}}five{{:else}}other{{/when}}' },
            { template: 'Last={{lastmessage}} | Note={{authornote}}' },
            { template: 'First={{isfirstmsg}} | Role={{role}}', args: { cbsConditions: { firstmsg: true } } },
            { template: 'Calc={{calc::(10+5)*2}}' },
        ]

        for (const testCase of cases) {
            setCbsEngineMode('js')
            const jsOut = risuChatParser(testCase.template, {
                ...testCase.args,
                db,
                chara,
                chat,
            })

            setCbsEngineMode('rapidcbs')
            const rapidOut = risuChatParser(testCase.template, {
                ...testCase.args,
                db,
                chara,
                chat,
            })

            expect(rapidOut, `Mismatch for template: ${testCase.template}`).toBe(jsOut)
        }
    })

    it('applies chat variable mutations identically when runVar is enabled', () => {
        const { db: dbJs, chara: charaJs, chat: chatJs } = createMockDb()
        DBState.db = dbJs
        setCbsEngineMode('js')
        const jsOut = risuChatParser(
            '{{setvar::hp::99}}{{setdefaultvar::shield::20}}{{getvar::hp}}/{{getvar::shield}}',
            { db: dbJs, chara: charaJs, chat: chatJs, runVar: true },
        )

        const { db: dbRapid, chara: charaRapid, chat: chatRapid } = createMockDb()
        DBState.db = dbRapid
        setCbsEngineMode('rapidcbs')
        const rapidOut = risuChatParser(
            '{{setvar::hp::99}}{{setdefaultvar::shield::20}}{{getvar::hp}}/{{getvar::shield}}',
            { db: dbRapid, chara: charaRapid, chat: chatRapid, runVar: true },
        )

        expect(rapidOut).toBe(jsOut)
        expect(chatRapid.scriptstate.$hp).toBe(chatJs.scriptstate.$hp)
        expect(chatRapid.scriptstate.$shield).toBe(chatJs.scriptstate.$shield)
    })

    it('records per-turn A/B benchmark metrics and safely falls back when needed', () => {
        const { db, chara, chat } = createMockDb()
        DBState.db = db

        setCbsEngineMode('js')
        const jsTurn = beginCbsBenchmarkTurn()
        risuChatParser('Hello {{user}} from {{char}}', { db, chara, chat })
        risuChatParser('{{calc::10+20}}', { db, chara, chat })
        endCbsBenchmarkTurn(jsTurn, 0)

        setCbsEngineMode('rapidcbs')
        const rapidTurn = beginCbsBenchmarkTurn()
        risuChatParser('Hello {{user}} from {{char}}', { db, chara, chat })
        // Passing cbsConditions.lastMessageId triggers safe fallback to legacy JS.
        const fallbackOut = risuChatParser('{{lastmessageid}}', {
            db,
            chara,
            chat,
            cbsConditions: { lastMessageId: 42 },
        })
        endCbsBenchmarkTurn(rapidTurn, 0)

        expect(fallbackOut).toBe('42')

        const snap = getCbsBenchmarkSnapshot()
        expect(snap.summary.js.turns).toBe(1)
        expect(snap.summary.js.totalCalls).toBe(2)
        expect(snap.summary.rapidcbs.turns).toBe(1)
        expect(snap.summary.rapidcbs.totalCalls).toBe(2)
        expect(snap.summary.rapidcbs.fallbacks).toBe(1)

        const md = formatCbsBenchmarkMarkdown(snap)
        expect(md).toContain('RisuBard CBS 엔진 A/B 측정 결과')
        expect(md).toContain('#1')
        expect(md).toContain('#2')
    })

    it('allows dropping and reinitializing WASM cleanly', async () => {
        resetRapidCbsEngineForTest()
        const bytes = readFileSync(wasmPath)
        const ok = await ensureRapidCbsReady(bytes)
        expect(ok).toBe(true)
    })
})
