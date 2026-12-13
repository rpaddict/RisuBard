import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

const mocks = vi.hoisted(() => ({
    alertConfirm: vi.fn<(...args: any[]) => Promise<boolean>>(async () => true),
    alertSelect: vi.fn(async () => '0'),
    notifySuccess: vi.fn(),
    requestImmediateSave: vi.fn(async () => {}),
    saveImage: vi.fn(async () => 'img-id'),
    sortableCreate: vi.fn(() => ({ destroy: vi.fn() })),
    dbState: { db: {} as any },
}))

vi.mock('sortablejs/modular/sortable.core.esm.js', () => ({
    default: {
        create: mocks.sortableCreate,
    },
}))

vi.mock('src/ts/alert', () => ({
    alertConfirm: mocks.alertConfirm,
    alertSelect: mocks.alertSelect,
    notifySuccess: mocks.notifySuccess,
}))

vi.mock('src/ts/characters', () => ({
    getCharImage: vi.fn(async () => ''),
}))

vi.mock('src/ts/gui/tooltip', () => ({
    tooltip: () => {},
}))

vi.mock('src/ts/globalApi.svelte', () => ({
    requestImmediateSave: mocks.requestImmediateSave,
}))

vi.mock('src/ts/storage/database.svelte', () => ({
    saveImage: mocks.saveImage,
}))

vi.mock('src/ts/stores.svelte', async () => {
    const { writable } = await import('svelte/store')
    return {
        DBState: mocks.dbState,
        selectedCharID: writable(0),
        selIdState: { selId: 0 },
        popUpEditorStore: { value: '', mode: 'default', language: 'markdown', open: false },
    }
})

vi.mock('src/ts/persona', () => ({
    changeUserPersona: (index: number) => {
        const persona = mocks.dbState.db.personas[index]
        if (!persona) return
        mocks.dbState.db.selectedPersona = index
        mocks.dbState.db.username = persona.name
        mocks.dbState.db.userIcon = persona.icon
        mocks.dbState.db.personaPrompt = persona.personaPrompt
        mocks.dbState.db.userNote = persona.note ?? ''
    },
    exportUserPersona: vi.fn(),
    importUserPersona: vi.fn(async () => null),
    saveUserPersona: vi.fn(),
    selectPersonaImg: vi.fn(async () => false),
}))

vi.mock('../../Others/PersonaBuilder.svelte', () => ({ default: () => {} }))
vi.mock('../../Others/PersonaPortraitDialog.svelte', () => ({ default: () => {} }))
vi.mock('src/lib/Others/Help.svelte', () => ({ default: () => {} }))

import PersonaSettings from './PersonaSettings.svelte'
import { DBState, selectedCharID } from 'src/ts/stores.svelte'

let mounted: ReturnType<typeof mount> | undefined

function makePersona(id: string, name: string) {
    return {
        id,
        name,
        icon: '',
        personaPrompt: `${name} prompt`,
        note: '',
    }
}

function seedDatabase() {
    const globalPersonas = [
        makePersona('g-1', 'Global One'),
        makePersona('g-2', 'Global Two'),
        makePersona('g-3', 'Global Three'),
    ]
    const charPersonas = [
        makePersona('c-1', 'Alpha'),
        makePersona('c-2', 'Beta'),
        makePersona('c-3', 'Gamma'),
        makePersona('c-4', 'Delta'),
    ]
    DBState.db = {
        personas: globalPersonas,
        selectedPersona: 0,
        username: globalPersonas[0].name,
        userIcon: '',
        personaPrompt: globalPersonas[0].personaPrompt,
        userNote: '',
        characters: [
            {
                name: 'Hero',
                personas: charPersonas,
                chatPage: 0,
                chats: [
                    { bindedPersona: 'c-2' },
                    { bindedPersona: 'c-4' },
                ],
            },
        ],
    } as any
    selectedCharID.set(0)
}

function mountSettings(initialScope: 'global' | 'character' = 'character') {
    const persona = initialScope === 'character'
        ? DBState.db.characters[0].personas![0]
        : DBState.db.personas[0]
    mounted = mount(PersonaSettings, {
        target: document.body,
        props: {
            embedded: true,
            initialSelection: { scope: initialScope, index: 0, persona },
        },
    })
    flushSync()
}

beforeEach(() => {
    vi.clearAllMocks()
    mocks.alertConfirm.mockResolvedValue(true)
    localStorage.clear()
    seedDatabase()
})

afterEach(async () => {
    if (mounted) await unmount(mounted)
    mounted = undefined
    document.body.innerHTML = ''
})

