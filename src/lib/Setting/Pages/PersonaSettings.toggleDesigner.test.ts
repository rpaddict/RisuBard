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
    aiWatermarkingLawApplies: () => false,
    getFileSrc: () => Promise.resolve(''),
}))

vi.mock('src/ts/storage/database.svelte', () => ({
    appVer: '1.1.5',
    saveImage: mocks.saveImage,
    getDatabase: () => mocks.dbState.db,
    getCurrentCharacter: () => mocks.dbState.db.characters?.[0] ?? {},
    getCurrentChat: () => mocks.dbState.db.characters?.[0]?.chats?.[0] ?? { scriptstate: {} },
}))

vi.mock('src/ts/stores.svelte', async () => {
    const { writable } = await import('svelte/store')
    return {
        DBState: mocks.dbState,
        selectedCharID: writable(0),
        selIdState: { selId: 0 },
        popUpEditorStore: { value: '', mode: 'default', language: 'markdown', open: false },
        isTouchDevice: writable(false),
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

function seedStevePersona() {
    const steve = {
        id: 'persona-steve',
        name: 'Steve',
        icon: '',
        personaPrompt: 'Name: Steve',
        note: 'Main persona',
        customModuleToggle: '',
    }
    DBState.db = {
        personas: [steve],
        selectedPersona: 0,
        username: steve.name,
        userIcon: '',
        personaPrompt: steve.personaPrompt,
        userNote: steve.note,
        globalChatVariables: {},
        templateDefaultVariables: '',
        characters: [{ chatPage: 0, chats: [{ scriptstate: {} }], defaultVariables: '' }],
    } as any
    selectedCharID.set(0)
    return steve
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
}

describe('PersonaSettings toggle designer and CBS visual viewer', () => {
    beforeEach(() => {
        localStorage.clear()
        mocks.requestImmediateSave.mockClear()
    })

    afterEach(() => {
        if (mounted) unmount(mounted)
        mounted = undefined
        document.body.innerHTML = ''
    })

    test('designs a select toggle, inserts branches into personaPrompt, and renders option labels in CBS visual mode', async () => {
        const steve = seedStevePersona()
        mounted = mount(PersonaSettings, { target: document.body, props: {} })
        flushSync()

        const quickAdd = document.querySelector<HTMLButtonElement>('[data-persona-toggle-quick-add]')
        expect(quickAdd).not.toBeNull()
        quickAdd!.click()
        flushSync()

        const labelInput = document.querySelector<HTMLInputElement>('[data-persona-toggle-label]')!
        const keyInput = document.querySelector<HTMLInputElement>('[data-persona-toggle-key]')!
        setInputValue(labelInput, 'Age')
        setInputValue(keyInput, 'steve_age')

        const optionInputs = Array.from(document.querySelectorAll<HTMLInputElement>('[data-persona-toggle-option]'))
        expect(optionInputs).toHaveLength(2)
        setInputValue(optionInputs[0], 'Boy')
        setInputValue(optionInputs[1], 'Adult')

        expect(document.querySelector('[data-persona-toggle-count]')?.textContent).toContain('1')

        // Switch to source tab and confirm raw Risu toggle syntax matches
        document.querySelector<HTMLButtonElement>('[data-persona-toggle-tab="source"]')!.click()
        flushSync()
        const sourceField = document.querySelector<HTMLTextAreaElement>('[data-persona-toggle-source] textarea')!
        expect(sourceField.value).toBe('steve_age=Age=select=Boy,Adult')

        // Back to designer tab and insert branch scaffold into persona description
        document.querySelector<HTMLButtonElement>('[data-persona-toggle-tab="designer"]')!.click()
        flushSync()
        document.querySelector<HTMLButtonElement>('[data-persona-toggle-insert]')!.click()
        await Promise.resolve()
        flushSync()

        const descField = document.querySelector<HTMLTextAreaElement>('[data-persona-description-source]')!
        expect(descField.value).toContain('{{#if {{equal::{{getglobalvar::toggle_steve_age}}::0}}}}')
        expect(descField.value).toContain('Boy')
        expect(descField.value).toContain('{{#if {{equal::{{getglobalvar::toggle_steve_age}}::1}}}}')
        expect(descField.value).toContain('Adult')

        // Switch description editor to CBS visual block mode
        document.querySelector<HTMLButtonElement>('[data-persona-description-mode="visual"]')!.click()
        flushSync()

        const summaries = Array.from(document.querySelectorAll('[data-cbs-summary]')).map((el) => el.textContent?.trim())
        expect(summaries).toHaveLength(2)
        expect(summaries[0]).toContain('[Age]')
        expect(summaries[0]).toContain('Boy')
        expect(summaries[1]).toContain('[Age]')
        expect(summaries[1]).toContain('Adult')
    })

    test('switches preview value and updates CBS visual block active/inactive preview states', () => {
        const steve = seedStevePersona()
        steve.customModuleToggle = 'steve_age=Age=select=Boy,Adult'
        steve.personaPrompt = [
            '{{#if {{equal::{{getglobalvar::toggle_steve_age}}::0}}}}',
            'Young Steve',
            '{{/if}}',
            '{{#if {{equal::{{getglobalvar::toggle_steve_age}}::1}}}}',
            'Adult Steve',
            '{{/if}}',
        ].join('\n')

        mounted = mount(PersonaSettings, { target: document.body, props: {} })
        flushSync()

        // Open visual mode
        document.querySelector<HTMLButtonElement>('[data-persona-description-mode="visual"]')!.click()
        flushSync()

        let bodies = Array.from(document.querySelectorAll<HTMLTextAreaElement>('[data-cbs-body]'))
        const boyBody = bodies.find((el) => el.value.includes('Young Steve'))
        const adultBody = bodies.find((el) => el.value.includes('Adult Steve'))
        expect(boyBody?.dataset.cbsPreviewState).toBe('active')
        expect(adultBody?.dataset.cbsPreviewState).toBe('inactive')

        // Open toggle designer -> Preview tab -> select Adult ("1")
        document.querySelector<HTMLButtonElement>('[data-persona-toggle-collapse]')!.click()
        flushSync()
        document.querySelector<HTMLButtonElement>('[data-persona-toggle-tab="preview"]')!.click()
        flushSync()
        const select = document.querySelector<HTMLSelectElement>('[data-persona-toggle-preview="toggle_steve_age"] select')!
        select.value = '1'
        select.dispatchEvent(new Event('change', { bubbles: true }))
        flushSync()

        bodies = Array.from(document.querySelectorAll<HTMLTextAreaElement>('[data-cbs-body]'))
        expect(bodies.find((el) => el.value.includes('Young Steve'))?.dataset.cbsPreviewState).toBe('inactive')
        expect(bodies.find((el) => el.value.includes('Adult Steve'))?.dataset.cbsPreviewState).toBe('active')
    })
})
