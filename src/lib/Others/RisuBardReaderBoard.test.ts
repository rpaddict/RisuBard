import { afterEach, describe, expect, test, vi } from 'vitest'
import { tick } from 'svelte'
import { writable } from 'svelte/store'
import { createClassComponent } from 'svelte/legacy'
import RisuBardReaderBoard from './RisuBardReaderBoard.svelte'
import {
    applyGenerationResult,
    applyRosterResult,
    chatKeyOf,
    createReaderBoard,
    normalizeReaderBoardIndex,
    prepareGeneration,
    summarizeReaderBoard,
    toMessageView,
    type ReaderBoard,
} from 'src/ts/risubard/readerBoard'

const mockState = vi.hoisted(() => ({
    board: null as ReaderBoard | null,
    savedBoards: [] as ReaderBoard[],
    confirmResult: true,
    runCalls: [] as Array<{ editNote?: string; range?: { start: number; end: number } }>,
}))

vi.mock('src/ts/stores.svelte', () => {
    const selectedCharID = writable(0)
    return {
        selectedCharID,
        DBState: {
            db: {
                username: '작가',
                characters: [] as unknown[],
            },
        },
    }
})

vi.mock('src/ts/alert', () => ({
    alertConfirm: vi.fn(async () => mockState.confirmResult),
    alertConfirmMulti: vi.fn(async () => 0),
    alertInput: vi.fn(async () => ''),
}))

vi.mock('src/ts/globalApi.svelte', () => ({
    downloadFile: vi.fn(),
}))

vi.mock('src/ts/util', () => ({
    selectSingleFile: vi.fn(async () => null),
}))

vi.mock('src/ts/risubard/readerBoardStore', () => {
    return {
        chatMessageViews: (currentCharacter: { name?: string }, chat: { message: Array<{ role: 'user' | 'char'; data: string; chatId?: string; name?: string; isComment?: boolean; disabled?: boolean | string }> }) =>
            chat.message
                .filter((message) => !message.isComment && !message.disabled)
                .map((message) => toMessageView(message, message.role === 'user' ? '작가' : (message.name || currentCharacter.name || '캐릭터'))),
        loadReaderBoardIndex: vi.fn(async () => {
            if (!mockState.board) return normalizeReaderBoardIndex(null)
            const key = mockState.board.chatKeys[0]
            return normalizeReaderBoardIndex({
                boards: [summarizeReaderBoard(mockState.board)],
                links: key ? { [key]: mockState.board.id } : {},
            })
        }),
        loadReaderBoard: vi.fn(async () => mockState.board ? structuredClone(mockState.board) : null),
        saveReaderBoard: vi.fn(async (board: ReaderBoard) => {
            const copy = structuredClone(board)
            mockState.board = copy
            mockState.savedBoards.push(copy)
            return normalizeReaderBoardIndex({
                boards: [summarizeReaderBoard(copy)],
                links: copy.chatKeys[0] ? { [copy.chatKeys[0]]: copy.id } : {},
            })
        }),
        loadRunUndo: vi.fn(async () => null),
        saveRunUndo: vi.fn(async () => 0),
        popRunUndo: vi.fn(async () => {}),
        trimRunUndo: vi.fn(async () => 0),
        adoptImportedBoard: vi.fn(),
        copyBoard: vi.fn(),
        deleteReaderBoard: vi.fn(),
        forkBoardForChat: vi.fn(),
        linkChat: vi.fn(),
        newReaderBoard: vi.fn(),
        runRoster: vi.fn(),
        saveReaderBoardModel: vi.fn(),
        saveReaderBoardOptions: vi.fn(),
        saveReaderBoardSystemPrompt: vi.fn(),
        startWorkOnChat: vi.fn(),
        unlinkChat: vi.fn(),
        runReaderBoard: vi.fn(async (input: { board: ReaderBoard; chatKey: string; views: ReturnType<typeof toMessageView>[]; range?: { start: number; end: number }; editNote?: string; onlyPostNo?: number; open?: unknown }) => {
            mockState.runCalls.push({ editNote: input.editNote, range: input.range })
            const plan = prepareGeneration({
                board: input.board,
                chatKey: input.chatKey,
                views: input.views,
                range: input.range,
                editNote: input.editNote,
                onlyPostNo: input.onlyPostNo,
                random: () => 0,
            })!
            let id = 100
            const applied = applyGenerationResult(plan, {
                episode: plan.episode ? { title: '다음 화', summary: '이어지는 내용' } : null,
                comments: [{ postNo: plan.episodePostNo ?? plan.targetPostNos[0], author: '독자A', text: '수정된 부분 잘 읽었어요!' }],
                readerUpdates: [{ handle: '독자A', opinion: '좋아짐', scores: { fun: 8, immersion: 8, plausibility: 8, nextIntent: 9 } }],
            }, { createId: () => `c-${++id}` })
            return { board: plan.board, applied, rosterAdded: 0 }
        }),
    }
})

