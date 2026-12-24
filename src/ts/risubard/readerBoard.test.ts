import { describe, expect, it } from 'vitest'
import {
    addAuthorPost,
    addComment,
    addTab,
    analyzeChat,
    endSeries,
    episodeLabel,
    postTabId,
    setChatTarget,
    startSeries,
    applyGenerationResult,
    applyRosterResult,
    banReader,
    buildGenerationRequest,
    buildRosterRequest,
    canDeleteEpisode,
    canRetractEpisode,
    closePoll,
    deletePost,
    pollTally,
    postSection,
    cleanStoryText,
    deleteEpisode,
    createReaderBoard,
    findMatchingBoards,
    forkReaderBoard,
    formatTurnList,
    normalizeReaderBoard,
    normalizeReaderBoardIndex,
    orderComments,
    parseModelJson,
    parseReaderBoardImport,
    pickActiveReaders,
    prepareGeneration,
    renderReaderBoardHtml,
    retractEpisode,
    simulateAudience,
    splitRange,
    stripEpisodeNumber,
    syncEditedEpisodes,
    totalSubscribers,
    startNewWork,
    summarizeReaderBoard,
    workScore,
    toMessageView,
    trimTheories,
    type ChatMessageView,
    type ReaderBoard,
} from './readerBoard'

const CHAT = 'char:chat-a'

function views(count: number, prefix = 'm'): ChatMessageView[] {
    return Array.from({ length: count }, (_, i) => toMessageView({ role: i % 2 ? 'char' : 'user', data: `본문 ${i}`, chatId: `${prefix}${i}` }, i % 2 ? '앨리스' : '나'))
}

let id = 0
const createId = () => `id-${++id}`

function boardWithReaders(): ReaderBoard {
    const board = createReaderBoard({ id: 'b1', name: '테스트', characterId: 'char', chatKey: CHAT, now: 1 })
    applyRosterResult(board, { readers: [
        { handle: 'knight0011', persona: '깐깐함', taste: '복선', dealbreakers: '개연성 구멍', level: 3, activity: 1 },
        { handle: '새벽감자', persona: '다정함', taste: '로맨스', dealbreakers: '전개가 느림', level: 1, activity: 1 },
    ] }, createId)
    return board
}

/** Publishes messages [start, end] as one episode with a minimal valid reply. */
function publish(board: ReaderBoard, chat: ChatMessageView[], start: number, end: number, chatKey = CHAT): ReaderBoard {
    const plan = prepareGeneration({ board, chatKey, views: chat, range: { start, end }, random: () => 0, now: 1000 + start })!
    applyGenerationResult(plan, {
        episode: { title: '부제', summary: `요약 ${start}` },
        comments: [{ postNo: plan.episodePostNo ?? plan.targetPostNos[0], author: 'knight0011', text: '읽었음' }],
        readerUpdates: [{ handle: 'knight0011', opinion: '아직 모르겠음', newTheories: ['토끼는 은유'], scores: { fun: 6, immersion: 7, plausibility: 5, nextIntent: 8 } }],
    }, { createId, now: 1000 + start })
    return plan.board
}

describe('analyzeChat', () => {
    it('starts after the last published episode', () => {
        const chat = views(6)
        const board = publish(boardWithReaders(), chat, 0, 3)
        const analysis = analyzeChat(board, CHAT, chat)
        expect(analysis.lineage).toHaveLength(1)
        expect(analysis.nextStart).toBe(4)
        // Only the character message of the two left counts.
        expect(analysis.pending).toBe(1)
    })

    it('retracts the rewound episode and every later one when the turn count drops', () => {
        const chat = views(9)
        let board = publish(boardWithReaders(), chat, 0, 2)
        board = publish(board, chat, 3, 5)
        board = publish(board, chat, 6, 8)
        // Rewind to message 4 without replacing episode 2's second story turn: only m1 and m3 remain.
        const rewound = chat.slice(0, 4)
        const analysis = analyzeChat(board, CHAT, rewound)
        expect(analysis.lineage.map((episode) => episode.no)).toEqual([1])
        expect(analysis.removed.map((episode) => episode.no)).toEqual([2, 3])
        // Episode 1 holds only m1; the user turn m2 waits for the next one.
        expect(analysis.nextStart).toBe(2)
    })

    it('treats a rerolled turn as edited instead of removed when turn count is maintained', () => {
        // 10 character turns (views 0..19): ep1 = turns 1~2, ep2 = turns 3~7, plus turns 8~10 unpublished.
        const chat = views(20)
        let board = publish(boardWithReaders(), chat, 0, 3)
        board = publish(board, chat, 4, 13)
        // Reroll turn 7 (index 13, last turn of ep2) with a brand-new chatId.
        const rerolled = chat.map((view, i) => i === 13 ? toMessageView({ role: 'char', data: '리롤한 7턴 본문', chatId: 'reroll-13' }, '앨리스') : view)
        const analysis = analyzeChat(board, CHAT, rerolled)
        expect(analysis.removed).toHaveLength(0)
        expect(analysis.lineage.map((episode) => episode.no)).toEqual([1, 2])
        expect(analysis.edited.map((episode) => episode.no)).toEqual([2])
        expect(analysis.editDetails[board.episodes[1].id]?.changedTurns).toEqual([7])
        expect(analysis.editDetails[board.episodes[1].id]?.messageKeys.at(-1)).toBe('reroll-13')
        expect(analysis.nextStart).toBe(14)
        expect(analysis.pending).toBe(3)
    })

    it('treats a rerolled single-turn episode as edited when the turn slot still exists', () => {
        const chat = views(6)
        let board = publish(boardWithReaders(), chat, 0, 1)
        board = publish(board, chat, 2, 3)
        const rerolled = chat.map((view, i) => i === 3 ? toMessageView({ role: 'char', data: '새 2턴', chatId: 'reroll-3' }, '앨리스') : view)
        const analysis = analyzeChat(board, CHAT, rerolled)
        expect(analysis.removed).toHaveLength(0)
        expect(analysis.edited.map((episode) => episode.no)).toEqual([2])
        expect(analysis.editDetails[board.episodes[1].id]?.changedTurns).toEqual([2])
        expect(analysis.nextStart).toBe(4)
        expect(analysis.pending).toBe(1)
    })

    it('keeps edited episodes synced and includes turn info and author note in generation', () => {
        const chat = views(8)
        const board = publish(boardWithReaders(), chat, 0, 5)
        const rerolled = chat.map((view, i) => i === 5 ? toMessageView({ role: 'char', data: '고친 결말 대사', chatId: 'reroll-5' }, '앨리스') : view)
        const plan = prepareGeneration({ board, chatKey: CHAT, views: rerolled, range: { start: 6, end: 7 }, editNote: '결말 대사를 고쳤습니다', random: () => 0 })!
        const noticePost = plan.board.posts.find((post) => post.no === plan.eventPostNo)!
        expect(noticePost.body).toContain('1화 (턴 3)')
        expect(noticePost.body).toContain('결말 대사를 고쳤습니다')
        const request = buildGenerationRequest(plan, '이상한 나라')
        expect(request[1].content).toContain('<edited>')
        expect(request[1].content).toContain('고친 결말 대사')
        expect(plan.board.episodes[0].messageKeys).toContain('reroll-5')
        // After syncing during generation, re-analyzing shows no pending edits or removals.
        const after = analyzeChat(plan.board, CHAT, rerolled)
        expect(after.edited).toHaveLength(0)
        expect(after.removed).toHaveLength(0)
    })

    it('quietly syncs edited episodes without posting an event notice', () => {
        const chat = views(6)
        const board = publish(boardWithReaders(), chat, 0, 3)
        const postCount = board.posts.length
        const rerolled = chat.map((view, i) => i === 3 ? toMessageView({ role: 'char', data: '오타 수정', chatId: 'reroll-3' }, '앨리스') : view)
        const synced = syncEditedEpisodes(board, CHAT, rerolled, 5000)
        expect(synced).toHaveLength(1)
        expect(board.posts).toHaveLength(postCount)
        expect(board.episodes[0].messageKeys).toContain('reroll-3')
        expect(analyzeChat(board, CHAT, rerolled).edited).toHaveLength(0)
    })

    it('allows manually retracting only the newest published episode for a revised edition', () => {
        const chat = views(6)
        let board = publish(boardWithReaders(), chat, 0, 1)
        board = publish(board, chat, 2, 3)
        expect(canRetractEpisode(board, board.episodes[0].id)).toBe(false)
        expect(canRetractEpisode(board, board.episodes[1].id)).toBe(true)
        const noticePost = retractEpisode(board, board.episodes[1].id, 6000)
        expect(noticePost?.title).toBe('2화가 내려갔습니다')
        expect(board.episodes[1].status).toBe('retracted')
        expect(board.pendingAuthor.some((item) => item.postNo === noticePost!.no)).toBe(true)
        const analysis = analyzeChat(board, CHAT, chat)
        expect(analysis.nextStart).toBe(2)
        const plan = prepareGeneration({ board, chatKey: CHAT, views: chat, range: { start: 2, end: 3 }, random: () => 0 })!
        expect(plan.episode).toMatchObject({ no: 2, revision: 1 })
    })

    it('formats changed turn lists concisely', () => {
        expect(formatTurnList([])).toBe('')
        expect(formatTurnList([57])).toBe('턴 57')
        expect(formatTurnList([55, 56, 57])).toBe('턴 55~57')
        expect(formatTurnList([50, 52, 53, 57])).toBe('턴 50, 52~53, 57')
    })

    it('reports an edited message without retracting the episode', () => {
        const chat = views(4)
        const board = publish(boardWithReaders(), chat, 0, 3)
        const edited = chat.map((view, i) => i === 3 ? toMessageView({ role: 'char', data: '고친 본문', chatId: 'm3' }, '앨리스') : view)
        const analysis = analyzeChat(board, CHAT, edited)
        expect(analysis.removed).toHaveLength(0)
        expect(analysis.edited).toHaveLength(1)
    })

    it('ignores episodes another chat of a shared board published', () => {
        const chat = views(4)
        const board = publish(boardWithReaders(), chat, 0, 3, 'char:other')
        const analysis = analyzeChat(board, CHAT, views(2, 'x'))
        expect(analysis.removed).toHaveLength(0)
        expect(analysis.nextStart).toBe(0)
    })
})

