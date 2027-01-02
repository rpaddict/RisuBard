// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'

const mocks = vi.hoisted(() => ({
    requestChatData: vi.fn(async () => ({ type: 'success', result: '### 타이치\n\nB. 외형\n- 체격: 183cm, 탄탄한 근육질' })),
}))

vi.mock('src/ts/process/request/request', () => ({
    requestChatData: mocks.requestChatData,
}))

vi.mock('src/ts/process/modules', () => ({
    getModuleLorebooksWithSources: () => [],
}))

vi.mock('src/ts/parser/parser.svelte', () => ({
    risuChatParser: (text: string) => text,
}))

vi.mock('src/ts/storage/database.svelte', () => ({
    getActivePromptOverlayTemplate: () => undefined,
    getCurrentCharacter: () => undefined,
}))

vi.mock('src/ts/stores.svelte', async () => {
    const { writable } = await import('svelte/store')
    const DBState = $state({
        db: {
            personas: [] as any[],
            personaBuilderPromptPresets: [],
            personaBuilderStylePromptPresetId: undefined,
        },
    })
    return {
        DBState,
        isTouchDevice: writable(false),
    }
})

vi.mock('src/ts/globalApi.svelte', () => ({
    requestImmediateSave: vi.fn(),
}))

import PersonaBuilder from './PersonaBuilder.svelte'
import { DBState } from 'src/ts/stores.svelte'
import { clearPersonaBuilderSessionDraft, personaBuilderDraftStorageKey } from 'src/ts/personaBuilder'
import {
    createEmptyPersonaKeywordState,
    createPersonaBuilderMetadata,
    serializePersonaKeywordPayload,
    toggleSpectrumLevel,
} from 'src/ts/personaKeywordBuilder'

const TAICHI_ORIGINAL = `### 타이치

A. 기본
- 이름: 타이치
- 소속, 신분: 대학원생.

B. 외형
- 체격: 170cm, 균형 잡힌 보통 체형
- 머리, 눈, 얼굴: 짧게 정돈한 흑발`

let mounted: ReturnType<typeof mount> | undefined

beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    DBState.db.personas = []
})

afterEach(async () => {
    if (mounted) await unmount(mounted)
    mounted = undefined
    document.body.replaceChildren()
    localStorage.clear()
})

