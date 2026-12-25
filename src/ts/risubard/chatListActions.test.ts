import { beforeEach, describe, expect, test, vi } from 'vitest'
import { get, writable } from 'svelte/store'

const mocks = vi.hoisted(() => ({
    alertConfirm: vi.fn(),
    notifyError: vi.fn(),
    notifySuccess: vi.fn(),
    changeChatTo: vi.fn(),
    requestImmediateSave: vi.fn(),
    ensureChatHydrated: vi.fn(),
    preservePainterChatGallery: vi.fn(),
    isPainterChatBusy: vi.fn(() => false),
}))

vi.mock('../stores.svelte', () => ({
    DBState: { db: { characters: [] as any[] } },
    selectedCharID: writable(0),
    chatDeselected: writable(false),
    ReloadGUIPointer: writable(0),
}))
vi.mock('../alert', () => ({
    alertClear: vi.fn(),
    alertConfirm: mocks.alertConfirm,
    alertError: vi.fn(),
    alertWait: vi.fn(),
    notifyError: mocks.notifyError,
    notifySuccess: mocks.notifySuccess,
}))
vi.mock('../globalApi.svelte', () => ({
    changeChatTo: mocks.changeChatTo,
    downloadFile: vi.fn(),
    forageStorage: { createAuth: vi.fn() },
    requestImmediateSave: mocks.requestImmediateSave,
    trackChatForSave: vi.fn(),
}))
vi.mock('../storage/chatStorage', () => ({
    ensureChatHydrated: mocks.ensureChatHydrated,
}))
vi.mock('../bardPainter/gallery', () => ({
    preservePainterChatGallery: mocks.preservePainterChatGallery,
}))
vi.mock('../bardPainter/runtime.svelte', () => ({
    isPainterChatBusy: mocks.isPainterChatBusy,
}))
vi.mock('../../lang', () => ({
    language: {
        removeConfirm: 'Remove ',
        errors: { onlyOneChat: 'Only one chat left' },
        successExport: 'Exported',
    },
}))

import { deleteCharacterChats } from './chatListActions'
import { chatDeselected, DBState, ReloadGUIPointer, selectedCharID } from '../stores.svelte'

function makeCharacter(chaId: string, chatPage: number) {
    return {
        chaId,
        name: chaId,
        chatPage,
        chats: [
            { id: 'chat-a', name: 'Chat A', message: [] },
            { id: 'chat-b', name: 'Chat B', message: [] },
            { id: 'chat-c', name: 'Chat C', message: [] },
        ],
    } as any
}

beforeEach(() => {
    vi.clearAllMocks()
    mocks.alertConfirm.mockResolvedValue(true)
    mocks.ensureChatHydrated.mockImplementation(async (chats: any[], index: number) => chats[index])
    mocks.preservePainterChatGallery.mockResolvedValue(undefined)
    selectedCharID.set(0)
    chatDeselected.set(false)
    ReloadGUIPointer.set(0)
})

describe('deleteCharacterChats', () => {
    test('keeps the active chat mounted without reloading GUI when deleting an inactive chat', async () => {
        const char = makeCharacter('char-1', 1)
        DBState.db.characters = [char]

        const removed = await deleteCharacterChats(char, ['chat-a'])

        expect(removed).toEqual(['chat-a'])
        expect(char.chats.map((chat: any) => chat.id)).toEqual(['chat-b', 'chat-c'])
        expect(char.chatPage).toBe(0)
        expect(mocks.changeChatTo).not.toHaveBeenCalled()
        expect(get(ReloadGUIPointer)).toBe(0)
        expect(mocks.requestImmediateSave).toHaveBeenCalledOnce()
    })

    test('switches once via changeChatTo without an extra ReloadGUIPointer bump when deleting the active chat', async () => {
        const char = makeCharacter('char-1', 1)
        DBState.db.characters = [char]

        const removed = await deleteCharacterChats(char, ['chat-b'])

        expect(removed).toEqual(['chat-b'])
        expect(char.chats.map((chat: any) => chat.id)).toEqual(['chat-a', 'chat-c'])
        expect(mocks.changeChatTo).toHaveBeenCalledOnce()
        expect(mocks.changeChatTo).toHaveBeenCalledWith(0)
        expect(get(ReloadGUIPointer)).toBe(0)
    })

    test('does not touch changeChatTo or ReloadGUIPointer when deleting chats on a non-selected character', async () => {
        const selected = makeCharacter('char-selected', 0)
        const other = makeCharacter('char-other', 1)
        DBState.db.characters = [selected, other]

        const removed = await deleteCharacterChats(other, ['chat-b'])

        expect(removed).toEqual(['chat-b'])
        expect(other.chatPage).toBe(0)
        expect(mocks.changeChatTo).not.toHaveBeenCalled()
        expect(get(ReloadGUIPointer)).toBe(0)
    })
})