describe('prepareGeneration', () => {
    it('opens an event post and a revised episode after a rewind', () => {
        const chat = views(6)
        let board = publish(boardWithReaders(), chat, 0, 2)
        board = publish(board, chat, 3, 5)
        const rewound = [...chat.slice(0, 3), ...views(2, 'n')]
        const plan = prepareGeneration({ board, chatKey: CHAT, views: rewound, range: { start: 0, end: 4 }, random: () => 0 })!
        expect(plan.events[0]).toContain('2화')
        expect(plan.board.posts.find((post) => post.no === plan.eventPostNo)?.kind).toBe('event')
        expect(plan.episode).toMatchObject({ no: 2, revision: 1, messageKeys: ['n1'] })
        expect(plan.board.episodes.filter((episode) => episode.status === 'retracted')).toHaveLength(1)
        // The stored board is untouched until the reply is applied.
        expect(board.episodes.every((episode) => episode.status === 'published')).toBe(true)
        const request = buildGenerationRequest(plan, '이상한 나라')
        expect(request[1].content).toContain('내려간 화')
    })

    it('returns null when there is nothing to react to', () => {
        const chat = views(2)
        const board = publish(boardWithReaders(), chat, 0, 1)
        expect(prepareGeneration({ board, chatKey: CHAT, views: chat, range: { start: 0, end: 1 } })).toBeNull()
    })

    it('runs for an author post alone and brings the answered reader', () => {
        const chat = views(2)
        const board = publish(boardWithReaders(), chat, 0, 1)
        const post = addAuthorPost(board, { title: '공지', body: '설정을 고쳤습니다.' })
        const first = board.posts[0]
        addComment(board, first.no, { author: '작가', text: '감사합니다', replyTo: `${first.no}-1`, byAuthor: true })
        const plan = prepareGeneration({ board: { ...board, settings: { ...board.settings, readersPerRun: 1 } }, chatKey: CHAT, views: chat, random: () => 0.99 })!
        expect(plan.targetPostNos).toEqual([first.no, post.no].sort((a, b) => a - b))
        expect(plan.activeHandles).toContain('knight0011')
    })
})

