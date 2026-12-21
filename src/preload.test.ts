import { afterEach, describe, expect, it, vi } from 'vitest'
import { preLoadCheck, reloadWithoutUnloadPrompt } from './preload'

describe('preload beforeunload guard', () => {
    const originalWindow = globalThis.window
    const originalLocation = globalThis.location

    afterEach(() => {
        Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true })
        Object.defineProperty(globalThis, 'location', { value: originalLocation, configurable: true, writable: true })
    })

    it('blocks generic unload but allows intentional app-driven reloads without prompting', () => {
        const fakeWindow = new EventTarget() as unknown as Window
        const reload = vi.fn(() => {
            const unloadDuringReload = new Event('beforeunload', { cancelable: true })
            fakeWindow.dispatchEvent(unloadDuringReload)
            expect(unloadDuringReload.defaultPrevented).toBe(false)
        })
        Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true })
        Object.defineProperty(globalThis, 'location', { value: { reload }, configurable: true, writable: true })

        preLoadCheck()

        const genericUnload = new Event('beforeunload', { cancelable: true })
        fakeWindow.dispatchEvent(genericUnload)
        expect(genericUnload.defaultPrevented).toBe(true)

        reloadWithoutUnloadPrompt()
        expect(reload).toHaveBeenCalledOnce()
    })
})
