import { beforeEach, describe, expect, it, vi } from 'vitest'
import { get, writable } from 'svelte/store'

const state = vi.hoisted(() => ({
    db: null as any,
    moduleTriggers: [] as any[],
    runScriptedCalls: [] as Array<{ code: string, arg: any }>,
    scriptedBehavior: null as null | ((arg: any) => void),
}))

vi.mock('../storage/database.svelte', () => ({
    getDatabase: () => state.db,
    getCurrentCharacter: () => state.db.characters[0],
    getCurrentChat: () => state.db.characters[0].chats[state.db.characters[0].chatPage],
    setDatabase: () => {},
}))

vi.mock('../stores.svelte', () => ({
    ReloadChatPointer: writable({}),
    ReloadGUIPointer: writable(0),
    selectedCharID: writable(0),
    CurrentTriggerIdStore: writable(null),
}))

vi.mock('../parser/parser.svelte', () => ({ risuChatParser: (value: string) => value }))
vi.mock('../parser/chatML', () => ({ parseChatML: vi.fn() }))
vi.mock('../tokenizer', () => ({ tokenize: async () => 0 }))
vi.mock('./modules', () => ({ getModuleTriggers: () => state.moduleTriggers }))
vi.mock('./command', () => ({ processMultiCommand: vi.fn() }))
vi.mock('../util', () => ({ parseKeyValue: () => [], sleep: vi.fn() }))
vi.mock('../alert', () => ({ alertError: vi.fn(), alertInput: vi.fn(), alertNormal: vi.fn(), alertSelect: vi.fn() }))
vi.mock('./memory/hypamemory', () => ({ HypaProcesser: class {} }))
vi.mock('./request/request', () => ({ requestChatData: vi.fn() }))
vi.mock('./request/shared', () => ({ collectStreamingText: vi.fn() }))
vi.mock('./stableDiff', () => ({ generateAIImage: vi.fn() }))
vi.mock('./files/inlays', () => ({ writeInlayImage: vi.fn() }))
vi.mock('./infunctions', () => ({ calcString: vi.fn() }))
vi.mock('./scriptings', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./scriptings')>()
    return {
        buildTriggerEngineKey: actual.buildTriggerEngineKey,
        luaScriptMayHaveHandler: actual.luaScriptMayHaveHandler,
        runScripted: vi.fn(async (code: string, arg: any) => {
            state.runScriptedCalls.push({ code, arg })
            state.scriptedBehavior?.(arg)
            return { stopSending: false, chat: arg.chat, res: undefined }
        }),
    }
})

import { ReloadGUIPointer } from '../stores.svelte'
import { runTrigger } from './triggers'

beforeEach(() => {
    vi.stubGlobal('safeStructuredClone', vi.fn(structuredClone))
    ReloadGUIPointer.set(0)
    state.moduleTriggers = []
    state.runScriptedCalls = []
    state.scriptedBehavior = null
    state.db = {
        templateDefaultVariables: '',
        characters: [{
            type: 'character',
            chaId: 'bot',
            chatPage: 0,
            defaultVariables: '',
            globalLore: [{ comment: 'existing', key: 'k', content: 'c' }],
            triggerscript: [{
                comment: 'main-lua',
                type: 'manual',
                conditions: [],
                effect: [{
                    type: 'triggerlua',
                    code: 'function et7CG(id) end\nfunction et7NPC(id) end\nfunction et7T(id) end',
                }],
            }],
            chats: [
                { id: 'A', name: 'A', message: [{ role: 'char', data: 'A' }], scriptstate: {} },
                { id: 'B', name: 'B', message: [{ role: 'char', data: 'B' }], scriptstate: {} },
            ],
        }],
    }
})

