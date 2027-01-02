import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { writable } from 'svelte/store'

const availableLegacyIds = vi.hoisted(() => new Set<string>(['xcustom:::1', 'pluginmodel:::umi-pro']))

vi.mock('src/ts/stores.svelte', async (importOriginal) => {
    const actual = await importOriginal<typeof import('src/ts/stores.svelte')>()
    return {
        ...actual,
        isTouchDevice: writable(false),
    }
})

vi.mock('src/ts/model/modellist', async (importOriginal) => {
    const actual = await importOriginal<typeof import('src/ts/model/modellist')>()
    return {
        ...actual,
        hasLegacyModel: (id?: string | null) => Boolean(id && availableLegacyIds.has(id)),
    }
})

import { DBState } from 'src/ts/stores.svelte'
import RisuBardWikiModelSettings from './RisuBardWikiModelSettings.svelte'

let mounted: ReturnType<typeof mount> | null = null

beforeEach(() => {
    DBState.db.risuBardModelMode = 'memory'
    DBState.db.risuBardModelPresetId = ''
    DBState.db.risuBardLegacyModelId = ''
    DBState.db.modelPresets = [{
        id: 'p-wiki',
        name: 'Wiki Gemini',
        profileSnapshot: { id: 'p', provider: 'google', name: 'Wiki Gemini', schema: [] },
        userValues: {},
    } as any]
})

afterEach(async () => {
    if (mounted) {
        await unmount(mounted)
        mounted = null
    }
    document.body.replaceChildren()
})

describe('RisuBardWikiModelSettings', () => {
    it('supports all four worker model modes and shows fallback warnings for missing selections', async () => {
        mounted = mount(RisuBardWikiModelSettings, { target: document.body })
        await tick()

        const select = document.querySelector<HTMLSelectElement>('select')!
        expect([...select.options].map((option) => option.value)).toEqual(['memory', 'model', 'preset', 'legacy'])
        expect(document.querySelector('[data-wiki-model-picker]')).toBeNull()
        expect(document.querySelector('[data-wiki-model-fallback-warning]')).toBeNull()

        select.value = 'preset'
        select.dispatchEvent(new Event('change', { bubbles: true }))
        await tick()

        expect(DBState.db.risuBardModelMode).toBe('preset')
        expect(document.querySelector('[data-wiki-model-picker="preset"]')).not.toBeNull()
        expect(document.querySelector('[data-wiki-model-fallback-warning]')).not.toBeNull()

        DBState.db.risuBardModelPresetId = 'p-wiki'
        await tick()
        expect(document.querySelector('[data-wiki-model-fallback-warning]')).toBeNull()

        select.value = 'legacy'
        select.dispatchEvent(new Event('change', { bubbles: true }))
        await tick()

        expect(DBState.db.risuBardModelMode).toBe('legacy')
        expect(document.querySelector('[data-wiki-model-picker="legacy"]')).not.toBeNull()
        expect(document.querySelector('[data-wiki-model-fallback-warning]')).not.toBeNull()

        DBState.db.risuBardLegacyModelId = 'pluginmodel:::umi-pro'
        await tick()
        expect(document.querySelector('[data-wiki-model-fallback-warning]')).toBeNull()

        DBState.db.risuBardLegacyModelId = 'pluginmodel:::disabled-umi'
        await tick()
        expect(document.querySelector('[data-wiki-model-fallback-warning]')).not.toBeNull()

        select.value = 'memory'
        select.dispatchEvent(new Event('change', { bubbles: true }))
        await tick()
        expect(document.querySelector('[data-wiki-model-picker]')).toBeNull()
        expect(document.querySelector('[data-wiki-model-fallback-warning]')).toBeNull()
    })
})