import { DBState, selectedCharID } from 'src/ts/stores.svelte'

const CHAR_ID = 'char-1'
const CHAT_ID = 'chat-1'
const CHAT_KEY = chatKeyOf(CHAR_ID, CHAT_ID)

function makeMessages(charTurns: number) {
    const messages: Array<{ role: 'user' | 'char'; data: string; chatId: string }> = []
    for (let turn = 1; turn <= charTurns; turn++) {
        messages.push({ role: 'user', data: `지시 ${turn}`, chatId: `u-${turn}` })
        messages.push({ role: 'char', data: `본문 ${turn}`, chatId: `c-${turn}` })
    }
    return messages
}

function setupRerolledScenario() {
    const messages = makeMessages(5)
    const views = messages.map((msg) => toMessageView(msg, msg.role === 'user' ? '작가' : '앨리스'))
    let board = createReaderBoard({ id: 'board-1', name: '테스트 게시판', characterId: CHAR_ID, chatKey: CHAT_KEY, now: 10 })
    let cid = 0
    applyRosterResult(board, {
        readers: [{ handle: '독자A', persona: '꼼꼼함', taste: '서사', dealbreakers: '모순', level: 2, activity: 1 }],
    }, () => `r-${++cid}`)
    const p1 = prepareGeneration({ board, chatKey: CHAT_KEY, views, range: { start: 0, end: 3 }, random: () => 0, now: 100 })!
    applyGenerationResult(p1, {
        episode: { title: '첫 화', summary: '1화 요약' },
        comments: [{ postNo: p1.episodePostNo!, author: '독자A', text: '1화 굿' }],
        readerUpdates: [{ handle: '독자A', scores: { fun: 7, immersion: 7, plausibility: 7, nextIntent: 8 } }],
    }, { createId: () => `id-${++cid}`, now: 100 })
    board = p1.board
    const p2 = prepareGeneration({ board, chatKey: CHAT_KEY, views, range: { start: 4, end: 7 }, random: () => 0, now: 200 })!
    applyGenerationResult(p2, {
        episode: { title: '둘째 화', summary: '2화 요약' },
        comments: [{ postNo: p2.episodePostNo!, author: '독자A', text: '2화 굿' }],
        readerUpdates: [{ handle: '독자A', scores: { fun: 8, immersion: 8, plausibility: 8, nextIntent: 9 } }],
    }, { createId: () => `id-${++cid}`, now: 200 })
    board = p2.board

    // Reroll turn 4 (index 7, the last turn of episode 2) with a brand-new chatId.
    const rerolledMessages = messages.map((msg, i) =>
        i === 7 ? { role: 'char' as const, data: '리롤한 4턴 본문', chatId: 'c-4-reroll' } : msg,
    )
    DBState.db.characters = [{
        chaId: CHAR_ID,
        name: '앨리스',
        chatPage: 0,
        chats: [{ id: CHAT_ID, name: 'Chat 1', message: rerolledMessages }],
    }] as unknown as typeof DBState.db.characters
    selectedCharID.set(0)
    mockState.board = board
    mockState.savedBoards = []
    mockState.runCalls = []
    mockState.confirmResult = true
}

let component: ReturnType<typeof createClassComponent> | undefined

afterEach(() => {
    component?.$destroy()
    component = undefined
    document.body.replaceChildren()
    mockState.board = null
    mockState.savedBoards = []
    mockState.runCalls = []
})