describe('manual Lua trigger engine sharing and redraw deduplication', () => {
    it('shares one manual engine slot across distinct risu-trigger buttons and skips unrelated module scripts', async () => {
        state.moduleTriggers = [{
            comment: 'unrelated-mod',
            type: 'manual',
            moduleId: 'mod-other',
            conditions: [],
            effect: [{ type: 'triggerlua', code: 'function onOutput(id) end' }],
        }]

        const char = state.db.characters[0]
        await runTrigger(char, 'manual', { chat: char.chats[0], manualName: 'et7CG' })
        await runTrigger(char, 'manual', { chat: char.chats[0], manualName: 'et7NPC' })
        await runTrigger(char, 'manual', { chat: char.chats[0], manualName: 'et7T' })

        expect(state.runScriptedCalls).toHaveLength(3)
        expect(state.runScriptedCalls.map(c => c.arg.mode)).toEqual(['et7CG', 'et7NPC', 'et7T'])
        expect(state.runScriptedCalls.map(c => c.arg.engineKey)).toEqual([
            'action:char:0',
            'action:char:0',
            'action:char:0',
        ])
    })

    it('skips a second ReloadGUIPointer wave when Lua already called reloadDisplay after writing variables', async () => {
        state.scriptedBehavior = (arg) => {
            arg.setVar('et7tab', '"cg"')
            ReloadGUIPointer.set(get(ReloadGUIPointer) + 1)
        }

        const char = state.db.characters[0]
        await runTrigger(char, 'manual', { chat: char.chats[0], manualName: 'et7CG' })

        expect(get(ReloadGUIPointer)).toBe(1)
    })

    it('still bumps ReloadGUIPointer if a variable is written after reloadDisplay', async () => {
        state.scriptedBehavior = (arg) => {
            ReloadGUIPointer.set(get(ReloadGUIPointer) + 1)
            arg.setVar('et7tab', '"cg"')
        }

        const char = state.db.characters[0]
        await runTrigger(char, 'manual', { chat: char.chats[0], manualName: 'et7CG' })

        expect(get(ReloadGUIPointer)).toBe(2)
    })

    it('avoids deep-cloning the character and untouched chat.message array while preserving isolation', async () => {
        const cloneSpy = vi.mocked(globalThis.safeStructuredClone)
        const char = state.db.characters[0]
        char.chatPage = 0
        const originalMessages = char.chats[1].message

        const res = await runTrigger(char, 'manual', { chat: char.chats[1], manualName: 'et7CG' })

        expect(char.chatPage).toBe(0)
        expect(cloneSpy).not.toHaveBeenCalled()
        expect(res?.chat.message).toBe(originalMessages)
    })

    it('clones chat.message lazily on first Lua message mutation without mutating the live source chat', async () => {
        const cloneSpy = vi.mocked(globalThis.safeStructuredClone)
        state.scriptedBehavior = (arg) => {
            const messages = arg.ensureMutableMessages()
            messages[0].data = 'edited-by-lua'
        }
        const char = state.db.characters[0]
        const originalMessages = char.chats[0].message

        const res = await runTrigger(char, 'manual', { chat: char.chats[0], manualName: 'et7CG' })

        expect(cloneSpy).toHaveBeenCalledTimes(1)
        expect(cloneSpy).toHaveBeenCalledWith(originalMessages)
        expect(originalMessages[0].data).toBe('A')
        expect(res?.chat.message).not.toBe(originalMessages)
        expect(res?.chat.message[0].data).toBe('edited-by-lua')
    })

    it('clones chat.message lazily on v2ModifyChat without mutating the live source chat', async () => {
        const cloneSpy = vi.mocked(globalThis.safeStructuredClone)
        const char = state.db.characters[0]
        char.triggerscript = [{
            comment: 'edit-msg',
            type: 'manual',
            conditions: [],
            effect: [{
                type: 'v2ModifyChat',
                index: '0',
                indexType: 'value',
                value: 'edited-v2',
                valueType: 'value',
            }],
        }]
        const originalMessages = char.chats[0].message

        const res = await runTrigger(char, 'manual', { chat: char.chats[0], manualName: 'edit-msg' })

        expect(cloneSpy).toHaveBeenCalledTimes(1)
        expect(originalMessages[0].data).toBe('A')
        expect(res?.chat.message[0].data).toBe('edited-v2')
    })
})