describe('applyGenerationResult', () => {
    it('keeps reader memory, metrics and drops, and never speaks as the author', () => {
        const chat = views(2)
        const board = boardWithReaders()
        const plan = prepareGeneration({ board, chatKey: CHAT, views: chat, range: { start: 0, end: 1 }, random: () => 0 })!
        const result = applyGenerationResult(plan, {
            episode: { title: '토끼굴', summary: '앨리스가 토끼를 만난다.' },
            comments: [
                { postNo: plan.episodePostNo, author: 'knight0011', text: '개연성 없음' },
                { postNo: plan.episodePostNo, author: '새벽감자', text: '귀여워요', replyTo: `${plan.episodePostNo}-1` },
                { postNo: plan.episodePostNo, author: '작가', text: '가짜 작가' },
                { postNo: 999, author: 'knight0011', text: '없는 글' },
            ],
            readerUpdates: [
                { handle: 'knight0011', opinion: '별로', newTheories: ['토끼가 범인'], subscribed: false, scores: { fun: 2, immersion: 3, plausibility: 1, nextIntent: 0 } },
                { handle: '새벽감자', scores: { fun: 8, immersion: 9, plausibility: 7, nextIntent: 10 } },
            ],
        }, { createId })
        expect(result).toMatchObject({ comments: 2, dropped: ['knight0011'] })
        const post = plan.board.posts.find((item) => item.no === plan.episodePostNo)!
        expect(post.title).toBe('1화 토끼굴')
        expect(post.comments.map((comment) => comment.author)).toEqual(['knight0011', '새벽감자'])
        expect(post.comments[1].replyTo).toBe(`${post.no}-1`)
        expect(plan.board.metrics[0]).toMatchObject({ fun: 5, raters: 2, subscribers: 1, dropped: ['knight0011'] })
        expect(plan.board.readers[0].theories[0]).toMatchObject({ text: '토끼가 범인', status: 'open' })
    })

    it('resolves a theory by id', () => {
        const chat = views(4)
        const board = publish(boardWithReaders(), chat, 0, 1)
        const theory = board.readers[0].theories[0]
        const plan = prepareGeneration({ board, chatKey: CHAT, views: chat, range: { start: 2, end: 3 }, random: () => 0 })!
        applyGenerationResult(plan, {
            episode: { title: '', summary: '' },
            comments: [{ postNo: plan.episodePostNo, author: 'knight0011', text: '아 그게 복선이었네' }],
            readerUpdates: [{ handle: 'knight0011', resolved: [{ id: theory.id, status: 'confirmed', note: '맞았다' }] }],
        }, { createId })
        expect(plan.board.readers[0].theories[0]).toMatchObject({ status: 'confirmed', note: '맞았다' })
    })

    it('keeps only the newest six open and two resolved theories of each work', () => {
        const theory = (n: number, status: 'open' | 'confirmed' | 'refuted', workId = 'w1') =>
            ({ id: `t${n}`, workId, text: `추측 ${n}`, status, postNo: n })
        const list = [
            ...Array.from({ length: 8 }, (_, i) => theory(i + 1, 'open')),
            theory(9, 'confirmed'), theory(10, 'refuted'), theory(11, 'confirmed'),
            theory(12, 'open', 'w0'),
        ]
        expect(trimTheories(list).map((item) => item.id))
            .toEqual(['t3', 't4', 't5', 't6', 't7', 't8', 't10', 't11', 't12'])

        const board = boardWithReaders()
        board.readers[0].theories = list.map((item) => ({ ...item, workId: board.currentWorkId }))
        const loaded = normalizeReaderBoard(JSON.parse(JSON.stringify(board)))!
        expect(loaded.readers[0].theories).toHaveLength(8)
        expect(loaded.nextTheoryNo).toBeGreaterThan(12)
    })

    it('fails without any comment so the board is not saved half done', () => {
        const plan = prepareGeneration({ board: boardWithReaders(), chatKey: CHAT, views: views(2), range: { start: 0, end: 1 } })!
        expect(() => applyGenerationResult(plan, { comments: [] }, { createId })).toThrow()
    })
})

describe('fork and matching', () => {
    it('finds the board of a copied chat and lets the fork retract inherited episodes', () => {
        const chat = views(6)
        let board = publish(boardWithReaders(), chat, 0, 2)
        board = publish(board, chat, 3, 5)
        const index = normalizeReaderBoardIndex({ boards: [summarizeReaderBoard(board)], links: { [CHAT]: board.id } })
        // A save slot loaded into a new chat keeps message ids up to the save point.
        const loaded = chat.slice(0, 3)
        expect(findMatchingBoards(index, loaded).map((item) => item.id)).toEqual([board.id])
        const fork = forkReaderBoard(board, { id: 'b2', chatKey: 'char:chat-b' })
        expect(fork.forkedFrom).toMatchObject({ boardId: board.id })
        const analysis = analyzeChat(fork, 'char:chat-b', loaded)
        expect(analysis.removed.map((episode) => episode.no)).toEqual([2])
    })
})

describe('pickActiveReaders', () => {
    it('always includes mentioned readers and respects the count', () => {
        const board = boardWithReaders()
        const picked = pickActiveReaders(board.readers, 1, () => 0, ['새벽감자'])
        expect(picked.map((reader) => reader.handle)).toEqual(['새벽감자'])
    })
})

describe('parsing and files', () => {
    it('reads JSON wrapped in a fence or prose', () => {
        expect(parseModelJson('설명\n```json\n{"a":1}\n```')).toEqual({ a: 1 })
        expect(parseModelJson('앞 {"b":2} 뒤')).toEqual({ b: 2 })
        expect(() => parseModelJson('없음')).toThrow()
    })

    it('skips thinking drafts, braces in prose and raw newlines in strings', () => {
        expect(parseModelJson('<Thoughts>\n초안 {"readers":[{"handle":"x"\n</Thoughts>\n\n{"readers":[]}')).toEqual({ readers: [] })
        expect(parseModelJson('<think>{"a":0}</think>{"a":1}')).toEqual({ a: 1 })
        expect(parseModelJson('형식은 {handle} 이다.\n{"a":"}"}')).toEqual({ a: '}' })
        expect(parseModelJson('{"a":"첫 줄\n둘째 줄"}')).toEqual({ a: '첫 줄\n둘째 줄' })
        expect(parseModelJson('```json\n{"a":1}\n```\n```json\n{"a":2}\n```')).toEqual({ a: 2 })
    })

    it('round-trips a board through the HTML export', () => {
        const chat = views(2)
        const board = publish(boardWithReaders(), chat, 0, 1)
        board.posts[0].comments[0].text = '</script><b>태그</b>'
        const html = renderReaderBoardHtml(board)
        expect(html).not.toContain('</script><b>')
        const back = parseReaderBoardImport(html)
        expect(back.posts[0].comments[0].text).toBe('</script><b>태그</b>')
        expect(back.readers).toHaveLength(2)
    })

    it('rejects files that are not boards', () => {
        expect(() => parseReaderBoardImport('<html></html>')).toThrow()
        expect(normalizeReaderBoard({ nope: true })).toBeNull()
    })
})

