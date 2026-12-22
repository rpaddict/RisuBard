// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { writable } from 'svelte/store'
import { SvelteMap } from 'svelte/reactivity'
import Chats from './Chats.svelte'
import { DBState, ReloadChatPointer, selIdState } from 'src/ts/stores.svelte'

vi.mock('@lucide/svelte', () => {
    const Dummy = () => {}
    return {
        ArrowLeft: Dummy, ArrowLeftRightIcon: Dummy, ArrowRight: Dummy, BotIcon: Dummy, BookOpenCheck: Dummy,
        CopyIcon: Dummy, PowerOff: Dummy, GitBranch: Dummy, HamburgerIcon: Dummy, LanguagesIcon: Dummy,
        MenuIcon: Dummy, PencilIcon: Dummy, RefreshCcwIcon: Dummy, SearchIcon: Dummy, SplitIcon: Dummy,
        TrashIcon: Dummy, UserIcon: Dummy, Volume2Icon: Dummy, Scissors: Dummy, EyeOff: Dummy,
    }
})
vi.mock('@lucide/svelte/icons/clipboard-copy', () => ({ default: () => {} }))
vi.mock('src/ts/stores.svelte', () => ({
    DBState: { db: {} },
    selIdState: { selId: 0 },
    selectedCharID: writable(0),
    ReloadChatPointer: writable({}),
    ReloadGUIPointer: writable(0),
    CurrentTriggerIdStore: writable(null),
    popupStore: writable([]),
    HideIconStore: writable(false),
    createSimpleCharacter: vi.fn((character) => character),
}))
vi.mock('src/ts/globalApi.svelte', () => ({
    aiLawApplies: vi.fn(() => false),
    changeChatTo: vi.fn(),
    foldChatToMessage: vi.fn(),
    getFileSrc: vi.fn(),
    createChatCopyName: vi.fn(),
    forageStorage: { createAuth: vi.fn() },
    requestImmediateSave: vi.fn(),
    trackChatForSave: vi.fn(),
}))
vi.mock('src/ts/risubard/memoryWiki', () => ({ retractWikiEventsBySourceMessages: vi.fn() }))
vi.mock('src/ts/risubard/memoryEvents', () => ({
    RISUBARD_MEMORY_UPDATED_EVENT: 'risubard:memory-updated',
    announceRisuBardMemoryUpdated: vi.fn(),
}))
vi.mock('src/ts/risubard/memoryWikiFork', () => ({ completeMemoryWikiFork: vi.fn(), forkMemoryWiki: vi.fn() }))
vi.mock('src/ts/gui/colorscheme', () => ({ ColorSchemeTypeStore: writable('dark') }))
vi.mock('src/ts/model/modellist', () => ({ getModelInfo: vi.fn(() => ({ shortName: 'test' })) }))
vi.mock('src/ts/process/scriptings', () => ({ runLuaButtonTrigger: vi.fn(), runLuaInteractionTrigger: vi.fn() }))
vi.mock('src/ts/process/scripts', () => ({ risuChatParser: vi.fn((value: string) => value) }))
vi.mock('src/ts/process/triggers', () => ({ runTrigger: vi.fn() }))
vi.mock('src/ts/process/tts', () => ({ sayTTS: vi.fn() }))
vi.mock('src/ts/util', () => ({ capitalize: (v: string) => v, getUserIcon: vi.fn(), getUserName: vi.fn(), sleep: vi.fn() }))
vi.mock('src/ts/characters', () => ({ getCharImage: vi.fn(async () => '') }))
vi.mock('src/lang', () => ({ language: new Proxy({}, { get: (_, key) => String(key) }) }))
vi.mock('src/ts/alert', () => ({
    alertClear: vi.fn(), alertConfirm: vi.fn(), alertConfirmMulti: vi.fn(), alertInput: vi.fn(),
    alertRequestData: vi.fn(), alertWait: vi.fn(), notifyError: vi.fn(), notifyInfo: vi.fn(), notifySuccess: vi.fn(),
}))
vi.mock('src/ts/parser/parser.svelte', () => ({
    ParseMarkdown: vi.fn(async (value: string) => `${value ? `<p>${value}</p>` : ''}<div class="fab-shell">FAB</div>`),
    addMetadataToElement: vi.fn((value: string) => value),
    getDistance: vi.fn(),
    postTranslationParse: vi.fn((value: string) => value),
    resolveInlayPlaceholders: vi.fn((value: string) => value),
    trimMarkdown: vi.fn((value: string) => value),
}))
vi.mock('src/ts/translator/translator', () => ({ getLLMCache: vi.fn(), setLLMCache: vi.fn() }))
vi.mock('src/ts/storage/database.svelte', () => ({
    getCurrentCharacter: vi.fn(() => DBState.db.characters[0]),
    getCurrentChat: vi.fn(() => DBState.db.characters[0].chats[0]),
    setCurrentChat: vi.fn(),
    normalizeChat: vi.fn((c) => c),
}))

let mounted: ReturnType<typeof mount> | undefined

async function settle() {
    await tick()
    await Promise.resolve()
    await tick()
    await new Promise(resolve => setTimeout(resolve, 10))
}

