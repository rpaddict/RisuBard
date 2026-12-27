import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { get, writable } from 'svelte/store'
import { expect, it, vi } from 'vitest'
import { captureGenerationTarget, createGenerationScope } from 'src/ts/process/generationTarget'
import { mergeTriggerChat } from './triggerResultMerge'

function loadTriggerHandlers(deps: Record<string, unknown>) {
    const resolvedDeps = { triggerSourceDepth: 0, ...deps }
    const source = readFileSync('src/lib/ChatScreens/Chat.svelte', 'utf8')
    const start = source.indexOf('async function activateButtonTrigger')
    const end = source.indexOf('</script>', start)
    const code = ts.transpileModule(source.slice(start, end), {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText
    return new Function(...Object.keys(resolvedDeps), `${code}; return { activateButtonTrigger, handleFormTriggerWithin }`)(
        ...Object.values(resolvedDeps)
    ) as {
        activateButtonTrigger: (origin: { getAttribute(name: string): string | null }) => Promise<void>
        handleFormTriggerWithin: (event: SubmitEvent) => Promise<void>
    }
}

function loadActivateButtonTrigger(deps: Record<string, unknown>) {
    return loadTriggerHandlers({
        createRisuTriggerActivation: () => ({}),
        navigator: { userAgent: '' },
        runLuaInteractionTrigger: vi.fn(),
        ...deps,
    }).activateButtonTrigger
}

function setup(switchTo: (db: { characters: any[] }, bot: any) => void) {
    const a = { id: 'A', message: [{ data: 'original A' }] }
    const b = { id: 'B', message: [{ data: 'original B' }] }
    const bot = { chaId: 'bot', chatPage: 0, chats: [a, b] }
    const other = { chaId: 'other', chatPage: 0, chats: [{ id: 'C', message: [{ data: 'original C' }] }] }
    const db = { characters: [bot, other] as any[] }
    let selected = 0
    let finish!: (value: unknown) => void
    const pending = new Promise(resolve => { finish = resolve })
    const deps = {
        readOnly: false,
        idx: 0,
        getCurrentCharacter: () => db.characters[selected],
        // The pre-fix code wrote to whatever chat was open at completion.
        getCurrentChat: () => db.characters[selected].chats[db.characters[selected].chatPage],
        setCurrentChat: (chat: unknown) => {
            const character = db.characters[selected]
            character.chats[character.chatPage] = chat
        },
        captureGenerationTarget,
        createGenerationScope,
        DBState: { db },
        runTrigger: vi.fn(),
        runLuaButtonTrigger: vi.fn(() => pending),
        normalizeChat: (chat: unknown) => chat,
        ReloadChatPointer: { update: vi.fn() },
        ReloadGUIPointer: writable(0),
        get,
        trackChatForSave: vi.fn(),
        requestImmediateSave: vi.fn(async () => {}),
        CurrentTriggerIdStore: { set: vi.fn() },
        mergeTriggerChat,
        getChatVar: () => 'null',
        debugTiming: { click() {}, stage() {}, afterPaint() {} },
    }
    const activate = loadActivateButtonTrigger(deps)
    const origin = { getAttribute: (name: string) => name === 'risu-btn' ? 'lb-reroll__lb-mini' : null }
    return {
        a, b, bot, other, db, deps,
        async run() {
            const task = activate(origin)
            await Promise.resolve()
            switchTo(db, bot)
            if (bot.chatPage === -1) {
                bot.chatPage = 0
                selected = 1
            }
            finish({ chat: { ...a, message: [{ data: 'rerolled A' }] } })
            await task
        },
    }
}

it('writes a slow button trigger result to the chat it started in, not the chat opened later', async () => {
    const t = setup((_, bot) => { bot.chatPage = 1 })
    await t.run()
    expect(t.deps.runLuaButtonTrigger).toHaveBeenCalledWith(t.bot, 'lb-reroll__lb-mini', t.a)
    expect(t.bot.chats.map(chat => chat.id)).toEqual(['A', 'B'])
    expect(t.bot.chats[0].message[0].data).toBe('rerolled A')
    expect(t.bot.chats[1]).toBe(t.b)
    // The written chat is off screen, so it is queued for saving explicitly.
    expect(t.deps.trackChatForSave).toHaveBeenCalledWith('bot', 'A')
    expect(t.deps.requestImmediateSave).toHaveBeenCalled()
})

it('does not queue the chat separately when it is still open', async () => {
    const t = setup(() => {})
    await t.run()
    expect(t.bot.chats[0].message[0].data).toBe('rerolled A')
    expect(t.deps.trackChatForSave).not.toHaveBeenCalled()
})

it('leaves another bot untouched when the user switched bots during the trigger', async () => {
    const t = setup((_, bot) => { bot.chatPage = -1 })
    await t.run()
    expect(t.other.chats[0].message[0].data).toBe('original C')
    expect(t.bot.chats[0].message[0].data).toBe('rerolled A')
})

it('drops the result when the source chat was deleted during the trigger', async () => {
    const t = setup((_, bot) => { bot.chats.splice(0, 1) })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await t.run()
    expect(t.bot.chats).toEqual([t.b])
    expect(t.b.message[0].data).toBe('original B')
    expect(t.deps.trackChatForSave).not.toHaveBeenCalled()
    warn.mockRestore()
})

it('skips redundant ReloadChatPointer update when ReloadGUIPointer already redrew and chat is unchanged', async () => {
    const t = setup(() => {})
    t.deps.runTrigger = vi.fn(async () => {
        t.deps.ReloadGUIPointer.set(get(t.deps.ReloadGUIPointer) + 1)
        return { chat: { ...t.a, message: [{ data: 'original A' }] } }
    })
    const activate = loadActivateButtonTrigger(t.deps)
    const origin = { getAttribute: (name: string) => name === 'risu-trigger' ? 'et7CG' : null }
    await activate(origin)

    expect(t.deps.ReloadChatPointer.update).toHaveBeenCalledTimes(1)
})

it('still updates ReloadChatPointer when ReloadGUIPointer ran but writeTriggerResult applied chat changes', async () => {
    const t = setup(() => {})
    t.deps.runTrigger = vi.fn(async () => {
        t.deps.ReloadGUIPointer.set(get(t.deps.ReloadGUIPointer) + 1)
        return { chat: { ...t.a, message: [{ data: 'changed A' }] } }
    })
    const activate = loadActivateButtonTrigger(t.deps)
    const origin = { getAttribute: (name: string) => name === 'risu-trigger' ? 'et7CG' : null }
    await activate(origin)

    expect(t.deps.ReloadChatPointer.update).toHaveBeenCalledTimes(2)
})

function setupFormScenario() {
    const a: { id: string; message: { data: string }[]; scriptstate: Record<string, string> } = {
        id: 'A',
        message: [{ data: 'original A' }],
        scriptstate: {},
    }
    const bot = { chaId: 'bot', chatPage: 0, chats: [a] }
    const db = { characters: [bot] as any[] }
    const ReloadChatPointer = writable<Record<number, number>>({})
    const ReloadGUIPointer = writable(0)
    const runLuaButtonTrigger = vi.fn(async (_char: unknown, _btn: string, chat: typeof a) => {
        chat.scriptstate.$panel = 'opened'
        return { chat }
    })
    const runLuaInteractionTrigger = vi.fn(async (_type: string, _char: unknown, _form: string, chat: typeof a, meta: { data: Record<string, unknown> }) => {
        chat.scriptstate.$rolled = String(meta.data.rbAct ?? 'ok')
        return { chat }
    })
    const handlers = loadTriggerHandlers({
        readOnly: false,
        idx: 0,
        getCurrentCharacter: () => db.characters[0],
        captureGenerationTarget,
        createGenerationScope,
        DBState: { db },
        runTrigger: vi.fn(),
        runLuaButtonTrigger,
        runLuaInteractionTrigger,
        normalizeChat: (chat: unknown) => chat,
        ReloadChatPointer,
        ReloadGUIPointer,
        get,
        trackChatForSave: vi.fn(),
        requestImmediateSave: vi.fn(async () => {}),
        CurrentTriggerIdStore: { set: vi.fn() },
        mergeTriggerChat,
        getChatVar: () => 'null',
        debugTiming: { click() {}, stage() {}, afterPaint() {} },
        createRisuTriggerActivation: () => ({}),
        navigator: { userAgent: '' },
        FormData: class {
            entries: [string, string][]
            constructor(form: { fields?: [string, string][] }) {
                this.entries = form.fields ?? []
            }
            [Symbol.iterator]() {
                return this.entries[Symbol.iterator]()
            }
        },
    })
    const makeSubmitEvent = (formName: string, fields: [string, string][]) => ({
        preventDefault: vi.fn(),
        submitter: null,
        target: {
            method: 'post',
            fields,
            getAttribute: (name: string) => name === 'risu-form' ? formName : null,
        },
    }) as unknown as SubmitEvent
    return { a, ReloadChatPointer, ReloadGUIPointer, runLuaInteractionTrigger, handlers, makeSubmitEvent }
}

it('redraws message after risu-form submit even when a prior risu-btn click already incremented ReloadChatPointer', async () => {
    const t = setupFormScenario()
    const openBtn = { getAttribute: (name: string) => name === 'risu-btn' ? 'RB~open~0~1' : null }
    await t.handlers.activateButtonTrigger(openBtn)
    expect(get(t.ReloadChatPointer)[0]).toBe(1)

    await t.handlers.handleFormTriggerWithin(t.makeSubmitEvent('rollboard~0', [['rbAct', 'roll']]))
    expect(t.a.scriptstate.$rolled).toBe('roll')
    expect(get(t.ReloadChatPointer)[0]).toBe(2)

    await t.handlers.handleFormTriggerWithin(t.makeSubmitEvent('rollboard~0', [['rbAct', 'apply']]))
    expect(t.a.scriptstate.$rolled).toBe('apply')
    expect(get(t.ReloadChatPointer)[0]).toBe(3)
})

it('skips duplicate ReloadChatPointer bump when a risu-form script already called reloadChat', async () => {
    const t = setupFormScenario()
    t.ReloadChatPointer.set({ 0: 1 })
    t.runLuaInteractionTrigger.mockImplementationOnce(async (_type, _char, _form, chat) => {
        t.ReloadChatPointer.update((v) => {
            v[0] = (v[0] ?? 0) + 1
            return v
        })
        return { chat }
    })

    await t.handlers.handleFormTriggerWithin(t.makeSubmitEvent('rollboard~0', [['rbAct', 'roll']]))
    expect(get(t.ReloadChatPointer)[0]).toBe(2)
})

it('skips redundant ReloadChatPointer bump when a risu-form script already triggered reloadDisplay', async () => {
    const t = setupFormScenario()
    t.ReloadChatPointer.set({ 0: 1 })
    t.runLuaInteractionTrigger.mockImplementationOnce(async (_type, _char, _form, chat) => {
        t.ReloadGUIPointer.set(get(t.ReloadGUIPointer) + 1)
        return { chat }
    })

    await t.handlers.handleFormTriggerWithin(t.makeSubmitEvent('memory~Past', []))
    expect(get(t.ReloadChatPointer)[0]).toBe(1)
})