describe('user turns', () => {
    it('leaves the user messages out of the episode', () => {
        const chat = views(4)
        const plan = prepareGeneration({ board: boardWithReaders(), chatKey: CHAT, views: chat, range: { start: 0, end: 3 }, random: () => 0 })!
        expect(plan.episode?.messageKeys).toEqual(['m1', 'm3'])
        expect(plan.episodeText).toContain('본문 1')
        expect(plan.episodeText).not.toContain('본문 0')
        expect(plan.episodeText).not.toContain('[나]')
    })

    it('publishes nothing when the range holds only user messages', () => {
        const chat = views(1)
        expect(prepareGeneration({ board: boardWithReaders(), chatKey: CHAT, views: chat, range: { start: 0, end: 0 } })).toBeNull()
    })

    it('leaves OOC turns out of the episode, the counts and the split', () => {
        const chat = views(6)
        chat[3] = toMessageView({ role: 'char', data: '<!-- OOC_turn --> 작가와 상담', chatId: 'm3' }, '앨리스')
        expect(chat[3].ooc).toBe(true)
        expect(analyzeChat(boardWithReaders(), CHAT, chat).pending).toBe(2)
        expect(splitRange(chat, 0, 5, 1)).toEqual([{ start: 0, end: 1 }, { start: 2, end: 5 }])
        const plan = prepareGeneration({ board: boardWithReaders(), chatKey: CHAT, views: chat, range: { start: 0, end: 5 }, random: () => 0 })!
        expect(plan.episode?.messageKeys).toEqual(['m1', 'm5'])
        expect(plan.episodeText).not.toContain('작가와 상담')
        const onlyOoc = [chat[2], chat[3]]
        expect(prepareGeneration({ board: boardWithReaders(), chatKey: CHAT, views: onlyOoc, range: { start: 0, end: 1 } })).toBeNull()
    })
})

describe('splitRange', () => {
    it('cuts a long range into episodes of N character messages', () => {
        const chat = views(10)
        // Characters at 1, 3, 5, 7, 9.
        expect(splitRange(chat, 0, 9, 2)).toEqual([{ start: 0, end: 3 }, { start: 4, end: 7 }, { start: 8, end: 9 }])
        expect(splitRange(chat, 0, 9, 5)).toEqual([{ start: 0, end: 9 }])
        // A trailing user turn waits for the next episode.
        expect(splitRange(chat, 0, 8, 2)).toEqual([{ start: 0, end: 3 }, { start: 4, end: 7 }])
    })

    it('publishes the parts as consecutive episodes', () => {
        const chat = views(8)
        let board = boardWithReaders()
        for (const range of splitRange(chat, 0, 7, 2)) board = publish(board, chat, range.start, range.end)
        expect(board.episodes.map((episode) => [episode.no, episode.messageKeys])).toEqual([[1, ['m1', 'm3']], [2, ['m5', 'm7']]])
        expect(analyzeChat(board, CHAT, chat).pending).toBe(0)
    })
})

describe('works', () => {
    const NEXT = 'char:chat-b'

    function withEndedWork(kind: 'new' | 'reboot' = 'new'): ReaderBoard {
        const chat = views(6)
        let board = publish(boardWithReaders(), chat, 0, 1)
        board = publish(board, chat, 2, 3)
        board = publish(board, chat, 4, 5)
        startNewWork(board, { id: 'w2', title: '신작', kind, chatKey: NEXT, notice: { title: '공지', body: '이전 작품을 즐겨 주셔서 감사합니다.' }, welcomeBack: true, now: 5000 })
        return board
    }

    it('ends the current work and starts numbering again on the new chat', () => {
        const board = withEndedWork()
        expect(board.works.map((work) => [work.id, work.status])).toEqual([['w1', 'ended'], ['w2', 'serial']])
        expect(board.chatKeys).toEqual([NEXT])
        const chat = views(4, 'x')
        // The old episodes are not in the new chat, yet nothing is rewound.
        const analysis = analyzeChat(board, NEXT, chat)
        expect(analysis.removed).toEqual([])
        expect(analysis.nextStart).toBe(0)
        const plan = prepareGeneration({ board, chatKey: NEXT, views: chat, range: { start: 0, end: 3 }, random: () => 0 })!
        expect(plan.episode).toMatchObject({ no: 1, revision: 0, workId: 'w2' })
        expect(plan.events).toEqual([])
        // The notice waits for the readers.
        expect(plan.targetPostNos).toContain(board.posts.find((post) => post.kind === 'author')!.no)
    })

    it('keeps who the readers are and folds their thoughts into a verdict', () => {
        const board = withEndedWork()
        const reader = board.readers.find((item) => item.handle === 'knight0011')!
        expect(reader.persona).toBe('깐깐함')
        expect(reader.opinion).toBe('')
        expect(reader.pastOpinions).toEqual([{ workId: 'w1', opinion: '아직 모르겠음' }])
        expect(reader.theories.every((theory) => theory.workId === 'w1')).toBe(true)
    })

    it('tells the readers to compare, not to count restarts', () => {
        const board = withEndedWork()
        const plan = prepareGeneration({ board, chatKey: NEXT, views: views(2, 'x'), range: { start: 0, end: 1 }, random: () => 0 })!
        const [system, user] = buildGenerationRequest(plan, '이상한 나라')
        expect(system.content).toContain('몇 번째 새로 시작하는지')
        expect(system.content).toContain('다른 새 이야기')
        expect(user.content).toContain('이전 작품 총평: 아직 모르겠음')
        expect(user.content).toContain('이전 작품 전체 평균')
        expect(user.content).toContain('작품 이름: 신작')
        // Old theories and episode summaries stay out of a new story.
        expect(user.content).not.toContain('토끼는 은유')
        expect(user.content).not.toContain('요약 0')
        expect(user.content).not.toMatch(/작품 \d|번째 작품/)
    })

    it('shows the previous version episode by episode for a rewrite', () => {
        const board = withEndedWork('reboot')
        const plan = prepareGeneration({ board, chatKey: NEXT, views: views(2, 'x'), range: { start: 0, end: 1 }, random: () => 0 })!
        const [system, user] = buildGenerationRequest(plan, '이상한 나라')
        expect(system.content).toContain('처음부터 다시 쓴 판')
        expect(user.content).toContain('요약 0')
    })

    it('scores each work separately and can compare openings', () => {
        const board = withEndedWork()
        const next = publish(board, views(2, 'x'), 0, 1, NEXT)
        expect(workScore(next, 'w1')).toMatchObject({ episodes: 3, fun: 6 })
        expect(workScore(next, 'w1', 1).episodes).toBe(1)
        expect(workScore(next, 'w2')).toMatchObject({ episodes: 1, fun: 6 })
        expect(next.metrics.map((metric) => metric.workId)).toEqual(['w1', 'w1', 'w1', 'w2'])
        expect(summarizeReaderBoard(next)).toMatchObject({ episodeCount: 1, workCount: 2, workTitle: '신작' })
    })

    it('reads a board saved before works existed as one work', () => {
        const legacy = JSON.parse(JSON.stringify(publish(boardWithReaders(), views(2), 0, 1)))
        delete legacy.works
        delete legacy.currentWorkId
        for (const episode of legacy.episodes) delete episode.workId
        for (const metric of legacy.metrics) delete metric.workId
        for (const reader of legacy.readers) {
            delete reader.pastOpinions
            for (const theory of reader.theories) delete theory.workId
        }
        const board = normalizeReaderBoard(legacy)!
        expect(board.works).toHaveLength(1)
        expect(board.currentWorkId).toBe(board.works[0].id)
        expect(board.episodes[0].workId).toBe(board.works[0].id)
        expect(board.metrics[0].workId).toBe(board.works[0].id)
        expect(board.readers[0].pastOpinions).toEqual([])
        expect(analyzeChat(board, CHAT, views(2)).lineage).toHaveLength(1)
    })
})

