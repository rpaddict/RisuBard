import { afterEach, describe, expect, test, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { writable } from 'svelte/store'
import Toggles from './Toggles.svelte'
import { alertConfirmMulti } from 'src/ts/alert'
import { ensureChatOwnsToggleValues, pinToggleValuesToChat, unpinToggleValuesFromChat } from 'src/ts/storage/database.svelte'

import { parseToggleSyntax } from 'src/ts/util'

const { chat, db } = vi.hoisted(() => {
    const chat = {
        useLocallySetGlobalVariables: true,
        GLGlobalVariables: { toggle_one: 'changed' },
        togglePresetBaseline: { name: 'Story', values: { toggle_one: 'original' } },
    }
    const db: any = {
        characters: [{ chatPage: 0, chats: [chat] }],
        globalChatVariables: {},
        botPresetsId: 0,
        botPresets: [{ id: 'p-1415', name: '바드 프롬프트 젬4 1.4.15' }],
        togglePresets: [],
    }
    return { chat, db }
})

vi.mock('src/ts/stores.svelte', () => ({
    DBState: { db },
    selectedCharID: writable(0),
    selIdState: { selId: -1 },
}))
vi.mock('src/ts/storage/database.svelte', () => ({
    getCurrentChat: () => chat,
    getActivePromptOverlayTemplate: () => null,
    getActivePromptOverlayToggleTemplate: () => '',
    fillMissingPinnedToggleValues: vi.fn(),
    ensureChatOwnsToggleValues: vi.fn(),
    resetPinnedToggleValues: vi.fn(),
    saveTogglesToChat: vi.fn(),
    pinToggleValuesToChat: vi.fn(),
    unpinToggleValuesFromChat: vi.fn(),
}))
vi.mock('src/ts/process/modules', () => ({ getModuleToggles: () => '' }))
vi.mock('src/ts/util', () => ({ parseToggleSyntax: vi.fn(() => []) }))
vi.mock('src/ts/gui/tooltip', () => ({ tooltip: () => ({}) }))
vi.mock('src/lang', () => ({ language: new Proxy({}, { get: (_, key) => String(key) }) }))
vi.mock('src/ts/alert', () => ({
    alertConfirm: vi.fn(async () => false),
    alertConfirmMulti: vi.fn(),
    alertTogglePresets: vi.fn(),
    notifySuccess: vi.fn(),
}))

let component: ReturnType<typeof mount>
afterEach(async () => {
    if (component) await unmount(component)
    document.body.replaceChildren()
    vi.clearAllMocks()
})

describe('pinned toggle button', () => {
    test.each([0, -1])('only offers overwriting the baseline (choice %s)', async (choice) => {
        vi.mocked(alertConfirmMulti).mockResolvedValue(choice)
        component = mount(Toggles, { target: document.body })
        await tick()
        const pin = [...document.querySelectorAll('button')].find(button => button.textContent?.includes('Story'))
        expect(pin).toBeDefined()
        pin!.click()
        await tick()

        expect(alertConfirmMulti).toHaveBeenCalledWith('toggleBindingLabel', ['togglePinOverwrite'])
        if (choice === 0) expect(pinToggleValuesToChat).toHaveBeenCalledWith(chat)
        else expect(pinToggleValuesToChat).not.toHaveBeenCalled()
        expect(unpinToggleValuesFromChat).not.toHaveBeenCalled()
    })

    test('makes the open chat own its toggle values', async () => {
        component = mount(Toggles, { target: document.body })
        await tick()
        expect(ensureChatOwnsToggleValues).toHaveBeenCalledWith(chat)
    })

    test('constrains minimal text toggle inputs to their grid cell width', async () => {
        vi.mocked(parseToggleSyntax).mockReturnValue([
            { key: 'custom_genre', value: '커스텀장르', type: 'text' },
            { key: 'negative_genre', value: '네거티브장르', type: 'text' },
        ])
        component = mount(Toggles, { target: document.body, props: { minimal: true, noContainer: true } })
        await tick()

        const inputs = [...document.querySelectorAll('[data-toggle-cell="text"] input[type="text"]')]
        expect(inputs).toHaveLength(2)
        for (const input of inputs) {
            expect(input.classList.contains('w-full')).toBe(true)
            expect(input.classList.contains('min-w-0')).toBe(true)
        }
    })

    test('sizes the minimal quick toggle list to 90% of the sidebar width and keeps newer versions on top', async () => {
        vi.mocked(parseToggleSyntax).mockReturnValue([
            { key: 'a', value: 'A', type: undefined },
            { key: 'b', value: 'B', type: undefined },
            { key: 'c', value: 'C', type: undefined },
        ])
        db.togglePresets = [
            { name: 'sini-sfw', promptPresetName: '바드 프롬프트 젬4 1.4.6', values: { toggle_a: '1', toggle_b: '1', toggle_c: '1' } },
            { name: 'mha-nsfw-1', promptPresetName: '바드 프롬프트 젬4 1.4.14', values: { toggle_a: '1', toggle_b: '1', toggle_c: '1' } },
        ]
        const sidebar = document.createElement('div')
        sidebar.setAttribute('data-character-sidebar', '')
        sidebar.getBoundingClientRect = () => ({ width: 440, height: 800, top: 0, left: 0, right: 440, bottom: 800, x: 0, y: 0, toJSON: () => ({}) })
        document.body.appendChild(sidebar)

        component = mount(Toggles, { target: sidebar, props: { minimal: true, noContainer: true } })
        await tick()

        const trigger = sidebar.querySelector<HTMLButtonElement>('[data-toggle-binding-minimal]')
        expect(trigger).not.toBeNull()
        trigger!.click()
        await vi.waitFor(() => expect(document.querySelector('[data-quick-toggle-menu]')).not.toBeNull())

        const menu = document.querySelector<HTMLElement>('[data-quick-toggle-menu]')
        expect(menu).not.toBeNull()
        expect(menu!.style.width).toBe('396px')

        const items = [...menu!.querySelectorAll<HTMLElement>('[data-quick-toggle-preset]')]
        expect(items.map((el) => el.getAttribute('data-quick-toggle-preset'))).toEqual(['mha-nsfw-1', 'sini-sfw'])
        expect(items[0].querySelector('[data-quick-toggle-preset-source]')?.textContent?.replace(/\s+/g, ' ').trim())
            .toBe('바드 프롬프트 젬4 1.4.14')
    })
})
