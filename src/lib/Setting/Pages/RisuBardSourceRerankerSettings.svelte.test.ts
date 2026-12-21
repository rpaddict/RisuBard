import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'
import { writable } from 'svelte/store'
import { defaultRisuBardSourceRerankerSettings, type RisuBardSourceRerankerSettings as RerankerSettings } from 'src/ts/risubard/sourceRerankerApi'

const dbState = vi.hoisted(() => ({
    db: { risuBardSourceReranker: undefined as RerankerSettings | undefined },
}))
const globalFetchMock = vi.hoisted(() => vi.fn())

vi.mock('src/ts/stores.svelte', () => ({
    DBState: dbState,
    isTouchDevice: writable(false),
}))
vi.mock('src/ts/globalApi.svelte', () => ({
    globalFetch: globalFetchMock,
}))

import RisuBardSourceRerankerSettings from './RisuBardSourceRerankerSettings.svelte'

let component: ReturnType<typeof mount> | undefined

function selectOption(ariaLabel: string, optionLabel: string) {
    const trigger = document.querySelector<HTMLElement>(`[role="combobox"][aria-label="${ariaLabel}"]`)!
    expect(trigger).not.toBeNull()
    trigger.click()
    flushSync()
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')]
        .find(el => el.textContent?.includes(optionLabel))!
    expect(option).not.toBeUndefined()
    option.click()
    flushSync()
}

beforeEach(() => {
    globalFetchMock.mockReset()
    const state = $state({ risuBardSourceReranker: defaultRisuBardSourceRerankerSettings() })
    dbState.db = state
})

afterEach(async () => {
    if (component) await unmount(component)
    document.body.innerHTML = ''
    component = undefined
})

function findButton(label: string): HTMLButtonElement {
    const button = [...document.querySelectorAll<HTMLButtonElement>('button')]
        .find(el => el.textContent?.trim() === label)
    expect(button).not.toBeUndefined()
    return button!
}

function setPresetName(name: string) {
    const input = document.querySelector<HTMLInputElement>('input[placeholder="프리셋 이름"]')!
    expect(input).not.toBeNull()
    input.value = name
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
}