describe('PersonaSettings multi-select and bulk delete', () => {
    test('toggles selection mode, multi-selects by click and shift-click, and bulk deletes character personas', async () => {
        mountSettings('character')

        const selectModeBtn = document.querySelector<HTMLButtonElement>('[data-persona-select-mode]')!
        expect(selectModeBtn).toBeTruthy()
        expect(document.querySelector('[data-persona-multi-delete]')).toBeNull()

        selectModeBtn.click()
        flushSync()

        const multiDeleteBtn = document.querySelector<HTMLButtonElement>('[data-persona-multi-delete]')!
        expect(multiDeleteBtn.disabled).toBe(true)

        const tiles = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-risu-idx]'))
        expect(tiles()).toHaveLength(4)

        // Click Beta (index 1), then Shift+Click Delta (index 3) -> selects indices 1, 2, 3
        tiles()[1].click()
        flushSync()
        tiles()[3].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
        flushSync()

        expect(document.querySelectorAll('[data-persona-multi-selected="true"]')).toHaveLength(3)
        expect(multiDeleteBtn.disabled).toBe(false)

        multiDeleteBtn.click()
        await vi.waitFor(() => {
            expect(DBState.db.characters[0].personas).toHaveLength(1)
        })
        flushSync()

        expect(mocks.alertConfirm).toHaveBeenCalledTimes(1)
        expect(DBState.db.characters[0].personas?.map((p) => p.id)).toEqual(['c-1'])
        // Chats bound to deleted personas c-2 and c-4 should be cleared
        expect(DBState.db.characters[0].chats[0].bindedPersona).toBe('')
        expect(DBState.db.characters[0].chats[1].bindedPersona).toBe('')
        expect(mocks.requestImmediateSave).toHaveBeenCalled()
    })

    test('prevents deleting all global personas and keeps selected persona synchronized after partial bulk delete', async () => {
        mountSettings('global')

        const selectModeBtn = document.querySelector<HTMLButtonElement>('[data-persona-select-mode]')!
        selectModeBtn.click()
        flushSync()

        const selectAllBtn = document.querySelector<HTMLButtonElement>('[data-persona-select-all]')!
        const multiDeleteBtn = document.querySelector<HTMLButtonElement>('[data-persona-multi-delete]')!

        // Select all 3 global personas -> delete must stay disabled to preserve at least 1
        selectAllBtn.click()
        flushSync()
        expect(document.querySelectorAll('[data-persona-multi-selected="true"]')).toHaveLength(3)
        expect(multiDeleteBtn.disabled).toBe(true)

        // Unselect Global Two (index 1) -> 2 selected (g-1, g-3), delete enabled
        const tiles = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-risu-idx]'))
        tiles[1].click()
        flushSync()
        expect(document.querySelectorAll('[data-persona-multi-selected="true"]')).toHaveLength(2)
        expect(multiDeleteBtn.disabled).toBe(false)

        multiDeleteBtn.click()
        await vi.waitFor(() => {
            expect(DBState.db.personas).toHaveLength(1)
        })
        flushSync()

        expect(DBState.db.personas[0].id).toBe('g-2')
        expect(DBState.db.selectedPersona).toBe(0)
        expect(DBState.db.username).toBe('Global Two')
        // Selection mode exits automatically when only 1 global persona remains
        expect(document.querySelector('[data-persona-multi-delete]')).toBeNull()
    })

    test('supports drag marquee multi-selection across tiles', () => {
        mountSettings('character')

        document.querySelector<HTMLButtonElement>('[data-persona-select-mode]')!.click()
        flushSync()

        const grid = document.querySelector<HTMLElement>('[data-persona-grid]')!
        vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue({
            left: 0, top: 0, right: 500, bottom: 200, width: 500, height: 200, x: 0, y: 0, toJSON: () => {},
        })

        const tiles = Array.from(document.querySelectorAll<HTMLElement>('[data-risu-idx]'))
        tiles.forEach((tile, idx) => {
            const left = 20 + idx * 100
            vi.spyOn(tile, 'getBoundingClientRect').mockReturnValue({
                left, top: 20, right: left + 80, bottom: 100, width: 80, height: 80, x: left, y: 20, toJSON: () => {},
            })
        })

        // Drag from x=10..210, y=10..110 -> intersects index 0 (20..100) and index 1 (120..200)
        grid.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }))
        window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: 210, clientY: 110 }))
        flushSync()
        expect(document.querySelector('[data-persona-marquee]')).toBeTruthy()

        window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: 210, clientY: 110 }))
        flushSync()

        expect(document.querySelector('[data-persona-marquee]')).toBeNull()
        const selectedIndices = Array.from(document.querySelectorAll<HTMLElement>('[data-persona-multi-selected="true"]'))
            .map((el) => el.dataset.risuIdx)
        expect(selectedIndices).toEqual(['0', '1'])
    })
})
