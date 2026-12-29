// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { get } from 'svelte/store'

const mocks = vi.hoisted(() => ({
    changeChatTo: vi.fn(),
    requestImmediateSave: vi.fn(),
    alertConfirm: vi.fn(async () => true),
    alertInput: vi.fn(async () => 'New Folder'),
    alertSelect: vi.fn(async () => '0'),
    notifySuccess: vi.fn(),
    deleteCharacterChats: vi.fn(async () => []),
    exportChat: vi.fn(),
    exportAllChats: vi.fn(),
    importChat: vi.fn(),
    chatMergeDialogMount: vi.fn(),
}))

vi.mock('src/ts/stores.svelte', async () => {
    const { writable } = await import('svelte/store')
    const DBState = $state({ db: {} as any })
    const selIdState = $state({ selId: 0 })
    return {
        DBState,
        selIdState,
        ReloadGUIPointer: writable(0),
        SizeStore: writable({ w: 1280, h: 900 }),
        selectedCharID: writable(0),
        chatDeselected: writable(false),
        openModuleListStore: writable(false),
        isTouchDevice: writable(false),
        disableHighlight: writable(true),
        popUpEditorStore: { open: false, value: '', mode: 'default', language: 'markdown' },
    }
})
vi.mock('src/ts/storage/database.svelte', () => ({
    newChatModelDefaults: () => ({}),
    getDatabase: () => ({ modules: [], enabledModules: [], personas: [], characters: [] }),
    getCurrentCharacter: () => null,
    getCurrentChat: () => null,
}))
vi.mock('src/ts/storage/chatStorage', () => ({
    ensureChatHydrated: vi.fn(),
}))
vi.mock('src/ts/util', () => ({
    checkPersonaBinded: () => null,
    findCharacterbyId: vi.fn(),
    sleep: async () => {},
    sortableOptions: {},
}))
vi.mock('src/ts/bardPainter/chatScope', () => ({
    rebindPainterChatScope: vi.fn(),
}))
vi.mock('src/ts/risubard/memoryWikiFork', () => ({
    completeMemoryWikiFork: vi.fn(),
    forkMemoryWiki: vi.fn(),
}))
vi.mock('src/lang', () => ({
    language: new Proxy({
        removeConfirm: 'Remove ',
        newChat: 'New Chat',
        edit: 'Edit',
        copy: 'Copy',
        cancel: 'Cancel',
        Chat: 'Chat',
        editInput: 'Edit Input',
        editOutput: 'Edit Output',
        editProcess: 'Edit Process',
        editDisplay: 'Edit Display',
        editTranslationDisplay: 'Edit Translation',
        disabled: 'Disabled',
        name: 'Name',
    }, {
        get: (target, prop) => (prop in target ? (target as any)[prop] : String(prop)),
    }),
}))
vi.mock('sortablejs/modular/sortable.core.esm.js', () => ({
    default: class {
        static create() { return { destroy() {} } }
        destroy() {}
    },
}))
vi.mock('src/ts/globalApi.svelte', () => ({
    changeChatTo: mocks.changeChatTo,
    createChatCopyName: (name: string) => `${name} (Copy)`,
    requestImmediateSave: mocks.requestImmediateSave,
    trackChatForSave: vi.fn(),
    forageStorage: { createAuth: vi.fn() },
}))
vi.mock('src/ts/alert', () => ({
    alertConfirm: mocks.alertConfirm,
    alertError: vi.fn(),
    alertInput: mocks.alertInput,
    alertSelect: mocks.alertSelect,
    alertStore: { set: vi.fn() },
    notifySuccess: mocks.notifySuccess,
}))
vi.mock('src/ts/characters', () => ({
    exportAllChats: mocks.exportAllChats,
    exportChat: mocks.exportChat,
    getCharImage: vi.fn(async () => ''),
    importChat: mocks.importChat,
}))
vi.mock('src/ts/process/generationState', async () => {
    const { writable } = await import('svelte/store')
    return {
        doingChat: writable(false),
        isAnyGenerating: writable(false),
    }
})
vi.mock('src/ts/risubard/wikiGenerationState', async () => {
    const { writable } = await import('svelte/store')
    return {
        isWikiGenerating: writable(false),
    }
})
vi.mock('src/ts/gui/sidebarSectionState.svelte', () => ({
    isSidebarSectionOpen: () => true,
    setSidebarSectionOpen: vi.fn(),
}))
vi.mock('src/ts/gui/appSkinRuntime', () => ({
    characterAppSkinId: () => null,
    findAppSkin: () => null,
}))
vi.mock('src/ts/risubard/chatListActions', () => ({
    deleteCharacterChats: mocks.deleteCharacterChats,
    exportCharacterChats: vi.fn(),
    loadCharacterChatForMerge: vi.fn(),
    mergeAndSaveCharacterChats: vi.fn(),
    syncRenamedChatSaveSlots: vi.fn(),
}))
vi.mock('src/ts/risubard/chatPreview', () => ({
    loadChatPreview: vi.fn(async () => null),
}))
vi.mock('src/ts/personaScopes', () => ({
    getEffectivePersona: () => null,
    resolveNewChatPersonaName: () => '타쿠미',
    resolvePersonaById: () => null,
}))
vi.mock('./Toggles.svelte', () => ({ default: () => {} }))
vi.mock('./PersonaBind.svelte', () => ({ default: () => {} }))
vi.mock('./PromptBind.svelte', () => ({ default: () => {} }))
vi.mock('./ModelBind.svelte', () => ({ default: () => {} }))
vi.mock('./SidebarResizeHandle.svelte', () => ({ default: () => {} }))
vi.mock('./ChatManagerDialog.svelte', () => ({ default: () => {} }))
vi.mock('./ChatMergeDialog.svelte', () => ({
    default: (_anchor: unknown, props: Record<string, unknown>) => {
        mocks.chatMergeDialogMount(props)
    },
}))