describe('RisuBardReaderBoard edited and retract flows', () => {
    test('shows edited banner with changed turn on reroll and passes author edit note on generate', async () => {
        setupRerolledScenario()
        component = createClassComponent({ component: RisuBardReaderBoard, target: document.body, props: { open: true } })
        await vi.waitFor(() => expect(document.querySelector('[data-reader-board-edited]')).not.toBeNull())

        expect(document.querySelector('[data-reader-board-rewind]')).toBeNull()
        const bannerText = document.querySelector('[data-reader-board-edited]')!.textContent ?? ''
        expect(bannerText).toContain('2화 (턴 4)')
        expect(document.querySelector<HTMLInputElement>('[data-reader-board-range-start]')!.value).toBe('5')
        expect(document.querySelector<HTMLInputElement>('[data-reader-board-range-end]')!.value).toBe('5')
        expect(document.querySelector('[data-reader-board-post="2"]')?.textContent).toContain('턴 3~4')

        const noteInput = document.querySelector<HTMLInputElement>('[data-reader-board-edit-note]')!
        noteInput.value = '4턴 결말 대사를 다듬었습니다'
        noteInput.dispatchEvent(new Event('input', { bubbles: true }))
        await tick()

        document.querySelector<HTMLButtonElement>('[data-reader-board-generate]')!.click()
        await vi.waitFor(() => expect(mockState.runCalls).toHaveLength(1))
        expect(mockState.runCalls[0].editNote).toBe('4턴 결말 대사를 다듬었습니다')
        await vi.waitFor(() => expect(document.querySelector('[data-reader-board-edited]')).toBeNull())
        expect(mockState.board!.episodes[1].messageKeys).toContain('c-4-reroll')
    })

    test('silently syncs edited episode and persists across reopen', async () => {
        setupRerolledScenario()
        component = createClassComponent({ component: RisuBardReaderBoard, target: document.body, props: { open: true } })
        await vi.waitFor(() => expect(document.querySelector('[data-reader-board-sync-edits]')).not.toBeNull())

        const initialPostCount = mockState.board!.posts.length
        document.querySelector<HTMLButtonElement>('[data-reader-board-sync-edits]')!.click()
        await vi.waitFor(() => expect(document.querySelector('[data-reader-board-edited]')).toBeNull())
        expect(mockState.board!.posts).toHaveLength(initialPostCount)
        expect(mockState.board!.episodes[1].messageKeys).toContain('c-4-reroll')

        // Reopen and verify persisted state stays synced.
        component.$destroy()
        document.body.replaceChildren()
        component = createClassComponent({ component: RisuBardReaderBoard, target: document.body, props: { open: true } })
        await vi.waitFor(() => expect(document.querySelector('[data-reader-board-range-start]')).not.toBeNull())
        expect(document.querySelector('[data-reader-board-edited]')).toBeNull()
        expect(document.querySelector<HTMLInputElement>('[data-reader-board-range-start]')!.value).toBe('5')
    })

    test('retracts the latest published episode from the edited banner and rewinds range', async () => {
        setupRerolledScenario()
        component = createClassComponent({ component: RisuBardReaderBoard, target: document.body, props: { open: true } })
        await vi.waitFor(() => expect(document.querySelector('[data-reader-board-retract-latest]')).not.toBeNull())

        document.querySelector<HTMLButtonElement>('[data-reader-board-retract-latest]')!.click()
        await vi.waitFor(() => expect(mockState.board!.episodes[1].status).toBe('retracted'))
        await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>('[data-reader-board-range-start]')!.value).toBe('3'))
        expect(document.querySelector('[data-reader-board-edited]')).toBeNull()
        expect(document.querySelector('[data-reader-board-post="2"]')?.textContent).toContain('내려감')

        // Reopen and confirm retracted status and range persist.
        component.$destroy()
        document.body.replaceChildren()
        component = createClassComponent({ component: RisuBardReaderBoard, target: document.body, props: { open: true } })
        await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>('[data-reader-board-range-start]')!.value).toBe('3'))
        expect(document.querySelector('[data-reader-board-post="2"]')?.textContent).toContain('내려감')
    })
})
