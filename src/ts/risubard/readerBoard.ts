// Reader board: a simulated web-novel reader forum that lives beside the chat.
// The story can be rewound and branched, but the board only moves forward in
// real time: readers remember episodes the author later took down.
//
// This module is pure (no storage, no requests) so the data rules are testable.

import { isOocAssistantTurn } from './oocTurns'

export const READER_BOARD_VERSION = 1
export const AUTHOR_HANDLE_DEFAULT = '작가'
/** Episode text past this many characters is trimmed in the middle for the request. */
export const EPISODE_TEXT_LIMIT = 60_000
/** Earlier-work verdicts each reader keeps. */
const PAST_OPINION_LIMIT = 3
/** Theories a reader keeps per work; the model sees exactly these, so older ones could never be resolved. */
const OPEN_THEORY_LIMIT = 6
const RESOLVED_THEORY_LIMIT = 2

export type ReaderBoardModel = 'model' | 'otherAx'

export interface ReaderBoardSettings {
    /** Board purpose and mood, written by the user. */
    concept: string
    /** 0 casual .. 4 professional critic. */
    level: number
    /** 0 gentle .. 4 brutal. */
    harshness: number
    /** Readers who comment in one run. */
    readersPerRun: number
    /** Size of the first roster. */
    rosterSize: number
    /** Lets the model add up to two new readers per run. */
    allowNewcomers: boolean
    authorName: string
    /** Character messages per episode when splitting a long range; 0 publishes the range as one episode. */
    splitSize: number
    /** Gives the readers BardWiki notes on what was published. */
    useWiki: boolean
    /** Generate runs that can be undone in a row. */
    undoDepth: number
}

export const UNDO_DEPTH_MAX = 5

export type ReaderBoardWorkKind = 'new' | 'reboot'

/**
 * One story serialized on the board. Starting a new work ends the current
 * one; readers keep who they are but judge the new work on its own, only
 * comparing it with the work before.
 */
export interface ReaderBoardWork {
    id: string
    /** 1, 2, 3... in the order the works started. */
    no: number
    title: string
    /** 'reboot' retells the previous work from the start; 'new' is another story. */
    kind: ReaderBoardWorkKind
    status: 'serial' | 'ended'
    /** First post of this work (its start notice, or 1 for the first work). */
    startedPostNo: number
    endedPostNo?: number
    createdAt: number
    endedAt?: number
}

/** Built-in tab of the main story; user tabs hold side stories. */
export const MAIN_TAB_ID = 'main'
export const MAIN_TAB_NAME = '본편'

/** A tab of side stories (외전) beside the main story. */
export interface ReaderBoardTab {
    id: string
    name: string
    createdAt: number
}

/**
 * One side story in a tab, written in one chat. Its episodes are numbered on
 * their own and never continue or replace the main story's.
 */
export interface ReaderBoardSeries {
    id: string
    workId: string
    tabId: string
    title: string
    /** Chat the side story is written in. */
    chatKey: string
    status: 'serial' | 'ended'
    /** Main-story episode the side story branches off after, if any. */
    branchNo?: number
    createdAt: number
    endedAt?: number
}

export interface ReaderTheory {
    id: string
    /** Work the theory is about. */
    workId: string
    text: string
    status: 'open' | 'confirmed' | 'refuted'
    /** Post number where the theory was raised or resolved. */
    postNo: number
    note?: string
}

export interface ReaderBoardReader {
    id: string
    handle: string
    persona: string
    taste: string
    dealbreakers: string
    level: number
    /** 0..1, how often the reader shows up. */
    activity: number
    /** Current thoughts about the current work. */
    opinion: string
    /** Last thoughts about earlier works, newest last. */
    pastOpinions: { workId: string; opinion: string }[]
    theories: ReaderTheory[]
    subscribed: boolean
    /** Banned by the author: never comments again. */
    banned?: boolean
    joinedPostNo: number
    lastActivePostNo: number
}

export interface ReaderBoardComment {
    /** Sequential within the post; never reused. */
    no: number
    author: string
    text: string
    /** `postNo-commentNo` of the comment this answers. */
    replyTo?: string
    byAuthor?: boolean
    createdAt: number
}

export type ReaderBoardPostKind = 'episode' | 'author' | 'event' | 'thread' | 'poll'

/** Heading of a reader post in the forum section. */
export type ReaderBoardTopic = 'episode' | 'character' | 'setting' | 'theory' | 'free'
export const READER_BOARD_TOPICS: ReaderBoardTopic[] = ['episode', 'character', 'setting', 'theory', 'free']
export const TOPIC_LABELS: Record<ReaderBoardTopic, string> = {
    episode: '화 토론',
    character: '인물',
    setting: '설정',
    theory: '떡밥',
    free: '잡담',
}

/** Serial: episodes, author posts and notices. Forum: what the readers write, and polls. */
export type ReaderBoardSection = 'serial' | 'forum'

export function postSection(post: Pick<ReaderBoardPost, 'kind'>): ReaderBoardSection {
    return post.kind === 'thread' || post.kind === 'poll' ? 'forum' : 'serial'
}

/** Most candidates one poll takes. */
export const POLL_OPTION_LIMIT = 12

export interface ReaderBoardPoll {
    options: string[]
    /** Named readers' votes: handle -> option index. */
    votes: Record<string, number>
    /** Silent audience votes per option, scaled from the named votes. */
    crowd: number[]
    status: 'open' | 'closed'
    closedAt?: number
    /** Notice that announced the result. */
    resultPostNo?: number
}

export interface ReaderBoardPost {
    no: number
    kind: ReaderBoardPostKind
    author: string
    title: string
    body: string
    episodeId?: string
    /** Side story a notice belongs to; episode posts go by their episode. */
    seriesId?: string
    /** Forum heading of a reader post. */
    topic?: ReaderBoardTopic
    /** Character, setting or episodes the author asked the readers to talk about. */
    subject?: string
    poll?: ReaderBoardPoll
    comments: ReaderBoardComment[]
    createdAt: number
}

export interface ReaderBoardEpisode {
    id: string
    workId: string
    /** Side story this episode belongs to; none for the main story. */
    seriesId?: string
    /** Episode number in its story line (restarts after a rewind). */
    no: number
    /** 0 for the first version of this number, then 1, 2... */
    revision: number
    title: string
    summary: string
    status: 'published' | 'retracted'
    /** Chat this episode was published from. */
    chatKey: string
    messageKeys: string[]
    messageHashes: string[]
    postNo: number
    createdAt: number
    retractedAt?: number
    editedAt?: number
}

export interface ReaderBoardMetric {
    episodeId: string
    workId: string
    postNo: number
    fun: number
    immersion: number
    plausibility: number
    nextIntent: number
    raters: number
    /** Named readers subscribed after this episode. */
    subscribers: number
    dropped: string[]
    joined: string[]
    /** Silent audience: people who read this episode and the lurkers subscribed after it. */
    views: number
    audienceSubscribers: number
    gained: number
    lost: number
}

export interface ReaderBoard {
    version: number
    id: string
    name: string
    characterId: string
    /** Chats linked to this board. More than one when shared. */
    chatKeys: string[]
    forkedFrom?: { boardId: string; boardName: string; postNo: number }
    settings: ReaderBoardSettings
    /** Always at least one; the last started one is current. */
    works: ReaderBoardWork[]
    currentWorkId: string
    /** Side-story tabs; the main story's tab is built in. */
    tabs: ReaderBoardTab[]
    series: ReaderBoardSeries[]
    /** chatKey -> side story the chat publishes to; absent means the main story. */
    chatTargets: Record<string, string>
    readers: ReaderBoardReader[]
    episodes: ReaderBoardEpisode[]
    posts: ReaderBoardPost[]
    metrics: ReaderBoardMetric[]
    /**
     * Lurkers: the many who read and never comment. They are numbers, not
     * readers, and grow or shrink with the scores.
     */
    audience: { subscribers: number }
    nextPostNo: number
    nextTheoryNo: number
    /** Author posts and comments the readers have not answered yet. */
    pendingAuthor: { postNo: number; commentNo?: number }[]
    createdAt: number
    updatedAt: number
}

export interface ReaderBoardSummary {
    id: string
    name: string
    characterId: string
    chatKeys: string[]
    postCount: number
    readerCount: number
    subscriberCount: number
    /** Published episodes of the current work. */
    episodeCount: number
    workCount?: number
    workTitle?: string
    forkedFrom?: ReaderBoard['forkedFrom']
    /** First message key of each published episode of the current work, for finding a copied chat's board. */
    episodeKeys: string[]
    createdAt: number
    updatedAt: number
}

export interface ReaderBoardIndex {
    version: number
    boards: ReaderBoardSummary[]
    /** chatKey -> boardId */
    links: Record<string, string>
    model: ReaderBoardModel
    /** Extra system message sent first with every board request, for every board. */
    systemPrompt: string
    systemPromptEnabled: boolean
    /** Saved board moods to start a board from or switch to. */
    conceptPresets: ReaderBoardConceptPreset[]
    appearance: ReaderBoardAppearance
}

export interface ReaderBoardConceptPreset {
    id: string
    name: string
    concept: string
    level: number
    harshness: number
}

export type ReaderBoardStyle = 'card' | 'forum' | 'reading'

export interface ReaderBoardAppearance {
    style: ReaderBoardStyle
    /** Feed text size, 0.85 to 1.4. */
    scale: number
}

export const READER_BOARD_STYLES: { id: ReaderBoardStyle; label: string }[] = [
    { id: 'card', label: '카드' },
    { id: 'forum', label: '커뮤니티' },
    { id: 'reading', label: '읽기' },
]

function normalizeAppearance(value: unknown): ReaderBoardAppearance {
    const record = isRecord(value) ? value : {}
    const style = READER_BOARD_STYLES.some((item) => item.id === record.style) ? record.style as ReaderBoardStyle : 'card'
    const scale = Number(record.scale)
    return { style, scale: Number.isFinite(scale) ? Math.min(1.4, Math.max(0.85, Math.round(scale * 20) / 20)) : 1 }
}

function normalizeConceptPreset(value: unknown): ReaderBoardConceptPreset | null {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || !value.name.trim()) return null
    return {
        id: value.id.slice(0, 80),
        name: value.name.trim().slice(0, 40),
        concept: text(value.concept, 4000),
        level: clampInt(value.level, 0, 4, 1),
        harshness: clampInt(value.harshness, 0, 4, 2),
    }
}

export const LEVEL_LABELS = ['가볍게 즐기는 독자', '일반 독자', '장르 애호가', '깐깐한 고인물', '전문 비평가'] as const
export const HARSHNESS_LABELS = ['다정함', '우호적', '솔직함', '냉정함', '가혹함'] as const

const LEVEL_PROMPTS = [
    '대부분 가볍게 읽고 즉각적인 재미와 매력 위주로 반응한다. 분석보다 감정과 호응이 많다.',
    '평범한 웹소설 독자들이다. 재미, 답답함, 장면의 매력과 캐릭터 호감을 솔직하게 말한다.',
    '이 게시판의 장르와 문법에 익숙한 애호가들이다. 전개, 묘사, 캐릭터성, 설정 일관성을 나름의 눈으로 따진다.',
    '이 분야를 오래 읽은 깐깐한 독자들이다. 기대하는 매력의 밀도, 개연성, 캐릭터 일관성, 완성도를 집요하게 본다.',
    '전문 비평가 수준의 독자들이다. 이 게시판이 중시하는 요소와 구조, 문체, 연출을 근거와 함께 평가한다.',
]
const HARSHNESS_PROMPTS = [
    '분위기는 다정하다. 불만도 부드럽게 돌려 말한다. 그래도 거짓 칭찬은 하지 않는다.',
    '분위기는 우호적이다. 좋은 점을 먼저 말하지만 문제는 분명히 짚는다.',
    '분위기는 솔직하다. 좋으면 좋다, 별로면 별로라고 그대로 말한다.',
    '분위기는 냉정하다. 칭찬은 아끼고 약점을 먼저 본다. 지루하면 바로 이탈한다.',
    '분위기는 가혹하다. 사소한 허점도 놓치지 않고 비꼬기도 한다. 기대를 채우지 못하면 미련 없이 떠난다.',
]

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
    const number = Math.round(Number(value))
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback
}

function text(value: unknown, max = 4000): string {
    return typeof value === 'string' ? value.slice(0, max) : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function defaultReaderBoardSettings(): ReaderBoardSettings {
    return {
        concept: '',
        level: 1,
        harshness: 2,
        readersPerRun: 5,
        rosterSize: 12,
        allowNewcomers: true,
        authorName: AUTHOR_HANDLE_DEFAULT,
        splitSize: 0,
        useWiki: true,
        undoDepth: 3,
    }
}

export function normalizeReaderBoardSettings(value: unknown): ReaderBoardSettings {
    const base = defaultReaderBoardSettings()
    if (!isRecord(value)) return base
    return {
        concept: text(value.concept, 4000),
        level: clampInt(value.level, 0, 4, base.level),
        harshness: clampInt(value.harshness, 0, 4, base.harshness),
        readersPerRun: clampInt(value.readersPerRun, 1, 15, base.readersPerRun),
        rosterSize: clampInt(value.rosterSize, 3, 40, base.rosterSize),
        allowNewcomers: typeof value.allowNewcomers === 'boolean' ? value.allowNewcomers : base.allowNewcomers,
        authorName: text(value.authorName, 40).trim() || AUTHOR_HANDLE_DEFAULT,
        splitSize: clampInt(value.splitSize, 0, 500, base.splitSize),
        useWiki: typeof value.useWiki === 'boolean' ? value.useWiki : base.useWiki,
        undoDepth: clampInt(value.undoDepth, 1, UNDO_DEPTH_MAX, base.undoDepth),
    }
}

export function chatKeyOf(characterId: string, chatId: string): string {
    return `${characterId}:${chatId}`
}

const FIRST_WORK_ID = 'w1'

function firstWork(now: number): ReaderBoardWork {
    return { id: FIRST_WORK_ID, no: 1, title: '', kind: 'new', status: 'serial', startedPostNo: 1, createdAt: now }
}

export function createReaderBoard(input: {
    id: string
    name: string
    characterId: string
    chatKey?: string
    settings?: Partial<ReaderBoardSettings>
    now?: number
}): ReaderBoard {
    const now = input.now ?? Date.now()
    return {
        version: READER_BOARD_VERSION,
        id: input.id,
        name: input.name.trim() || '독자 게시판',
        characterId: input.characterId,
        chatKeys: input.chatKey ? [input.chatKey] : [],
        settings: normalizeReaderBoardSettings({ ...defaultReaderBoardSettings(), ...input.settings }),
        works: [firstWork(now)],
        currentWorkId: FIRST_WORK_ID,
        tabs: [],
        series: [],
        chatTargets: {},
        readers: [],
        episodes: [],
        posts: [],
        metrics: [],
        audience: { subscribers: 0 },
        nextPostNo: 1,
        nextTheoryNo: 1,
        pendingAuthor: [],
        createdAt: now,
        updatedAt: now,
    }
}

function workIdOf(value: unknown, fallback: string): string {
    return typeof value === 'string' && value ? value.slice(0, 80) : fallback
}

function normalizeWork(value: unknown): ReaderBoardWork | null {
    if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null
    return {
        id: value.id.slice(0, 80),
        no: clampInt(value.no, 1, 1e6, 1),
        title: text(value.title, 120).trim(),
        kind: value.kind === 'reboot' ? 'reboot' : 'new',
        status: value.status === 'ended' ? 'ended' : 'serial',
        startedPostNo: clampInt(value.startedPostNo, 1, 1e9, 1),
        ...(typeof value.endedPostNo === 'number' ? { endedPostNo: clampInt(value.endedPostNo, 0, 1e9, 0) } : {}),
        createdAt: clampInt(value.createdAt, 0, Number.MAX_SAFE_INTEGER, 0),
        ...(typeof value.endedAt === 'number' ? { endedAt: value.endedAt } : {}),
    }
}

function normalizeTheory(value: unknown, workId: string): ReaderTheory | null {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.text !== 'string') return null
    const status = value.status === 'confirmed' || value.status === 'refuted' ? value.status : 'open'
    return {
        id: value.id,
        workId: workIdOf(value.workId, workId),
        text: text(value.text, 600),
        status,
        postNo: clampInt(value.postNo, 0, 1e9, 0),
        ...(typeof value.note === 'string' && value.note ? { note: text(value.note, 600) } : {}),
    }
}