describe('story cleanup', () => {
    it('drops markup but keeps the words of a status window', () => {
        const text = cleanStoryText('앨리스가 웃었다.<img src="a.png">\n![삽화](x.png)\n{{img::smile}}<div class="status"><b>HP</b> 10/10</div><!-- 메모 --><style>.a{}</style>')
        expect(text).toBe('앨리스가 웃었다.\n\nHP 10/10')
    })

    it('tells the readers not to treat leftovers or AI as a story problem', () => {
        const chat = views(2)
        const plan = prepareGeneration({ board: boardWithReaders(), chatKey: CHAT, views: chat, range: { start: 0, end: 1 }, random: () => 0 })!
        const [system] = buildGenerationRequest(plan, '이상한 나라')
        expect(system.content).toContain('상태창')
        expect(system.content).toContain('AI로 쓰였거나')
    })
})

describe('comment order', () => {
    it('puts each reply under the comment it answers', () => {
        const board = boardWithReaders()
        const post = addAuthorPost(board, { title: '공지', body: '본문' })
        addComment(board, post.no, { author: 'a', text: '첫 댓글' })
        addComment(board, post.no, { author: 'b', text: '둘째 댓글' })
        addComment(board, post.no, { author: 'c', text: '첫 댓글에 답', replyTo: `${post.no}-1` })
        addComment(board, post.no, { author: 'd', text: '둘째 댓글에 답', replyTo: `${post.no}-2` })
        expect(orderComments(post).map(({ comment, reply }) => [comment.author, reply])).toEqual([['a', false], ['c', true], ['b', false], ['d', true]])
    })
})

describe('one post', () => {
    it('reacts to a single post and leaves rewinds and new turns for later', () => {
        const chat = views(4)
        let board = publish(boardWithReaders(), chat, 0, 1)
        const first = board.posts.find((post) => post.kind === 'episode')!
        addComment(board, first.no, { author: '작가', text: '감사합니다', replyTo: `${first.no}-1`, byAuthor: true })
        const other = addAuthorPost(board, { title: '공지', body: '다른 글' })
        // Rewound chat: episode 1 is gone.
        const plan = prepareGeneration({ board, chatKey: CHAT, views: views(4, 'z'), onlyPostNo: first.no, range: { start: 0, end: 3 }, random: () => 0 })!
        expect(plan.targetPostNos).toEqual([first.no])
        expect(plan.episode).toBeUndefined()
        expect(plan.events).toEqual([])
        applyGenerationResult(plan, { comments: [{ postNo: first.no, author: 'knight0011', text: '네', replyTo: `${first.no}-2` }] }, { createId })
        board = plan.board
        expect(board.pendingAuthor).toEqual([{ postNo: other.no }])
        expect(board.episodes[0].status).toBe('published')
    })

    it('gives a past episode its text again when asked for more comments', () => {
        const chat = views(6)
        let board = publish(boardWithReaders(), chat, 0, 1)
        board = publish(board, chat, 2, 3)
        const first = board.posts.find((post) => post.kind === 'episode')!
        const metrics = board.metrics.length
        const plan = prepareGeneration({ board, chatKey: CHAT, views: chat, onlyPostNo: first.no, random: () => 0 })!
        expect(plan.targetPostNos).toEqual([first.no])
        expect(plan.focusEpisodeText).toContain('본문 1')
        expect(plan.focusEpisodeText).not.toContain('본문 3')
        const user = buildGenerationRequest(plan, '작품')[1].content
        expect(user).toContain('다시 읽는 화 본문')
        applyGenerationResult(plan, { comments: [{ postNo: first.no, author: 'knight0011', text: '다시 봐도 좋네' }] }, { createId })
        expect(plan.board.posts.find((post) => post.no === first.no)!.comments.at(-1)!.text).toBe('다시 봐도 좋네')
        expect(plan.board.metrics).toHaveLength(metrics)
    })
})

describe('deleting and banning', () => {
    it('deletes only the newest episode, which can then be published again', () => {
        const chat = views(6)
        let board = publish(boardWithReaders(), chat, 0, 1)
        board = publish(board, chat, 2, 3)
        const [first, second] = board.episodes
        expect(canDeleteEpisode(board, first.id)).toBe(false)
        expect(deleteEpisode(board, second.id)).toBe(true)
        expect(board.posts.some((post) => post.no === second.postNo)).toBe(false)
        expect(board.metrics).toHaveLength(1)
        expect(analyzeChat(board, CHAT, chat).nextStart).toBe(2)
        expect(canDeleteEpisode(board, first.id)).toBe(true)
    })

    it('keeps a banned reader out of every later run', () => {
        const board = boardWithReaders()
        const knight = board.readers.find((reader) => reader.handle === 'knight0011')!
        const post = addAuthorPost(board, { title: '공지', body: '본문' })
        addComment(board, post.no, { author: 'knight0011', text: '별로' })
        banReader(board, knight.id, true)
        expect(post.comments).toEqual([])
        expect(pickActiveReaders(board.readers, 5, () => 0, ['knight0011']).map((reader) => reader.handle)).toEqual(['새벽감자'])
        const plan = prepareGeneration({ board, chatKey: CHAT, views: views(2), range: { start: 0, end: 1 }, random: () => 0 })!
        expect(buildGenerationRequest(plan, '이상한 나라')[1].content).not.toContain('knight0011')
        applyGenerationResult(plan, { comments: [
            { postNo: plan.episodePostNo, author: 'knight0011', text: '몰래 옴' },
            { postNo: plan.episodePostNo, author: '새벽감자', text: '좋아요' },
        ] }, { createId })
        expect(plan.board.posts.find((item) => item.no === plan.episodePostNo)!.comments.map((comment) => comment.author)).toEqual(['새벽감자'])
        expect(normalizeReaderBoard(JSON.parse(JSON.stringify(plan.board)))!.readers.find((reader) => reader.handle === 'knight0011')?.banned).toBe(true)
    })
})

