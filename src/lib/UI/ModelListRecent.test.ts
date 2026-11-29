import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import ModelList from './ModelList.svelte'
import { readRecentModels } from 'src/ts/model/recentModels'

vi.mock('src/ts/stores.svelte', () => ({
    DBState: { db: { customModels: [] } },
}))
vi.mock('src/ts/horde/getModels', () => ({
    getHordeModels: vi.fn(async () => []),
}))
vi.mock('src/lang', () => ({
    language: new Proxy({}, { get: (_, key) => String(key) }),
}))
vi.mock('src/ts/model/modellist', () => ({
    getModelList: () => [],
    getModelInfo: (id?: string | null) => ({
        id: id ?? '',
        name: id || 'None',
        shortName: id || 'None',
        fullName: id || 'None',
    }),
}))

let components: ReturnType<typeof mount>[] = []

beforeEach(() => {
    localStorage.clear()
})

afterEach(async () => {
    for (const component of components) {
        await unmount(component)
    }
    components = []
    document.body.replaceChildren()
})

describe('ModelList recent models flyout trigger', () => {
    test('renders separate flyout triggers and records recent history per slot', async () => {
        const main = mount(ModelList, {
            target: document.body,
            props: { compact: true, recentSlot: 'main', titleLabel: 'Main', value: 'claude-sonnet' },
        })
        const sub = mount(ModelList, {
            target: document.body,
            props: { compact: true, recentSlot: 'sub', titleLabel: 'Sub', value: 'gemini-flash' },
        })
        components.push(main, sub)
        await tick()

        const mainTrigger = document.querySelector('[data-model-recent-trigger="main"]')
        const subTrigger = document.querySelector('[data-model-recent-trigger="sub"]')
        expect(mainTrigger).not.toBeNull()
        expect(subTrigger).not.toBeNull()
        expect(mainTrigger?.textContent?.trim()).toBe('claude-sonnet')
        expect(subTrigger?.textContent?.trim()).toBe('gemini-flash')

        expect(readRecentModels('main')).toEqual(['claude-sonnet'])
        expect(readRecentModels('sub')).toEqual(['gemini-flash'])
    })
})
