import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import RisuBardSaveLoadShortcuts from './RisuBardSaveLoadShortcuts.svelte'

let mounted: ReturnType<typeof mount> | undefined

afterEach(async () => {
    if (mounted) {
        await unmount(mounted)
        mounted = undefined
    }
    document.body.replaceChildren()
})

function renderToolbar(overrides: Record<string, unknown> = {}) {
    const callbacks = {
        onSave: vi.fn(),
        onLoad: vi.fn(),
        onQuickSave: vi.fn(),
        onQuickLoad: vi.fn(),
        onJumpPage: vi.fn(),
        onJumpTurn: vi.fn(),
        onPreviousPage: vi.fn(),
        onNextPage: vi.fn(),
        onFindReplace: vi.fn(),
        onCloseQuickCheckpoint: vi.fn(),
        ...overrides,
    }
    mounted = mount(RisuBardSaveLoadShortcuts, {
        target: document.body,
        props: {
            page: 3,
            turn: 21,
            pageCount: 3,
            currentPage: 3,
            turnCount: 24,
            ...callbacks,
        } as never,
    })
    return callbacks
}

describe('RisuBardSaveLoadShortcuts compact page/turn popover', () => {
    it('shows compact page controls in the toolbar and keeps the jump popover closed initially', async () => {
        const callbacks = renderToolbar()
        await tick()

        expect(document.querySelector('[data-chat-page-summary]')?.textContent?.trim()).toBe('3/3')
        expect(document.querySelector('[data-chat-jump-popover]')).toBeNull()
        expect(document.querySelector<HTMLButtonElement>('[data-chat-page-previous]')?.disabled).toBe(false)
        expect(document.querySelector<HTMLButtonElement>('[data-chat-page-next]')?.disabled).toBe(true)

        document.querySelector<HTMLButtonElement>('[data-chat-page-previous]')?.click()
        expect(callbacks.onPreviousPage).toHaveBeenCalledOnce()
    })

    it('opens the popover on chip click, runs page/turn/quick jumps, and closes afterward', async () => {
        const callbacks = renderToolbar({ currentPage: 2, page: 2, pageCount: 3, turn: 15, turnCount: 24 })
        await tick()

        document.querySelector<HTMLButtonElement>('[data-chat-jump-trigger]')?.click()
        await tick()
        expect(document.querySelector('[data-chat-jump-popover]')).not.toBeNull()

        document.querySelector<HTMLButtonElement>('[data-chat-page-jump-button]')?.click()
        await vi.waitFor(() => {
            expect(callbacks.onJumpPage).toHaveBeenCalledOnce()
            expect(document.querySelector('[data-chat-jump-popover]')).toBeNull()
        })

        document.querySelector<HTMLButtonElement>('[data-chat-jump-trigger]')?.click()
        await tick()
        document.querySelector<HTMLButtonElement>('[data-chat-page-turn-jump-button]')?.click()
        await vi.waitFor(() => {
            expect(callbacks.onJumpTurn).toHaveBeenCalledOnce()
            expect(document.querySelector('[data-chat-jump-popover]')).toBeNull()
        })

        document.querySelector<HTMLButtonElement>('[data-chat-jump-trigger]')?.click()
        await tick()
        document.querySelector<HTMLButtonElement>('[data-chat-page-first]')?.click()
        await vi.waitFor(() => {
            expect(callbacks.onJumpPage).toHaveBeenCalledTimes(2)
            expect(document.querySelector('[data-chat-jump-popover]')).toBeNull()
        })
    })

    it('closes the jump popover on Escape and hides arrows on single-page chats', async () => {
        renderToolbar({ pageCount: 1, currentPage: 1, page: 1, turn: 5, turnCount: 8 })
        await tick()

        expect(document.querySelector('[data-chat-page-previous]')).toBeNull()
        expect(document.querySelector('[data-chat-page-next]')).toBeNull()
        expect(document.querySelector('[data-chat-page-summary]')?.textContent?.trim()).toBe('T8')

        document.querySelector<HTMLButtonElement>('[data-chat-jump-trigger]')?.click()
        await tick()
        expect(document.querySelector('[data-chat-jump-popover]')).not.toBeNull()

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await tick()
        expect(document.querySelector('[data-chat-jump-popover]')).toBeNull()
    })
})