import SideChatList from './SideChatList.svelte'
import RegexData from './Scripts/RegexData.svelte'
import { chatDeselected, DBState, ReloadGUIPointer, selectedCharID } from 'src/ts/stores.svelte'

let mounted: ReturnType<typeof mount> | undefined

beforeEach(() => {
    vi.clearAllMocks()
    ReloadGUIPointer.set(0)
    selectedCharID.set(0)
    chatDeselected.set(false)
    DBState.db = {
        chatListHeight: 320,
        sidebarChatListViewMode: 'list',
        roundIcons: false,
        characters: [{
            type: 'character',
            chaId: 'char-1',
            name: 'Bot',
            chatPage: 0,
            chatFolders: [{ id: 'folder-1', name: 'Main Folder', folded: false }],
            chats: [
                { id: 'chat-1', name: 'Active Chat', folderId: 'folder-1', message: [] },
                { id: 'chat-2', name: 'Other Chat', folderId: null, message: [] },
            ],
        }],
    } as any
})

afterEach(async () => {
    if (mounted) await unmount(mounted)
    mounted = undefined
    document.body.replaceChildren()
})

describe('SideChatList avoids unnecessary chat/Lua UI redraws', () => {
    test('toggling, creating, and deleting chat folders never bumps ReloadGUIPointer', async () => {
        const chara = DBState.db.characters[0]
        mounted = mount(SideChatList, { target: document.body, props: { chara } })
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 10))

        const folderToggle = document.querySelector<HTMLButtonElement>('button[aria-label="Main Folder 폴더, 챗 1개"]')!
        expect(folderToggle).not.toBeNull()
        folderToggle.click()
        await tick()
        expect(chara.chatFolders[0].folded).toBe(true)
        expect(get(ReloadGUIPointer)).toBe(0)

        folderToggle.click()
        await tick()
        expect(chara.chatFolders[0].folded).toBe(false)
        expect(get(ReloadGUIPointer)).toBe(0)

        document.querySelector<HTMLButtonElement>('[data-chat-new-folder]')!.click()
        await tick()
        expect(chara.chatFolders).toHaveLength(2)
        expect(get(ReloadGUIPointer)).toBe(0)

        document.querySelector<HTMLButtonElement>('button[aria-label="Main Folder 폴더 삭제"]')!.click()
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 10))
        expect(chara.chatFolders).toHaveLength(1)
        expect(get(ReloadGUIPointer)).toBe(0)
    })

    test('clicking the active hydrated chat does not call changeChatTo, while clicking another chat does', async () => {
        const chara = DBState.db.characters[0]
        mounted = mount(SideChatList, { target: document.body, props: { chara } })
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 10))

        const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-chat-list-row] > button'))
        const activeButton = rows.find(button => button.textContent?.includes('Active Chat'))!
        const otherButton = rows.find(button => button.textContent?.includes('Other Chat'))!

        activeButton.click()
        await tick()
        expect(mocks.changeChatTo).not.toHaveBeenCalled()

        otherButton.click()
        await tick()
        expect(mocks.changeChatTo).toHaveBeenCalledOnce()
        expect(mocks.changeChatTo).toHaveBeenCalledWith(1)
    })

    test('creating a new chat delegates reload once to changeChatTo without an extra ReloadGUIPointer bump', async () => {
        const chara = DBState.db.characters[0]
        mounted = mount(SideChatList, { target: document.body, props: { chara } })
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 10))

        document.querySelector<HTMLButtonElement>('[data-sidebar-new-chat]')!.click()
        await tick()
        expect(chara.chats[0].name).toBe('타쿠미 1')
        expect(mocks.changeChatTo).toHaveBeenCalledOnce()
        expect(mocks.changeChatTo).toHaveBeenCalledWith(0)
        expect(get(ReloadGUIPointer)).toBe(0)

        document.querySelector<HTMLButtonElement>('[data-sidebar-new-chat]')!.click()
        await tick()
        expect(chara.chats[0].name).toBe('타쿠미 2')

        DBState.db.newChatNameMode = 'new-chat'
        document.querySelector<HTMLButtonElement>('[data-sidebar-new-chat]')!.click()
        await tick()
        expect(chara.chats[0].name).toBe('New Chat 1')

        DBState.db.newChatNameMode = 'custom'
        DBState.db.newChatNameCustom = '스토리'
        document.querySelector<HTMLButtonElement>('[data-sidebar-new-chat]')!.click()
        await tick()
        expect(chara.chats[0].name).toBe('스토리 1')

        document.querySelector<HTMLButtonElement>('[data-sidebar-new-chat]')!.click()
        await tick()
        expect(chara.chats[0].name).toBe('스토리 2')
    })

    test('opens the header share flyout menu and triggers current export, all export, import, and merge actions', async () => {
        const chara = DBState.db.characters[0]
        mounted = mount(SideChatList, { target: document.body, props: { chara } })
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 10))

        async function openShareMenu() {
            const trigger = document.querySelector<HTMLButtonElement>('[data-chat-share-menu]')!
            expect(trigger).not.toBeNull()
            trigger.click()
            await vi.waitFor(() => expect(document.querySelector('[data-chat-share-export-current]')).not.toBeNull())
        }

        async function selectMenuItem(selector: string) {
            const item = document.querySelector<HTMLElement>(selector)!
            expect(item).not.toBeNull()
            item.focus()
            item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
            await tick()
        }

        await openShareMenu()
        await selectMenuItem('[data-chat-share-export-current]')
        expect(mocks.exportChat).toHaveBeenCalledWith(0)

        await openShareMenu()
        await selectMenuItem('[data-chat-share-export-all]')
        expect(mocks.exportAllChats).toHaveBeenCalledOnce()

        await openShareMenu()
        await selectMenuItem('[data-chat-share-import]')
        expect(mocks.importChat).toHaveBeenCalledOnce()

        await openShareMenu()
        await selectMenuItem('[data-chat-share-merge]')
        expect(mocks.chatMergeDialogMount).toHaveBeenCalledOnce()
    })

    test('disables current export when deselected and merge when fewer than two chats remain', async () => {
        const chara = DBState.db.characters[0]
        chara.chats = [chara.chats[0]]
        chatDeselected.set(true)
        mounted = mount(SideChatList, { target: document.body, props: { chara } })
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 10))

        const trigger = document.querySelector<HTMLButtonElement>('[data-chat-share-menu]')!
        trigger.click()
        await vi.waitFor(() => expect(document.querySelector('[data-chat-share-export-current]')).not.toBeNull())

        const exportCurrent = document.querySelector<HTMLElement>('[data-chat-share-export-current]')!
        const mergeItem = document.querySelector<HTMLElement>('[data-chat-share-merge]')!
        expect(exportCurrent.getAttribute('aria-disabled')).toBe('true')
        expect(mergeItem.getAttribute('aria-disabled')).toBe('true')
    })
})