function createReactiveMessage(role: 'user' | 'char', chatId: string, initialData: string) {
    const fields = new SvelteMap<string, any>([['data', initialData]])
    return {
        role,
        chatId,
        get data() { return fields.get('data') },
        set data(value: string) { fields.set('data', value) },
    }
}

beforeEach(() => {
    ReloadChatPointer.set({})
    selIdState.selId = 0
    DBState.db = {
        theme: '',
        zoomsize: 100,
        lineHeight: 1.25,
        iconsize: 100,
        roundIcons: false,
        nodeOnlyStandardChatWidth: 'normal',
        translator: '',
        clickToEdit: false,
        enableBlockPartialEdit: false,
        enableDragPartialEdit: false,
        risuBardHideOocTurns: false,
        characters: [{
            chaId: 'character-1',
            name: 'Bot',
            chatPage: 0,
            chats: [],
            ttsMode: 'none',
        }],
    } as unknown as typeof DBState.db
})

afterEach(async () => {
    if (mounted) await unmount(mounted)
    mounted = undefined
    document.body.replaceChildren()
})

describe('Chats streaming display sync on newly appended messages', () => {
    test.each([
        ['balanced', true],
        ['balanced', false],
        ['strong', true],
        ['strong', false],
        ['off', true],
        ['off', false],
    ] as const)('streams chunks immediately after pushing an empty reply (mode=%s, preserve=%s)', async (mode, preserve) => {
        DBState.db.streamingDisplayOptimizationMode = mode
        DBState.db.preserveChatScrollPosition = preserve
        const character = DBState.db.characters[0]
        const chatState = new SvelteMap<string, any>([
            ['messages', [createReactiveMessage('user', 'u-1', 'Hello')]],
            ['isStreaming', false],
            ['activeMode', undefined],
        ])
        const chat = {
            id: 'room-1',
            get isStreaming() { return chatState.get('isStreaming') },
            get activeStreamingDisplayOptimizationMode() { return chatState.get('activeMode') },
            get message() { return chatState.get('messages') },
        }
        character.chats = [chat] as any

        mounted = mount(Chats, {
            target: document.body,
            props: {
                get messages() { return chat.message },
                currentCharacter: character,
                onReroll: vi.fn(),
                unReroll: vi.fn(),
                currentUsername: 'User',
                userIcon: '',
                pageStart: 0,
                get pageEnd() { return chat.message.length },
            },
        })
        await settle()

        // Turn 1: push an empty assistant reply while an existing message receives updateTotalLength
        const reply1 = createReactiveMessage('char', 'a-1', '')
        chatState.set('messages', [...chat.message, reply1])
        chatState.set('isStreaming', true)
        chatState.set('activeMode', mode)
        await settle()

        reply1.data = 'First chunk'
        await settle()
        expect(document.querySelector('[data-chat-index="1"]')?.textContent).toContain('First chunk')

        reply1.data = 'First chunk and second chunk'
        await settle()
        expect(document.querySelector('[data-chat-index="1"]')?.textContent).toContain('second chunk')

        // Finish turn 1 and start turn 2
        chatState.set('isStreaming', false)
        chatState.set('activeMode', undefined)
        await settle()

        const user2 = createReactiveMessage('user', 'u-2', 'Next turn')
        chatState.set('messages', [...chat.message, user2])
        await settle()

        const reply2 = createReactiveMessage('char', 'a-2', '')
        chatState.set('messages', [...chat.message, reply2])
        chatState.set('isStreaming', true)
        chatState.set('activeMode', mode)
        await settle()

        reply2.data = 'Turn two streaming'
        await settle()
        expect(document.querySelector('[data-chat-index="3"]')?.textContent).toContain('Turn two streaming')
    })

    test('applies chunks that arrive while a newly added message is still awaiting its mount microtask', async () => {
        DBState.db.streamingDisplayOptimizationMode = 'balanced'
        DBState.db.preserveChatScrollPosition = true
        const character = DBState.db.characters[0]
        const chatState = new SvelteMap<string, any>([
            ['messages', [createReactiveMessage('user', 'u-1', 'Hello')]],
            ['isStreaming', false],
            ['activeMode', undefined],
        ])
        const chat = {
            id: 'room-1',
            get isStreaming() { return chatState.get('isStreaming') },
            get activeStreamingDisplayOptimizationMode() { return chatState.get('activeMode') },
            get message() { return chatState.get('messages') },
        }
        character.chats = [chat] as any

        mounted = mount(Chats, {
            target: document.body,
            props: {
                get messages() { return chat.message },
                currentCharacter: character,
                onReroll: vi.fn(),
                unReroll: vi.fn(),
                currentUsername: 'User',
                userIcon: '',
                pageStart: 0,
                get pageEnd() { return chat.message.length },
            },
        })
        await settle()

        const reply = createReactiveMessage('char', 'a-1', '')
        chatState.set('messages', [...chat.message, reply])
        chatState.set('isStreaming', true)
        chatState.set('activeMode', 'balanced')
        // Trigger an update before the queued mount microtask resolves
        reply.data = 'Early chunk'
        ReloadChatPointer.set({})
        await settle()

        expect(document.querySelector('[data-chat-index="1"]')?.textContent).toContain('Early chunk')

        reply.data = 'Early chunk + follow-up'
        await settle()
        expect(document.querySelector('[data-chat-index="1"]')?.textContent).toContain('follow-up')
    })
})
