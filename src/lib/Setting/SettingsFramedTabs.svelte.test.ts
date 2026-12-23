import { describe, expect, test, beforeEach } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'
import AccessibilitySettings from './Pages/AccessibilitySettings.svelte'
import { AccessibilitySubmenuIndex, DBState } from 'src/ts/stores.svelte'
import { AccessibilityTab } from 'src/ts/routing'

describe('Settings framed tabs and Chat Controls Save tab', () => {
    beforeEach(() => {
        DBState.db = {
            sendKeyPC: 'enter',
            sendKeyMobile: 'button',
            chatUploadChunkEnabled: false,
            chatUploadChunkMiB: 8,
            externalChangeReview: false,
            risuBardAutosaveInterval: 1,
            risuBardAutosaveRetention: 8,
        } as any
        AccessibilitySubmenuIndex.set(AccessibilityTab.Editing)
        document.body.innerHTML = ''
    })

    test('renders tabs outside the framed scroll body, resets scrollTop on tab switch, and shows Save settings in the 5th tab', () => {
        const host = document.createElement('div')
        document.body.appendChild(host)
        const app = mount(AccessibilitySettings, { target: host })
        flushSync()

        try {
            const page = host.querySelector<HTMLElement>('[data-settings-page]')
            const header = host.querySelector<HTMLElement>('[data-settings-page-header]')
            const subheader = host.querySelector<HTMLElement>('[data-settings-page-subheader]')
            const body = host.querySelector<HTMLElement>('[data-settings-page-body]')
            const tabsBar = host.querySelector<HTMLElement>('[data-settings-section-tabs]')

            expect(page?.classList.contains('settings-standard-page--framed')).toBe(true)
            expect(header).not.toBeNull()
            expect(subheader).not.toBeNull()
            expect(body?.hasAttribute('data-settings-scroll-frame')).toBe(true)
            expect(tabsBar?.closest('[data-settings-page-subheader]')).toBe(subheader)
            expect(tabsBar?.closest('[data-settings-page-body]')).toBeNull()

            const tabButtons = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-settings-section-tabs] [role="tab"]'))
            expect(tabButtons).toHaveLength(5)

            // Simulate scrolling down inside the framed body, then switching to the Save tab
            body!.scrollTop = 420
            tabButtons[4].click()
            flushSync()

            expect(body!.scrollTop).toBe(0)
            const saveContainer = host.querySelector('[data-chat-save-settings]')
            expect(saveContainer).not.toBeNull()
            expect(saveContainer?.querySelector('[data-setting-id="risubard.common.chatUploadChunkEnabled"]')).not.toBeNull()
            expect(saveContainer?.querySelector('[data-setting-id="risubard.common.externalChangeReview"]')).not.toBeNull()
            expect(saveContainer?.querySelector('[data-setting-id="risubard.common.autosaveInterval"]')).not.toBeNull()
            expect(saveContainer?.querySelector('[data-setting-id="risubard.common.autosaveRetention"]')).not.toBeNull()
            expect(saveContainer?.querySelector('[data-setting-id="risubard.common.chatUploadChunkSize"]')).toBeNull()

            // Enabling chunked chat upload reveals the chunk size control
            DBState.db.chatUploadChunkEnabled = true
            flushSync()
            expect(saveContainer?.querySelector('[data-setting-id="risubard.common.chatUploadChunkSize"]')).not.toBeNull()
        } finally {
            unmount(app)
            host.remove()
        }
    })
})
