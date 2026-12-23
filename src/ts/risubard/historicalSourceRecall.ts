import { oocTurnIndices } from './oocTurns'

const MAX_SOURCE_MATCHES = 32
const DEFAULT_SOURCE_MATCHES = 8
const MAX_SOURCE_EXCERPT_CHARACTERS = 1_200
const QUESTION_ONLY_SCORE_MULTIPLIER = 0.25
const SHORT_EXCERPT_CONTEXT_THRESHOLD = 320
const MAX_PRECEDING_CONTEXT_CHARACTERS = 280

const QUERY_STOPWORDS = new Set([
    '그는', '그녀는', '그들은', '나는', '우리는', '이것', '그것', '저것',
    '지금', '현재', '무엇', '무엇을', '어떻게', '왜', '해야', '하지',
    '한다', '했다', '하는', '있는', '있다', '없는', '없다', '대한',
    '관련', '정보', '알려', '해줘', '그리고', '그러면', '아는', '같다',
    '대해', '대해서', '생각',
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'what', 'how', 'why',
    'this', 'that', 'these', 'those', 'about', 'please',
])

const KOREAN_QUERY_SUFFIXES = [
    '하려다가', '하려고', '하려다', '했다가', '되었던', '이었다',
    '에게서', '한테서', '들에게', '들에서', '들로', '들을', '들은', '들이',
    '했던', '하던', '했다', '한다', '하는', '하며', '하고', '이랑', '한테', '께서',
    '에서', '에게', '까지', '부터', '처럼', '보다', '으로', '만큼', '밖에', '조차', '마저',
    '거나', '면서', '지만', '는데', '던', '고',
    '은', '는', '이', '가', '을', '를', '와', '과', '의', '에', '로', '도', '만', '랑', '들',
] as const

const CONVERSATIONAL_PREDICATE_PATTERN =
    /(?:했어|였어|었어|았어|왔어|갔어|됐어|줬어|봤어|났어|겠어|있어|없어|같아|잖아|거든|는데|지만|해서|라서|니까|을까|일까|인가|는지|나요|어요|아요|해요|세요|네요|군요|거든|다던|라고|냐고|자고)$/u

const RECENT_CONTEXT_TERM_WEIGHT_MULTIPLIER = 0.55

export interface HistoricalSourceMessage {
    role?: unknown
    data?: unknown
    chatId?: unknown
    disabled?: unknown
    isComment?: unknown
}

/** Score of a source fetched because a selected event asked for it, not because it matched the query. */
export const RESOLVED_SOURCE_SCORE = 1_000

export interface HistoricalSourceMatch {
    retrieval?: 'semantic'
    messageId: string
    role: 'user' | 'assistant'
    content: string
    score: number
    occurredAt: number
}

function beforeRecentAssistantTurns<T>(
    items: readonly T[],
    requestedTurns: number,
    roleOf: (item: T) => unknown
): T[] {
    const turnCount = Math.max(1, requestedTurns)
    const assistantIndices = items.flatMap((item, index) =>
        roleOf(item) === 'assistant' || roleOf(item) === 'char' ? [index] : [])
    if (assistantIndices.length === 0) {
        return items.slice(0, Math.max(0, items.length - turnCount))
    }
    const firstAssistant = assistantIndices[
        Math.max(0, assistantIndices.length - turnCount)
    ] ?? 0
    let start = firstAssistant
    while (start > 0 && roleOf(items[start - 1] as T) !== 'assistant'
        && roleOf(items[start - 1] as T) !== 'char') start -= 1
    return items.slice(0, start)
}

export function resolveHistoricalSourceMatchesById(input: {
    messageIds: readonly string[]
    messages: readonly HistoricalSourceMessage[]
    ignoreOocTurns?: boolean
    currentInput?: string
    queryByMessageId?: Readonly<Record<string, string>>
    excludeRecentMessages?: number
}): HistoricalSourceMatch[] {
    const requested = [...new Set(input.messageIds)].slice(0, MAX_SOURCE_MATCHES)
    if (requested.length === 0) return []
    // An event already chose these messages as its source; the scissors cut
    // hides old chat from the prompt but must not hide a remembered event's origin.
    const historical = eligibleHistoricalSources(input.messages, input.ignoreOocTurns, input.excludeRecentMessages, false)
    const byId = new Map(historical.map(({ message, occurredAt }) => [
        message.chatId as string,
        { message, occurredAt },
    ] as const))
    const terms = queryTerms((input.currentInput ?? '').slice(0, 4_096))
    return requested.flatMap((messageId) => {
        const found = byId.get(messageId)
        if (!found) return []
        const content = found.message.data as string
        const anchor = terms.find((term) => normalized(content).includes(term)) ?? ''
        return [{ messageId, role: found.message.role === 'user' ? 'user' as const : 'assistant' as const,
            content: input.queryByMessageId?.[messageId]?.trim()
                ? semanticEvidenceExcerpt(content, input.queryByMessageId[messageId], MAX_SOURCE_EXCERPT_CHARACTERS)
                : centeredExcerpt(content, anchor, MAX_SOURCE_EXCERPT_CHARACTERS),
            score: RESOLVED_SOURCE_SCORE, occurredAt: found.occurredAt }]
    })
}