describe('silent audience', () => {
    it('grows with good scores and shrinks when nobody wants the next episode', () => {
        const good = simulateAudience({ subscribers: 100, scores: { fun: 9, immersion: 8, nextIntent: 9 }, previousIntent: 8, seed: 'a' })
        const bad = simulateAudience({ subscribers: 100, scores: { fun: 3, immersion: 3, nextIntent: 2 }, previousIntent: 8, seed: 'a' })
        expect(good.subscribers).toBeGreaterThan(100)
        expect(bad.subscribers).toBeLessThan(100)
        expect(good.views).toBeGreaterThan(bad.views)
        expect(simulateAudience({ subscribers: 100, scores: { fun: 9, immersion: 8, nextIntent: 9 }, previousIntent: 8, seed: 'a' })).toEqual(good)
    })

    it('counts lurkers on top of the named readers and takes them back with a deleted episode', () => {
        const chat = views(2)
        const board = publish(boardWithReaders(), chat, 0, 1)
        const metric = board.metrics[0]
        expect(metric.views).toBeGreaterThan(0)
        expect(board.audience.subscribers).toBe(metric.audienceSubscribers)
        expect(totalSubscribers(board)).toBe(board.audience.subscribers + 2)
        const plan = prepareGeneration({ board, chatKey: CHAT, views: views(4), range: { start: 2, end: 3 }, random: () => 0 })!
        expect(buildGenerationRequest(plan, '이상한 나라')[1].content).toContain('게시판 규모: 구독자 약')
        deleteEpisode(board, board.episodes[0].id)
        expect(board.audience.subscribers).toBe(0)
    })

    it('lets polarizing hits draw fans, ignores lapsed readers for churn, and calibrates harsh boards', () => {
        const polarizing = simulateAudience({
            subscribers: 200,
            scores: { fun: 6.2, immersion: 6.2, nextIntent: 6.0 },
            ratings: [
                { fun: 9, immersion: 9, nextIntent: 9, wasSubscribed: true },
                { fun: 9, immersion: 9, nextIntent: 9, wasSubscribed: true },
                { fun: 8, immersion: 8, nextIntent: 8, wasSubscribed: true },
                { fun: 2, immersion: 2, nextIntent: 2, wasSubscribed: false },
                { fun: 3, immersion: 3, nextIntent: 2, wasSubscribed: false },
            ],
            harshness: 2,
            previousIntent: 7,
            seed: 'polar',
        })
        expect(polarizing.lost).toBe(0)
        expect(polarizing.gained).toBeGreaterThan(10)
        expect(polarizing.subscribers).toBeGreaterThan(200)

        const gentle = simulateAudience({
            subscribers: 200,
            scores: { fun: 5.2, immersion: 5.2, nextIntent: 5.0 },
            harshness: 2,
            previousIntent: 6,
            seed: 'harsh',
        })
        const brutal = simulateAudience({
            subscribers: 200,
            scores: { fun: 5.2, immersion: 5.2, nextIntent: 5.0 },
            harshness: 4,
            previousIntent: 6,
            seed: 'harsh',
        })
        expect(brutal.gained).toBeGreaterThan(gentle.gained)
        expect(brutal.lost).toBeLessThanOrEqual(gentle.lost)
    })
})

describe('roster alignment and pre-serial guard', () => {
    it('aligns initial roster to board concept without leaking character name or pre-serial fandom', () => {
        const board = createReaderBoard({
            id: 'b-adult',
            name: '쿠루미 게시판',
            characterId: 'char',
            chatKey: CHAT,
            settings: { concept: '좋은 성인 장면을 우선하는 성인용 게시판.' },
            now: 1,
        })
        const [system, user] = buildRosterRequest(board, '쿠루미')
        expect(system.content).toContain('게시판의 주제와 장르를 즐겨 찾아 읽는 독자층')
        expect(system.content).toContain('특정 인물이나 설정을 미리 아는 것처럼 쓰지 않는다')
        expect(system.content).not.toContain('수위')
        expect(system.content).not.toContain('"opinion"')
        expect(user.content).not.toContain('쿠루미')
    })

    it('includes published episode summaries when adding readers mid-serialization', () => {
        const chat = views(2)
        const board = publish(boardWithReaders(), chat, 0, 1)
        const [system, user] = buildRosterRequest(board, '이상한 나라')
        expect(system.content).toContain('"opinion"')
        expect(user.content).toContain('작품 이름: 이상한 나라')
        expect(user.content).toContain('요약 0')
    })
})

describe('episode titles', () => {
    it('drops a repeated episode number from the subtitle', () => {
        expect(stripEpisodeNumber('2화 제3 화물 야적장의 총성')).toBe('제3 화물 야적장의 총성')
        expect(stripEpisodeNumber('제12화: 귀환')).toBe('귀환')
        expect(stripEpisodeNumber('3화물 창고')).toBe('3화물 창고')
    })
})

describe('index options', () => {
    it('keeps concept presets and the look', () => {
        const index = normalizeReaderBoardIndex({ boards: [], links: {}, conceptPresets: [{ id: 'p1', name: '추리', concept: '깐깐함', level: 9, harshness: 3 }, { id: 'bad' }], appearance: { style: 'forum', scale: 2 } })
        expect(index.conceptPresets).toEqual([{ id: 'p1', name: '추리', concept: '깐깐함', level: 4, harshness: 3 }])
        expect(index.appearance).toEqual({ style: 'forum', scale: 1.4 })
        expect(normalizeReaderBoardIndex(null).appearance).toEqual({ style: 'card', scale: 1 })
    })
})