/** Keeps the newest open and resolved theories of each work, in their original order. */
export function trimTheories(theories: ReaderTheory[]): ReaderTheory[] {
    const keep = new Set<ReaderTheory>()
    const counts = new Map<string, number>()
    for (let i = theories.length - 1; i >= 0; i--) {
        const theory = theories[i]
        const open = theory.status === 'open'
        const key = `${theory.workId}
${open ? 'open' : 'resolved'}`
        const count = counts.get(key) ?? 0
        if (count >= (open ? OPEN_THEORY_LIMIT : RESOLVED_THEORY_LIMIT)) continue
        counts.set(key, count + 1)
        keep.add(theory)
    }
    return theories.filter((theory) => keep.has(theory))
}

function normalizeReader(value: unknown, workId = FIRST_WORK_ID): ReaderBoardReader | null {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.handle !== 'string' || !value.handle.trim()) return null
    const activity = Number(value.activity)
    const pastOpinions = Array.isArray(value.pastOpinions)
        ? value.pastOpinions.filter(isRecord)
            .filter((item) => typeof item.workId === 'string' && typeof item.opinion === 'string' && item.opinion.trim())
            .map((item) => ({ workId: workIdOf(item.workId, workId), opinion: text(item.opinion, 800) }))
            .slice(-PAST_OPINION_LIMIT)
        : []
    return {
        id: value.id,
        handle: text(value.handle, 40).trim(),
        persona: text(value.persona, 800),
        taste: text(value.taste, 600),
        dealbreakers: text(value.dealbreakers, 600),
        level: clampInt(value.level, 0, 4, 1),
        activity: Number.isFinite(activity) ? Math.min(1, Math.max(0.05, activity)) : 0.6,
        opinion: text(value.opinion, 800),
        pastOpinions,
        theories: Array.isArray(value.theories) ? trimTheories(value.theories.map((item) => normalizeTheory(item, workId)).filter((item): item is ReaderTheory => !!item)) : [],
        subscribed: value.subscribed !== false,
        ...(value.banned === true ? { banned: true } : {}),
        joinedPostNo: clampInt(value.joinedPostNo, 0, 1e9, 0),
        lastActivePostNo: clampInt(value.lastActivePostNo, 0, 1e9, 0),
    }
}

function normalizeComment(value: unknown): ReaderBoardComment | null {
    if (!isRecord(value) || typeof value.text !== 'string') return null
    return {
        no: clampInt(value.no, 1, 1e9, 1),
        author: text(value.author, 40) || '익명',
        text: text(value.text, 6000),
        ...(typeof value.replyTo === 'string' && /^\d+-\d+$/.test(value.replyTo) ? { replyTo: value.replyTo } : {}),
        ...(value.byAuthor === true ? { byAuthor: true } : {}),
        createdAt: clampInt(value.createdAt, 0, Number.MAX_SAFE_INTEGER, 0),
    }
}

const POST_KINDS: ReaderBoardPostKind[] = ['episode', 'author', 'event', 'thread', 'poll']

function normalizePoll(value: unknown): ReaderBoardPoll | null {
    if (!isRecord(value) || !Array.isArray(value.options)) return null
    const options = value.options.map((item) => text(item, 80).trim()).filter(Boolean).slice(0, POLL_OPTION_LIMIT)
    const votes: Record<string, number> = {}
    if (isRecord(value.votes)) {
        for (const [handle, choice] of Object.entries(value.votes)) {
            const index = clampInt(choice, -1, options.length - 1, -1)
            if (index >= 0) votes[handle.slice(0, 40)] = index
        }
    }
    const crowd = options.map((_, index) => clampInt(Array.isArray(value.crowd) ? value.crowd[index] : 0, 0, 1e9, 0))
    return {
        options,
        votes,
        crowd,
        status: value.status === 'closed' ? 'closed' : 'open',
        ...(typeof value.closedAt === 'number' ? { closedAt: clampInt(value.closedAt, 0, Number.MAX_SAFE_INTEGER, 0) } : {}),
        ...(typeof value.resultPostNo === 'number' ? { resultPostNo: clampInt(value.resultPostNo, 1, 1e9, 1) } : {}),
    }
}

function normalizePost(value: unknown): ReaderBoardPost | null {
    if (!isRecord(value)) return null
    const kind = POST_KINDS.includes(value.kind as ReaderBoardPostKind) ? value.kind as ReaderBoardPostKind : 'thread'
    return {
        no: clampInt(value.no, 1, 1e9, 1),
        kind,
        author: text(value.author, 40) || '익명',
        title: text(value.title, 300),
        body: text(value.body, 20000),
        ...(typeof value.episodeId === 'string' ? { episodeId: value.episodeId } : {}),
        ...(typeof value.seriesId === 'string' && value.seriesId ? { seriesId: value.seriesId.slice(0, 80) } : {}),
        ...(READER_BOARD_TOPICS.includes(value.topic as ReaderBoardTopic) ? { topic: value.topic as ReaderBoardTopic } : {}),
        ...(typeof value.subject === 'string' && value.subject.trim() ? { subject: value.subject.trim().slice(0, 120) } : {}),
        ...(kind === 'poll' ? { poll: normalizePoll(value.poll) ?? { options: [], votes: {}, crowd: [], status: 'open' as const } } : {}),
        comments: Array.isArray(value.comments) ? value.comments.map(normalizeComment).filter((item): item is ReaderBoardComment => !!item) : [],
        createdAt: clampInt(value.createdAt, 0, Number.MAX_SAFE_INTEGER, 0),
    }
}

function stringList(value: unknown, max = 100_000): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, max) : []
}

function normalizeEpisode(value: unknown, workId: string): ReaderBoardEpisode | null {
    if (!isRecord(value) || typeof value.id !== 'string') return null
    const messageKeys = stringList(value.messageKeys)
    const messageHashes = stringList(value.messageHashes)
    if (messageKeys.length !== messageHashes.length) return null
    return {
        id: value.id,
        workId: workIdOf(value.workId, workId),
        ...(typeof value.seriesId === 'string' && value.seriesId ? { seriesId: value.seriesId.slice(0, 80) } : {}),
        no: clampInt(value.no, 1, 1e9, 1),
        revision: clampInt(value.revision, 0, 1e6, 0),
        title: text(value.title, 200),
        summary: text(value.summary, 4000),
        status: value.status === 'retracted' ? 'retracted' : 'published',
        chatKey: text(value.chatKey, 400),
        messageKeys,
        messageHashes,
        postNo: clampInt(value.postNo, 0, 1e9, 0),
        createdAt: clampInt(value.createdAt, 0, Number.MAX_SAFE_INTEGER, 0),
        ...(typeof value.retractedAt === 'number' ? { retractedAt: value.retractedAt } : {}),
        ...(typeof value.editedAt === 'number' ? { editedAt: value.editedAt } : {}),
    }
}

function normalizeTab(value: unknown): ReaderBoardTab | null {
    if (!isRecord(value) || typeof value.id !== 'string' || !value.id || value.id === MAIN_TAB_ID) return null
    return {
        id: value.id.slice(0, 80),
        name: text(value.name, 40).trim() || '외전',
        createdAt: clampInt(value.createdAt, 0, Number.MAX_SAFE_INTEGER, 0),
    }
}

function normalizeSeries(value: unknown, workId: string, tabIds: Set<string>): ReaderBoardSeries | null {
    if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null
    if (typeof value.tabId !== 'string' || !tabIds.has(value.tabId)) return null
    return {
        id: value.id.slice(0, 80),
        workId: workIdOf(value.workId, workId),
        tabId: value.tabId,
        title: text(value.title, 80).trim() || '외전',
        chatKey: text(value.chatKey, 400),
        status: value.status === 'ended' ? 'ended' : 'serial',
        ...(typeof value.branchNo === 'number' && value.branchNo > 0 ? { branchNo: clampInt(value.branchNo, 1, 1e9, 1) } : {}),
        createdAt: clampInt(value.createdAt, 0, Number.MAX_SAFE_INTEGER, 0),
        ...(typeof value.endedAt === 'number' ? { endedAt: value.endedAt } : {}),
    }
}

function score(value: unknown): number {
    const number = Number(value)
    return Number.isFinite(number) ? Math.min(10, Math.max(0, number)) : 0
}

function normalizeMetric(value: unknown, workOfEpisode: (episodeId: string) => string): ReaderBoardMetric | null {
    if (!isRecord(value) || typeof value.episodeId !== 'string') return null
    return {
        episodeId: value.episodeId,
        workId: workIdOf(value.workId, workOfEpisode(value.episodeId)),
        postNo: clampInt(value.postNo, 0, 1e9, 0),
        fun: score(value.fun),
        immersion: score(value.immersion),
        plausibility: score(value.plausibility),
        nextIntent: score(value.nextIntent),
        raters: clampInt(value.raters, 0, 1000, 0),
        subscribers: clampInt(value.subscribers, 0, 10000, 0),
        dropped: stringList(value.dropped, 100),
        joined: stringList(value.joined, 100),
        views: clampInt(value.views, 0, 1e9, 0),
        audienceSubscribers: clampInt(value.audienceSubscribers, 0, 1e9, 0),
        gained: clampInt(value.gained, 0, 1e9, 0),
        lost: clampInt(value.lost, 0, 1e9, 0),
    }
}