export function eligibleHistoricalSources(messages: readonly HistoricalSourceMessage[], ignoreOocTurns = true, excludeRecentMessages = 12, respectCut = true) {
    const allBeforeBoundary = respectCut
        ? messages.findLastIndex((message) => message.disabled === 'allBefore')
        : -1
    const excluded = oocTurnIndices(messages, ignoreOocTurns)
    const active = messages.flatMap((message, occurredAt) => {
        if (excluded.has(occurredAt) || occurredAt <= allBeforeBoundary
            || (message.role !== 'user' && message.role !== 'char')
            || typeof message.data !== 'string'
            || typeof message.chatId !== 'string'
            || message.chatId.trim().length === 0
            || message.isComment
            || message.disabled === true) return []
        return [{ message, occurredAt }]
    })
    const requestedRecent = Number.isSafeInteger(excludeRecentMessages)
        ? excludeRecentMessages
        : 12
    return beforeRecentAssistantTurns(
        active,
        requestedRecent,
        ({ message }) => message.role
    )
}

/** Ordered message IDs just before the recent transcript, for inquiry turn labels. */
export function buildInquiryTimeline(
    messages: readonly HistoricalSourceMessage[],
    workingMessageLimit: number,
    limit = 96,
): { messages: Array<{ chatId: string; role: 'user' | 'char' }> } {
    return {
        messages: eligibleHistoricalSources(messages, true, workingMessageLimit)
            .slice(-limit)
            .map(({ message }) => ({
                chatId: message.chatId as string,
                role: message.role === 'char' ? 'char' as const : 'user' as const,
            })),
    }
}

function normalized(value: string): string {
    return value.normalize('NFKC').toLocaleLowerCase().trim()
}

function normalizedQueryTerm(value: string): string {
    if (!/^[가-힣]+$/u.test(value)) return value
    let term = value
    while (true) {
        const suffix = KOREAN_QUERY_SUFFIXES.find((candidate) =>
            term.endsWith(candidate)
            && term.length - candidate.length >= 2)
        if (!suffix) return term
        term = term.slice(0, -suffix.length)
    }
}

function queryTerms(value: string): string[] {
    return [...new Set(normalized(value)
        .split(/[^\p{L}\p{N}_]+/u)
        .filter((term) => term.length > 1 && !QUERY_STOPWORDS.has(term))
        .map(normalizedQueryTerm)
        .filter((term) => term.length > 1 && !QUERY_STOPWORDS.has(term)))]
        .slice(0, 32)
}

function semanticEvidenceExcerpt(content: string, query: string, maximum: number): string {
    if (content.length <= maximum) return content.trim()
    const terms = queryTerms(query.slice(0, 4096))
    if (!terms.length) return centeredExcerpt(content, '', maximum)
    const width = maximum - 2
    const step = Math.floor(width / 2)
    const windows: Array<{ start: number; hits: string[] }> = []
    const frequencies = new Map<string, number>()
    for (let start = 0; start < content.length; start += step) {
        const text = normalized(content.slice(start, start + width))
        const hits = terms.filter(term => text.includes(term))
        windows.push({ start, hits })
        for (const term of hits) frequencies.set(term, (frequencies.get(term) ?? 0) + 1)
        if (start + width >= content.length) break
    }
    // Distinctive term coverage beats an early repeated title or generic mention.
    let best = windows[0]
    let bestScore = -1
    for (const window of windows) {
        const score = window.hits.reduce((total, term) => total
            + Math.log(1 + windows.length / (frequencies.get(term) ?? 1)), 0)
        if (score > bestScore) { best = window; bestScore = score }
    }
    const leading = best.start > 0 ? '…' : ''
    const trailing = best.start + width < content.length ? '…' : ''
    return `${leading}${content.slice(best.start, best.start + width)}${trailing}`
}