describe('side stories', () => {
    const SIDE = 'char:chat-if'

    /** Main story 1~2화 in chat A, then chat B copied at that point with a side story. */
    function branched() {
        const main = views(8)
        let board = publish(boardWithReaders(), main, 0, 1)
        board = publish(board, main, 2, 3)
        const copy = [...main.slice(0, 4), ...views(6, 'b')]
        const tab = addTab(board, { id: 'tab-if', name: 'IF 스토리' })
        const series = startSeries(board, { id: 's1', chatKey: SIDE, views: copy, tabId: tab.id, title: '로맨스 외전' })
        return { main, copy, board, series }
    }

    /** Publishes the next side-story episode with a reader thread and returns that thread. */
    function applyAndThread(board: ReaderBoard, chat: ChatMessageView[]) {
        const plan = prepareGeneration({ board, chatKey: SIDE, views: chat, range: { start: 8, end: 9 }, random: () => 0 })!
        applyGenerationResult(plan, { episode: { title: '', summary: '' }, threads: [{ author: 'knight0011', title: '외전 감상', body: '좋다' }] }, { createId })
        return { board: plan.board, post: plan.board.posts.at(-1)! }
    }

    it('branches a copied chat off after the main episodes it holds', () => {
        const { copy, board, series } = branched()
        expect(series).toMatchObject({ branchNo: 2, status: 'serial', chatKey: SIDE })
        expect(board.chatKeys).toContain(SIDE)
        const analysis = analyzeChat(board, SIDE, copy)
        expect(analysis.lineage).toHaveLength(0)
        expect(analysis.nextStart).toBe(4)
    })

    it('numbers side-story episodes on their own and opens with a notice', () => {
        const { copy, series } = branched()
        let { board } = branched()
        const plan = prepareGeneration({ board, chatKey: SIDE, views: copy, range: { start: 4, end: 5 }, random: () => 0 })!
        expect(plan.episode).toMatchObject({ no: 1, seriesId: series.id })
        expect(plan.events[0]).toContain('본편 2화 뒤에서 갈라진')
        const notice = plan.board.posts.find((post) => post.no === plan.eventPostNo)!
        expect(notice.title).toBe('외전 『로맨스 외전』 연재 시작')
        expect(postTabId(plan.board, notice)).toBe('tab-if')
        board = publish(board, copy, 4, 5, SIDE)
        board = publish(board, copy, 6, 7, SIDE)
        const episodes = board.episodes.filter((episode) => episode.seriesId === series.id)
        expect(episodes.map((episode) => episode.no)).toEqual([1, 2])
        expect(episodeLabel(episodes[1], board)).toBe('로맨스 외전 2화')
        const thread = applyAndThread(board, copy)
        expect(postTabId(thread.board, thread.post)).toBe('tab-if')
        expect(postTabId(board, board.posts.find((post) => post.no === episodes[1].postNo)!)).toBe('tab-if')
    })

    it('lets the main chat go on from the branch point as if nothing happened', () => {
        const { main, copy } = branched()
        let { board } = branched()
        board = publish(board, copy, 4, 7, SIDE)
        const analysis = analyzeChat(board, CHAT, main)
        expect(analysis.removed).toHaveLength(0)
        expect(analysis.lineage.map((episode) => episode.no)).toEqual([1, 2])
        expect(analysis.nextStart).toBe(4)
        board = publish(board, main, 4, 5)
        const third = board.episodes.at(-1)!
        expect(third).toMatchObject({ no: 3, revision: 0 })
        expect(third.seriesId).toBeUndefined()
        expect(episodeLabel(third, board)).toBe('3화')
    })

    it('rewinds only the side story in its chat, and never an ended one', () => {
        const { copy } = branched()
        let { board } = branched()
        board = publish(board, copy, 4, 5, SIDE)
        board = publish(board, copy, 6, 7, SIDE)
        const rewound = copy.slice(0, 6)
        const analysis = analyzeChat(board, SIDE, rewound)
        expect(analysis.removed.map((episode) => episode.no)).toEqual([2])
        expect(analysis.removed[0].seriesId).toBe('s1')
        expect(endSeries(board, 's1')).toBe(true)
        expect(board.posts.at(-1)).toMatchObject({ kind: 'event', seriesId: 's1' })
        expect(analyzeChat(board, SIDE, rewound).removed).toHaveLength(0)
        // An ended side story takes no new episodes.
        expect(prepareGeneration({ board, chatKey: SIDE, views: copy, range: { start: 8, end: 9 }, random: () => 0 })).toBeNull()
    })

    it('keeps a side story written in the main chat when the chat is rewound to the branch', () => {
        const chat = views(6)
        let board = publish(boardWithReaders(), chat, 0, 1)
        addTab(board, { id: 't', name: 'IF' })
        startSeries(board, { id: 's1', chatKey: CHAT, views: chat, tabId: 't', title: 'IF 루트' })
        board = publish(board, chat, 2, 5)
        expect(board.episodes.at(-1)).toMatchObject({ seriesId: 's1', no: 1 })
        expect(setChatTarget(board, CHAT)).toBe(true)
        const rewound = [...chat.slice(0, 2), ...views(2, 'n')]
        const analysis = analyzeChat(board, CHAT, rewound)
        expect(analysis.removed).toHaveLength(0)
        expect(analysis.nextStart).toBe(2)
        board = publish(board, rewound, 2, 3)
        expect(board.episodes.at(-1)).toMatchObject({ no: 2 })
        expect(board.episodes.at(-1)!.seriesId).toBeUndefined()
        expect(board.episodes.find((episode) => episode.seriesId === 's1')?.status).toBe('published')
    })

    it('starts a second side story in the same tab from a fresh chat', () => {
        const { copy } = branched()
        let { board } = branched()
        board = publish(board, copy, 4, 5, SIDE)
        const fresh = views(4, 'c')
        const second = startSeries(board, { id: 's2', chatKey: 'char:chat-c', views: fresh, tabId: 'tab-if', title: '캐릭터 2 외전' })
        expect(second.branchNo).toBeUndefined()
        board = publish(board, fresh, 0, 1, 'char:chat-c')
        expect(board.episodes.at(-1)).toMatchObject({ seriesId: 's2', no: 1 })
        expect(board.series.filter((item) => item.tabId === 'tab-if')).toHaveLength(2)
    })

    it('tells the readers which line the new episode is on and keeps the scores apart', () => {
        const { copy } = branched()
        let { board } = branched()
        board = publish(board, copy, 4, 5, SIDE)
        const plan = prepareGeneration({ board, chatKey: SIDE, views: copy, range: { start: 6, end: 7 }, random: () => 0 })!
        const request = buildGenerationRequest(plan, '이상한 나라')
        expect(request[0].content).toContain('본편의 다음 화가 아니다')
        expect(request[1].content).toContain('외전 [IF 스토리 › 로맨스 외전] (본편 2화 뒤에서 갈라진 다른 전개, 연재 중)')
        expect(request[1].content).toContain('새 화 본문 (로맨스 외전 2화)')
        expect(workScore(board, board.currentWorkId).episodes).toBe(2)
    })

    it('round-trips tabs, side stories and chat targets', () => {
        const { copy } = branched()
        let { board } = branched()
        board = publish(board, copy, 4, 5, SIDE)
        const restored = normalizeReaderBoard(JSON.parse(JSON.stringify(board)))!
        expect(restored.tabs).toEqual(board.tabs)
        expect(restored.series).toEqual(board.series)
        expect(restored.chatTargets).toEqual({ [SIDE]: 's1' })
        expect(restored.episodes.at(-1)?.seriesId).toBe('s1')
        // Boards from before side stories have none.
        const old = normalizeReaderBoard({ ...JSON.parse(JSON.stringify(boardWithReaders())), tabs: undefined, series: undefined, chatTargets: undefined })!
        expect(old).toMatchObject({ tabs: [], series: [], chatTargets: {} })
    })

    it('ends side stories with their work', () => {
        const { board } = branched()
        startNewWork(board, { id: 'w2', title: '신작', kind: 'new', chatKey: CHAT })
        expect(board.series[0].status).toBe('ended')
        expect(board.chatTargets).toEqual({})
    })
})