export function normalizeReaderBoard(value: unknown): ReaderBoard | null {
    if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null
    const posts = Array.isArray(value.posts) ? value.posts.map(normalizePost).filter((item): item is ReaderBoardPost => !!item) : []
    const maxPostNo = posts.reduce((max, post) => Math.max(max, post.no), 0)
    const pendingAuthor = Array.isArray(value.pendingAuthor)
        ? value.pendingAuthor.filter(isRecord).map((item) => ({
            postNo: clampInt(item.postNo, 1, 1e9, 1),
            ...(item.commentNo !== undefined ? { commentNo: clampInt(item.commentNo, 1, 1e9, 1) } : {}),
        }))
        : []
    // Boards from before works existed hold one work.
    const parsedWorks = Array.isArray(value.works) ? value.works.map(normalizeWork).filter((item): item is ReaderBoardWork => !!item) : []
    const works = parsedWorks.length > 0
        ? [...new Map(parsedWorks.map((work) => [work.id, work])).values()].sort((a, b) => a.no - b.no)
        : [firstWork(clampInt(value.createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now()))]
    const fallbackWork = works[0].id
    const currentWorkId = typeof value.currentWorkId === 'string' && works.some((work) => work.id === value.currentWorkId)
        ? value.currentWorkId
        : works[works.length - 1].id
    const readers = Array.isArray(value.readers) ? value.readers.map((item) => normalizeReader(item, fallbackWork)).filter((item): item is ReaderBoardReader => !!item) : []
    const maxTheory = readers.flatMap((reader) => reader.theories)
        .reduce((max, theory) => Math.max(max, Number(theory.id.replace(/^t/, '')) || 0), 0)
    const tabs = Array.isArray(value.tabs) ? [...new Map(value.tabs.map(normalizeTab).filter((item): item is ReaderBoardTab => !!item).map((tab) => [tab.id, tab])).values()] : []
    const tabIds = new Set(tabs.map((tab) => tab.id))
    const series = Array.isArray(value.series)
        ? [...new Map(value.series.map((item) => normalizeSeries(item, fallbackWork, tabIds)).filter((item): item is ReaderBoardSeries => !!item).map((item) => [item.id, item])).values()]
        : []
    const seriesIds = new Set(series.map((item) => item.id))
    const chatTargets: Record<string, string> = {}
    if (isRecord(value.chatTargets)) {
        for (const [key, target] of Object.entries(value.chatTargets)) if (typeof target === 'string' && seriesIds.has(target)) chatTargets[key] = target
    }
    // An episode of a side story that is gone falls back to the main story.
    const episodes = Array.isArray(value.episodes)
        ? value.episodes.map((item) => normalizeEpisode(item, fallbackWork)).filter((item): item is ReaderBoardEpisode => !!item)
            .map((episode) => {
                if (!episode.seriesId || seriesIds.has(episode.seriesId)) return episode
                const { seriesId: _, ...rest } = episode
                return rest
            })
        : []
    const workOfEpisode = (episodeId: string) => episodes.find((episode) => episode.id === episodeId)?.workId ?? fallbackWork
    return {
        version: READER_BOARD_VERSION,
        id: value.id,
        name: text(value.name, 120).trim() || '독자 게시판',
        characterId: text(value.characterId, 200),
        chatKeys: stringList(value.chatKeys, 200),
        ...(isRecord(value.forkedFrom) && typeof value.forkedFrom.boardId === 'string'
            ? { forkedFrom: {
                boardId: value.forkedFrom.boardId,
                boardName: text(value.forkedFrom.boardName, 120),
                postNo: clampInt(value.forkedFrom.postNo, 0, 1e9, 0),
            } }
            : {}),
        settings: normalizeReaderBoardSettings(value.settings),
        works,
        currentWorkId,
        tabs,
        series,
        chatTargets,
        readers,
        episodes,
        posts,
        metrics: Array.isArray(value.metrics) ? value.metrics.map((item) => normalizeMetric(item, workOfEpisode)).filter((item): item is ReaderBoardMetric => !!item) : [],
        audience: { subscribers: clampInt(isRecord(value.audience) ? value.audience.subscribers : 0, 0, 1e9, 0) },
        nextPostNo: Math.max(maxPostNo + 1, clampInt(value.nextPostNo, 1, 1e9, 1)),
        nextTheoryNo: Math.max(maxTheory + 1, clampInt(value.nextTheoryNo, 1, 1e9, 1)),
        pendingAuthor,
        createdAt: clampInt(value.createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
        updatedAt: clampInt(value.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    }
}

export function emptyReaderBoardIndex(): ReaderBoardIndex {
    return {
        version: READER_BOARD_VERSION,
        boards: [],
        links: {},
        model: 'model',
        systemPrompt: '',
        systemPromptEnabled: false,
        conceptPresets: [],
        appearance: normalizeAppearance(undefined),
    }
}

export function normalizeReaderBoardIndex(value: unknown): ReaderBoardIndex {
    const empty = emptyReaderBoardIndex()
    if (!isRecord(value)) return empty
    const boards = Array.isArray(value.boards)
        ? value.boards.filter((item): item is ReaderBoardSummary => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string')
            .map((item) => ({
                ...item,
                chatKeys: stringList(item.chatKeys, 200),
                episodeKeys: stringList(item.episodeKeys, 200),
            }))
        : []
    const ids = new Set(boards.map((board) => board.id))
    const links: Record<string, string> = {}
    if (isRecord(value.links)) {
        for (const [key, id] of Object.entries(value.links)) {
            if (typeof id === 'string' && ids.has(id)) links[key] = id
        }
    }
    return {
        version: READER_BOARD_VERSION,
        boards,
        links,
        model: value.model === 'otherAx' ? 'otherAx' : 'model',
        systemPrompt: text(value.systemPrompt, 40000),
        systemPromptEnabled: value.systemPromptEnabled === true,
        conceptPresets: Array.isArray(value.conceptPresets)
            ? value.conceptPresets.map(normalizeConceptPreset).filter((item): item is ReaderBoardConceptPreset => !!item).slice(0, 50)
            : [],
        appearance: normalizeAppearance(value.appearance),
    }
}

export function summarizeReaderBoard(board: ReaderBoard): ReaderBoardSummary {
    return {
        id: board.id,
        name: board.name,
        characterId: board.characterId,
        chatKeys: [...board.chatKeys],
        postCount: board.posts.length,
        readerCount: board.readers.length,
        subscriberCount: totalSubscribers(board),
        episodeCount: board.episodes.filter((episode) => episode.status === 'published' && episode.workId === board.currentWorkId).length,
        workCount: board.works.length,
        workTitle: currentWork(board).title,
        ...(board.forkedFrom ? { forkedFrom: { ...board.forkedFrom } } : {}),
        episodeKeys: board.episodes
            .filter((episode) => episode.status === 'published' && episode.workId === board.currentWorkId && episode.messageKeys.length > 0)
            .map((episode) => episode.messageKeys[0])
            .slice(-200),
        createdAt: board.createdAt,
        updatedAt: board.updatedAt,
    }
}

// ---------------------------------------------------------------- works

export function currentWork(board: ReaderBoard): ReaderBoardWork {
    return board.works.find((work) => work.id === board.currentWorkId) ?? board.works[board.works.length - 1]
}

/** The work right before the current one, the only one readers compare with. */
export function previousWork(board: ReaderBoard): ReaderBoardWork | undefined {
    const current = currentWork(board)
    return board.works.filter((work) => work.no < current.no).sort((a, b) => b.no - a.no)[0]
}

export function workLabel(work: Pick<ReaderBoardWork, 'no' | 'title'>): string {
    return work.title || `작품 ${work.no}`
}

export interface WorkScore {
    episodes: number
    fun: number
    immersion: number
    plausibility: number
    nextIntent: number
}

/**
 * Average scores of a work's published main-story episodes in story order. With `limit`,
 * only its first episodes count, so a new work's opening can be held against
 * the previous work's opening.
 */
export function workScore(board: ReaderBoard, workId: string, limit?: number): WorkScore {
    const episodes = new Map(board.episodes
        .filter((episode) => episode.workId === workId && episode.status === 'published' && !episode.seriesId)
        .map((episode) => [episode.id, episode]))
    const rows = board.metrics
        .filter((metric) => episodes.has(metric.episodeId) && metric.raters > 0)
        .sort((a, b) => episodes.get(a.episodeId)!.no - episodes.get(b.episodeId)!.no)
        .slice(0, limit ?? Infinity)
    const average = (key: 'fun' | 'immersion' | 'plausibility' | 'nextIntent') => rows.length
        ? Math.round(rows.reduce((sum, row) => sum + row[key], 0) / rows.length * 10) / 10
        : 0
    return {
        episodes: rows.length,
        fun: average('fun'),
        immersion: average('immersion'),
        plausibility: average('plausibility'),
        nextIntent: average('nextIntent'),
    }
}

/**
 * Ends the current work and starts the next one, optionally moving the board
 * to another chat. Readers keep their personality; their thoughts about the
 * ended work become a one-line verdict to compare against.
 */
export function startNewWork(board: ReaderBoard, input: {
    id: string
    title: string
    kind: ReaderBoardWorkKind
    /** Moves the board to this chat only. */
    chatKey?: string
    notice?: { title: string; body: string }
    /** Readers who unsubscribed give the new work one more look. */
    welcomeBack?: boolean
    now?: number
}): ReaderBoardWork {
    const now = input.now ?? Date.now()
    const ended = currentWork(board)
    ended.status = 'ended'
    ended.endedPostNo = board.nextPostNo - 1
    ended.endedAt = now
    for (const item of board.series) {
        if (item.workId !== ended.id || item.status === 'ended') continue
        item.status = 'ended'
        item.endedAt = now
    }
    board.chatTargets = {}
    for (const reader of board.readers) {
        const opinion = reader.opinion.trim()
        if (opinion) {
            reader.pastOpinions = [...reader.pastOpinions.filter((item) => item.workId !== ended.id), { workId: ended.id, opinion }]
                .slice(-PAST_OPINION_LIMIT)
        }
        reader.opinion = ''
        if (input.welcomeBack) reader.subscribed = true
    }
    const work: ReaderBoardWork = {
        id: input.id,
        no: Math.max(...board.works.map((item) => item.no)) + 1,
        title: input.title.trim().slice(0, 120),
        kind: input.kind,
        status: 'serial',
        startedPostNo: board.nextPostNo,
        createdAt: now,
    }
    board.works.push(work)
    board.currentWorkId = work.id
    board.posts.push({
        no: board.nextPostNo++,
        kind: 'event',
        author: '게시판 알림',
        // No work numbers here: the readers see this post and must not count restarts.
        title: `새 연재 시작${work.title ? `: ${work.title}` : ''}`,
        body: input.kind === 'reboot'
            ? `${ended.title ? `『${ended.title}』` : '이전 작품'}을(를) 처음부터 다시 쓴 판이 연재를 시작합니다.`
            : `${ended.title ? `『${ended.title}』` : '이전 작품'} 연재를 마치고 새 작품이 연재를 시작합니다.`,
        comments: [],
        createdAt: now,
    })
    if (input.chatKey) board.chatKeys = [input.chatKey]
    if (input.notice?.body.trim()) addAuthorPost(board, { ...input.notice, now })
    board.updatedAt = now
    return work
}

// ---------------------------------------------------------------- side stories

export function findSeries(board: ReaderBoard, id: string | undefined): ReaderBoardSeries | undefined {
    return id ? board.series.find((item) => item.id === id) : undefined
}

/** Side story this chat publishes to in the current work, or undefined for the main story. */
export function chatSeries(board: ReaderBoard, chatKey: string): ReaderBoardSeries | undefined {
    const series = findSeries(board, board.chatTargets[chatKey])
    return series && series.workId === board.currentWorkId && series.chatKey === chatKey ? series : undefined
}

export function tabName(board: ReaderBoard, tabId: string): string {
    if (tabId === MAIN_TAB_ID) return MAIN_TAB_NAME
    return board.tabs.find((tab) => tab.id === tabId)?.name ?? '외전'
}

/** "IF 스토리 › 캐릭터 1 로맨스" */
export function seriesLabel(board: ReaderBoard, series: ReaderBoardSeries): string {
    return `${tabName(board, series.tabId)} › ${series.title}`
}

/** Tab a post shows under: its episode's side story, or the main story. */
export function postTabId(board: ReaderBoard, post: ReaderBoardPost): string {
    const seriesId = post.seriesId ?? (post.episodeId ? board.episodes.find((episode) => episode.id === post.episodeId)?.seriesId : undefined)
    return findSeries(board, seriesId)?.tabId ?? MAIN_TAB_ID
}

export function addTab(board: ReaderBoard, input: { id: string; name: string; now?: number }): ReaderBoardTab {
    const tab = { id: input.id, name: input.name.trim().slice(0, 40) || '외전', createdAt: input.now ?? Date.now() }
    board.tabs.push(tab)
    board.updatedAt = tab.createdAt
    return tab
}

/**
 * Starts a side story in a tab, written in this chat from now on. When the
 * chat already holds main-story episodes (a copied chat), the side story
 * branches off after the last of them.
 */
export function startSeries(board: ReaderBoard, input: {
    id: string
    chatKey: string
    views: ChatMessageView[]
    tabId: string
    title: string
    now?: number
}): ReaderBoardSeries {
    const now = input.now ?? Date.now()
    const base = analyzeLine(board, input.chatKey, input.views, undefined).lineage
    const series: ReaderBoardSeries = {
        id: input.id,
        workId: board.currentWorkId,
        tabId: board.tabs.some((tab) => tab.id === input.tabId) ? input.tabId : (board.tabs[0]?.id ?? input.tabId),
        title: input.title.trim().slice(0, 80) || `외전 ${board.series.filter((item) => item.workId === board.currentWorkId).length + 1}`,
        chatKey: input.chatKey,
        status: 'serial',
        ...(base.length > 0 ? { branchNo: base[base.length - 1].no } : {}),
        createdAt: now,
    }
    board.series.push(series)
    board.chatTargets[input.chatKey] = series.id
    if (!board.chatKeys.includes(input.chatKey)) board.chatKeys.push(input.chatKey)
    board.updatedAt = now
    return series
}

/** Points the chat at the main story (no id) or at one of its own side stories. */
export function setChatTarget(board: ReaderBoard, chatKey: string, seriesId?: string): boolean {
    const series = findSeries(board, seriesId)
    if (seriesId && (!series || series.chatKey !== chatKey || series.workId !== board.currentWorkId)) return false
    if (series) board.chatTargets[chatKey] = series.id
    else delete board.chatTargets[chatKey]
    board.updatedAt = Date.now()
    return true
}

/** Finishes a side story: a notice goes up and its episodes are never rewound. */
export function endSeries(board: ReaderBoard, seriesId: string, now = Date.now()): boolean {
    const series = findSeries(board, seriesId)
    if (!series || series.status === 'ended') return false
    series.status = 'ended'
    series.endedAt = now
    const count = board.episodes.filter((episode) => episode.seriesId === series.id && episode.status === 'published').length
    board.posts.push({
        no: board.nextPostNo++,
        kind: 'event',
        author: '게시판 알림',
        title: `외전 『${series.title}』 완결`,
        body: `${tabName(board, series.tabId)} 탭의 외전 『${series.title}』이(가) ${count}화로 완결되었습니다.`,
        seriesId: series.id,
        comments: [],
        createdAt: now,
    })
    board.updatedAt = now
    return true
}

// ---------------------------------------------------------------- audience

/** Everyone subscribed: lurkers plus the named readers. */
export function totalSubscribers(board: ReaderBoard): number {
    return board.audience.subscribers + board.readers.filter((reader) => reader.subscribed && !reader.banned).length
}

function unitFrom(seed: string): number {
    return parseInt(hashText(seed), 36) / 0xffffffff
}

export interface AudienceRating {
    fun: number
    immersion: number
    nextIntent: number
    /** Whether this reader was already subscribed before reading the episode. */
    wasSubscribed?: boolean
}

/**
 * How the silent audience moves after one episode. Returning subscribers read
 * more when the last episode left them wanting the next; new visitors find the
 * work through both overall quality and enthusiastic fans, and harsher boards
 * are calibrated so strict scoring does not cause constant churn. `seed` keeps
 * the small jitter repeatable.
 */
export function simulateAudience(input: {
    subscribers: number
    /** Scores of this episode, or null when nobody rated it. */
    scores: { fun: number; immersion: number; nextIntent: number } | null
    /** Individual reader ratings, when available. */
    ratings?: AudienceRating[]
    /** Board harshness (0..4); harsher boards score lower for the same satisfaction. */
    harshness?: number
    /** Will to read on left by the previous episode (0..10). */
    previousIntent: number
    seed: string
}): { views: number; gained: number; lost: number; subscribers: number } {
    const jitter = (key: string) => 0.85 + unitFrom(`${input.seed}:${key}`) * 0.3
    const readRate = Math.min(0.95, Math.max(0.5, 0.55 + input.previousIntent / 25))
    const returning = Math.round(input.subscribers * readRate)
    const quality = input.scores ? input.scores.fun * 0.6 + input.scores.immersion * 0.4 : 5
    const ratings = input.ratings?.length ? input.ratings : null
    let appeal = quality
    if (ratings) {
        const ranked = ratings.map((item) => item.fun * 0.6 + item.immersion * 0.4).sort((a, b) => b - a)
        const top = ranked.slice(0, Math.max(1, Math.ceil(ranked.length / 2)))
        const topQuality = top.reduce((sum, value) => sum + value, 0) / top.length
        appeal = quality * 0.5 + topQuality * 0.5
    }
    const harshnessShift = Math.max(0, clampInt(input.harshness ?? 2, 0, 4, 2) - 2) * 0.45
    const effectiveAppeal = Math.min(10, appeal + harshnessShift)
    const discovery = Math.round((40 + input.subscribers * 0.15) * (effectiveAppeal / 6) ** 2 * jitter('discover'))
    const convert = Math.min(0.3, Math.max(0, (effectiveAppeal - 4) / 20))
    const gained = Math.round(discovery * convert * jitter('gain'))
    const retainedPool = ratings?.filter((item) => item.wasSubscribed !== false)
    const retentionIntent = retainedPool && retainedPool.length > 0
        ? retainedPool.reduce((sum, item) => sum + item.nextIntent, 0) / retainedPool.length
        : input.scores?.nextIntent
    const churnThreshold = 5.5 - harshnessShift
    const churn = retentionIntent !== undefined ? Math.min(0.25, Math.max(0, (churnThreshold - retentionIntent) / 25)) : 0.03
    const lost = Math.round(input.subscribers * churn * jitter('loss'))
    return { views: returning + discovery, gained, lost, subscribers: Math.max(0, input.subscribers - lost + gained) }
}

// ---------------------------------------------------------------- chat view

export interface ChatMessageView {
    /** Stable id of the message, or a content hash when it has none. */
    key: string
    hash: string
    role: 'user' | 'char'
    name: string
    text: string
    /** An OOC turn (`<!-- OOC_turn -->`) talks to the author, so it never becomes the novel. */
    ooc?: boolean
}

/** Character messages that become the novel. */
export function isStoryView(view: ChatMessageView): boolean {
    return view.role === 'char' && !view.ooc
}

/** FNV-1a, enough to notice an edited message. */
export function hashText(value: string): string {
    let hash = 0x811c9dc5
    for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i)
        hash = Math.imul(hash, 0x01000193)
    }
    return (hash >>> 0).toString(36)
}

export function toMessageView(message: { role: 'user' | 'char'; data: string; chatId?: string }, name: string): ChatMessageView {
    const hash = hashText(`${message.role}\n${message.data}`)
    const id = typeof message.chatId === 'string' && message.chatId.trim() ? message.chatId.trim() : ''
    const view: ChatMessageView = { key: id || `h:${hash}`, hash, role: message.role, name, text: message.data }
    if (isOocAssistantTurn(message)) view.ooc = true
    return view
}

export interface EpisodeEditDetail {
    episode: ReaderBoardEpisode
    /** Current view keys mapped to this episode's turn slots (updated on reroll/replacement). */
    messageKeys: string[]
    /** Current content hashes mapped to this episode's turn slots. */
    messageHashes: string[]
    /** 1-based character turn numbers in this chat whose key or hash changed. */
    changedTurns: number[]
    /** Indexes into `views` of the changed messages. */
    changedViewIndexes: number[]
}

export interface ChatAnalysis {
    /** Published episodes that this chat still contains, in story order. */
    lineage: ReaderBoardEpisode[]
    /** Published episodes of this chat whose messages are gone. */
    removed: ReaderBoardEpisode[]
    /** Published episodes still present but with changed text or replaced message keys. */
    edited: ReaderBoardEpisode[]
    /** Sync details for each edited episode, keyed by episode id. */
    editDetails: Record<string, EpisodeEditDetail>
    /** Resolved view indexes for each lineage episode, keyed by episode id. */
    resolvedViewIndexes: Record<string, number[]>
    /** Index in the chat where the next episode starts. */
    nextStart: number
    /** Messages after nextStart. */
    pending: number
}

/** "턴 57", "턴 55~57", "턴 52, 55~57" */
export function formatTurnList(turns: number[]): string {
    const sorted = [...new Set(turns.filter((turn) => Number.isInteger(turn) && turn > 0))].sort((a, b) => a - b)
    if (sorted.length === 0) return ''
    const parts: string[] = []
    let start = sorted[0]
    let prev = sorted[0]
    for (let i = 1; i <= sorted.length; i++) {
        const cur = sorted[i]
        if (cur === prev + 1) {
            prev = cur
            continue
        }
        parts.push(start === prev ? `${start}` : `${start}~${prev}`)
        start = cur
        prev = cur
    }
    return `턴 ${parts.join(', ')}`
}

/**
 * Compares the board with the chat as it is now. Episodes published from this
 * chat (or inherited by a fork) whose turn count dropped away were rewound;
 * every later episode of the same chat goes with them. When message keys were
 * replaced (e.g. a reroll) while the chat still holds enough story turns for
 * the episode, the episode stays published as edited instead of retracted.
 * Episodes from another chat of a shared board are left alone unless this chat
 * still contains them.
 *
 * A chat writing a side story compares that story's own episodes; the main
 * story's episodes it holds (a copied chat) are only where it branched off.
 * The main story ignores side stories, so rewinding a chat back to the
 * branch point leaves them published. Ended side stories are never rewound.
 */
export function analyzeChat(board: ReaderBoard, chatKey: string, views: ChatMessageView[]): ChatAnalysis {
    return analyzeLine(board, chatKey, views, chatSeries(board, chatKey))
}

function analyzeLine(board: ReaderBoard, chatKey: string, views: ChatMessageView[], target: ReaderBoardSeries | undefined): ChatAnalysis {
    const position = new Map<string, number>()
    const storyIndexes: number[] = []
    const storyPosByViewIndex = new Map<number, number>()
    const charTurnByViewIndex = new Map<number, number>()
    let charTurn = 0
    views.forEach((view, index) => {
        if (!position.has(view.key)) position.set(view.key, index)
        if (view.role === 'char') charTurnByViewIndex.set(index, ++charTurn)
        if (isStoryView(view)) {
            storyPosByViewIndex.set(index, storyIndexes.length)
            storyIndexes.push(index)
        }
    })
    // Ended works are finished, not rewound: only the current work is compared.
    const published = board.episodes.filter((episode) => episode.status === 'published' && episode.workId === board.currentWorkId)
    const removed: ReaderBoardEpisode[] = []
    const edited: ReaderBoardEpisode[] = []
    const editDetails: Record<string, EpisodeEditDetail> = {}
    const resolvedViewIndexes: Record<string, number[]> = {}
    const advanceStoryEnd = (current: number, viewEnd: number) => {
        let next = current
        while (next + 1 < storyIndexes.length && storyIndexes[next + 1] <= viewEnd) next++
        return next
    }
    const walk = (
        episodes: ReaderBoardEpisode[],
        own: (episode: ReaderBoardEpisode) => boolean,
        watchEdits: (episode: ReaderBoardEpisode) => boolean,
        initialEnd = -1,
    ) => {
        const lineage: ReaderBoardEpisode[] = []
        let broken = false
        let end = initialEnd
        let storyEnd = advanceStoryEnd(-1, initialEnd)
        for (const episode of episodes) {
            const indexes = episode.messageKeys.map((key) => position.get(key))
            const present = indexes.length > 0 && indexes.every((index) => index !== undefined)
            // Messages must also still come after the previous episode.
            const ordered = present && (indexes[0] as number) > end
            if (!broken && present && ordered) {
                const matched = indexes as number[]
                lineage.push(episode)
                resolvedViewIndexes[episode.id] = matched
                end = Math.max(end, ...matched)
                storyEnd = advanceStoryEnd(storyEnd, end)
                const changedViewIndexes: number[] = []
                const changedTurns: number[] = []
                matched.forEach((vi, i) => {
                    if (views[vi].hash !== episode.messageHashes[i]) {
                        changedViewIndexes.push(vi)
                        const turn = charTurnByViewIndex.get(vi)
                        if (turn !== undefined) changedTurns.push(turn)
                    }
                })
                if (changedViewIndexes.length > 0 && watchEdits(episode)) {
                    edited.push(episode)
                    editDetails[episode.id] = {
                        episode,
                        messageKeys: matched.map((vi) => views[vi].key),
                        messageHashes: matched.map((vi) => views[vi].hash),
                        changedTurns,
                        changedViewIndexes,
                    }
                }
                continue
            }
            // If keys disappeared (e.g. a reroll) but the chat still keeps the
            // episode's turn slots, treat it as edited rather than retracted.
            if (!broken && own(episode) && episode.messageKeys.length > 0) {
                let storyStart = storyEnd + 1
                for (let i = 0; i < episode.messageKeys.length; i++) {
                    const vi = indexes[i]
                    if (vi === undefined || vi <= end) continue
                    const hitPos = storyPosByViewIndex.get(vi)
                    if (hitPos !== undefined && hitPos - i > storyEnd) {
                        storyStart = hitPos - i
                        break
                    }
                }
                if (storyStart + episode.messageKeys.length <= storyIndexes.length) {
                    const slots = storyIndexes.slice(storyStart, storyStart + episode.messageKeys.length)
                    lineage.push(episode)
                    resolvedViewIndexes[episode.id] = slots
                    end = Math.max(end, ...slots)
                    storyEnd = advanceStoryEnd(storyEnd, end)
                    const changedViewIndexes: number[] = []
                    const changedTurns: number[] = []
                    slots.forEach((vi, i) => {
                        const view = views[vi]
                        if (view.key !== episode.messageKeys[i] || view.hash !== episode.messageHashes[i]) {
                            changedViewIndexes.push(vi)
                            const turn = charTurnByViewIndex.get(vi)
                            if (turn !== undefined) changedTurns.push(turn)
                        }
                    })
                    if (changedViewIndexes.length > 0 && watchEdits(episode)) {
                        edited.push(episode)
                        editDetails[episode.id] = {
                            episode,
                            messageKeys: slots.map((vi) => views[vi].key),
                            messageHashes: slots.map((vi) => views[vi].hash),
                            changedTurns,
                            changedViewIndexes,
                        }
                    }
                    continue
                }
            }
            if (own(episode)) {
                broken = true
                removed.push(episode)
            }
        }
        return { lineage, end }
    }
    const main = walk(
        published.filter((episode) => !episode.seriesId),
        (episode) => episode.chatKey === chatKey,
        // A side-story chat only borrows the main story; its copies of old
        // messages are not the main story's text.
        (episode) => !target || episode.chatKey === chatKey,
    )
    let lineage = main.lineage
    let end = main.end
    if (target) {
        const writing = target.status === 'serial'
        const side = walk(published.filter((episode) => episode.seriesId === target.id), () => writing, () => writing, main.end)
        lineage = side.lineage
        end = Math.max(end, side.end)
    }
    // Messages this chat already published in any story line are not published again.
    const gone = new Set(removed.map((episode) => episode.id))
    for (const episode of published) {
        if (gone.has(episode.id)) continue
        const resolved = resolvedViewIndexes[episode.id]
        if (resolved && resolved.length > 0) {
            const maxIdx = Math.max(...resolved)
            if (maxIdx > end) end = maxIdx
            continue
        }
        for (const key of episode.messageKeys) {
            const index = position.get(key)
            if (index !== undefined && index > end) end = index
        }
    }
    const nextStart = end + 1
    return { lineage, removed, edited, editDetails, resolvedViewIndexes, nextStart, pending: countStory(views, nextStart, views.length - 1) }
}

/** Character messages in an inclusive index range; only these become the novel. */
export function countStory(views: ChatMessageView[], start: number, end: number): number {
    let count = 0
    for (let i = Math.max(0, start); i <= Math.min(views.length - 1, end); i++) if (isStoryView(views[i])) count++
    return count
}

/**
 * Cuts an inclusive message range into episodes of `perEpisode` character
 * messages each, so a long chat can be serialized in parts. User messages go
 * with the episode that answers them; a short tail becomes the last episode.
 */
export function splitRange(views: ChatMessageView[], start: number, end: number, perEpisode: number): { start: number; end: number }[] {
    const size = Math.max(1, Math.floor(perEpisode))
    const last = Math.min(views.length - 1, end)
    const ranges: { start: number; end: number }[] = []
    let from = Math.max(0, start)
    let count = 0
    for (let i = from; i <= last; i++) {
        if (!isStoryView(views[i])) continue
        count++
        if (count === size) {
            ranges.push({ start: from, end: i })
            from = i + 1
            count = 0
        }
    }
    if (count > 0) ranges.push({ start: from, end: last })
    return ranges
}

/** Boards whose episodes appear in this chat, best match first. */
export function findMatchingBoards(index: ReaderBoardIndex, views: ChatMessageView[], exclude?: string): ReaderBoardSummary[] {
    const keys = new Set(views.map((view) => view.key))
    return index.boards
        .filter((board) => board.id !== exclude)
        .map((board) => ({ board, hits: board.episodeKeys.filter((key) => keys.has(key)).length }))
        .filter((item) => item.hits > 0)
        .sort((a, b) => b.hits - a.hits || b.board.updatedAt - a.board.updatedAt)
        .map((item) => item.board)
}

/** A copy that continues on its own, attached to the given chat. */
export function forkReaderBoard(source: ReaderBoard, input: { id: string; chatKey: string; name?: string; now?: number }): ReaderBoard {
    const now = input.now ?? Date.now()
    const copy = structuredClone(source)
    copy.id = input.id
    copy.name = input.name?.trim() || `${source.name} (분기)`
    copy.chatKeys = [input.chatKey]
    copy.forkedFrom = { boardId: source.id, boardName: source.name, postNo: source.nextPostNo - 1 }
    // Every inherited main-story episode now belongs to the new chat, so a
    // rewind in it retracts them like its own. Side stories stay with the
    // chats that wrote them.
    for (const episode of copy.episodes) {
        if (episode.status === 'published' && !episode.seriesId) episode.chatKey = input.chatKey
    }
    copy.chatTargets = {}
    copy.createdAt = now
    copy.updatedAt = now
    return copy
}

/** Plain copy with a new id and no linked chat. */
export function duplicateReaderBoard(source: ReaderBoard, input: { id: string; name?: string; now?: number }): ReaderBoard {
    const now = input.now ?? Date.now()
    const copy = structuredClone(source)
    copy.id = input.id
    copy.name = input.name?.trim() || `${source.name} (사본)`
    copy.chatKeys = []
    copy.chatTargets = {}
    copy.createdAt = now
    copy.updatedAt = now
    return copy
}

// ---------------------------------------------------------------- author

export function addAuthorPost(board: ReaderBoard, input: { title: string; body: string; now?: number }): ReaderBoardPost {
    const post: ReaderBoardPost = {
        no: board.nextPostNo++,
        kind: 'author',
        author: board.settings.authorName,
        title: input.title.trim().slice(0, 300) || '작가의 말',
        body: input.body.trim().slice(0, 20000),
        comments: [],
        createdAt: input.now ?? Date.now(),
    }
    board.posts.push(post)
    board.pendingAuthor.push({ postNo: post.no })
    board.updatedAt = post.createdAt
    return post
}

export function addComment(
    board: ReaderBoard,
    postNo: number,
    input: { author: string; text: string; replyTo?: string; byAuthor?: boolean; now?: number },
): ReaderBoardComment | null {
    const post = board.posts.find((item) => item.no === postNo)
    const body = input.text.trim()
    if (!post || !body) return null
    const replyTo = input.replyTo && commentExists(board, input.replyTo) ? input.replyTo : undefined
    const comment: ReaderBoardComment = {
        no: post.comments.reduce((max, item) => Math.max(max, item.no), 0) + 1,
        author: input.author.trim().slice(0, 40) || '익명',
        text: body.slice(0, 6000),
        ...(replyTo ? { replyTo } : {}),
        ...(input.byAuthor ? { byAuthor: true } : {}),
        createdAt: input.now ?? Date.now(),
    }
    post.comments.push(comment)
    if (input.byAuthor) board.pendingAuthor.push({ postNo, commentNo: comment.no })
    board.updatedAt = comment.createdAt
    return comment
}

export function commentExists(board: ReaderBoard, ref: string): boolean {
    const match = /^(\d+)-(\d+)$/.exec(ref)
    if (!match) return false
    const post = board.posts.find((item) => item.no === Number(match[1]))
    return !!post?.comments.some((comment) => comment.no === Number(match[2]))
}

export function findComment(board: ReaderBoard, ref: string): ReaderBoardComment | undefined {
    const match = /^(\d+)-(\d+)$/.exec(ref)
    if (!match) return undefined
    return board.posts.find((item) => item.no === Number(match[1]))?.comments.find((comment) => comment.no === Number(match[2]))
}

/**
 * Comments in reading order: each reply right after the comment it answers
 * (and that comment's earlier replies), one indent level deep.
 */
export function orderComments(post: ReaderBoardPost): { comment: ReaderBoardComment; reply: boolean }[] {
    const own = new Set(post.comments.map((comment) => `${post.no}-${comment.no}`))
    const children = new Map<string, ReaderBoardComment[]>()
    const roots: ReaderBoardComment[] = []
    for (const comment of post.comments) {
        if (comment.replyTo && own.has(comment.replyTo) && comment.replyTo !== `${post.no}-${comment.no}`) {
            children.set(comment.replyTo, [...(children.get(comment.replyTo) ?? []), comment])
        }
        else roots.push(comment)
    }
    const ordered: { comment: ReaderBoardComment; reply: boolean }[] = []
    const seen = new Set<number>()
    const visit = (comment: ReaderBoardComment, reply: boolean) => {
        if (seen.has(comment.no)) return
        seen.add(comment.no)
        ordered.push({ comment, reply })
        for (const child of children.get(`${post.no}-${comment.no}`) ?? []) visit(child, true)
    }
    for (const root of roots) visit(root, false)
    // A reply chain that loops back on itself still shows up.
    for (const comment of post.comments) visit(comment, !!comment.replyTo)
    return ordered
}

/** Retracted episodes and the newest one of each story line can be removed outright. */
export function canDeleteEpisode(board: ReaderBoard, episodeId: string): boolean {
    const episode = board.episodes.find((item) => item.id === episodeId)
    if (!episode) return false
    if (episode.status === 'retracted') return true
    return !board.episodes.some((item) => item.workId === episode.workId && item.seriesId === episode.seriesId && item.status === 'published' && item.no > episode.no)
}

/** The newest published episode of each story line can be manually retracted for revision. */
export function canRetractEpisode(board: ReaderBoard, episodeId: string): boolean {
    const episode = board.episodes.find((item) => item.id === episodeId)
    if (!episode || episode.status !== 'published') return false
    return !board.episodes.some((item) => item.workId === episode.workId && item.seriesId === episode.seriesId && item.status === 'published' && item.no > episode.no)
}

/**
 * Retracts the newest published episode of its story line so the author can
 * publish a revised edition while readers still remember the original.
 */
export function retractEpisode(board: ReaderBoard, episodeId: string, now = Date.now()): ReaderBoardPost | null {
    if (!canRetractEpisode(board, episodeId)) return null
    const episode = board.episodes.find((item) => item.id === episodeId)!
    episode.status = 'retracted'
    episode.retractedAt = now
    const label = episodeLabel(episode, board)
    const post: ReaderBoardPost = {
        no: board.nextPostNo++,
        kind: 'event',
        author: '게시판 알림',
        title: `${label}가 내려갔습니다`,
        body: `작가가 ${label}를 내렸습니다. 이미 읽은 독자들은 내용을 기억합니다.`,
        ...(episode.seriesId ? { seriesId: episode.seriesId } : {}),
        comments: [],
        createdAt: now,
    }
    board.posts.push(post)
    board.pendingAuthor.push({ postNo: post.no })
    board.updatedAt = now
    return post
}

/**
 * Quietly updates edited episodes' stored message keys and hashes to match the
 * current chat turns without posting an edit notice or notifying readers.
 */
export function syncEditedEpisodes(board: ReaderBoard, chatKey: string, views: ChatMessageView[], now = Date.now()): ReaderBoardEpisode[] {
    const analysis = analyzeChat(board, chatKey, views)
    if (analysis.edited.length === 0) return []
    const synced: ReaderBoardEpisode[] = []
    for (const episode of analysis.edited) {
        const target = board.episodes.find((item) => item.id === episode.id)
        const detail = analysis.editDetails[episode.id]
        if (!target || !detail) continue
        target.messageKeys = [...detail.messageKeys]
        target.messageHashes = [...detail.messageHashes]
        synced.push(target)
    }
    if (synced.length > 0) board.updatedAt = now
    return synced
}

/**
 * Removes an episode with its post, comments and scores, as if it was never
 * published, so its messages can be published again. What the readers came to
 * think from it stays; undo the last run to take that back as well.
 */
export function deleteEpisode(board: ReaderBoard, episodeId: string): boolean {
    if (!canDeleteEpisode(board, episodeId)) return false
    const episode = board.episodes.find((item) => item.id === episodeId)!
    // Take back what this episode did to the silent audience.
    const metric = board.metrics.find((item) => item.episodeId === episodeId)
    if (metric) board.audience.subscribers = Math.max(0, board.audience.subscribers - metric.gained + metric.lost)
    board.episodes = board.episodes.filter((item) => item.id !== episodeId)
    board.metrics = board.metrics.filter((metric) => metric.episodeId !== episodeId)
    board.posts = board.posts.filter((post) => post.no !== episode.postNo)
    board.pendingAuthor = board.pendingAuthor.filter((item) => item.postNo !== episode.postNo)
    board.updatedAt = Date.now()
    return true
}

/** Bans a reader; with `removeComments` their comments and threads go too. */
export function banReader(board: ReaderBoard, readerId: string, removeComments: boolean): boolean {
    const reader = board.readers.find((item) => item.id === readerId)
    if (!reader) return false
    reader.banned = true
    reader.subscribed = false
    if (removeComments) {
        board.posts = board.posts.filter((post) => !(post.kind === 'thread' && post.author === reader.handle))
        for (const post of board.posts) post.comments = post.comments.filter((comment) => comment.author !== reader.handle)
    }
    board.updatedAt = Date.now()
    return true
}

/** Posts the author may remove: their own, polls and reader posts in the forum. */
export const DELETABLE_KINDS: ReaderBoardPostKind[] = ['author', 'poll', 'thread']

export function deletePost(board: ReaderBoard, postNo: number): boolean {
    const index = board.posts.findIndex((post) => post.no === postNo)
    if (index < 0 || !DELETABLE_KINDS.includes(board.posts[index].kind)) return false
    board.posts.splice(index, 1)
    board.pendingAuthor = board.pendingAuthor.filter((item) => item.postNo !== postNo)
    board.updatedAt = Date.now()
    return true
}

// ---------------------------------------------------------------- polls

/** Named and silent votes per option. */
export function pollTally(poll: ReaderBoardPoll): { named: number[]; total: number[]; voters: number } {
    const named = poll.options.map(() => 0)
    for (const choice of Object.values(poll.votes)) if (choice >= 0 && choice < named.length) named[choice]++
    const total = named.map((count, index) => count + (poll.crowd[index] ?? 0))
    return { named, total, voters: total.reduce((sum, count) => sum + count, 0) }
}

/**
 * Lurkers vote too, but only as numbers: a share of the subscribers, split
 * like the named readers' votes with a little repeatable jitter so the bars
 * are not a plain multiple of the comments.
 */
export function updatePollCrowd(board: ReaderBoard, post: ReaderBoardPost): void {
    const poll = post.poll
    if (!poll) return
    const named = pollTally({ ...poll, crowd: [] }).named
    const count = named.reduce((sum, value) => sum + value, 0)
    const lurkers = Math.round(board.audience.subscribers * 0.12 * Math.min(1, count / 6))
    if (count === 0 || lurkers === 0) {
        poll.crowd = poll.options.map(() => 0)
        return
    }
    const weights = named.map((value, index) => (value + 0.3) * (0.75 + unitFrom(`${board.id}:${post.no}:${index}`) * 0.5))
    const sum = weights.reduce((total, value) => total + value, 0)
    poll.crowd = weights.map((weight) => Math.round(lurkers * weight / sum))
}

/** Opens a poll in the forum. Empty options let the readers name the candidates. */
export function addPollPost(board: ReaderBoard, input: { title: string; options: string[]; now?: number }): ReaderBoardPost {
    const options = [...new Set(input.options.map((item) => item.trim().slice(0, 80)).filter(Boolean))].slice(0, POLL_OPTION_LIMIT)
    const post: ReaderBoardPost = {
        no: board.nextPostNo++,
        kind: 'poll',
        author: board.settings.authorName,
        title: input.title.trim().slice(0, 300) || '인기투표',
        body: '',
        poll: { options, votes: {}, crowd: options.map(() => 0), status: 'open' },
        comments: [],
        createdAt: input.now ?? Date.now(),
    }
    board.posts.push(post)
    board.updatedAt = post.createdAt
    return post
}

/** Ranking lines of a poll, most votes first. */
export function pollRanking(poll: ReaderBoardPoll): { label: string; votes: number; percent: number; rank: number }[] {
    const { total, voters } = pollTally(poll)
    const rows = poll.options.map((label, index) => ({ label, votes: total[index], percent: voters ? Math.round(total[index] / voters * 1000) / 10 : 0, rank: 0 }))
        .sort((a, b) => b.votes - a.votes)
    rows.forEach((row, index) => { row.rank = index > 0 && rows[index - 1].votes === row.votes ? rows[index - 1].rank : index + 1 })
    return rows
}

/**
 * Closes a poll and posts the result as a notice in the serial section,
 * where the readers react to it. Returns the notice.
 */
export function closePoll(board: ReaderBoard, postNo: number, now = Date.now()): ReaderBoardPost | null {
    const post = board.posts.find((item) => item.no === postNo)
    const poll = post?.poll
    if (!post || !poll || poll.status === 'closed' || poll.options.length === 0) return null
    poll.status = 'closed'
    poll.closedAt = now
    const ranking = pollRanking(poll)
    const { voters } = pollTally(poll)
    const notice: ReaderBoardPost = {
        no: board.nextPostNo++,
        kind: 'event',
        author: '게시판 알림',
        title: `${post.title} 결과 발표`,
        body: [
            `#${post.no} 투표가 마감되었습니다. 모두 ${voters.toLocaleString()}명이 참여했습니다.`,
            ...ranking.map((row) => `${row.rank}위 ${row.label}: ${row.votes.toLocaleString()}표 (${row.percent}%)`),
        ].join('\n'),
        ...(post.seriesId ? { seriesId: post.seriesId } : {}),
        comments: [],
        createdAt: now,
    }
    board.posts.push(notice)
    poll.resultPostNo = notice.no
    board.updatedAt = now
    return notice
}

// ---------------------------------------------------------------- generation

/**
 * The author opening a talk in the forum: a topic the readers write a post
 * about, or a poll they vote in.
 */
export type ReaderBoardOpenRequest =
    | {
        kind: 'topic'
        topic: ReaderBoardTopic
        subject: string
        episodes?: { from: number; to: number }
        /** Who writes the post; a name outside the roster posts as a passer-by. */
        author?: string
    }
    | { kind: 'poll'; title: string; options: string[] }

export interface GenerationMessage {
    role: 'system' | 'user' | 'assistant'
    content: string
}

export interface GenerationPlan {
    /** Working copy; saved only after the reply is applied. */
    board: ReaderBoard
    episode?: ReaderBoardEpisode
    episodePostNo?: number
    eventPostNo?: number
    /** Posts the readers may comment on in this run. */
    targetPostNos: number[]
    activeHandles: string[]
    events: string[]
    episodeText: string
    /** Excerpt of messages edited in already published episodes during this run. */
    editedEpisodeText?: string
    /** Text of a past episode the readers were asked to comment on again. */
    focusEpisodeText?: string
    /** Messages of the episodes in focus, for picking wiki notes. */
    focusMessageKeys?: string[]
    /** Topic the author opened; the readers write one post about it. */
    open?: Extract<ReaderBoardOpenRequest, { kind: 'topic' }>
    /** Word the wiki notes should be about first. */
    keyword?: string
}

/**
 * Strips markup the readers would only see as noise: HTML tags (their text is
 * kept, so a status window's numbers stay), image tags, markdown images and
 * {{macro}} calls. Bots format these differently, so anything left over is
 * handled by the prompt instead.
 */
export function cleanStoryText(value: string): string {
    return value
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\{\{[^{}]*\}\}/g, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/?[a-zA-Z][^<>]*>/g, '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}

export function formatTranscript(views: ChatMessageView[]): string {
    return views.map((view) => `[${view.name}]\n${cleanStoryText(view.text)}`).join('\n\n')
}

export function trimMiddle(value: string, limit: number): string {
    if (value.length <= limit) return value
    const head = Math.floor(limit * 0.4)
    const tail = limit - head
    return `${value.slice(0, head)}\n\n[... 중간 ${(value.length - limit).toLocaleString()}자 생략 ...]\n\n${value.slice(-tail)}`
}

/** "3화", or "로맨스 외전 3화" for a side story when the board is given. */
export function episodeLabel(episode: Pick<ReaderBoardEpisode, 'no' | 'revision' | 'seriesId'>, board?: ReaderBoard): string {
    const series = board ? findSeries(board, episode.seriesId) : undefined
    return `${series ? `${series.title} ` : ''}${episode.no}화${episode.revision > 0 ? ` (개정판${episode.revision > 1 ? ` ${episode.revision}` : ''})` : ''}`
}

export function episodeTitle(episode: ReaderBoardEpisode, board?: ReaderBoard): string {
    return `${episodeLabel(episode, board)}${episode.title ? ` ${episode.title}` : ''}`
}

/** "2~3화", per story line: "2화, 로맨스 외전 1~2화". */
function rangeLabel(episodes: ReaderBoardEpisode[], board: ReaderBoard): string {
    const lines = new Map<string, number[]>()
    for (const episode of episodes) lines.set(episode.seriesId ?? '', [...(lines.get(episode.seriesId ?? '') ?? []), episode.no])
    return [...lines].map(([seriesId, numbers]) => {
        const series = findSeries(board, seriesId)
        const min = Math.min(...numbers)
        const max = Math.max(...numbers)
        return `${series ? `${series.title} ` : ''}${min === max ? `${min}화` : `${min}~${max}화`}`
    }).join(', ')
}

/** Weighted pick without replacement; mentioned readers always come. */
export function pickActiveReaders(
    readers: ReaderBoardReader[],
    count: number,
    random: () => number,
    mustInclude: string[] = [],
): ReaderBoardReader[] {
    const chosen: ReaderBoardReader[] = []
    const must = new Set(mustInclude)
    const allowed = readers.filter((reader) => !reader.banned)
    for (const reader of allowed) if (must.has(reader.handle)) chosen.push(reader)
    // Readers who left come back rarely.
    const pool = allowed.filter((reader) => !chosen.includes(reader))
        .map((reader) => ({ reader, weight: reader.subscribed ? reader.activity : reader.activity * 0.08 }))
    while (chosen.length < count && pool.length > 0) {
        const total = pool.reduce((sum, item) => sum + item.weight, 0)
        let roll = random() * total
        let pick = pool.length - 1
        for (let i = 0; i < pool.length; i++) {
            roll -= pool[i].weight
            if (roll <= 0) { pick = i; break }
        }
        chosen.push(pool[pick].reader)
        pool.splice(pick, 1)
    }
    return chosen
}

/**
 * Builds the working copy for one run: retracts rewound episodes, records
 * edits, opens the event and episode posts, and lists who will comment.
 * Returns null when there is nothing for the readers to react to.
 */
export function prepareGeneration(input: {
    board: ReaderBoard
    chatKey: string
    views: ChatMessageView[]
    /** Inclusive message index range for the new episode; omit to publish nothing. */
    range?: { start: number; end: number }
    /** Optional author note explaining what changed in edited episodes. */
    editNote?: string
    /**
     * Only this post gets reactions. Rewinds and new messages wait for the
     * next full run.
     */
    onlyPostNo?: number
    /** A topic or poll the author opens; like onlyPostNo, nothing else moves. */
    open?: ReaderBoardOpenRequest
    chatName?: string
    random?: () => number
    now?: number
}): GenerationPlan | null {
    const now = input.now ?? Date.now()
    const board = structuredClone(input.board)
    const opened = input.open
    const topic = opened?.kind === 'topic' ? opened : undefined
    const pollPost = opened?.kind === 'poll' ? addPollPost(board, { title: opened.title, options: opened.options, now }) : undefined
    const focus = pollPost ? pollPost.no : topic ? -1 : input.onlyPostNo
    if (focus !== undefined && focus >= 0 && !board.posts.some((post) => post.no === focus)) return null
    const analysis = focus === undefined
        ? analyzeChat(board, input.chatKey, input.views)
        : { lineage: [], removed: [], edited: [], editDetails: {}, resolvedViewIndexes: {}, nextStart: 0, pending: 0 }
    const events: string[] = []
    const notices: string[] = []
    let editedEpisodeText = ''

    if (analysis.removed.length > 0) {
        for (const episode of analysis.removed) {
            const target = board.episodes.find((item) => item.id === episode.id)!
            target.status = 'retracted'
            target.retractedAt = now
        }
        events.push(`작가가 이미 연재했던 ${rangeLabel(analysis.removed, board)}를 내렸다. 독자들은 그 화들을 이미 읽었고 내용을 기억한다. 지금 게시판에서는 사라진 상태다.`)
        notices.push(`작가가 ${rangeLabel(analysis.removed, board)}를 내렸습니다. 이미 읽은 독자들은 내용을 기억합니다.`)
    }
    if (analysis.edited.length > 0) {
        const editedLabels: string[] = []
        const changedViews: ChatMessageView[] = []
        for (const episode of analysis.edited) {
            const target = board.episodes.find((item) => item.id === episode.id)!
            const detail = analysis.editDetails[episode.id]
            if (detail) {
                target.messageKeys = [...detail.messageKeys]
                target.messageHashes = [...detail.messageHashes]
                const turnsLabel = formatTurnList(detail.changedTurns)
                editedLabels.push(turnsLabel ? `${episodeLabel(episode, board)} (${turnsLabel})` : episodeLabel(episode, board))
                for (const vi of detail.changedViewIndexes) {
                    const view = input.views[vi]
                    if (view) changedViews.push(view)
                }
            }
            else {
                target.messageHashes = target.messageKeys.map((key) => input.views.find((view) => view.key === key)?.hash ?? '')
                editedLabels.push(episodeLabel(episode, board))
            }
            target.editedAt = now
        }
        const where = editedLabels.join(', ')
        const note = input.editNote?.trim().slice(0, 300) ?? ''
        events.push(note
            ? `작가가 ${where}의 본문을 수정했다. 작가의 수정 공지: "${note}"`
            : `작가가 ${where}의 본문을 수정했다.`)
        notices.push(note
            ? `작가가 ${where}의 본문을 수정했습니다.\n수정 내용: ${note}`
            : `작가가 ${where}의 본문을 수정했습니다.`)
        if (changedViews.length > 0) {
            editedEpisodeText = trimMiddle(formatTranscript(changedViews), Math.floor(EPISODE_TEXT_LIMIT / 2))
        }
    }
    if (!board.chatKeys.includes(input.chatKey)) board.chatKeys.push(input.chatKey)

    // Side story this chat writes; an ended one takes no new episodes.
    const series = chatSeries(board, input.chatKey)
    let slice: ChatMessageView[] = []
    if (input.range && focus === undefined && series?.status !== 'ended') {
        const start = Math.max(analysis.nextStart, input.range.start)
        const end = Math.min(input.views.length - 1, input.range.end)
        // The user's own turns are the author's prompts, not the novel.
        slice = end >= start ? input.views.slice(start, end + 1).filter(isStoryView) : []
    }
    const opening = !!series && slice.length > 0 && !board.episodes.some((item) => item.seriesId === series.id)
    if (series && opening) {
        const tab = tabName(board, series.tabId)
        events.push(`작가가 '${tab}' 탭에 새 외전 『${series.title}』 연재를 시작했다. ${series.branchNo ? `본편 ${series.branchNo}화 뒤에서 갈라진 다른 전개다.` : '본편과 따로 진행되는 이야기다.'} 외전에서 일어나는 일은 본편에서 일어난 일이 아니다.`)
        notices.push(`'${tab}' 탭에서 외전 『${series.title}』 연재를 시작합니다.${series.branchNo ? ` 본편 ${series.branchNo}화 뒤에서 갈라지는 이야기입니다.` : ''}`)
    }

    let eventPostNo: number | undefined
    if (events.length > 0) {
        eventPostNo = board.nextPostNo++
        const lines = new Set([...analysis.removed, ...analysis.edited].map((item) => item.seriesId ?? ''))
        if (opening) lines.add(series!.id)
        const only = lines.size === 1 ? [...lines][0] : ''
        board.posts.push({
            no: eventPostNo,
            kind: 'event',
            author: '게시판 알림',
            title: analysis.removed.length > 0
                ? `${rangeLabel(analysis.removed, board)}가 내려갔습니다`
                : analysis.edited.length > 0 ? `${rangeLabel(analysis.edited, board)} 본문이 수정되었습니다` : `외전 『${series!.title}』 연재 시작`,
            body: notices.join('\n'),
            ...(only ? { seriesId: only } : {}),
            comments: [],
            createdAt: now,
        })
    }

    let episode: ReaderBoardEpisode | undefined
    let episodePostNo: number | undefined
    let episodeText = ''
    {
        if (slice.length > 0) {
            const no = analysis.lineage.length > 0 ? analysis.lineage[analysis.lineage.length - 1].no + 1 : 1
            const revision = board.episodes.filter((item) => item.status === 'retracted' && item.no === no && item.workId === board.currentWorkId && item.seriesId === series?.id).length
            episodePostNo = board.nextPostNo++
            episode = {
                id: `ep-${now.toString(36)}-${episodePostNo}`,
                workId: board.currentWorkId,
                ...(series ? { seriesId: series.id } : {}),
                no,
                revision,
                title: '',
                summary: '',
                status: 'published',
                chatKey: input.chatKey,
                messageKeys: slice.map((view) => view.key),
                messageHashes: slice.map((view) => view.hash),
                postNo: episodePostNo,
                createdAt: now,
            }
            board.episodes.push(episode)
            board.posts.push({
                no: episodePostNo,
                kind: 'episode',
                author: board.settings.authorName,
                title: episodeLabel(episode, board),
                body: '',
                episodeId: episode.id,
                comments: [],
                createdAt: now,
            })
            episodeText = trimMiddle(formatTranscript(slice), EPISODE_TEXT_LIMIT)
        }
    }

    const pendingPosts = [...new Set(board.pendingAuthor.map((item) => item.postNo))]
        .filter((no) => board.posts.some((post) => post.no === no))
        .sort((a, b) => a - b)
    const targetPostNos = topic
        ? []
        : focus !== undefined
            ? [focus]
            : [eventPostNo, episodePostNo, ...pendingPosts].filter((no): no is number => typeof no === 'number')
    if (targetPostNos.length === 0 && !topic) return null

    // A past episode asked for more comments, or a topic about some
    // episodes: give the readers their text again.
    const focusPost = focus !== undefined ? board.posts.find((post) => post.no === focus) : undefined
    const range = topic?.episodes
    const pastEpisodes = focusPost?.kind === 'episode'
        ? board.episodes.filter((item) => item.id === focusPost.episodeId)
        : range
            ? board.episodes.filter((item) => item.workId === board.currentWorkId && !item.seriesId && item.status === 'published'
                && item.no >= Math.min(range.from, range.to) && item.no <= Math.max(range.from, range.to))
            : []
    const focusMessageKeys = pastEpisodes.flatMap((item) => item.messageKeys)
    const keys = new Set(focusMessageKeys)
    const focusViews = input.views.filter((view) => keys.has(view.key))
    const focusEpisodeText = focusViews.length > 0 ? trimMiddle(formatTranscript(focusViews), EPISODE_TEXT_LIMIT) : ''

    // Readers the author answered or named should get the chance to reply.
    const mentioned = new Set<string>()
    for (const item of board.pendingAuthor) {
        if (!targetPostNos.includes(item.postNo)) continue
        if (item.commentNo === undefined) continue
        const comment = findComment(board, `${item.postNo}-${item.commentNo}`)
        const target = comment?.replyTo ? findComment(board, comment.replyTo) : undefined
        if (target) mentioned.add(target.author)
        for (const reader of board.readers) if (comment?.text.includes(reader.handle)) mentioned.add(reader.handle)
    }
    if (topic?.author?.trim()) mentioned.add(topic.author.trim())
    const active = pickActiveReaders(board.readers, board.settings.readersPerRun, input.random ?? Math.random, [...mentioned])
    return {
        board,
        episode,
        episodePostNo,
        eventPostNo,
        targetPostNos,
        activeHandles: active.map((reader) => reader.handle),
        events,
        episodeText,
        ...(editedEpisodeText ? { editedEpisodeText } : {}),
        focusEpisodeText,
        ...(focusMessageKeys.length > 0 ? { focusMessageKeys } : {}),
        ...(topic ? { open: topic } : {}),
        ...(topic && (topic.topic === 'character' || topic.topic === 'setting') && topic.subject.trim() ? { keyword: topic.subject.trim() } : {}),
    }
}

const JSON_RULES = '반드시 JSON 객체 하나만 출력한다. 코드 블록, 설명, 머리말을 붙이지 않는다. 모든 문자열은 한국어로 쓴다.'

function boardFrame(settings: ReaderBoardSettings): string {
    return [
        '이 게시판은 웹소설 연재 사이트에 붙은 독자 게시판이다. 독자들은 실제 사람이며, 작가가 연재한 화를 읽고 서로 이야기를 나눈다.',
        settings.concept.trim() ? `게시판의 성격과 분위기:\n${settings.concept.trim()}` : '게시판의 성격과 분위기: 일반적인 웹소설 독자 게시판.',
        `독자 수준: ${LEVEL_LABELS[settings.level]}. ${LEVEL_PROMPTS[settings.level]}`,
        `${HARSHNESS_PROMPTS[settings.harshness]}`,
    ].join('\n\n')
}

export function buildRosterRequest(board: ReaderBoard, storyName: string): GenerationMessage[] {
    const count = board.settings.rosterSize
    const existing = board.readers.map((reader) => reader.handle)
    const published = board.episodes.filter((episode) => episode.workId === board.currentWorkId && episode.status === 'published')
    const hasEpisodes = published.length > 0
    const storySummary = hasEpisodes
        ? published.slice(-20).map((episode) => `- ${episodeTitle(episode, board)}: ${episode.summary || '(요약 없음)'}`).join('\n')
        : ''
    const format = hasEpisodes
        ? '형식: {"readers":[{"handle":"닉네임","persona":"말투와 성격 한두 문장","taste":"좋아하는 것","dealbreakers":"싫어해서 이탈하게 만드는 것","level":0~4 정수,"activity":0.1~1 사이 활동성,"opinion":"연재분을 보고 든 첫인상이나 기대"}]}'
        : '형식: {"readers":[{"handle":"닉네임","persona":"말투와 성격 한두 문장","taste":"좋아하는 것","dealbreakers":"싫어해서 이탈하게 만드는 것","level":0~4 정수,"activity":0.1~1 사이 활동성}]}'
    return [
        {
            role: 'system',
            content: [
                '너는 웹소설 독자 게시판의 회원 명단을 만드는 도우미다.',
                boardFrame(board.settings),
                '이 회원들은 평소 이 게시판의 주제와 장르를 즐겨 찾아 읽는 독자층이다. 게시판의 기본 취지와 어긋나는 엉뚱한 독자층으로 채우지 않는다.',
                '대신 같은 게시판 안에서 독자마다 성격, 말투, 중시하는 재미 요소, 아쉬워하거나 이탈하는 기준이 분명히 달라야 한다. 모두가 작품을 좋아하도록 만들지 않고, 일부는 회의적이거나 기대에 못 미치면 금방 떠날 수 있는 사람이어야 한다.',
                hasEpisodes
                    ? '이미 연재가 진행 중인 게시판에 새로 합류하는 독자들이다. 아래 연재 내용에 실제로 나온 요소에만 반응하고, 연재되지 않은 인물이나 전개는 지어내지 않는다.'
                    : '아직 연재가 시작되기 전이므로 독자들은 작품의 내용이나 등장인물을 모른다. 특정 인물이나 설정을 미리 아는 것처럼 쓰지 않는다.',
                '닉네임은 실제 커뮤니티 닉네임처럼 짓는다(예: knight0011, 새벽감자, 복선수집가). 서로 겹치지 않게 한다.',
                JSON_RULES,
                format,
            ].join('\n\n'),
        },
        {
            role: 'user',
            content: [
                hasEpisodes ? `작품 이름: ${currentWork(board).title || storyName || '제목 미정'}` : '작품 상태: 연재 시작 전 (1화 미공개)',
                storySummary ? `지금까지 연재된 내용:\n${storySummary}` : '',
                existing.length > 0 ? `이미 있는 닉네임(쓰지 말 것): ${existing.join(', ')}` : '',
                `독자 ${count}명을 만들어 줘. level은 게시판 독자 수준(${board.settings.level})을 중심으로 고르게 퍼뜨린다.`,
            ].filter(Boolean).join('\n\n'),
        },
    ]
}

function describeReader(board: ReaderBoard, reader: ReaderBoardReader, full: boolean): string {
    if (!full) return `- ${reader.handle}${reader.subscribed ? '' : ' (구독 취소함)'}`
    const own = reader.theories.filter((theory) => theory.workId === board.currentWorkId)
    const theories = own.filter((theory) => theory.status === 'open').slice(-OPEN_THEORY_LIMIT)
    const resolved = own.filter((theory) => theory.status !== 'open').slice(-RESOLVED_THEORY_LIMIT)
    const previous = previousWork(board)
    const verdict = previous ? reader.pastOpinions.find((item) => item.workId === previous.id)?.opinion : undefined
    return [
        `- ${reader.handle}${reader.subscribed ? '' : ' (구독을 취소했다가 오랜만에 들어옴)'}`,
        `  성격: ${reader.persona}`,
        `  취향: ${reader.taste}`,
        `  싫어하는 것: ${reader.dealbreakers}`,
        `  수준: ${LEVEL_LABELS[reader.level]}`,
        verdict ? `  이전 작품 총평: ${verdict}` : '',
        reader.opinion ? `  현재 생각: ${reader.opinion}` : '',
        ...theories.map((theory) => `  추측 [${theory.id}] ${theory.text}`),
        ...resolved.map((theory) => `  지난 추측 [${theory.id}] (${theory.status === 'confirmed' ? '맞았음' : '틀렸음'}) ${theory.text}`),
    ].filter(Boolean).join('\n')
}

function describePoll(poll: ReaderBoardPoll): string {
    if (poll.options.length === 0) return '  (후보가 아직 없음)'
    const { named, total } = pollTally(poll)
    const voters = (index: number) => Object.entries(poll.votes).filter(([, choice]) => choice === index).map(([handle]) => handle)
    return [
        `  투표 ${poll.status === 'open' ? '진행 중' : '마감'}. 후보:`,
        ...poll.options.map((label, index) => `  ${index + 1}. ${label}: ${total[index]}표${named[index] ? ` (댓글 독자 중 ${voters(index).join(', ')})` : ''}`),
    ].join('\n')
}

function describePost(board: ReaderBoard, post: ReaderBoardPost, commentLimit: number): string {
    const comments = post.comments.slice(-commentLimit)
    const skipped = post.comments.length - comments.length
    const heading = post.topic ? `[${TOPIC_LABELS[post.topic]}] ` : post.kind === 'poll' ? '[투표] ' : ''
    return [
        `#${post.no} [${post.author}] ${heading}${post.title}`,
        post.body ? post.body : '',
        post.poll ? describePoll(post.poll) : '',
        skipped > 0 ? `  (앞선 댓글 ${skipped}개 생략)` : '',
        ...comments.map((comment) => `  ${post.no}-${comment.no} [${comment.author}]${comment.replyTo ? ` (${comment.replyTo}에 답글)` : ''} ${comment.text}`),
    ].filter(Boolean).join('\n')
}

function scoreLine(score: WorkScore): string {
    return `재미 ${score.fun}, 몰입 ${score.immersion}, 개연성 ${score.plausibility}, 다음 화 의향 ${score.nextIntent}`
}

/**
 * The work before the current one, as a yardstick. Only that one is shown so
 * the readers have nothing to count restarts with.
 */
function describePreviousWork(board: ReaderBoard): string {
    const previous = previousWork(board)
    if (!previous) return ''
    const current = currentWork(board)
    const episodes = board.episodes.filter((episode) => episode.workId === previous.id && episode.status === 'published')
        .sort((a, b) => a.no - b.no)
    const count = board.episodes.filter((episode) => episode.workId === current.id && episode.status === 'published').length + 1
    const whole = workScore(board, previous.id)
    const opening = workScore(board, previous.id, count)
    const lines = [
        `비교 대상인 이전 작품${previous.title ? ` 『${previous.title}』` : ''}: ${episodes.length}화까지 연재하고 마쳤다.`,
        whole.episodes > 0 ? `- 이전 작품 전체 평균: ${scoreLine(whole)}` : '',
        opening.episodes > 0 && opening.episodes < whole.episodes ? `- 이전 작품 첫 ${opening.episodes}화 평균: ${scoreLine(opening)}` : '',
    ]
    if (current.kind === 'reboot') {
        lines.push('이전 판의 화별 내용:')
        for (const episode of episodes.slice(-40)) lines.push(`- ${episodeTitle(episode)}: ${episode.summary || '(요약 없음)'}`)
    }
    return lines.filter(Boolean).join('\n')
}

function describeStory(board: ReaderBoard, plan: GenerationPlan): string {
    const shown = board.episodes.filter((episode) => episode.id !== plan.episode?.id && episode.workId === board.currentWorkId)
    const describe = (episode: ReaderBoardEpisode) => {
        const state = episode.status === 'retracted' ? ' [내려간 화, 독자는 읽었음]' : ''
        return `- ${episodeTitle(episode)}${state}: ${episode.summary || '(요약 없음)'}`
    }
    const main = shown.filter((episode) => !episode.seriesId).map(describe)
    const sides = board.series.filter((series) => series.workId === board.currentWorkId).flatMap((series) => {
        const episodes = shown.filter((episode) => episode.seriesId === series.id)
        if (episodes.length === 0) return []
        const where = series.branchNo ? `본편 ${series.branchNo}화 뒤에서 갈라진 다른 전개` : '본편과 따로 진행되는 이야기'
        return [`외전 [${seriesLabel(board, series)}] (${where}${series.status === 'ended' ? ', 완결' : ', 연재 중'}):\n${episodes.map(describe).join('\n')}`]
    })
    if (main.length === 0 && sides.length === 0) return '(아직 연재된 화 없음)'
    if (sides.length === 0) return main.join('\n')
    return [`본편:\n${main.length > 0 ? main.join('\n') : '(아직 없음)'}`, ...sides].join('\n\n')
}

/** How readers keep side stories apart from the main story. */
function seriesRules(board: ReaderBoard, plan: GenerationPlan): string[] {
    if (!board.series.some((series) => series.workId === board.currentWorkId)) return []
    const writing = findSeries(board, plan.episode?.seriesId)
    return [
        '- 이 게시판에는 본편과 별도로 외전이 탭으로 나뉘어 연재된다. 외전은 본편과 갈라진 다른 이야기다. 외전에서 일어난 일을 본편의 사실로 섞지 않고, 본편에서 일어난 일을 외전의 사실로 섞지도 않는다.',
        '- 독자들은 본편과 외전을 모두 읽었으므로 둘을 비교하거나 외전 이야기를 꺼낼 수 있다(예: "외전에서는 고백까지 했는데 본편은 아직이네").',
        writing ? `- 이번에 올라온 새 화는 외전 [${seriesLabel(board, writing)}]의 화다. 본편의 다음 화가 아니다.` : '',
    ].filter(Boolean)
}

function audienceLine(board: ReaderBoard): string {
    const last = board.metrics.filter((metric) => metric.workId === board.currentWorkId).at(-1)
    const subscribers = totalSubscribers(board)
    if (!last && subscribers === 0) return ''
    return `게시판 규모: 구독자 약 ${subscribers.toLocaleString()}명${last ? `, 지난 화 조회수 ${last.views.toLocaleString()}회` : ''}. 대부분은 읽기만 하고, 댓글을 다는 것은 아래 독자들뿐이다.`
}

/** How readers take a board that has moved on to another work. */
function workRules(board: ReaderBoard): string[] {
    if (!previousWork(board)) return []
    const rules = [
        '- 이 게시판의 작가는 연재를 마치고 새로 시작하는 일이 흔하고, 독자들은 이것을 평범한 일로 받아들인다. 몇 번째 새로 시작하는지, 왜 접었는지, 이번엔 끝까지 쓸지를 따지거나 비꼬거나 걱정하지 않는다.',
        '- 독자들이 신경 쓰는 것은 지금 작품이 이전 작품보다 나아졌는지, 더 재미있는지뿐이다. 비교할 때는 무엇이 나아지고 무엇이 못해졌는지 구체적으로 말한다. 이전 작품을 좋게 본 독자라고 새 작품을 무조건 좋게 보지 않는다.',
    ]
    rules.push(currentWork(board).kind === 'reboot'
        ? '- 지금 작품은 이전 작품을 처음부터 다시 쓴 판이다. 독자들은 이전 판을 읽었으므로 같은 장면과 인물이 어떻게 달라졌는지 비교한다. 이전 판의 결말이나 이후 전개를 아는 것처럼 미리 말하지는 않는다.'
        : '- 지금 작품은 이전 작품과 다른 새 이야기다. 이전 작품의 설정, 인물, 떡밥을 이어서 찾지 않는다. 비교는 재미와 완성도로만 한다.')
    return rules
}

export function buildGenerationRequest(plan: GenerationPlan, storyName: string, options: { wiki?: string } = {}): GenerationMessage[] {
    const board = plan.board
    const active = new Set(plan.activeHandles)
    const author = board.settings.authorName
    const targetSet = new Set(plan.targetPostNos)
    const listed = board.readers.filter((reader) => !reader.banned)
    // Talk about an ended work would pull the readers back into it.
    const since = currentWork(board).startedPostNo
    const recent = board.posts.filter((post) => !targetSet.has(post.no) && post.no >= since).slice(-6)
    const openPolls = plan.targetPostNos.map((no) => board.posts.find((post) => post.no === no))
        .filter((post): post is ReaderBoardPost => post?.poll?.status === 'open')
    const emptyPoll = openPolls.find((post) => post.poll!.options.length === 0)
    const pending = board.pendingAuthor.map((item) => item.commentNo === undefined
        ? `- #${item.postNo} 작가 글`
        : `- ${item.postNo}-${item.commentNo} 작가 댓글`)
    const system = [
        '너는 웹소설 독자 게시판을 시뮬레이션한다. 작가가 실제 독자 반응을 미리 알아보려고 쓰는 도구다. 아첨하지 말고, 이 독자들이 정말 이 글을 읽었다면 남길 반응을 쓴다.',
        boardFrame(board.settings),
        [
            '규칙:',
            '- 독자는 연재된 본문과 게시판에서 본 것만 안다. 작가의 의도나 이후 전개를 모른다.',
            '- 독자마다 성격, 취향, 싫어하는 것을 지킨다. 같은 말을 반복하는 댓글을 만들지 않는다.',
            '- 이전에 품었던 추측이 이번 화에서 맞거나 틀렸다면 그 독자가 반응한다(예: "아 그게 복선이었네").',
            '- 이전 생각과 지금 반응이 이어져야 한다. 생각이 바뀌면 바뀐 이유가 드러나야 한다.',
            '- 지루하거나 싫어하는 요소에 걸린 독자는 구독을 취소할 수 있다. 다시 마음에 들면 돌아올 수도 있다.',
            `- 작가 닉네임은 "${author}"이다. 작가가 쓴 글이나 댓글이 있으면 독자들이 그것에 반응한다. 작가 행세를 하지 않는다.`,
            '- 내려간 화가 있으면 독자들은 그 사실을 알아채고 저마다 반응한다. 이전 판과 새 판을 비교하기도 한다.',
            '- 이야기의 다음 전개를 지어내지 않는다.',
            '- 본문에 남은 이미지 표시, 상태창, 스탯 표, 선택지, 시스템 메시지 같은 서식은 연재 사이트가 자동으로 붙이는 삽화와 정보창이다. 작가의 실수나 복붙 흔적으로 보지 않고 지적하지 않는다. 그 안의 수치나 상태는 작품 정보로만 받아들인다.',
            '- 독자는 이 글이 AI로 쓰였거나 롤플레이 기록이라고 생각하지 않고, 그런 추측이나 언급을 하지 않는다. 오직 연재 소설로 읽는다.',
            ...workRules(board),
            ...seriesRules(board, plan),
        ].join('\n'),
        JSON_RULES,
        [
            '형식:',
            '{',
            '  "episode": {"title": "새 화의 짧은 부제(화 번호는 빼고)", "summary": "새 화 내용 3~5문장 요약"},',
            '  "comments": [{"postNo": 대상 게시글 번호, "author": "닉네임", "text": "댓글", "replyTo": "게시글번호-댓글번호 또는 생략"}],',
            '  "threads": [{"author": "닉네임", "topic": "episode, character, setting, theory, free 중 하나", "title": "독자가 새로 쓴 글 제목", "body": "본문", "comments": [{"author": "닉네임", "text": "댓글"}]}],',
            openPolls.length > 0 ? '  "votes": [{"postNo": 투표 게시글 번호, "handle": "닉네임", "option": 후보 번호}],' : '',
            emptyPoll ? '  "pollOptions": ["후보 이름"],' : '',
            '  "readerUpdates": [{"handle": "닉네임", "opinion": "지금 이 작품에 대한 생각 한두 문장", "newTheories": ["새로 품은 추측"], "resolved": [{"id": "t3", "status": "confirmed 또는 refuted", "note": "어떻게 됐는지"}], "subscribed": true 또는 false, "scores": {"fun": 0~10, "immersion": 0~10, "plausibility": 0~10, "nextIntent": 0~10}}],',
            board.settings.allowNewcomers ? '  "newReaders": [{"handle": "새 닉네임", "persona": "...", "taste": "...", "dealbreakers": "...", "level": 0~4, "activity": 0.1~1, "opinion": "..."}]' : '',
            '}',
            plan.episode ? '- episode는 반드시 채운다.' : '- 새 화가 없으므로 episode는 null로 둔다.',
            '- comments의 postNo는 이번에 반응할 게시글 번호 중 하나여야 한다. 한 게시글에 여러 독자가 댓글을 달고, 서로 답글을 주고받아도 된다. 새 댓글 번호는 그 게시글의 기존 마지막 댓글 다음부터 순서대로 매겨진다.',
            plan.episode ? `- 새 화 게시글 #${plan.episodePostNo}에는 반드시 여러 독자의 댓글을 직접 단다. threads를 만들어도 그 안의 댓글은 새 화 댓글로 치지 않는다.` : '',
            plan.open
                ? `- threads는 정확히 1개 만든다. 아래 "이번에 독자가 새로 쓸 글"의 주제를 독자 한 명이 스스로 떠올려 쓴 글이고, topic은 "${plan.open.topic}"이다. 그 글의 comments에 다른 독자 여럿이 의견을 달며 토론한다. 독자마다 입장이 달라야 한다.`
                : '- threads는 0~2개. 토론이나 떡밥 정리처럼 독자가 따로 글을 쓸 만할 때만 만든다.',
            '- threads의 topic은 글의 말머리다. episode는 지난 화 이야기, character는 특정 인물 이야기, setting은 세계관과 설정 이야기, theory는 떡밥과 추측 정리, free는 그 밖의 잡담이다.',
            openPolls.length > 0 ? '- votes는 진행 중인 투표에 이번에 활동한 독자가 던지는 표다. option은 그 투표의 후보 번호(1부터)다. 이미 투표한 독자는 다시 투표하지 않는다. 독자 저마다의 취향과 지금까지의 생각대로 표가 갈려야 하며, 모두가 같은 후보를 고르게 하지 않는다. 투표한 독자는 왜 골랐는지 그 투표 게시글에 댓글로 남기는 것이 자연스럽다.' : '',
            emptyPoll ? `- 투표 게시글 #${emptyPoll.no}에는 아직 후보가 없다. pollOptions에 지금까지 연재된 내용에 나온 인물 중에서 후보 4~8명을 넣는다. 연재되지 않은 인물은 넣지 않는다. 후보 번호는 pollOptions의 순서를 따른다.` : '',
            '- readerUpdates는 이번에 활동한 독자 모두에 대해 쓴다. scores는 새 화를 읽은 경우에만 넣으며, 각 독자가 자신의 취향과 이 게시판의 장르 기준에서 느낀 만족도를 0~10점으로 매긴다(아쉬움 4 이하, 보통 5~6, 만족 7~8, 호평 9~10). plausibility는 해당 장르와 장면 맥락 안에서 인물 감정과 전개가 얼마나 자연스럽고 납득되는지로 평가한다.',
            board.settings.allowNewcomers ? '- newReaders는 보통 비워 두고, 새 독자가 들어올 만한 화제가 있을 때만 1~2명 넣는다. 새 독자는 이 게시판의 장르와 연재된 내용에 흥미를 느껴 유입된 사람으로 만들며, 새 독자도 이번에 댓글을 달 수 있다.' : '',
        ].filter(Boolean).join('\n'),
    ].join('\n\n')

    const opened = plan.open
    const openLine = opened
        ? `이번에 독자가 새로 쓸 글의 주제: [${TOPIC_LABELS[opened.topic]}] ${[
            opened.subject.trim(),
            opened.episodes ? `${Math.min(opened.episodes.from, opened.episodes.to)}화~${Math.max(opened.episodes.from, opened.episodes.to)}화` : '',
        ].filter(Boolean).join(', ') || '자유 주제'}${opened.author?.trim() ? `\n글쓴이: ${opened.author.trim()}. threads의 author는 반드시 "${opened.author.trim()}"로 쓰고, ${board.readers.some((reader) => reader.handle === opened.author!.trim()) ? '그 독자의 성격과 취향, 지금 생각대로 쓴다.' : '명단에 없는 지나가던 독자다. 주제에 어울리는 말투로 쓴다.'}` : ''}\n이 주제 문구는 글감일 뿐이며 게시판에는 보이지 않는다. 글쓴이는 이 글감으로 자기 글을 새로 쓰고, 제목도 그 글의 내용에 맞게 글쓴이가 직접 짓는다. 주제 문구를 제목이나 본문에 그대로 옮겨 적지 않는다. 이 주제는 독자가 스스로 꺼내는 이야기다. 작가가 주제를 냈거나 묻는 것이 아니며, 게시판의 누구도 이 주제가 작가에게서 왔다고 알지 못한다. 글쓴이는 자기 생각을 자기 말로 쓰고, "작가님이 물어보셔서", "작가가 올린 주제" 같은 말을 하지 않는다. 댓글을 다는 독자도 작가가 아니라 글쓴이에게 반응한다. 주제가 작품을 비판하는 내용이면 글쓴이는 실제로 그렇게 느낀 독자로서 쓴다. 독자는 연재된 내용과 게시판에서 본 것만 안다. 연재되지 않은 사실이나 이후 전개는 지어내지 않는다.`
        : ''
    const targets = plan.targetPostNos.map((no) => {
        const post = board.posts.find((item) => item.no === no)!
        if (post.kind === 'episode' && no === plan.episodePostNo) return `#${no} 새로 연재된 ${post.title} (본문은 아래 "새 화 본문")`
        if (post.kind === 'episode') return `${describePost(board, post, 20)}\n(이미 연재된 화다. 독자들이 이 화 게시글에 댓글을 더 단다. 이후 화를 읽은 독자도 있지만 이 화 이야기를 중심으로 쓴다.${plan.focusEpisodeText ? ' 본문은 아래 "다시 읽는 화 본문"' : ''})`
        if (post.kind === 'poll') return `${describePost(board, post, 20)}\n(작가가 연 투표다.${post.poll?.status === 'open' ? ' 독자들이 투표하고 댓글을 단다.' : ' 이미 마감되었다.'})`
        return describePost(board, post, 20)
    })
    const work = currentWork(board)
    const previous = describePreviousWork(board)
    const user = [
        `작품 이름: ${work.title || storyName || '제목 미정'}`,
        previous,
        `${previous ? '지금 작품의 연재' : '지금까지의 연재'}:\n${describeStory(board, plan)}`,
        options.wiki?.trim()
            ? `연재분 정리 기록 (이미 연재된 내용만 담은 메모. 독자가 지난 화의 세부를 떠올리는 데 쓴다. 기록 자체는 독자가 본 적 없으므로 "기록에 따르면" 같은 말은 하지 않는다):\n<notes>\n${options.wiki.trim()}\n</notes>`
            : '',
        plan.events.length > 0 ? `방금 일어난 일:\n${plan.events.map((event) => `- ${event}`).join('\n')}` : '',
        recent.length > 0 ? `최근 게시판 글:\n${recent.map((post) => describePost(board, post, 8)).join('\n\n')}` : '',
        pending.length > 0 ? `독자들이 아직 반응하지 않은 작가의 글:\n${pending.join('\n')}` : '',
        audienceLine(board),
        `이번에 활동할 독자:\n${listed.filter((reader) => active.has(reader.handle)).map((reader) => describeReader(board, reader, true)).join('\n')}`,
        listed.some((reader) => !active.has(reader.handle))
            ? `이번에는 들어오지 않은 독자(댓글 쓰지 말 것):\n${listed.filter((reader) => !active.has(reader.handle)).map((reader) => describeReader(board, reader, false)).join('\n')}`
            : '',
        openLine,
        targets.length > 0 ? `이번에 반응할 게시글:\n${targets.join('\n\n')}` : '',
        plan.episode ? `새 화 본문 (${episodeLabel(plan.episode, board)}):\n<episode>\n${plan.episodeText}\n</episode>` : '',
        plan.editedEpisodeText ? `수정된 부분 본문:\n<edited>\n${plan.editedEpisodeText}\n</edited>` : '',
        plan.focusEpisodeText ? `다시 읽는 화 본문${opened?.episodes ? ' (토론할 화)' : ''}:\n<episode>\n${plan.focusEpisodeText}\n</episode>` : '',
    ].filter(Boolean).join('\n\n')
    return [
        { role: 'system', content: system },
        { role: 'user', content: user },
    ]
}

/** "2화 열쇠" or "제2화: 열쇠" becomes "열쇠"; the label already shows the number. */
export function stripEpisodeNumber(title: string): string {
    return title.trim().replace(/^(?:제\s*)?\d+\s*화(?:\s*[:.\-–—|)]\s*|\s+)/, '').trim()
}

/** Top-level `{...}` spans, matched with string-aware brace counting. */
function balancedObjects(source: string): string[] {
    const found: string[] = []
    let depth = 0
    let start = -1
    let inString = false
    let escaped = false
    for (let i = 0; i < source.length; i++) {
        const char = source[i]
        if (inString) {
            if (escaped) escaped = false
            else if (char === '\\') escaped = true
            else if (char === '"') inString = false
            continue
        }
        if (char === '"') {
            if (depth > 0) inString = true
        }
        else if (char === '{') {
            if (depth === 0) start = i
            depth++
        }
        else if (char === '}' && depth > 0) {
            depth--
            if (depth === 0) found.push(source.slice(start, i + 1))
        }
    }
    return found
}

/** Escapes raw newlines and tabs that some models leave inside JSON strings. */
function escapeControlsInStrings(source: string): string {
    let out = ''
    let inString = false
    let escaped = false
    for (const char of source) {
        if (inString) {
            if (escaped) escaped = false
            else if (char === '\\') escaped = true
            else if (char === '"') inString = false
            else if (char === '\n') { out += '\\n'; continue }
            else if (char === '\r') { out += '\\r'; continue }
            else if (char === '\t') { out += '\\t'; continue }
        }
        else if (char === '"') inString = true
        out += char
    }
    return out
}

/** Pulls the JSON object out of a reply that may carry thinking, fences or prose. */
export function parseModelJson(reply: string): Record<string, unknown> {
    // Reasoning shown as <Thoughts>/<think> often drafts JSON of its own; drop it first.
    const cleaned = reply.replace(/<(Thoughts|think|thinking)>[\s\S]*?<\/\1>/gi, '').trim()
    const candidates: string[] = [cleaned]
    const fences = [...cleaned.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((match) => match[1].trim())
    candidates.push(...fences.reverse())
    // The answer follows any leftover drafts, so the last object wins.
    candidates.push(...balancedObjects(cleaned).reverse())
    for (const candidate of candidates) {
        for (const attempt of [candidate, escapeControlsInStrings(candidate)]) {
            try {
                const value = JSON.parse(attempt)
                if (isRecord(value)) return value
            }
            catch {}
        }
    }
    throw new Error('모델 응답에서 JSON을 찾지 못했습니다.')
}

function newReaderFrom(value: unknown, id: string, postNo: number, taken: Set<string>): ReaderBoardReader | null {
    if (!isRecord(value)) return null
    const handle = text(value.handle, 40).trim()
    if (!handle || taken.has(handle) || handle === AUTHOR_HANDLE_DEFAULT) return null
    taken.add(handle)
    return normalizeReader({
        id,
        handle,
        persona: value.persona,
        taste: value.taste,
        dealbreakers: value.dealbreakers,
        level: value.level,
        activity: value.activity,
        opinion: value.opinion,
        theories: [],
        subscribed: true,
        joinedPostNo: postNo,
        lastActivePostNo: 0,
    })
}

export function applyRosterResult(board: ReaderBoard, reply: Record<string, unknown>, createId: () => string): number {
    const list = Array.isArray(reply.readers) ? reply.readers : []
    const taken = new Set(board.readers.map((reader) => reader.handle))
    taken.add(board.settings.authorName)
    let added = 0
    for (const item of list) {
        const reader = newReaderFrom(item, createId(), board.nextPostNo - 1, taken)
        if (!reader) continue
        board.readers.push(reader)
        added++
    }
    if (added === 0) throw new Error('모델이 독자 명단을 만들지 못했습니다.')
    board.updatedAt = Date.now()
    return added
}

export interface ApplyResult {
    comments: number
    threads: number
    votes: number
    newReaders: string[]
    dropped: string[]
    returned: string[]
}

/** Writes one reply into the plan's working copy. The caller saves plan.board. */
export function applyGenerationResult(
    plan: GenerationPlan,
    reply: Record<string, unknown>,
    input: { createId: () => string; now?: number },
): ApplyResult {
    const now = input.now ?? Date.now()
    const board = plan.board
    const author = board.settings.authorName
    const result: ApplyResult = { comments: 0, threads: 0, votes: 0, newReaders: [], dropped: [], returned: [] }
    const handles = new Set(board.readers.map((reader) => reader.handle))
    handles.add(author)

    if (board.settings.allowNewcomers && Array.isArray(reply.newReaders)) {
        for (const item of reply.newReaders.slice(0, 2)) {
            const reader = newReaderFrom(item, input.createId(), plan.episodePostNo ?? plan.targetPostNos[0] ?? board.nextPostNo, handles)
            if (!reader) continue
            board.readers.push(reader)
            result.newReaders.push(reader.handle)
        }
    }
    const allowed = new Set([...plan.activeHandles, ...result.newReaders])
    const banned = new Set(board.readers.filter((reader) => reader.banned).map((reader) => reader.handle))
    const authorOf = (value: unknown): string | null => {
        const name = text(value, 40).trim()
        // The model must not speak for the author; unknown names stay as passers-by.
        if (!name || name === author || banned.has(name)) return null
        return name
    }

    if (plan.episode) {
        const episode = board.episodes.find((item) => item.id === plan.episode!.id)!
        const info = isRecord(reply.episode) ? reply.episode : {}
        episode.title = stripEpisodeNumber(text(info.title, 200))
        episode.summary = text(info.summary, 4000).trim()
        const post = board.posts.find((item) => item.no === plan.episodePostNo)!
        post.title = episodeTitle(episode, board)
        post.body = episode.summary
    }

    const targetSet = new Set(plan.targetPostNos)
    const touched = new Set<string>()
    // Candidates first, so the votes below can point at them.
    const polls = plan.targetPostNos.map((no) => board.posts.find((post) => post.no === no))
        .filter((post): post is ReaderBoardPost => post?.poll?.status === 'open')
    for (const post of polls) {
        if (post.poll!.options.length > 0 || !Array.isArray(reply.pollOptions)) continue
        const options = [...new Set(reply.pollOptions.map((item) => text(item, 80).trim()).filter(Boolean))].slice(0, POLL_OPTION_LIMIT)
        post.poll!.options = options
        post.poll!.crowd = options.map(() => 0)
    }
    if (polls.length > 0 && Array.isArray(reply.votes)) {
        for (const item of reply.votes) {
            if (!isRecord(item)) continue
            const post = polls.find((candidate) => candidate.no === Number(item.postNo)) ?? (polls.length === 1 ? polls[0] : undefined)
            const handle = text(item.handle ?? item.author, 40).trim()
            if (!post || !allowed.has(handle) || banned.has(handle) || handle in post.poll!.votes) continue
            const options = post.poll!.options
            const byNumber = Number(item.option)
            const choice = Number.isInteger(byNumber) && byNumber >= 1 && byNumber <= options.length
                ? byNumber - 1
                : options.indexOf(text(item.option, 80).trim())
            if (choice < 0) continue
            post.poll!.votes[handle] = choice
            touched.add(handle)
            result.votes++
        }
    }
    for (const post of polls) updatePollCrowd(board, post)
    if (polls.some((post) => post.poll!.options.length === 0)) throw new Error('모델이 투표 후보를 정하지 않았습니다.')
    if (Array.isArray(reply.comments)) {
        for (const item of reply.comments) {
            if (!isRecord(item)) continue
            const postNo = Number(item.postNo)
            const name = authorOf(item.author)
            if (!targetSet.has(postNo) || !name) continue
            const comment = addComment(board, postNo, {
                author: name,
                text: text(item.text, 6000),
                replyTo: typeof item.replyTo === 'string' ? item.replyTo.trim() : undefined,
                now,
            })
            if (!comment) continue
            result.comments++
            touched.add(name)
        }
    }
    let lastThreadNo: number | undefined
    if (Array.isArray(reply.threads)) {
        for (const item of reply.threads.slice(0, plan.open ? 1 : 2)) {
            if (!isRecord(item)) continue
            const name = plan.open?.author?.trim().slice(0, 40) || authorOf(item.author)
            const title = text(item.title, 300).trim()
            if (!name || !title) continue
            const topic = plan.open?.topic ?? (READER_BOARD_TOPICS.includes(item.topic as ReaderBoardTopic) ? item.topic as ReaderBoardTopic : 'free')
            const post: ReaderBoardPost = {
                no: board.nextPostNo++,
                kind: 'thread',
                author: name,
                title,
                body: text(item.body, 20000).trim(),
                // The subject the author opened is only material for the reader's own post; it is never shown.
                topic,
                // Talk about a side-story episode stays in its tab.
                ...(plan.episode?.seriesId ? { seriesId: plan.episode.seriesId } : {}),
                comments: [],
                createdAt: now,
            }
            board.posts.push(post)
            touched.add(name)
            result.threads++
            lastThreadNo = post.no
            if (Array.isArray(item.comments)) {
                for (const entry of item.comments) {
                    if (!isRecord(entry)) continue
                    const commenter = authorOf(entry.author)
                    if (!commenter) continue
                    if (addComment(board, post.no, { author: commenter, text: text(entry.text, 6000), now })) {
                        result.comments++
                        touched.add(commenter)
                    }
                }
            }
        }
    }

    const rated: { fun: number; immersion: number; plausibility: number; nextIntent: number; wasSubscribed: boolean }[] = []
    const anchor = plan.episodePostNo ?? plan.targetPostNos.at(-1) ?? lastThreadNo ?? board.nextPostNo - 1
    if (Array.isArray(reply.readerUpdates)) {
        for (const item of reply.readerUpdates) {
            if (!isRecord(item)) continue
            const reader = board.readers.find((entry) => entry.handle === text(item.handle, 40).trim())
            if (!reader || (!allowed.has(reader.handle) && !touched.has(reader.handle))) continue
            const wasSubscribed = reader.subscribed
            reader.lastActivePostNo = anchor
            const opinion = text(item.opinion, 800).trim()
            if (opinion) reader.opinion = opinion
            if (Array.isArray(item.newTheories)) {
                for (const theory of item.newTheories.slice(0, 3)) {
                    const body = text(theory, 600).trim()
                    if (!body) continue
                    reader.theories.push({ id: `t${board.nextTheoryNo++}`, workId: board.currentWorkId, text: body, status: 'open', postNo: anchor })
                }
            }
            if (Array.isArray(item.resolved)) {
                for (const entry of item.resolved) {
                    if (!isRecord(entry)) continue
                    const theory = reader.theories.find((candidate) => candidate.id === entry.id && candidate.status === 'open' && candidate.workId === board.currentWorkId)
                    if (!theory || (entry.status !== 'confirmed' && entry.status !== 'refuted')) continue
                    theory.status = entry.status
                    theory.postNo = anchor
                    const note = text(entry.note, 600).trim()
                    if (note) theory.note = note
                }
            }
            reader.theories = trimTheories(reader.theories)
            if (typeof item.subscribed === 'boolean' && item.subscribed !== reader.subscribed) {
                reader.subscribed = item.subscribed
                ;(item.subscribed ? result.returned : result.dropped).push(reader.handle)
            }
            if (plan.episode && isRecord(item.scores)) {
                rated.push({
                    fun: score(item.scores.fun),
                    immersion: score(item.scores.immersion),
                    plausibility: score(item.scores.plausibility),
                    nextIntent: score(item.scores.nextIntent),
                    wasSubscribed,
                })
            }
        }
    }
    for (const reader of board.readers) if (touched.has(reader.handle)) reader.lastActivePostNo = anchor

    if (plan.episode) {
        const average = (key: 'fun' | 'immersion' | 'plausibility' | 'nextIntent') => rated.length
            ? Math.round(rated.reduce((sum, item) => sum + item[key], 0) / rated.length * 10) / 10
            : 0
        const lineOf = (episodeId: string) => board.episodes.find((item) => item.id === episodeId)?.seriesId
        const previous = board.metrics.filter((metric) => metric.workId === plan.episode!.workId && metric.raters > 0 && lineOf(metric.episodeId) === plan.episode!.seriesId).at(-1)
        const crowd = simulateAudience({
            subscribers: board.audience.subscribers,
            scores: rated.length ? { fun: average('fun'), immersion: average('immersion'), nextIntent: average('nextIntent') } : null,
            ratings: rated,
            harshness: board.settings.harshness,
            previousIntent: previous?.nextIntent ?? 6,
            seed: plan.episode.id,
        })
        board.audience.subscribers = crowd.subscribers
        board.metrics.push({
            episodeId: plan.episode.id,
            workId: plan.episode.workId,
            postNo: plan.episodePostNo!,
            fun: average('fun'),
            immersion: average('immersion'),
            plausibility: average('plausibility'),
            nextIntent: average('nextIntent'),
            raters: rated.length,
            subscribers: board.readers.filter((reader) => reader.subscribed && !reader.banned).length,
            dropped: [...result.dropped],
            joined: [...result.newReaders, ...result.returned],
            views: crowd.views,
            audienceSubscribers: crowd.subscribers,
            gained: crowd.gained,
            lost: crowd.lost,
        })
    }
    if (plan.open && result.threads === 0) throw new Error('모델 응답에 독자 글이 없습니다.')
    if (result.comments === 0 && result.threads === 0 && result.votes === 0) throw new Error('모델 응답에 독자 댓글이 없습니다.')
    board.pendingAuthor = board.pendingAuthor.filter((item) => !targetSet.has(item.postNo))
    board.updatedAt = now
    return result
}

// ---------------------------------------------------------------- export

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

function formatDate(time: number): string {
    if (!time) return ''
    const date = new Date(time)
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function readerBoardExportFileName(name: string, extension: 'html' | 'md', date: Date): string {
    const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '독자 게시판'
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${safe} ${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.${extension}`
}

const EXPORT_DATA_ID = 'risubard-reader-board'

/** One file to read in a browser; the embedded JSON lets RisuBard import it back. */
export function renderReaderBoardHtml(board: ReaderBoard): string {
    const episodeById = new Map(board.episodes.map((episode) => [episode.id, episode]))
    const posts = [...board.posts].reverse().map((post) => {
        const episode = post.episodeId ? episodeById.get(post.episodeId) : undefined
        const retracted = episode?.status === 'retracted'
        const comments = orderComments(post).map(({ comment, reply }) => `
            <li class="comment${comment.byAuthor ? ' by-author' : ''}${reply ? ' reply' : ''}">
                <div class="meta"><b>${escapeHtml(comment.author)}</b><span>${post.no}-${comment.no}</span>${comment.replyTo ? `<span>↳ ${escapeHtml(comment.replyTo)}</span>` : ''}</div>
                <p>${escapeHtml(comment.text)}</p>
            </li>`).join('')
        return `
        <article class="post kind-${post.kind}${retracted ? ' retracted' : ''}">
            <header>
                <span class="no">#${post.no}</span>
                <h2>${post.topic ? `<small>[${TOPIC_LABELS[post.topic]}]</small> ` : ''}${escapeHtml(post.title)}${retracted ? ' <small>내려감</small>' : ''}</h2>
                <div class="meta"><b>${escapeHtml(post.author)}</b><span>${formatDate(post.createdAt)}</span></div>
            </header>
            ${post.body ? `<p class="body">${escapeHtml(post.body)}</p>` : ''}
            ${post.poll ? `<ol class="poll">${pollRanking(post.poll).map((row) => `<li>${escapeHtml(row.label)} <span>${row.votes}표 (${row.percent}%)</span></li>`).join('')}</ol>` : ''}
            ${comments ? `<ul class="comments">${comments}</ul>` : ''}
        </article>`
    }).join('')
    const readers = board.readers.map((reader) => `
        <li${reader.subscribed ? '' : ' class="left"'}>
            <b>${escapeHtml(reader.handle)}</b>${reader.subscribed ? '' : ' <small>구독 취소</small>'}
            <p>${escapeHtml(reader.persona)}</p>
            ${reader.opinion ? `<p class="opinion">${escapeHtml(reader.opinion)}</p>` : ''}
        </li>`).join('')
    const data = JSON.stringify(board).replace(/</g, '\\u003c')
    return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(board.name)}</title>
<style>
:root { color-scheme: light dark; --bg: #f6f5f2; --card: #fff; --line: #ddd8cf; --text: #1f1d1a; --muted: #6d675e; --accent: #8a5a2b; }
@media (prefers-color-scheme: dark) { :root { --bg: #1a1918; --card: #242220; --line: #3a3733; --text: #ece8e1; --muted: #a39d93; --accent: #d9a46c; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px 64px; background: var(--bg); color: var(--text); font: 15px/1.65 system-ui, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif; }
main { max-width: 760px; margin: 0 auto; }
h1 { margin: 0 0 4px; font-size: 1.5rem; }
.sub { margin: 0 0 24px; color: var(--muted); font-size: .85rem; }
.post { margin: 0 0 14px; padding: 14px 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); }
.post header { display: grid; gap: 2px; }
.post h2 { margin: 0; font-size: 1.02rem; }
.post .no { color: var(--accent); font-weight: 700; font-size: .8rem; }
.kind-event { border-style: dashed; }
.kind-author { border-color: var(--accent); }
.retracted h2 { text-decoration: line-through; color: var(--muted); }
.meta { display: flex; flex-wrap: wrap; gap: 8px; color: var(--muted); font-size: .78rem; }
.meta b { color: var(--text); }
.body { margin: 10px 0 0; white-space: pre-wrap; }
.comments { margin: 12px 0 0; padding: 0; list-style: none; border-top: 1px solid var(--line); }
.comment { padding: 8px 0; border-bottom: 1px solid var(--line); }
.comment:last-child { border-bottom: 0; }
.comment.reply { padding-left: 18px; }
.comment.by-author b { color: var(--accent); }
.comment p { margin: 2px 0 0; white-space: pre-wrap; }
details { margin: 0 0 24px; }
details ul { padding-left: 18px; }
.left { opacity: .6; }
.opinion { color: var(--muted); }
</style>
</head>
<body>
<main>
<h1>${escapeHtml(board.name)}</h1>
<p class="sub">게시글 ${board.posts.length}개, 독자 ${board.readers.length}명 (구독 ${board.readers.filter((reader) => reader.subscribed).length}명), 저장 ${formatDate(Date.now())}</p>
<details><summary>독자 명단</summary><ul>${readers}</ul></details>
${posts}
</main>
<script type="application/json" id="${EXPORT_DATA_ID}">${data}</script>
</body>
</html>
`
}

export function renderReaderBoardMarkdown(board: ReaderBoard): string {
    const lines = [`# ${board.name}`, '']
    for (const post of board.posts) {
        lines.push(`## #${post.no} ${post.topic ? `[${TOPIC_LABELS[post.topic]}] ` : ''}${post.title}`, '', `**${post.author}** ${formatDate(post.createdAt)}`, '')
        if (post.body) lines.push(post.body, '')
        if (post.poll) {
            for (const row of pollRanking(post.poll)) lines.push(`${row.rank}. ${row.label}: ${row.votes}표 (${row.percent}%)`)
            lines.push('')
        }
        for (const { comment } of orderComments(post)) {
            lines.push(`- **${comment.author}** (${post.no}-${comment.no}${comment.replyTo ? `, ↳ ${comment.replyTo}` : ''}): ${comment.text.replace(/\n+/g, ' ')}`)
        }
        if (post.comments.length) lines.push('')
    }
    lines.push('## 독자 명단', '')
    for (const reader of board.readers) {
        lines.push(`- **${reader.handle}**${reader.subscribed ? '' : ' (구독 취소)'}: ${reader.persona}${reader.opinion ? ` / 현재 생각: ${reader.opinion}` : ''}`)
    }
    return `${lines.join('\n')}\n`
}

/** Reads a board from an exported HTML file or a plain JSON file. */
export function parseReaderBoardImport(content: string): ReaderBoard {
    let raw: unknown
    const marker = new RegExp(`<script[^>]*id=["']${EXPORT_DATA_ID}["'][^>]*>([\\s\\S]*?)</script>`, 'i').exec(content)
    try {
        raw = JSON.parse(marker ? marker[1] : content)
    }
    catch {
        throw new Error('독자 게시판 파일이 아닙니다.')
    }
    const board = normalizeReaderBoard(raw)
    if (!board) throw new Error('독자 게시판 데이터를 읽지 못했습니다.')
    return board
}
