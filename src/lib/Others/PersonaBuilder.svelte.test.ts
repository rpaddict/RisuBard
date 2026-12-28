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
import { clearPersonaBuilderSessionDraft, personaBuilderDraftStorageKey } from 'src/ts/personaBuilder'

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
        conceptInput.value = '하츠보시 학원 최연소 월반 프로듀서'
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
        expect(secondUserMessage).toContain('하츠보시 학원 최연소 월반 프로듀서')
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
        conceptInput.value = '데이터 분석에 능한 14세 월반 프로듀서'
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
})
