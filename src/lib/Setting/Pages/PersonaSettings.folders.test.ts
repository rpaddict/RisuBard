import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

const mocks = vi.hoisted(() => ({
    alertConfirm: vi.fn<(...args: any[]) => Promise<boolean>>(async () => true),
    alertSelect: vi.fn(async () => '0'),
    notifySuccess: vi.fn(),
    requestImmediateSave: vi.fn(async () => {}),
    saveImage: vi.fn(async () => 'img-id'),
    dbState: { db: {} as any },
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

function makePersona(id: string, name: string, folderId: string | null = null) {
    return {
        id,
        name,
        icon: '',
        personaPrompt: `${name} prompt`,
        note: '',
        folderId,
    }
}

function seedDatabase() {
    DBState.db = {
        personas: [
            makePersona('g-1', 'Kuro'),
            makePersona('g-2', 'Riko'),
            makePersona('g-3', 'Miri'),
        ],
        personaFolders: [],
        selectedPersona: 0,
        username: 'Kuro',
        userIcon: '',
        personaPrompt: 'Kuro prompt',
        userNote: '',
        characters: [
            {
                name: 'Hero',
                personas: [makePersona('c-1', 'Char One')],
                personaFolders: [],
                chatPage: 0,
                chats: [{ bindedPersona: '' }],
            },
        ],
    } as any
    selectedCharID.set(0)
}

function mountSettings() {
    mounted = mount(PersonaSettings, {
        target: document.body,
        props: {
            embedded: true,
            initialSelection: { scope: 'global', index: 0, persona: DBState.db.personas[0] },
        },
    })
    flushSync()
}

beforeEach(() => {
    vi.clearAllMocks()
    mocks.alertConfirm.mockResolvedValue(true)
    mocks.alertSelect.mockResolvedValue('2') // blue
    localStorage.clear()
    seedDatabase()
})

afterEach(async () => {
    if (mounted) await unmount(mounted)
    mounted = undefined
    document.body.innerHTML = ''
})

describe('PersonaSettings thumbnail-mode folders and desktop split resizer', () => {
    test('creates, renames, colors, navigates, drags into/out of, and deletes a folder without deleting personas', async () => {
        mountSettings()

        // Create folder -> enters folder and starts inline rename
        document.querySelector<HTMLButtonElement>('[data-persona-folder-create]')!.click()
        flushSync()
        expect(DBState.db.personaFolders).toHaveLength(1)
        const folderId = DBState.db.personaFolders[0].id

        const renameInput = document.querySelector<HTMLInputElement>('[data-persona-folder-name-input]')!
        expect(renameInput).toBeTruthy()
        renameInput.value = '신디케이트'
        renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        flushSync()
        expect(DBState.db.personaFolders[0].name).toBe('신디케이트')

        // Change folder color to blue (index 2)
        document.querySelector<HTMLButtonElement>('[data-persona-folder-color]')!.click()
        await vi.waitFor(() => {
            expect(DBState.db.personaFolders[0].color).toBe('blue')
        })
        flushSync()
        expect(document.querySelector('[data-persona-folder-bar]')?.getAttribute('data-folder-color')).toBe('blue')

        // Navigate back to root -> folder tile appears alongside 3 unfiled personas
        document.querySelector<HTMLButtonElement>('[data-persona-folder-back]')!.click()
        flushSync()
        const folderTile = document.querySelector<HTMLButtonElement>(`[data-persona-folder-tile="${folderId}"]`)!
        expect(folderTile).toBeTruthy()
        expect(document.querySelectorAll('[data-risu-idx]')).toHaveLength(3)

        // Drag persona index 1 (Riko) onto folder tile -> moves into folder
        const rikoTile = document.querySelector<HTMLButtonElement>('[data-risu-idx="1"]')!
        rikoTile.dispatchEvent(new Event('dragstart', { bubbles: true }))
        folderTile.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }))
        folderTile.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))
        flushSync()

        expect(DBState.db.personas[1].folderId).toBe(folderId)
        expect(document.querySelectorAll('[data-risu-idx]')).toHaveLength(2)

        // Open folder -> only Riko is inside
        folderTile.click()
        flushSync()
        const insideTiles = document.querySelectorAll('[data-risu-idx]')
        expect(insideTiles).toHaveLength(1)
        expect(insideTiles[0].getAttribute('data-risu-idx')).toBe('1')

        // Drag Riko onto folder bar -> moves back out to root
        const folderBar = document.querySelector<HTMLElement>('[data-persona-folder-bar]')!
        insideTiles[0].dispatchEvent(new Event('dragstart', { bubbles: true }))
        folderBar.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }))
        folderBar.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))
        flushSync()
        expect(DBState.db.personas[1].folderId).toBeNull()
        expect(document.querySelector('[data-persona-folder-empty]')).toBeTruthy()

        // Return to root, put Riko back in folder via drag, reopen, and delete folder -> Riko is preserved at root
        document.querySelector<HTMLButtonElement>('[data-persona-folder-back]')!.click()
        flushSync()
        const folderTileAgain = document.querySelector<HTMLButtonElement>(`[data-persona-folder-tile="${folderId}"]`)!
        const rikoTileAgain = document.querySelector<HTMLButtonElement>('[data-risu-idx="1"]')!
        rikoTileAgain.dispatchEvent(new Event('dragstart', { bubbles: true }))
        folderTileAgain.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }))
        folderTileAgain.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))
        flushSync()
        folderTileAgain.click()
        flushSync()
        document.querySelector<HTMLButtonElement>('[data-persona-folder-delete]')!.click()
        await vi.waitFor(() => {
            expect(DBState.db.personaFolders).toHaveLength(0)
        })
        flushSync()
        expect(DBState.db.personas).toHaveLength(3)
        expect(DBState.db.personas[1].folderId).toBeNull()
        expect(document.querySelectorAll('[data-risu-idx]')).toHaveLength(3)
    })

    test('persists desktop explorer split width via keyboard resize', () => {
        mountSettings()
        const resizer = document.querySelector<HTMLButtonElement>('[data-persona-split-resizer]')!
        const workspace = document.querySelector<HTMLElement>('[data-persona-workspace]')!
        expect(workspace.style.getPropertyValue('--persona-explorer-width')).toBe('328px')

        resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
        flushSync()

        expect(workspace.style.getPropertyValue('--persona-explorer-width')).toBe('344px')
        expect(localStorage.getItem('risubard-persona-explorer-width')).toBe('344')
    })
})
