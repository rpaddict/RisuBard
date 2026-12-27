// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import {
    createDeferredGuiReloadScheduler,
    shouldApplyGuiReloadImmediately,
} from './guiReloadScheduler'

function mockElement(rect: Partial<DOMRect>, html = '<div>plain message</div>'): HTMLElement {
    const el = document.createElement('span')
    el.innerHTML = html
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: rect.top ?? 0,
        width: rect.width ?? 600,
        height: rect.height ?? 200,
        top: rect.top ?? 0,
        bottom: rect.bottom ?? (rect.top ?? 0) + (rect.height ?? 200),
        left: 0,
        right: rect.width ?? 600,
        toJSON: () => ({}),
    } as DOMRect)
    return el
}

describe('shouldApplyGuiReloadImmediately', () => {
    it('defers genuinely off-screen older messages with plain HTML', () => {
        const offscreen = mockElement({ top: -900, bottom: -700, width: 600, height: 200 })
        expect(shouldApplyGuiReloadImmediately({
            idx: 3,
            totalLength: 30,
            element: offscreen,
            viewportHeight: 800,
        })).toBe(false)
    })

    it('keeps visible and near-viewport messages immediate', () => {
        const visible = mockElement({ top: 100, bottom: 300, width: 600, height: 200 })
        const nearTop = mockElement({ top: -400, bottom: -200, width: 600, height: 200 })
        expect(shouldApplyGuiReloadImmediately({
            idx: 3,
            totalLength: 30,
            element: visible,
            viewportHeight: 800,
        })).toBe(true)
        expect(shouldApplyGuiReloadImmediately({
            idx: 3,
            totalLength: 30,
            element: nearTop,
            viewportHeight: 800,
        })).toBe(true)
    })

    it('keeps trigger source, first message, and latest two messages immediate even when off-screen', () => {
        const offscreen = mockElement({ top: -900, bottom: -700, width: 600, height: 200 })
        expect(shouldApplyGuiReloadImmediately({
            idx: 3,
            totalLength: 30,
            isTriggerSource: true,
            element: offscreen,
            viewportHeight: 800,
        })).toBe(true)
        expect(shouldApplyGuiReloadImmediately({
            idx: -1,
            totalLength: 30,
            firstMessage: true,
            element: offscreen,
            viewportHeight: 800,
        })).toBe(true)
        expect(shouldApplyGuiReloadImmediately({
            idx: 28,
            totalLength: 30,
            element: offscreen,
            viewportHeight: 800,
        })).toBe(true)
    })

    it('keeps off-screen messages containing <style>, fixed overlays, or open dialogs immediate', () => {
        const withStyle = mockElement({ top: -900, bottom: -700 }, '<style>.x-risu-hud{color:red}</style>')
        const withFixed = mockElement({ top: -900, bottom: -700 }, '<div style="position: fixed; top: 0">HUD</div>')
        const withDialog = mockElement({ top: -900, bottom: -700 }, '<dialog open>Modal</dialog>')
        for (const element of [withStyle, withFixed, withDialog]) {
            expect(shouldApplyGuiReloadImmediately({
                idx: 3,
                totalLength: 30,
                element,
                viewportHeight: 800,
            })).toBe(true)
        }
    })

    it('treats unmeasured all-zero rects as immediate so headless tests never stall', () => {
        const unmeasured = mockElement({ top: 0, bottom: 0, width: 0, height: 0 })
        expect(shouldApplyGuiReloadImmediately({
            idx: 3,
            totalLength: 30,
            element: unmeasured,
            viewportHeight: 800,
        })).toBe(true)
    })
})

describe('createDeferredGuiReloadScheduler', () => {
    it('drains off-screen messages newest-first one slice at a time and coalesces repeated reloads', () => {
        const queuedSlices: Array<() => void> = []
        const scheduler = createDeferredGuiReloadScheduler({
            scheduleSlice: (cb) => {
                queuedSlices.push(cb)
                return () => {
                    const idx = queuedSlices.indexOf(cb)
                    if (idx >= 0) queuedSlices.splice(idx, 1)
                }
            },
            createObserver: () => null,
        })

        const flushed: string[] = []
        const tokenOld = {}
        const tokenMid = {}
        const tokenNew = {}

        scheduler.schedule(tokenOld, { idx: 2, flush: () => flushed.push('old-v1') })
        scheduler.schedule(tokenNew, { idx: 15, flush: () => flushed.push('new-v1') })
        scheduler.schedule(tokenMid, { idx: 8, flush: () => flushed.push('mid-v1') })
        // Rapid second reload coalesces into the same pending entry.
        scheduler.schedule(tokenMid, { idx: 8, flush: () => flushed.push('mid-v2') })

        expect(scheduler.pendingCount()).toBe(3)
        expect(queuedSlices).toHaveLength(1)

        queuedSlices.shift()!()
        expect(flushed).toEqual(['new-v1'])
        expect(queuedSlices).toHaveLength(1)

        queuedSlices.shift()!()
        expect(flushed).toEqual(['new-v1', 'mid-v2'])
        expect(queuedSlices).toHaveLength(1)

        queuedSlices.shift()!()
        expect(flushed).toEqual(['new-v1', 'mid-v2', 'old-v1'])
        expect(scheduler.pendingCount()).toBe(0)
        expect(queuedSlices).toHaveLength(0)
    })

    it('flushes immediately when IntersectionObserver reports an off-screen message entering view', () => {
        const queuedSlices: Array<() => void> = []
        let triggerIntersect: ((el: HTMLElement) => void) | null = null
        const observed = new Set<HTMLElement>()
        const scheduler = createDeferredGuiReloadScheduler({
            scheduleSlice: (cb) => {
                queuedSlices.push(cb)
                return () => {
                    const idx = queuedSlices.indexOf(cb)
                    if (idx >= 0) queuedSlices.splice(idx, 1)
                }
            },
            createObserver: (onIntersect) => {
                triggerIntersect = onIntersect
                return {
                    observe: (el) => observed.add(el),
                    unobserve: (el) => observed.delete(el),
                    disconnect: () => observed.clear(),
                }
            },
        })

        const el = document.createElement('span')
        const flush = vi.fn()
        scheduler.schedule({}, { idx: 1, element: el, flush })

        expect(observed.has(el)).toBe(true)
        triggerIntersect!(el)

        expect(flush).toHaveBeenCalledTimes(1)
        expect(observed.has(el)).toBe(false)
        expect(scheduler.pendingCount()).toBe(0)
        expect(queuedSlices).toHaveLength(0)
    })

    it('cancels pending work cleanly on unmount', () => {
        const queuedSlices: Array<() => void> = []
        const scheduler = createDeferredGuiReloadScheduler({
            scheduleSlice: (cb) => {
                queuedSlices.push(cb)
                return () => {
                    const idx = queuedSlices.indexOf(cb)
                    if (idx >= 0) queuedSlices.splice(idx, 1)
                }
            },
            createObserver: () => null,
        })

        const token = {}
        const flush = vi.fn()
        scheduler.schedule(token, { idx: 4, flush })
        scheduler.cancel(token)

        expect(scheduler.pendingCount()).toBe(0)
        expect(queuedSlices).toHaveLength(0)
        expect(flush).not.toHaveBeenCalled()
    })
})
