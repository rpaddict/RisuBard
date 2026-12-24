import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const chats = () => readFileSync('src/lib/ChatScreens/Chats.svelte', 'utf8')
const screen = () => readFileSync('src/lib/ChatScreens/DefaultChatScreen.svelte', 'utf8')
const shortcuts = () => readFileSync('src/lib/ChatScreens/RisuBardSaveLoadShortcuts.svelte', 'utf8')

describe('bounded chat-page UI connections', () => {
    it('mounts only an absolute end-exclusive page range', () => {
        const source = chats()
        expect(source).toContain('pageStart')
        expect(source).toContain('pageEnd')
        expect(source).toContain('let loadStart = pageEnd - 1')
        expect(source).toContain('let loadEnd = pageStart')
        expect(source).not.toContain('messages.length - loadPages')
    })

    it('uses explicit bounded navigation instead of cumulative scroll loading', () => {
        const source = screen()
        expect(source).toContain('data-chat-pagination')
        expect(source).toContain('data-chat-page-previous')
        expect(source).toContain('data-chat-page-next')
        expect(source).toContain('data-chat-page-latest')
        expect(source).toContain('getChatPageBounds')
        expect(source).toContain('getChatPageForMessage')
        expect(source).not.toMatch(/loadPages\s*\+=/)
    })

    it('keeps previous, compact summary trigger, and next in the composer toolbar and opens jump controls in a popover', () => {
        const source = screen()
        const toolbar = shortcuts()
        const compact = toolbar.indexOf('data-chat-jump-compact')
        const previous = toolbar.indexOf('data-chat-page-previous', compact)
        const trigger = toolbar.indexOf('data-chat-jump-trigger', compact)
        const next = toolbar.indexOf('data-chat-page-next', compact)
        const popover = toolbar.indexOf('data-chat-jump-popover')
        const pageJump = toolbar.indexOf('data-chat-page-jump')
        const turnJump = toolbar.indexOf('data-chat-turn-jump')

        expect([compact, previous, trigger, next, popover, pageJump, turnJump].every(index => index >= 0)).toBe(true)
        expect(compact).toBeLessThan(previous)
        expect(previous).toBeLessThan(trigger)
        expect(trigger).toBeLessThan(next)
        expect(popover).toBeLessThan(pageJump)
        expect(pageJump).toBeLessThan(turnJump)
        expect(source).toContain('{#if chatBounds.pageCount > 1 && !showSaveLoadToolbar}')
        expect(source).toContain('{#if showSaveLoadToolbar}')
        expect(source).toContain('onNextPage={() => selectChatPage(chatBounds.page + 1, chatBounds.page + 1 >= chatBounds.pageCount - 1)}')
    })

    it('keeps the side navigator compact and places the compact jump control at the toolbar right edge', () => {
        const source = screen()
        const navigator = source.slice(
            source.indexOf("DBState.db.nodeOnlyScrollButtonType !== 'off'"),
            source.indexOf('{#if showNewMessageButton}'),
        )
        const toolbar = shortcuts()
        const findReplace = toolbar.indexOf('data-chat-find-replace')
        const compact = toolbar.indexOf('data-chat-jump-compact')
        const pageJump = toolbar.indexOf('data-chat-page-jump')
        const turnJump = toolbar.indexOf('data-chat-turn-jump', pageJump)
        const jumpButton = toolbar.indexOf('data-chat-page-turn-jump-button', turnJump)

        expect(navigator).not.toContain('data-chat-page-jump')
        expect(navigator).not.toContain('data-chat-turn-jump')
        expect([findReplace, compact, pageJump, turnJump, jumpButton].every(index => index >= 0)).toBe(true)
        expect(findReplace).toBeLessThan(compact)
        expect(pageJump).toBeLessThan(turnJump)
        expect(turnJump).toBeLessThan(jumpButton)
        expect(toolbar).toContain('ArrowRightToLineIcon')
        expect(toolbar).toContain('onJumpPage')
        expect(toolbar).toContain('onJumpTurn')
        // The turn field takes the chat's own turn numbers, not a count within the page.
        expect(source).toContain('buildChatTurnNavigation(currentChat)')
        expect(source).toContain('turnCount={chatTurnNavigation.turnCount}')
        expect(source).toContain('resolveShownTurn(chatTurnNavigation, target, hiddenOocTurnIndices)')
    })

    it('passes stable response turn numbers into each rendered chat message', () => {
        const list = chats()
        const chat = readFileSync('src/lib/ChatScreens/Chat.svelte', 'utf8')

        expect(list).toContain('buildChatTurnNavigation(messages)')
        expect(list).toContain('turnNumber: turnNavigation.turnByMessageIndex.get(i)')
        expect(chat).toContain('data-chat-turn-reference="header"')
        expect(chat).toContain('data-chat-turn-reference="footer"')
    })

    it('opens a remounted or switched chat at the start of its latest message', () => {
        const source = screen()
        expect(source).not.toContain("from 'src/ts/chatViewSession'")
        expect(source).toContain('bind:this={chatScrollContainer}')
        expect(source).toContain('void scrollToLatestMessageStart(nextKey)')
        expect(source).toContain("scrollWithinContainer(latest, container, { block: 'start', behavior: 'instant' })")
    })

    it('never expands the mounted chat to infinity for screenshots', () => {
        const source = screen()
        expect(source).not.toContain('loadPages = Infinity')
        expect(source).toContain('chat-page-${chatBounds.page + 1}')
    })

    it('pins the first message to every chat page and defaults later pages to collapsed', () => {
        const source = screen()
        expect(source).toContain('let firstMessageCollapsed = $state(true)')
        expect(source).toContain('firstMessageCollapsed = true')
        expect(source).toContain('data-chat-pinned-first-message')
        expect(source).toContain('{#if chatBounds.page === 0 || !firstMessageCollapsed}')
    })

    it('places the later-page first-message toggle after the message content', () => {
        const source = screen()
        expect(source).toContain('{#if chatBounds.page > 0}')
        expect(source).toContain('data-chat-first-message-toggle')
        expect(source).toContain('aria-expanded={!firstMessageCollapsed}')
        expect(source).toContain('firstMessageCollapsed = !firstMessageCollapsed')
        expect(source.indexOf('id="chat-pinned-first-message-content"')).toBeLessThan(
            source.indexOf('data-chat-first-message-toggle')
        )
    })
})