test('manages user-saved presets independently per mode (save, load, overwrite, delete)', () => {
    dbState.db.risuBardSourceReranker = {
        ...defaultRisuBardSourceRerankerSettings(),
        method: 'reranker',
        url: 'https://openrouter.ai/api/v1',
        key: 'rerank-secret',
        model: 'mongodb/rerank-2.5',
        minScore: 0.1,
    }
    component = mount(RisuBardSourceRerankerSettings, { target: document.body })
    flushSync()

    // Overwrite/Delete are disabled until a preset is saved and selected
    expect(findButton('덮어쓰기').disabled).toBe(true)
    expect(findButton('삭제').disabled).toBe(true)

    // Save first reranker preset
    setPresetName('OR 2.5')
    findButton('새로 저장').click()
    flushSync()
    expect(dbState.db.risuBardSourceReranker?.presets.reranker).toHaveLength(1)
    expect(document.querySelector('[data-testid="source-reranker-preset-notice"]')?.textContent).toContain('OR 2.5')
    expect(findButton('덮어쓰기').disabled).toBe(false)
    expect(findButton('삭제').disabled).toBe(false)

    // Modify fields and save a second reranker preset
    dbState.db.risuBardSourceReranker!.url = 'https://api.cohere.com/v2'
    dbState.db.risuBardSourceReranker!.model = 'rerank-v3.5'
    setPresetName('Cohere 3.5')
    findButton('새로 저장').click()
    flushSync()
    expect(dbState.db.risuBardSourceReranker?.presets.reranker).toHaveLength(2)

    // Load first preset back from dropdown
    selectOption('저장된 프리셋 선택', 'OR 2.5')
    expect(dbState.db.risuBardSourceReranker?.url).toBe('https://openrouter.ai/api/v1')
    expect(dbState.db.risuBardSourceReranker?.model).toBe('mongodb/rerank-2.5')

    // Overwrite selected preset with new minScore and updated name
    dbState.db.risuBardSourceReranker!.minScore = 0.25
    setPresetName('OR 2.5 엄격')
    findButton('덮어쓰기').click()
    flushSync()
    expect(dbState.db.risuBardSourceReranker?.presets.reranker[0].name).toBe('OR 2.5 엄격')
    expect(dbState.db.risuBardSourceReranker?.presets.reranker[0].minScore).toBe(0.25)

    // Switch to Decisions API (Vertex AI): presets list is isolated and empty
    selectOption('과거 원문 재순위 방식', 'Decisions API (Vertex AI)')
    expect(dbState.db.risuBardSourceReranker?.method).toBe('decisions')
    expect(dbState.db.risuBardSourceReranker?.decisionsProvider).toBe('vertex')
    expect(document.querySelector('textarea')).not.toBeNull()
    expect(findButton('덮어쓰기').disabled).toBe(true)

    dbState.db.risuBardSourceReranker!.decisionsProfiles.vertex.projectId = 'gcp-proj'
    dbState.db.risuBardSourceReranker!.decisionsProfiles.vertex.model = 'gemini-decision-2'
    setPresetName('Vertex 기본')
    findButton('새로 저장').click()
    flushSync()
    expect(dbState.db.risuBardSourceReranker?.presets.vertex).toHaveLength(1)

    // Switch back to 리랭커 API: reranker fields & presets remain untouched, then delete selected preset
    selectOption('과거 원문 재순위 방식', '리랭커 API')
    expect(dbState.db.risuBardSourceReranker?.model).toBe('mongodb/rerank-2.5')
    expect(dbState.db.risuBardSourceReranker?.key).toBe('rerank-secret')
    findButton('삭제').click()
    flushSync()
    expect(dbState.db.risuBardSourceReranker?.presets.reranker).toHaveLength(1)
    expect(dbState.db.risuBardSourceReranker?.presets.reranker[0].name).toBe('Cohere 3.5')
    expect(dbState.db.risuBardSourceReranker?.presets.vertex).toHaveLength(1)
})

test('runs a minimal connection test and shows success or error feedback', async () => {
    const base = defaultRisuBardSourceRerankerSettings()
    dbState.db.risuBardSourceReranker = {
        ...base,
        method: 'decisions',
        decisionsProvider: 'openrouter',
        decisionsProfiles: {
            ...base.decisionsProfiles,
            openrouter: {
                url: 'https://openrouter.ai/api/v1',
                key: 'or-test-key',
                model: 'google/gemini-decision-2',
                minScore: 0.3,
            },
        },
    }
    globalFetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { answers: { ping: { type: 'noul', noul: 0.97 } } },
    })

    component = mount(RisuBardSourceRerankerSettings, { target: document.body })
    flushSync()

    const button = [...document.querySelectorAll<HTMLButtonElement>('button')]
        .find(el => el.textContent?.includes('연결 테스트'))!
    expect(button).not.toBeUndefined()
    button.click()
    await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="source-reranker-test-result"]')?.textContent).toContain('연결 성공')
    })
    expect(document.querySelector('[data-testid="source-reranker-test-result"]')?.textContent).toContain('0.970')
    expect(globalFetchMock).toHaveBeenCalledWith(
        'https://openrouter.ai/api/v1/decisions',
        expect.objectContaining({
            headers: { Authorization: 'Bearer or-test-key' },
            body: expect.objectContaining({ model: 'google/gemini-decision-2', state: 'ping' }),
        }),
    )

    // Switching mode clears stale test result
    selectOption('과거 원문 재순위 방식', 'Decisions API (Google AI Studio)')
    expect(document.querySelector('[data-testid="source-reranker-test-result"]')).toBeNull()

    // Error state surfaces clearly
    const retryButton = [...document.querySelectorAll<HTMLButtonElement>('button')]
        .find(el => el.textContent?.includes('연결 테스트'))!
    retryButton.click()
    await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="source-reranker-test-result"]')?.textContent).toContain('연결 실패')
    })
})
