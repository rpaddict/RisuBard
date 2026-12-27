export interface GuiReloadContext {
    idx: number
    totalLength: number
    firstMessage?: boolean
    isTriggerSource?: boolean
    element?: HTMLElement | null
    viewportHeight?: number
}

export interface DeferredGuiReloadEntry {
    idx: number
    element?: HTMLElement | null
    flush: () => void
}

export interface DeferredGuiReloadScheduler {
    schedule: (token: object, entry: DeferredGuiReloadEntry) => void
    cancel: (token: object) => void
    flushAll: () => void
    pendingCount: () => number
}

export interface DeferredGuiReloadSchedulerOptions {
    scheduleSlice?: (callback: () => void) => () => void
    createObserver?: (onIntersect: (element: HTMLElement) => void) => {
        observe: (element: HTMLElement) => void
        unobserve: (element: HTMLElement) => void
        disconnect: () => void
    } | null
}

const VIEWPORT_MARGIN_PX = 250
const OBSERVER_ROOT_MARGIN = '300px 0px'
const OVERLAY_OR_STYLE_SELECTOR = 'style, dialog[open], [style*="fixed"]'

export function hasGlobalOrOverlayDom(element: HTMLElement | null | undefined): boolean {
    if (!element) return false
    return element.querySelector(OVERLAY_OR_STYLE_SELECTOR) !== null
}

export function isNearViewport(element: HTMLElement | null | undefined, viewportHeight?: number): boolean {
    if (!element || typeof window === 'undefined') return true
    const rect = element.getBoundingClientRect()
    // Headless DOMs (happy-dom, jsdom) and pre-layout elements report an all-zero rect.
    // Treat them as visible so tests and initial renders never defer unexpectedly.
    if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.bottom === 0) {
        return true
    }
    const height = viewportHeight ?? window.innerHeight ?? 0
    if (height <= 0) return true
    return rect.bottom >= -VIEWPORT_MARGIN_PX && rect.top <= height + VIEWPORT_MARGIN_PX
}

export function shouldApplyGuiReloadImmediately(ctx: GuiReloadContext): boolean {
    if (ctx.isTriggerSource) return true
    if (ctx.firstMessage || ctx.idx < 0) return true
    if (ctx.totalLength > 0 && ctx.idx >= ctx.totalLength - 2) return true
    if (!ctx.element) return true
    if (hasGlobalOrOverlayDom(ctx.element)) return true
    return isNearViewport(ctx.element, ctx.viewportHeight)
}

function defaultScheduleSlice(callback: () => void): () => void {
    let cancelled = false
    let rafId: number | null = null
    let idleId: number | null = null
    let timerId: ReturnType<typeof setTimeout> | null = null

    const run = () => {
        if (cancelled) return
        callback()
    }

    const scheduleIdle = () => {
        if (cancelled) return
        if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
            idleId = window.requestIdleCallback(run, { timeout: 120 })
        } else {
            timerId = setTimeout(run, 16)
        }
    }

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(scheduleIdle)
    } else {
        timerId = setTimeout(run, 16)
    }

    return () => {
        cancelled = true
        if (rafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
            window.cancelAnimationFrame(rafId)
        }
        if (idleId !== null && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
            window.cancelIdleCallback(idleId)
        }
        if (timerId !== null) {
            clearTimeout(timerId)
        }
    }
}

function defaultCreateObserver(onIntersect: (element: HTMLElement) => void) {
    if (typeof IntersectionObserver === 'undefined') return null
    const observer = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (entry.isIntersecting) {
                    onIntersect(entry.target as HTMLElement)
                }
            }
        },
        { rootMargin: OBSERVER_ROOT_MARGIN },
    )
    return {
        observe: (element: HTMLElement) => observer.observe(element),
        unobserve: (element: HTMLElement) => observer.unobserve(element),
        disconnect: () => observer.disconnect(),
    }
}

/**
 * Schedules GUI reloads for off-screen older messages one slice at a time so visible
 * messages paint immediately without leaving stale DOM behind. Rapid reload waves
 * coalesce per message, and scrolling near a pending message flushes it immediately.
 */
export function createDeferredGuiReloadScheduler(
    options: DeferredGuiReloadSchedulerOptions = {},
): DeferredGuiReloadScheduler {
    const scheduleSlice = options.scheduleSlice ?? defaultScheduleSlice
    const createObserver = options.createObserver ?? defaultCreateObserver
    const pending = new Map<object, DeferredGuiReloadEntry>()
    const tokenByElement = new Map<HTMLElement, object>()
    let observer: ReturnType<typeof defaultCreateObserver> | undefined
    let cancelSlice: (() => void) | null = null

    function ensureObserver() {
        if (observer === undefined) {
            observer = createObserver((element) => {
                const token = tokenByElement.get(element)
                if (!token) return
                flushToken(token)
            })
        }
        return observer
    }

    function detachElement(token: object, entry: DeferredGuiReloadEntry | undefined) {
        const el = entry?.element
        if (!el) return
        if (tokenByElement.get(el) === token) {
            tokenByElement.delete(el)
        }
        observer?.unobserve(el)
    }

    function stopSliceIfIdle() {
        if (pending.size === 0 && cancelSlice) {
            cancelSlice()
            cancelSlice = null
        }
    }

    function flushToken(token: object) {
        const entry = pending.get(token)
        if (!entry) return
        pending.delete(token)
        detachElement(token, entry)
        stopSliceIfIdle()
        entry.flush()
    }

    function pickNewestToken(): object | null {
        let bestToken: object | null = null
        let bestIdx = -Infinity
        for (const [token, entry] of pending) {
            if (entry.idx >= bestIdx) {
                bestIdx = entry.idx
                bestToken = token
            }
        }
        return bestToken
    }

    function ensureSliceScheduled() {
        if (cancelSlice || pending.size === 0) return
        cancelSlice = scheduleSlice(() => {
            cancelSlice = null
            const nextToken = pickNewestToken()
            if (nextToken) {
                flushToken(nextToken)
            }
            if (pending.size > 0) {
                ensureSliceScheduled()
            }
        })
    }

    return {
        schedule(token, entry) {
            const existing = pending.get(token)
            if (existing && existing.element !== entry.element) {
                detachElement(token, existing)
            }
            pending.set(token, entry)
            if (entry.element) {
                const obs = ensureObserver()
                if (obs && tokenByElement.get(entry.element) !== token) {
                    tokenByElement.set(entry.element, token)
                    obs.observe(entry.element)
                }
            }
            ensureSliceScheduled()
        },
        cancel(token) {
            const existing = pending.get(token)
            if (!existing) return
            pending.delete(token)
            detachElement(token, existing)
            stopSliceIfIdle()
        },
        flushAll() {
            if (cancelSlice) {
                cancelSlice()
                cancelSlice = null
            }
            while (pending.size > 0) {
                const nextToken = pickNewestToken()
                if (!nextToken) break
                flushToken(nextToken)
            }
        },
        pendingCount() {
            return pending.size
        },
    }
}

export const defaultGuiReloadScheduler = createDeferredGuiReloadScheduler()