function centeredExcerpt(
    content: string,
    term: string,
    maximumCharacters: number
): string {
    if (content.length <= maximumCharacters) return content.trim()
    const match = normalized(content).indexOf(term)
    const start = Math.max(0, Math.min(
        content.length - maximumCharacters,
        match - Math.floor(maximumCharacters * 0.35)
    ))
    const leading = start > 0 ? '…' : ''
    const trailing = start + maximumCharacters < content.length ? '…' : ''
    const bodyLength = maximumCharacters - leading.length - trailing.length
    return `${leading}${content.slice(start, start + bodyLength)}${trailing}`
}

export function isQuestionOnlyMessage(text: string): boolean {
    const sentences = text
        .split(/(?<=[.!?。…~]["”'’)\]]*)\s+|\n+/u)
        .map((sentence) => sentence.trim())
        .filter((sentence) => sentence.replace(/[^\p{L}\p{N}]/gu, '').length >= 2)
    if (sentences.length === 0) return false
    const questionCount = sentences.filter((sentence) => /[?？]["”'’)\]]*$/u.test(sentence)).length
    return questionCount > 0 && questionCount >= sentences.length * 0.6
}

export function extractDistinctiveTerms(input: {
    candidateTexts: readonly string[]
    excludeText: string
    messages: readonly HistoricalSourceMessage[]
    ignoreOocTurns?: boolean
    excludeRecentMessages?: number
    limit?: number
}): string[] {
    const limit = Math.max(0, Math.min(25, input.limit ?? 16))
    if (limit === 0 || input.candidateTexts.length === 0) return []
    const excluded = new Set(queryTerms(input.excludeText.slice(0, 4_096)))
    const candidateTerms = new Set<string>()
    for (const text of input.candidateTexts) {
        for (const term of queryTerms(text.slice(0, 2_000))) {
            if (!excluded.has(term)
                && term.length >= 2
                && !CONVERSATIONAL_PREDICATE_PATTERN.test(term)) {
                candidateTerms.add(term)
            }
        }
    }
    if (candidateTerms.size === 0) return []
    const historical = eligibleHistoricalSources(
        input.messages,
        input.ignoreOocTurns !== false,
        input.excludeRecentMessages,
    ).map(({ message }) => normalized(message.data as string))
    if (historical.length === 0) return []
    const maxDocumentFrequency = Math.max(3, Math.floor(historical.length * 0.12))
    const linked: Array<{ term: string; df: number }> = []
    const single: Array<{ term: string; df: number }> = []
    for (const term of candidateTerms) {
        let df = 0
        for (const content of historical) {
            if (content.includes(term)) {
                df += 1
                if (df > maxDocumentFrequency) break
            }
        }
        if (df >= 2 && df <= maxDocumentFrequency) {
            linked.push({ term, df })
        }
        else if (df === 1) {
            single.push({ term, df })
        }
    }
    const ranked = linked.length > 0 ? linked : single
    return ranked
        .sort((left, right) => left.df - right.df || right.term.length - left.term.length || left.term.localeCompare(right.term))
        .slice(0, limit)
        .map((entry) => entry.term)
}

export function attachPrecedingTurnContext(input: {
    matches: readonly HistoricalSourceMatch[]
    messages: readonly HistoricalSourceMessage[]
    ignoreOocTurns?: boolean
}): HistoricalSourceMatch[] {
    if (input.matches.length === 0 || input.messages.length === 0) return [...input.matches]
    const excluded = oocTurnIndices(input.messages, input.ignoreOocTurns !== false)
    const selectedIds = new Set(input.matches.map((match) => match.messageId))
    return input.matches.map((match) => {
        if (match.content.length >= SHORT_EXCERPT_CONTEXT_THRESHOLD
            || match.occurredAt <= 0
            || match.content.startsWith('[Preceding ')) {
            return match
        }
        for (let index = match.occurredAt - 1; index >= 0; index -= 1) {
            if (excluded.has(index)) continue
            const candidate = input.messages[index]
            if (!candidate
                || (candidate.role !== 'user' && candidate.role !== 'char')
                || typeof candidate.data !== 'string'
                || candidate.isComment
                || candidate.disabled) {
                continue
            }
            if (typeof candidate.chatId === 'string' && selectedIds.has(candidate.chatId)) {
                return match
            }
            const trimmed = candidate.data.trim()
            if (!trimmed) continue
            const snippet = trimmed.length <= MAX_PRECEDING_CONTEXT_CHARACTERS
                ? trimmed
                : `…${trimmed.slice(-(MAX_PRECEDING_CONTEXT_CHARACTERS - 1))}`
            const prevRole = candidate.role === 'user' ? 'user' : 'assistant'
            return {
                ...match,
                content: `[Preceding ${prevRole} turn]: ${snippet}\n${match.content}`,
            }
        }
        return match
    })
}

export function findHistoricalSourceMatches(input: {
    ignoreOocTurns?: boolean
    currentInput: string
    recentContext?: string
    messages: readonly HistoricalSourceMessage[]
    excludeRecentMessages?: number
    maximumMatches?: number
    excludeMessageIds?: ReadonlySet<string>
}): HistoricalSourceMatch[] {
    const maximumMatches = Number.isSafeInteger(input.maximumMatches)
        ? Math.max(0, Math.min(MAX_SOURCE_MATCHES, input.maximumMatches as number))
        : DEFAULT_SOURCE_MATCHES
    if (maximumMatches === 0) return []
    const primaryTerms = queryTerms(input.currentInput.slice(0, 4_096))
    const primarySet = new Set(primaryTerms)
    const contextTerms = input.recentContext
        ? queryTerms(input.recentContext.slice(-1_200))
            .filter((term) => !primarySet.has(term) && !CONVERSATIONAL_PREDICATE_PATTERN.test(term))
            .slice(0, 10)
        : []
    const terms = [...primaryTerms, ...contextTerms]
    if (terms.length === 0) return []
    const allBeforeBoundary = input.messages.findLastIndex((message) =>
        message.disabled === 'allBefore')
    const excluded = oocTurnIndices(input.messages, input.ignoreOocTurns !== false)
    const active = input.messages.flatMap((message, occurredAt) => {
        if (excluded.has(occurredAt) || occurredAt <= allBeforeBoundary
            || (message.role !== 'user' && message.role !== 'char')
            || typeof message.data !== 'string'
            || typeof message.chatId !== 'string'
            || message.chatId.trim().length === 0
            || input.excludeMessageIds?.has(message.chatId)
            || message.isComment
            || message.disabled) return []
        return [{
            messageId: message.chatId,
            role: message.role === 'user' ? 'user' as const : 'assistant' as const,
            content: message.data,
            normalizedContent: normalized(message.data),
            occurredAt,
        }]
    })
    const requestedRecent = Number.isSafeInteger(input.excludeRecentMessages)
        ? input.excludeRecentMessages as number
        : 12
    const historical = beforeRecentAssistantTurns(
        active,
        requestedRecent,
        (message) => message.role
    )
    if (historical.length === 0) return []

    const termWeights = new Map(terms.map((term) => {
        const documentFrequency = historical.reduce((count, message) =>
            count + Number(message.normalizedContent.includes(term)), 0)
        const idf = Math.log(1 + (
            historical.length - documentFrequency + 0.5
        ) / (documentFrequency + 0.5))
        return [term, primarySet.has(term) ? idf : idf * RECENT_CONTEXT_TERM_WEIGHT_MULTIPLIER] as const
    }))

    return historical.flatMap((message) => {
        const matchedTerms = terms.filter((term) =>
            message.normalizedContent.includes(term))
        if (matchedTerms.length === 0) return []
        const orderedTerms = matchedTerms.sort((left, right) =>
            (termWeights.get(right) ?? 0) - (termWeights.get(left) ?? 0)
            || right.length - left.length)
        const baseScore = orderedTerms.reduce((total, term) =>
            total + (termWeights.get(term) ?? 0), 0)
        const score = isQuestionOnlyMessage(message.content)
            ? baseScore * QUESTION_ONLY_SCORE_MULTIPLIER
            : baseScore
        return [{
            messageId: message.messageId,
            role: message.role,
            content: centeredExcerpt(
                message.content,
                orderedTerms[0] ?? '',
                MAX_SOURCE_EXCERPT_CHARACTERS
            ),
            score,
            occurredAt: message.occurredAt,
        }]
    }).sort((left, right) =>
        right.score - left.score
        || right.occurredAt - left.occurredAt
        || left.messageId.localeCompare(right.messageId))
        .slice(0, maximumMatches)
}