describe('RegexData only reloads GUI for display-affecting regex edits', () => {
    test('skips ReloadGUIPointer on comment edits and non-display regex type/out edits', async () => {
        const script = $state({
            comment: 'Prompt script',
            in: 'foo',
            out: 'bar',
            type: 'editinput',
            ableFlag: false,
            flag: 'g',
        })
        mounted = mount(RegexData, { target: document.body, props: { value: script as any, idx: 0 } })
        await tick()

        // Expand row
        document.querySelector<HTMLButtonElement>('button.endflex')!.click()
        await tick()

        const inputs = document.querySelectorAll<HTMLInputElement>('input')
        const commentInput = inputs[0]
        commentInput.value = 'Renamed script'
        commentInput.dispatchEvent(new Event('input', { bubbles: true }))
        commentInput.dispatchEvent(new Event('change', { bubbles: true }))
        await tick()
        expect(get(ReloadGUIPointer)).toBe(0)

        async function pickType(label: string) {
            const trigger = document.querySelector<HTMLElement>('[role="combobox"]')!
            trigger.click()
            await tick()
            const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
                .find(el => el.textContent?.trim() === label)!
            option.click()
            await tick()
        }

        await pickType('Edit Output')
        expect(script.type).toBe('editoutput')
        expect(get(ReloadGUIPointer)).toBe(0)

        const outArea = document.querySelector<HTMLTextAreaElement>('textarea')!
        outArea.value = 'baz'
        outArea.dispatchEvent(new Event('input', { bubbles: true }))
        outArea.dispatchEvent(new Event('change', { bubbles: true }))
        await tick()
        expect(get(ReloadGUIPointer)).toBe(0)

        // Switching to editdisplay triggers a GUI reload
        await pickType('Edit Display')
        expect(script.type).toBe('editdisplay')
        expect(get(ReloadGUIPointer)).toBe(1)

        // Editing OUT while editdisplay triggers a GUI reload
        outArea.value = '<b>baz</b>'
        outArea.dispatchEvent(new Event('input', { bubbles: true }))
        outArea.dispatchEvent(new Event('change', { bubbles: true }))
        await tick()
        expect(get(ReloadGUIPointer)).toBe(2)

        // Switching away from editdisplay triggers a GUI reload so old display formatting clears
        await pickType('Disabled')
        expect(script.type).toBe('disabled')
        expect(get(ReloadGUIPointer)).toBe(3)
    })
})
