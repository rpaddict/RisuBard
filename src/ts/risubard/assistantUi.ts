import { tick } from 'svelte'
import type MarkdownIt from 'markdown-it'
import DOMPurify from 'dompurify'
import { markStrongForCjk, STRONG_CLOSE_MARK, STRONG_OPEN_MARK } from './promptAssistant'

export function renderSanitizedAssistantMarkdown(markdown: MarkdownIt, text: string): string {
    const html = markdown.render(markStrongForCjk(text))
        .replaceAll(STRONG_OPEN_MARK, '<strong>')
        .replaceAll(STRONG_CLOSE_MARK, '</strong>')
    return DOMPurify.sanitize(html)
}

export interface AssistantScrollAnchor {
    messageId: string
    offset: number
}

export interface AssistantScrollController {
    saveNow(): void
    remember(): void
    restore(): Promise<void>
    stopFollowing(): void
}

export function createAssistantScrollController(options: {
    storageKey: string
    getProjectId: () => string | null | undefined
    getLogElement: () => HTMLElement | undefined
}): AssistantScrollController {
    let scrollTimer: ReturnType<typeof setTimeout> | undefined
    let stopFollowingAnchor: (() => void) | undefined

    function readAnchors(): Record<string, AssistantScrollAnchor> {
        try {
            const value = JSON.parse(localStorage.getItem(options.storageKey) ?? '{}')
            return value && typeof value === 'object' ? value : {}
        } catch {
            return {}
        }
    }

    function writeAnchor(projectId: string, anchor: AssistantScrollAnchor): void {
        try {
            const anchors = readAnchors()
            anchors[projectId] = anchor
            localStorage.setItem(options.storageKey, JSON.stringify(anchors))
        } catch {}
    }

    function saveNow(): void {
        clearTimeout(scrollTimer)
        const projectId = options.getProjectId()
        const log = options.getLogElement()
        if (!projectId || !log || log.clientHeight === 0) return
        const top = log.scrollTop
        let anchor: HTMLElement | undefined
        for (const item of log.querySelectorAll<HTMLElement>('[data-message-id]')) {
            anchor = item
            if (item.offsetTop + item.offsetHeight > top) break
        }
        if (anchor?.dataset.messageId) {
            writeAnchor(projectId, { messageId: anchor.dataset.messageId, offset: top - anchor.offsetTop })
        }
    }

    function remember(): void {
        clearTimeout(scrollTimer)
        // A timer, not requestAnimationFrame: frames pause while the page is in the background.
        scrollTimer = setTimeout(saveNow, 150)
    }

    function stopFollowing(): void {
        stopFollowingAnchor?.()
    }

    async function restore(): Promise<void> {
        await tick()
        stopFollowingAnchor?.()
        const projectId = options.getProjectId()
        const log = options.getLogElement()
        if (!projectId || !log || log.clientHeight === 0) return
        const saved = readAnchors()[projectId]
        const apply = () => {
            const items = log.querySelectorAll<HTMLElement>('[data-message-id]')
            const target = saved ? [...items].find((item) => item.dataset.messageId === saved.messageId) : undefined
            if (target && saved) {
                log.scrollTop = target.offsetTop + saved.offset
            } else {
                const last = items[items.length - 1]
                log.scrollTop = last ? last.offsetTop - parseFloat(getComputedStyle(log).paddingTop) : 0
            }
        }
        apply()
        const observer = new ResizeObserver(() => {
            if (options.getProjectId() === projectId) apply()
        })
        for (const child of log.children) observer.observe(child)
        const userEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
        const stop = () => {
            observer.disconnect()
            clearTimeout(timer)
            for (const name of userEvents) log.removeEventListener(name, stop)
            if (stopFollowingAnchor === stop) stopFollowingAnchor = undefined
        }
        const timer = setTimeout(stop, 1500)
        for (const name of userEvents) log.addEventListener(name, stop, { passive: true })
        stopFollowingAnchor = stop
    }

    return {
        saveNow,
        remember,
        restore,
        stopFollowing,
    }
}