describe('PersonaBuilder interactive flows', () => {
    test('preserves existing persona when refining only appearance keywords and restores draft after close/reopen', async () => {
        const key = personaBuilderDraftStorageKey('taichi-1', '타이치')
        clearPersonaBuilderSessionDraft(key)

        const state = $state({ open: true })
        mounted = mount(PersonaBuilder, {
            target: document.body,
            props: {
                get open() { return state.open },
                set open(v: boolean) { state.open = v },
                personaId: 'taichi-1',
                personaName: '타이치',
                currentDescription: TAICHI_ORIGINAL,
                onCopyDraft: vi.fn(),
            },
        })
        await tick()
        await new Promise((r) => setTimeout(r, 20))

        // 1. Existing persona is present -> refine mode bar is visible with 3 modes and defaults to 'preserve'
        const preserveBtn = document.querySelector<HTMLButtonElement>('[data-persona-keyword-refine-mode="preserve"]')
        const transformBtn = document.querySelector<HTMLButtonElement>('[data-persona-keyword-refine-mode="transform"]')
        const overwriteBtn = document.querySelector<HTMLButtonElement>('[data-persona-keyword-refine-mode="overwrite"]')
        expect(preserveBtn?.getAttribute('aria-checked')).toBe('true')
        expect(transformBtn?.getAttribute('aria-checked')).toBe('false')
        expect(overwriteBtn?.getAttribute('aria-checked')).toBe('false')

        // 1b. Context defaults: characterLorebook and moduleLorebook start unchecked
        const contextCheckboxes = document.querySelectorAll<HTMLInputElement>('[data-persona-builder-context] input[type="checkbox"]')
        expect(contextCheckboxes).toHaveLength(4)
        expect(contextCheckboxes[2].checked).toBe(false)
        expect(contextCheckboxes[3].checked).toBe(false)

        // 1c. Task/Style prompt modals open from compact toolbar buttons
        document.querySelector<HTMLButtonElement>('[data-persona-builder-open-task-prompt]')?.click()
        await tick()
        expect(document.querySelector('[data-persona-prompt-preset-save]')).not.toBeNull()
        // Close prompt modal via Escape
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await tick()

        // 2. Switch output language to Korean, collapse/expand an appearance group, and select appearance keywords
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-lang="ko"]')?.click()
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-tab="appearance"]')?.click()
        await tick()
        const buildToggle = document.querySelector<HTMLButtonElement>('[data-persona-group-toggle="appearance:build"]')!
        expect(buildToggle.getAttribute('aria-expanded')).toBe('true')
        buildToggle.click()
        await tick()
        expect(buildToggle.getAttribute('aria-expanded')).toBe('false')
        expect(document.querySelector('[data-persona-appearance-option="build:tall"]')).toBeNull()
        buildToggle.click()
        await tick()
        expect(buildToggle.getAttribute('aria-expanded')).toBe('true')
        document.querySelector<HTMLButtonElement>('[data-persona-appearance-option="build:tall"]')?.click()
        document.querySelector<HTMLButtonElement>('[data-persona-appearance-option="hairColor:brown-hair"]')?.click()
        await tick()

        // 3. Click 'AI로 다듬기' -> does NOT overwrite draft with 1-line keyword sheet; fills surgical preserve instruction
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-refine-ai]')?.click()
        await tick()

        const draftArea = document.querySelector<HTMLTextAreaElement>('[data-persona-builder-draft]')!
        const instructionArea = document.querySelector<HTMLTextAreaElement>('[data-persona-builder-instruction]')!
        expect(draftArea.value).toBe('')
        expect(instructionArea.value).toContain('선택한 항목(외형)만')
        expect(instructionArea.value).toContain('장신')
        expect(instructionArea.value).toContain('갈발')

        // 4. Send to AI -> full original Taichi persona (대학원생!) MUST be sent inside <draft>
        document.querySelector<HTMLButtonElement>('[data-persona-builder-send]')?.click()
        await tick()
        await new Promise((r) => setTimeout(r, 20))

        expect(mocks.requestChatData).toHaveBeenCalledTimes(1)
        const sentArgs = (mocks.requestChatData.mock.calls[0] as any)[0]
        const userMessage: string = sentArgs.formated[1].content
        expect(userMessage).toContain('소속, 신분: 대학원생.')
        expect(userMessage).toContain('장신')
        expect(userMessage).toContain('갈발')
        expect(draftArea.value).toContain('183cm, 탄탄한 근육질')

        // 5. Close dialog and reopen -> draft, instruction, language, and keyword selections are restored!
        state.open = false
        await tick()
        state.open = true
        await tick()
        await new Promise((r) => setTimeout(r, 20))

        const restoredDraft = document.querySelector<HTMLTextAreaElement>('[data-persona-builder-draft]')!
        const restoredInstruction = document.querySelector<HTMLTextAreaElement>('[data-persona-builder-instruction]')!
        const statusPill = document.querySelector('[data-persona-builder-draft-status]')
        expect(statusPill).not.toBeNull()
        expect(restoredDraft.value).toContain('183cm, 탄탄한 근육질')
        expect(restoredInstruction.value).toContain('갈발')
        expect(document.querySelector('[data-persona-keyword-count]')?.textContent).toContain('2')

        // 6. Transform (remodel) mode keeps existing draft intact and fills remodel instruction
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-refine-mode="transform"]')?.click()
        await tick()
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-refine-ai]')?.click()
        await tick()
        const transformInstruction = document.querySelector<HTMLTextAreaElement>('[data-persona-builder-instruction]')!.value
        expect(transformInstruction).toContain('핵심 뼈대는 유지하면서')
        expect(transformInstruction).toContain('[변조 기준 키워드]')
        expect(document.querySelector<HTMLTextAreaElement>('[data-persona-builder-draft]')!.value).toContain('183cm, 탄탄한 근육질')

        // 7. Overwrite (write fresh) mode preserves visible revision while excluding original/draft on next send, and sends coreConcept
        const conceptInput = document.querySelector<HTMLTextAreaElement>('[data-persona-builder-core-concept]')!
        conceptInput.value = '도시 외곽의 오래된 서점 주인'
        conceptInput.dispatchEvent(new Event('input', { bubbles: true }))
        await tick()

        document.querySelector<HTMLButtonElement>('[data-persona-keyword-refine-mode="overwrite"]')?.click()
        await tick()
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-refine-ai]')?.click()
        await tick()

        expect(document.querySelector('[data-persona-builder-exclude-draft-badge]')).not.toBeNull()
        expect(document.querySelector<HTMLTextAreaElement>('[data-persona-builder-draft]')!.value).toContain('183cm, 탄탄한 근육질')
        expect(document.querySelector<HTMLTextAreaElement>('[data-persona-builder-instruction]')!.value).toContain('핵심 개성을 중심 뼈대로 삼아')

        document.querySelector<HTMLButtonElement>('[data-persona-builder-send]')?.click()
        await tick()
        await new Promise((r) => setTimeout(r, 20))

        expect(mocks.requestChatData).toHaveBeenCalledTimes(2)
        const secondUserMessage: string = (mocks.requestChatData.mock.calls[1] as any)[0].formated[1].content
        expect(secondUserMessage).toContain('<concept name="core_concept" title="핵심 개성 및 설정">')
        expect(secondUserMessage).toContain('도시 외곽의 오래된 서점 주인')
        expect(secondUserMessage).not.toContain('<draft name="draft"')
        expect(document.querySelector('[data-persona-builder-exclude-draft-badge]')).toBeNull()

        // 8. Click reset -> clears temporary saved draft, core concept, and resets UI cleanly
        document.querySelector<HTMLButtonElement>('[data-persona-builder-reset]')?.click()
        await tick()
        await new Promise((r) => setTimeout(r, 20))

        expect(document.querySelector<HTMLTextAreaElement>('[data-persona-builder-draft]')!.value).toBe('')
        expect(document.querySelector<HTMLTextAreaElement>('[data-persona-builder-instruction]')!.value).toBe('')
        expect(document.querySelector<HTMLTextAreaElement>('[data-persona-builder-core-concept]')!.value).toBe('')
        expect(document.querySelector('[data-persona-keyword-count]')).toBeNull()
        expect(localStorage.getItem(key)).toBeNull()
    })

    test('enables AI instruction fill with core concept alone on a blank persona', async () => {
        const state = $state({ open: true })
        mounted = mount(PersonaBuilder, {
            target: document.body,
            props: {
                get open() { return state.open },
                set open(v: boolean) { state.open = v },
                personaId: 'blank-1',
                personaName: '새 페르소나',
                currentDescription: '',
                onCopyDraft: vi.fn(),
            },
        })
        await tick()
        await new Promise((r) => setTimeout(r, 20))

        const refineBtn = document.querySelector<HTMLButtonElement>('[data-persona-keyword-refine-ai]')!
        expect(refineBtn.disabled).toBe(true)

        const conceptInput = document.querySelector<HTMLTextAreaElement>('[data-persona-builder-core-concept]')!
        conceptInput.value = '기록 정리와 추리에 능한 사서'
        conceptInput.dispatchEvent(new Event('input', { bubbles: true }))
        await tick()

        document.querySelector<HTMLButtonElement>('[data-persona-keyword-lang="ko"]')?.click()
        await tick()

        expect(refineBtn.disabled).toBe(false)
        refineBtn.click()
        await tick()

        const instructionArea = document.querySelector<HTMLTextAreaElement>('[data-persona-builder-instruction]')!
        expect(instructionArea.value).toContain('핵심 개성을 중심으로')
        expect(document.querySelector('[data-persona-builder-exclude-draft-badge]')).toBeNull()
    })

    test('restores saved persona metadata, overwrites on copy, and supports copy/paste and sidebar persona import', async () => {
        const initialMeta = createPersonaBuilderMetadata({
            keywordState: toggleSpectrumLevel(createEmptyPersonaKeywordState('ko'), 'judgment', -1),
            coreConcept: '오래된 시계 수리공',
            updatedAt: 1000,
        })
        const otherMeta = createPersonaBuilderMetadata({
            keywordState: toggleSpectrumLevel(createEmptyPersonaKeywordState('ko'), 'energy', 2),
            coreConcept: '활기찬 탐험가',
            updatedAt: 2000,
        })
        DBState.db.personas = [
            { id: 'target-1', name: '현재 페르소나', icon: '', personaPrompt: '', builderMetadata: initialMeta },
            { id: 'other-1', name: '루나', icon: 'luna.png', personaPrompt: '루나 설명', builderMetadata: otherMeta },
        ]

        const onCopyDraft = vi.fn()
        const resolvePersonaIcon = vi.fn(async () => 'data:image/png;base64,stub')
        const state = $state({ open: true })
        mounted = mount(PersonaBuilder, {
            target: document.body,
            props: {
                get open() { return state.open },
                set open(v: boolean) { state.open = v },
                personaId: 'target-1',
                personaName: '현재 페르소나',
                currentDescription: '기존 설명',
                initialMetadata: initialMeta,
                resolvePersonaIcon,
                onCopyDraft,
            },
        })
        await tick()
        await new Promise((r) => setTimeout(r, 20))

        // Restored initial metadata without a localStorage draft
        expect(document.querySelector('[data-persona-keyword-count]')?.textContent).toContain('1')
        expect(document.querySelector<HTMLTextAreaElement>('[data-persona-builder-core-concept]')!.value).toBe('오래된 시계 수리공')

        // Open sidebar import view and load keywords from another persona (without overwriting coreConcept by default)
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-import-toggle]')?.click()
        await tick()
        await new Promise((r) => setTimeout(r, 20))

        expect(document.querySelector('[data-persona-keyword-import-panel]')).not.toBeNull()
        const lunaCard = document.querySelector<HTMLButtonElement>('[data-persona-keyword-import-item="other-1"]')
        expect(lunaCard).not.toBeNull()
        expect(resolvePersonaIcon).toHaveBeenCalledWith('luna.png')
        expect(lunaCard?.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,stub')

        lunaCard?.click()
        await tick()

        // Panel closes, keywords updated to Luna's, existing coreConcept preserved
        expect(document.querySelector('[data-persona-keyword-import-panel]')).toBeNull()
        expect(document.querySelector<HTMLButtonElement>('[data-persona-spectrum-option="energy:2"]')?.getAttribute('aria-pressed')).toBe('true')
        expect(document.querySelector<HTMLTextAreaElement>('[data-persona-builder-core-concept]')!.value).toBe('오래된 시계 수리공')

        // Re-open with "include core concept" checked -> overwrites coreConcept too
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-import-toggle]')?.click()
        await tick()
        const includeCheckbox = document.querySelector<HTMLInputElement>('[data-persona-keyword-import-include-concept]')!
        includeCheckbox.click()
        await tick()
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-import-item="other-1"]')?.click()
        await tick()
        expect(document.querySelector<HTMLTextAreaElement>('[data-persona-builder-core-concept]')!.value).toBe('활기찬 탐험가')

        // Paste fallback when clipboard read fails
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: vi.fn(async () => {}),
                readText: vi.fn(async () => { throw new Error('denied') }),
            },
        })

        document.querySelector<HTMLButtonElement>('[data-persona-keyword-copy]')?.click()
        await tick()
        expect((navigator.clipboard.writeText as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1)

        document.querySelector<HTMLButtonElement>('[data-persona-keyword-paste]')?.click()
        await tick()
        await new Promise((r) => setTimeout(r, 10))
        const pasteInput = document.querySelector<HTMLTextAreaElement>('[data-persona-keyword-paste-input]')
        expect(pasteInput).not.toBeNull()

        const pastedState = toggleSpectrumLevel(createEmptyPersonaKeywordState('ko'), 'planning', -2)
        pasteInput!.value = serializePersonaKeywordPayload(pastedState, '새 핵심 개성')
        pasteInput!.dispatchEvent(new Event('input', { bubbles: true }))
        await tick()
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-paste-apply]')?.click()
        await tick()

        expect(document.querySelector('[data-persona-keyword-paste-fallback]')).toBeNull()
        expect(document.querySelector<HTMLButtonElement>('[data-persona-spectrum-option="planning:-2"]')?.getAttribute('aria-pressed')).toBe('true')

        // Copy result to persona -> passes latest builderMetadata as second argument
        const draftArea = document.querySelector<HTMLTextAreaElement>('[data-persona-builder-draft]')!
        draftArea.value = '최종 수정된 페르소나 시트'
        draftArea.dispatchEvent(new Event('input', { bubbles: true }))
        await tick()
        document.querySelector<HTMLButtonElement>('[data-persona-builder-copy]')?.click()
        await tick()

        expect(onCopyDraft).toHaveBeenCalledTimes(1)
        const [copiedText, savedMeta] = onCopyDraft.mock.calls[0]
        expect(copiedText).toBe('최종 수정된 페르소나 시트')
        expect(savedMeta?.keywordState.spectrum.planning).toBe(-2)
        expect(savedMeta?.coreConcept).toBe('활기찬 탐험가')
    })

    test('highlights contrasting and contradicting options on hover and across tabs without blocking selection', async () => {
        const key = personaBuilderDraftStorageKey('conflict-1', '충돌테스트')
        clearPersonaBuilderSessionDraft(key)

        const state = $state({ open: true })
        mounted = mount(PersonaBuilder, {
            target: document.body,
            props: {
                get open() { return state.open },
                set open(v: boolean) { state.open = v },
                personaId: 'conflict-1',
                personaName: '충돌테스트',
                currentDescription: '',
                onCopyDraft: vi.fn(),
            },
        })
        await tick()
        await new Promise((r) => setTimeout(r, 20))

        // Select a spectrum option on tab 1 ("헌신적 이타심"), then switch to Tone tab
        document.querySelector<HTMLButtonElement>('[data-persona-spectrum-option="morality:2"]')?.click()
        await tick()
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-tab="tone"]')?.click()
        await tick()

        const ruthlessBtn = document.querySelector<HTMLButtonElement>('[data-persona-nuance-option="ruthless"]')!
        const gentleBtn = document.querySelector<HTMLButtonElement>('[data-persona-nuance-option="gentle"]')!
        const moralityChip = document.querySelector<HTMLButtonElement>('[data-persona-selected-chip="spectrum:morality:2"]')!

        // Hovering "Ruthless" previews unselected "Gentle" softly and highlights the cross-tab selected chip
        ruthlessBtn.dispatchEvent(new Event('pointerenter', { bubbles: true }))
        await tick()
        expect(gentleBtn.getAttribute('data-conflict-preview')).toBe('contrast')
        expect(ruthlessBtn.getAttribute('data-conflict-highlight')).toBe('contrast')
        expect(moralityChip.getAttribute('data-conflict-highlight')).toBe('contrast')
        expect(ruthlessBtn.getAttribute('title')).toContain('Contrasts with selected: Altruistic')

        // Selecting "Ruthless" is still allowed and shows resting contrast cues + summary line
        ruthlessBtn.click()
        ruthlessBtn.dispatchEvent(new Event('pointerleave', { bubbles: true }))
        await tick()
        expect(ruthlessBtn.getAttribute('aria-pressed')).toBe('true')
        expect(ruthlessBtn.getAttribute('data-conflict-selected')).toBe('contrast')
        expect(moralityChip.getAttribute('data-conflict-selected')).toBe('contrast')
        expect(document.querySelector('[data-persona-keyword-conflict-summary="contrast"]')?.textContent).toContain('Altruistic ↔ Ruthless')

        // Appearance tab: selecting physically contradicting "Petite" + "Tall" shows contradiction cue + summary
        document.querySelector<HTMLButtonElement>('[data-persona-keyword-tab="appearance"]')?.click()
        await tick()
        const petiteBtn = document.querySelector<HTMLButtonElement>('[data-persona-appearance-option="build:petite"]')!
        const tallBtn = document.querySelector<HTMLButtonElement>('[data-persona-appearance-option="build:tall"]')!

        petiteBtn.click()
        await tick()
        tallBtn.dispatchEvent(new Event('pointerenter', { bubbles: true }))
        await tick()
        expect(tallBtn.getAttribute('data-conflict-highlight')).toBe('contradiction')
        expect(petiteBtn.getAttribute('data-conflict-highlight')).toBe('contradiction')

        tallBtn.click()
        tallBtn.dispatchEvent(new Event('pointerleave', { bubbles: true }))
        await tick()
        expect(document.querySelector('[data-persona-keyword-conflict-summary="contradiction"]')?.textContent).toContain('Petite ↔ Tall')
    })
})
