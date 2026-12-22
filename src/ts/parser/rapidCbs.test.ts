import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DBState, selectedCharID } from '../stores.svelte'
import { risuChatParser } from './parser.svelte'
import {
    ensureRapidCbsReady,
    getRapidCbsLoadStatus,
    initRapidCbsOnStartup,
    isLegacyJsCbsEnabled,
    resetRapidCbsEngineForTest,
    shouldUseRapidCbs,
} from './rapidCbs'

const wasmPath = resolve(process.cwd(), 'node_modules/@panpka/rapidcbs/dist/rcbs.wasm')

function createMockDb(useLegacyJsCbsParser = false) {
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
        useLegacyJsCbsParser,
        modules: [],
        enabledModules: [],
    }
    return { db: db as any, chara: chara as any, chat: chat as any }
}

describe('RapidCBS default engine integration', () => {
    beforeAll(async () => {
        const bytes = readFileSync(wasmPath)
        const ok = await ensureRapidCbsReady(bytes)
        expect(ok).toBe(true)
    })

    beforeEach(() => {
        const { db } = createMockDb(false)
        DBState.db = db
        selectedCharID.set(0)
    })

    afterEach(() => {
        DBState.db.useLegacyJsCbsParser = false
    })

    it('uses RapidCBS by default and respects the legacy JS fallback setting', () => {
        const { db } = createMockDb(false)
        DBState.db = db

        expect(getRapidCbsLoadStatus()).toBe('ready')
        expect(isLegacyJsCbsEnabled(db)).toBe(false)
        expect(shouldUseRapidCbs('Hello {{user}}', { db })).toBe(true)

        db.useLegacyJsCbsParser = true
        expect(isLegacyJsCbsEnabled(db)).toBe(true)
        expect(shouldUseRapidCbs('Hello {{user}}', { db })).toBe(false)
    })

    it('matches legacy risuChatParser output across core CBS templates', () => {
        const { db, chara, chat } = createMockDb(false)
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
            db.useLegacyJsCbsParser = true
            const jsOut = risuChatParser(testCase.template, {
                ...testCase.args,
                db,
                chara,
                chat,
            })

            db.useLegacyJsCbsParser = false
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
        const { db: dbJs, chara: charaJs, chat: chatJs } = createMockDb(true)
        DBState.db = dbJs
        const jsOut = risuChatParser(
            '{{setvar::hp::99}}{{setdefaultvar::shield::20}}{{getvar::hp}}/{{getvar::shield}}',
            { db: dbJs, chara: charaJs, chat: chatJs, runVar: true },
        )

        const { db: dbRapid, chara: charaRapid, chat: chatRapid } = createMockDb(false)
        DBState.db = dbRapid
        const rapidOut = risuChatParser(
            '{{setvar::hp::99}}{{setdefaultvar::shield::20}}{{getvar::hp}}/{{getvar::shield}}',
            { db: dbRapid, chara: charaRapid, chat: chatRapid, runVar: true },
        )

        expect(rapidOut).toBe(jsOut)
        expect(chatRapid.scriptstate.$hp).toBe(chatJs.scriptstate.$hp)
        expect(chatRapid.scriptstate.$shield).toBe(chatJs.scriptstate.$shield)
    })

    it('falls back safely to legacy JS for unsupported args and cleans obsolete benchmark keys', async () => {
        const { db, chara, chat } = createMockDb(false)
        DBState.db = db

        expect(shouldUseRapidCbs('{{lastmessageid}}', {
            db,
            cbsConditions: { lastMessageId: 42 },
        })).toBe(false)
        expect(risuChatParser('{{lastmessageid}}', {
            db,
            chara,
            chat,
            cbsConditions: { lastMessageId: 42 },
        })).toBe('42')

        localStorage.setItem('risubard.cbsEngine', 'rapidcbs')
        localStorage.setItem('risubard.cbsCompat', 'compat')
        localStorage.setItem('risubard.cbsBench.v1', '{"turns":[]}')
        initRapidCbsOnStartup()
        expect(localStorage.getItem('risubard.cbsEngine')).toBeNull()
        expect(localStorage.getItem('risubard.cbsCompat')).toBeNull()
        expect(localStorage.getItem('risubard.cbsBench.v1')).toBeNull()

        resetRapidCbsEngineForTest()
        expect(shouldUseRapidCbs('Hello {{user}}', { db })).toBe(false)
        expect(risuChatParser('Hello {{user}}', { db, chara, chat })).toBe('Hello Alice')

        const ok = await ensureRapidCbsReady(readFileSync(wasmPath))
        expect(ok).toBe(true)
    })
})
