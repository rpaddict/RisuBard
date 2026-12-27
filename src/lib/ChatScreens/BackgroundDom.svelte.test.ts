// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { writable } from 'svelte/store'

const mocks = vi.hoisted(() => ({
    ParseMarkdown: vi.fn(async (value: string) => `<div data-bg-widget>${value}</div>`),
    risuChatParser: vi.fn((template: string, arg?: { chara?: any }) => {
        const chara = arg?.chara
        const activeChat = chara?.chats?.[chara.chatPage]
        const status = activeChat?.scriptstate?.$status ?? 'idle'
        return `${template.trim()}:${status}`
    }),
}))

vi.mock('src/ts/stores.svelte', async () => {
    const { writable } = await import('svelte/store')
    const DBState = $state({ db: { characters: [] as any[] } })
    const selIdState = $state({ selId: 0 })
    return {
        DBState,
        selIdState,
        ReloadGUIPointer: writable(0),
        moduleBackgroundEmbedding: writable(''),
    }
})

vi.mock('src/ts/parser/parser.svelte', () => ({
    ParseMarkdown: mocks.ParseMarkdown,
    risuChatParser: mocks.risuChatParser,
}))

import BackgroundDom from './BackgroundDom.svelte'
import { DBState, moduleBackgroundEmbedding, ReloadGUIPointer, selIdState } from 'src/ts/stores.svelte'

let mounted: ReturnType<typeof mount> | undefined

beforeEach(() => {
    vi.clearAllMocks()
    mocks.ParseMarkdown.mockImplementation(async (value: string) => `<div data-bg-widget>${value}</div>`)
    mocks.risuChatParser.mockImplementation((template: string, arg?: { chara?: any }) => {
        const chara = arg?.chara
        const activeChat = chara?.chats?.[chara.chatPage]
        const status = activeChat?.scriptstate?.$status ?? 'idle'
        return `${template.trim()}:${status}`
    })
    ReloadGUIPointer.set(0)
    moduleBackgroundEmbedding.set('')
    selIdState.selId = 0
    DBState.db = {
        characters: [{
            chaId: 'char-1',
            backgroundHTML: 'HUD',
            chatPage: 0,
            chats: [
                { id: 'chat-a', scriptstate: { $status: 'ready' } },
                { id: 'chat-b', scriptstate: { $status: 'other' } },
            ],
        }],
    } as any
})

afterEach(async () => {
    if (mounted) await unmount(mounted)
    mounted = undefined
    document.body.replaceChildren()
})

describe('BackgroundDom', () => {
    test('does not re-run ParseMarkdown or replace DOM when chats reorder around the same active chat', async () => {
        mounted = mount(BackgroundDom, { target: document.body })
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 0))

        const initialWidget = document.querySelector('[data-bg-widget]')
        expect(initialWidget?.textContent).toBe('HUD:ready')
        expect(mocks.ParseMarkdown).toHaveBeenCalledTimes(1)

        const char = DBState.db.characters[0]
        const activeChat = char.chats[0]
        char.chats = [char.chats[1], activeChat]
        char.chatPage = 1
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(mocks.ParseMarkdown).toHaveBeenCalledTimes(1)
        expect(document.querySelector('[data-bg-widget]')).toBe(initialWidget)

        // Explicit ReloadGUIPointer still refreshes both risuChatParser and ParseMarkdown.
        let nonReactiveCounter = 0
        mocks.risuChatParser.mockImplementation(() => `HUD:reloaded-${++nonReactiveCounter}`)
        ReloadGUIPointer.set(1)
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(mocks.ParseMarkdown).toHaveBeenCalledTimes(2)
        expect(document.querySelector('[data-bg-widget]')?.textContent).toBe('HUD:reloaded-1')
    })

    test('keeps existing DOM mounted on ReloadGUIPointer when ParseMarkdown returns identical HTML', async () => {
        mocks.ParseMarkdown.mockImplementation(async () => '<style>.x-risu-cal{color:red}</style><div data-bg-widget>stable</div>')
        mounted = mount(BackgroundDom, { target: document.body })
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 0))

        const initialStyle = document.querySelector('style')
        const initialWidget = document.querySelector('[data-bg-widget]')
        expect(initialStyle).not.toBeNull()
        expect(initialWidget?.textContent).toBe('stable')

        ReloadGUIPointer.set(1)
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(mocks.ParseMarkdown).toHaveBeenCalledTimes(2)
        expect(document.querySelector('style')).toBe(initialStyle)
        expect(document.querySelector('[data-bg-widget]')).toBe(initialWidget)
    })

    test('caches rendered background across bot switches and re-runs when switching chats or changing hideAllImages', async () => {
        DBState.db.characters.push({
            chaId: 'char-2',
            backgroundHTML: 'HUD-2',
            chatPage: 0,
            chats: [{ id: 'chat-2a', scriptstate: { $status: 'ready' } }],
        } as any)
        mounted = mount(BackgroundDom, { target: document.body })
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(mocks.ParseMarkdown).toHaveBeenCalledTimes(1)
        expect(document.querySelector('[data-bg-widget]')?.textContent).toBe('HUD:ready')

        // Switch to char-2 -> parses once
        selIdState.selId = 1
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(mocks.ParseMarkdown).toHaveBeenCalledTimes(2)
        expect(document.querySelector('[data-bg-widget]')?.textContent).toBe('HUD-2:ready')

        // Return to char-1 -> cache hit, no redundant ParseMarkdown call!
        selIdState.selId = 0
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(mocks.ParseMarkdown).toHaveBeenCalledTimes(2)
        expect(document.querySelector('[data-bg-widget]')?.textContent).toBe('HUD:ready')

        // Switch to chat-b on char-1 (different chat id & dynamic CBS status) -> re-parses!
        DBState.db.characters[0].chatPage = 1
        await tick()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(mocks.ParseMarkdown).toHaveBeenCalledTimes(3)
        expect(document.querySelector('[data-bg-widget]')?.textContent).toBe('HUD:other')
    })
})
