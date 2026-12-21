import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { writable } from 'svelte/store'
import { RisuBardWikiTab } from 'src/ts/routing'

const { wikiSubmenu } = vi.hoisted(() => ({
    wikiSubmenu: { store: null as any },
}))

vi.mock('../SettingRenderer.svelte', async () => ({ default: (await import('./CommonSettingsRenderer.fixture.svelte')).default }))
vi.mock('./RisuBardWikiPromptSettings.svelte', async () => ({ default: (await import('./CommonSettingsRenderer.fixture.svelte')).default }))
vi.mock('src/ts/stores.svelte', async (importOriginal) => {
    const actual = await importOriginal<typeof import('src/ts/stores.svelte')>()
    wikiSubmenu.store = writable(0)
    return {
        ...actual,
        DBState: { db: {} },
        RisuBardWikiSubmenuIndex: wikiSubmenu.store,
    }
})

import RisuBardCommonSettings from './RisuBardCommonSettings.svelte'

let component: ReturnType<typeof mount>
afterEach(async () => {
    if (component) await unmount(component)
    wikiSubmenu.store?.set(RisuBardWikiTab.Response)
    document.body.replaceChildren()
    vi.restoreAllMocks()
})

describe('BardWiki consolidated settings tabs', () => {
    it('renders four prominent top-level tabs and switches sections cleanly', async () => {
        component = mount(RisuBardCommonSettings, { target: document.body })
        await tick()

        const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
        expect(tabs).toHaveLength(4)
        expect(document.querySelector('[data-test-renderer][data-compact="true"]')).not.toBeNull()

        tabs[RisuBardWikiTab.Analysis].click()
        await tick()
        expect(document.querySelector('[data-setting-id="risubard.embedding"]')).not.toBeNull()

        tabs[RisuBardWikiTab.Writing].click()
        await tick()
        expect(document.querySelector('[data-setting-id="risubard.common.wikiWritingLanguage"]')).not.toBeNull()
    })
})