describe('forum', () => {
    it('keeps reader posts and polls apart from the serial', () => {
        expect(postSection({ kind: 'episode' })).toBe('serial')
        expect(postSection({ kind: 'event' })).toBe('serial')
        expect(postSection({ kind: 'thread' })).toBe('forum')
        expect(postSection({ kind: 'poll' })).toBe('forum')
    })

    it('tags reader posts with a heading, falling back to free talk', () => {
        const chat = views(4)
        const board = publish(boardWithReaders(), chat, 0, 1)
        const plan = prepareGeneration({ board, chatKey: CHAT, views: chat, range: { start: 2, end: 3 }, random: () => 0 })!
        applyGenerationResult(plan, {
            episode: { title: '둘', summary: '요약' },
            comments: [{ postNo: plan.episodePostNo, author: 'knight0011', text: '좋음' }],
            threads: [
                { author: '새벽감자', topic: 'character', title: '쿠루미 이야기', body: '귀엽다' },
                { author: 'knight0011', topic: 'nonsense', title: '아무말', body: '...' },
            ],
        }, { createId })
        const threads = plan.board.posts.filter((post) => post.kind === 'thread')
        expect(threads.map((post) => post.topic)).toEqual(['character', 'free'])
        expect(normalizeReaderBoard(plan.board)!.posts.filter((post) => post.kind === 'thread').map((post) => post.topic)).toEqual(['character', 'free'])
    })

    it('opens a topic as exactly one reader post about it', () => {
        const chat = views(6)
        let board = publish(boardWithReaders(), chat, 0, 1)
        board = publish(board, chat, 2, 3)
        const before = board.posts.length
        const plan = prepareGeneration({ board, chatKey: CHAT, views: chat, open: { kind: 'topic', topic: 'episode', subject: '반전', episodes: { from: 1, to: 1 } }, random: () => 0 })!
        expect(plan.targetPostNos).toEqual([])
        expect(plan.episode).toBeUndefined()
        expect(plan.focusEpisodeText).toContain('본문 1')
        expect(plan.focusEpisodeText).not.toContain('본문 3')
        const user = buildGenerationRequest(plan, '작품')[1].content
        expect(user).toContain('이번에 독자가 새로 쓸 글의 주제: [화 토론] 반전, 1화~1화')
        expect(user).not.toContain('작가가 연')
        expect(buildGenerationRequest(plan, '작품')[0].content).not.toContain('작가가 연 주제')
        applyGenerationResult(plan, {
            threads: [
                { author: 'knight0011', title: '1화 반전 납득됨?', body: '글쎄', comments: [{ author: '새벽감자', text: '난 좋았음' }] },
                { author: '새벽감자', title: '두 번째 글', body: '무시됨' },
            ],
        }, { createId })
        const added = plan.board.posts.slice(before)
        expect(added).toHaveLength(1)
        expect(added[0]).toMatchObject({ kind: 'thread', topic: 'episode' })
        // The opened subject is material only: not stored on the post, so it is never shown.
        expect(added[0].subject).toBeUndefined()
        expect(user).toContain('제목도 그 글의 내용에 맞게 글쓴이가 직접 짓는다')
        expect(added[0].comments).toHaveLength(1)
        expect(() => applyGenerationResult(prepareGeneration({ board, chatKey: CHAT, views: chat, open: { kind: 'topic', topic: 'free', subject: '' }, random: () => 0 })!, { comments: [] }, { createId }))
            .toThrow('독자 글')
    })

    it('runs a poll: readers name candidates, vote once, and the result goes to the serial', () => {
        const chat = views(4)
        const board = publish(boardWithReaders(), chat, 0, 1)
        board.audience.subscribers = 1000
        const plan = prepareGeneration({ board, chatKey: CHAT, views: chat, open: { kind: 'poll', title: '인기투표', options: [] }, random: () => 0 })!
        const pollNo = plan.targetPostNos[0]
        expect(plan.board.posts.find((post) => post.no === pollNo)!.kind).toBe('poll')
        const request = buildGenerationRequest(plan, '작품')
        expect(request[0].content).toContain('pollOptions')
        applyGenerationResult(plan, {
            pollOptions: ['쿠루미', '아오야마', '쿠루미'],
            votes: [
                { postNo: pollNo, handle: 'knight0011', option: 2 },
                { postNo: pollNo, handle: 'knight0011', option: 1 },
                { postNo: pollNo, handle: '새벽감자', option: '쿠루미' },
                { postNo: pollNo, handle: '지나가던사람', option: 1 },
            ],
            comments: [{ postNo: pollNo, author: '새벽감자', text: '쿠루미 최고' }],
        }, { createId })
        const poll = plan.board.posts.find((post) => post.no === pollNo)!.poll!
        expect(poll.options).toEqual(['쿠루미', '아오야마'])
        expect(poll.votes).toEqual({ knight0011: 1, 새벽감자: 0 })
        const tally = pollTally(poll)
        expect(tally.named).toEqual([1, 1])
        expect(tally.voters).toBeGreaterThan(2)

        const saved = normalizeReaderBoard(plan.board)!
        expect(saved.posts.find((post) => post.no === pollNo)!.poll).toEqual(poll)

        const notice = closePoll(saved, pollNo)!
        expect(postSection(notice)).toBe('serial')
        expect(notice.body).toContain('1위')
        expect(saved.posts.find((post) => post.no === pollNo)!.poll!.status).toBe('closed')
        expect(closePoll(saved, pollNo)).toBeNull()
    })

    it('lets the author pick who writes the topic post, even a passer-by', () => {
        const chat = views(2)
        const board = publish(boardWithReaders(), chat, 0, 1)
        const plan = prepareGeneration({ board: { ...board, settings: { ...board.settings, readersPerRun: 1 } }, chatKey: CHAT, views: chat, open: { kind: 'topic', topic: 'free', subject: '작가 까기', author: '새벽감자' }, random: () => 0 })!
        expect(plan.activeHandles).toContain('새벽감자')
        expect(buildGenerationRequest(plan, '작품')[1].content).toContain('글쓴이: 새벽감자')
        applyGenerationResult(plan, { threads: [{ author: 'knight0011', title: '솔직히 별로', body: '...' }] }, { createId })
        expect(plan.board.posts.at(-1)!.author).toBe('새벽감자')

        const stranger = prepareGeneration({ board, chatKey: CHAT, views: chat, open: { kind: 'topic', topic: 'free', subject: '', author: '악플러99' }, random: () => 0 })!
        expect(buildGenerationRequest(stranger, '작품')[1].content).toContain('명단에 없는 지나가던 독자')
        applyGenerationResult(stranger, { threads: [{ author: 'knight0011', title: '노잼', body: '...' }] }, { createId })
        const post = stranger.board.posts.at(-1)!
        expect(post.author).toBe('악플러99')
        expect(deletePost(stranger.board, post.no)).toBe(true)
        expect(stranger.board.posts.some((item) => item.no === post.no)).toBe(false)
        expect(deletePost(stranger.board, stranger.board.posts.find((item) => item.kind === 'episode')!.no)).toBe(false)
    })

    it('rejects a poll reply that names no candidates', () => {
        const chat = views(2)
        const board = publish(boardWithReaders(), chat, 0, 1)
        const plan = prepareGeneration({ board, chatKey: CHAT, views: chat, open: { kind: 'poll', title: '투표', options: [] }, random: () => 0 })!
        expect(() => applyGenerationResult(plan, { comments: [{ postNo: plan.targetPostNos[0], author: 'knight0011', text: '음' }] }, { createId })).toThrow('후보')
    })
})
