import type {
    ContextSource,
} from '../../../packages/risubard-core/src/contextCompiler'
import { invokeBrowserFetch } from './browserFetch'
import {
    normalizeRisuBardInquiryTokenBudget,
    RISUBARD_INQUIRY_TIMEOUT_MS_DEFAULT,
} from './risuBardSettings'
import type { HistoricalSourceMatch } from './historicalSourceRecall'
import { oocTurnIndices } from './oocTurns'
import { WikiInquiryError } from './wikiInquiryDiagnostics'

export const NARRATIVE_CONTEXT_OPT_IN_KEY =
    'risubard.experimentalNarrativeContext'

export function ensureNarrativeSessionChatId(
    chat: { id?: string },
    createId: () => string
): string {
    if (typeof chat.id === 'string' && chat.id.trim().length > 0) {
        return chat.id
    }
    const id = createId().trim()
    if (id.length === 0) {
        throw new Error('Narrative session chat ID must not be empty')
    }
    chat.id = id
    return id
}

export function findNarrativeSessionChat<T extends { id?: string }>(
    chats: T[],
    capturedId: string
): T | undefined {
    return chats.find((chat) => chat.id === capturedId)
}

export interface NarrativeInquiryDocumentCandidate {
    id: string
    type: string
    title: string
    snippet: string
}

export interface NarrativeInquiryResponse {
    mode: 'v2-current' | 'bounded-v1-fallback'
    graphRevision: number
    indexRevision: number
    cacheStatus: 'current' | 'missing-or-stale'
    sources: ContextSource[]
    evidenceRequests: Array<{ messageId: string, eventTitle: string, documentId?: string }>
    entityCandidates: Array<{ id: string, title: string }>
    documentCandidates?: NarrativeInquiryDocumentCandidate[]
    openThreads?: string[]
    metrics: {
        candidateCount: number
        inspectedNodeCount: number
        inspectedEdgeCount: number
        selectedNodeCount: number
        selectedTokens: number
        selectedEventTokens: number
        semanticCandidateCount?: number
        hopCount: number
        auxiliaryModelCalls: number
    }
}

const NARRATIVE_EVIDENCE_RULES = [
    'Narrative continuity:',
    '- Treat retrieved sources as evidence of what happened. Preserve established facts, chronology, viewpoint knowledge, and unresolved uncertainty; never replace them with an unsupported continuation.',
    '- Respect [Perspective boundary] labels and each character\'s Knowledge and Secrets section: characters who were absent from an event or lack a secret must not act on or reveal it unless another source establishes they learned it later.',
    '- Preserve established speech register (formal/informal speech) and forms of address or nicknames recorded in character canon or the change ledger; do not revert them without an in-scene reason.',
    '- When sources disagree, trust them in this order: the recent transcript, original historical chat evidence, event documents, canon documents, the story arc plot. An event labeled with a larger story order number happened later.',
    '- Prefer direct historical chat evidence and event documents for exact past details, and current canonical state for present facts.',
    '- Character canon records durable state and may compress several scenes into one sentence; it does not establish when they happened. A trailing (#N) on a canon line names the event that recorded it, with that event\'s story day when known. For what happened most recently, use the recent transcript first, then the story flow and turn labels, before any canon summary.',
    '- Story time counts days from day 0, the first recorded event; a flashback is set before the present day and does not move it. Elapsed labels like "N days ago" are measured against the current story time header. Use these labels, not relative words inside a summary, to tell how long ago something happened.',
    '- Where the story has changed what the character description or lorebook says, follow this memory; use the lorebook for what the story has not changed. Leave details the sources do not settle uncertain.',
].join('\n')

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(
    value: Record<string, unknown>,
    keys: readonly string[]
): boolean {
    const actual = Object.keys(value)
    return actual.length === keys.length
        && actual.every((key) => keys.includes(key))
}

function hasRequiredAndOnlyKeys(
    value: Record<string, unknown>,
    required: readonly string[],
    optional: readonly string[],
): boolean {
    const actual = Object.keys(value)
    return required.every((key) => actual.includes(key))
        && actual.every((key) => required.includes(key)
            || optional.includes(key))
}

function boundedMetric(value: unknown, maximum = Number.MAX_SAFE_INTEGER) {
    if (!Number.isSafeInteger(value)
        || (value as number) < 0
        || (value as number) > maximum) {
        throw new Error(
            'RisuBard Memory Wiki 조회 응답에 잘못된 수치가 포함되어 있습니다.'
        )
    }
    return value as number
}

export async function loadNarrativeInquiry(input: {
    contextSelection?: 'required' | 'auto'
    retrievalLimits?: { candidates: number; directSeeds: number }
    characterId: string
    chatId: string
    currentInput: string
    fallbackInput?: string
    tokenBudget?: {
        target: number
        events?: number
        perSource?: number
        maximum: number
    }
    semanticMatches?: readonly {
        documentId: string
        score: number
        contentHash?: string
        start?: number
        end?: number
    }[]
    entityHints?: readonly {
        kind: 'character'
        names: readonly string[]
    }[]
    sourceMatches?: readonly HistoricalSourceMatch[]
    sourceLimit?: number
    /** Supplied sources a reranking model kept, best first; the server reads them before pages. */
    rankedSourceIds?: readonly string[]
    /** Optional wiki document IDs judged relevant by a Decisions model, best first. */
    rankedDocumentIds?: readonly string[]
    /** Optional open story thread line selected by a Decisions model. */
    preferredOpenThread?: string
    /** Optional character document IDs bounding narrative perspective visibility. */
    perspectiveCharacterIds?: readonly string[]
    /** 'tag' (default) labels out-of-perspective events; 'strict' filters them out. */
    perspectiveMode?: 'tag' | 'strict'
    timeline?: { messages: readonly { chatId: string; role: 'user' | 'char' }[] }
    resolveSourceMatches?: (
        messageIds: readonly string[],
        evidenceRequests: readonly { messageId: string; eventTitle: string; documentId?: string }[],
    ) => readonly HistoricalSourceMatch[] | Promise<readonly HistoricalSourceMatch[]>
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
    timeoutMs?: number
    signal?: AbortSignal
}): Promise<NarrativeInquiryResponse> {
    const timeoutMs = input.timeoutMs ?? RISUBARD_INQUIRY_TIMEOUT_MS_DEFAULT
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1
        || timeoutMs > 600_000) {
        throw new Error('Invalid RisuBard narrative inquiry timeout')
    }
    const controller = new AbortController()
    const onAbort = () => controller.abort(input.signal?.reason)
    if (input.signal?.aborted) onAbort()
    else input.signal?.addEventListener('abort', onAbort, { once: true })
    const fetchImpl = input.fetchImpl
    let timeout: ReturnType<typeof setTimeout> | undefined
    let value: unknown
    try {
        value = await Promise.race([
            (async () => {
                const auth = await input.createAuth()
                const response = await invokeBrowserFetch(
                    fetchImpl,
                    '/api/risubard/memory/inquiry',
                    {
                        method: 'POST',
                        credentials: 'same-origin',
                        signal: controller.signal,
                        headers: {
                            'content-type': 'application/json',
                            'risu-auth': auth,
                        },
                        body: JSON.stringify({
                            characterId: input.characterId,
                            chatId: input.chatId,
                            currentInput: input.currentInput.slice(0, 4_096),
                            ...(input.contextSelection ? { contextSelection: input.contextSelection } : {}),
                            ...(input.retrievalLimits ? { retrievalLimits: input.retrievalLimits } : {}),
                            ...(input.fallbackInput === undefined
                                ? {}
                                : { fallbackInput:
                                    input.fallbackInput.slice(-4_096) }),
                            ...(input.tokenBudget === undefined
                                ? {}
                                : { tokenBudget:
                                    normalizeRisuBardInquiryTokenBudget(
                                        input.tokenBudget.target,
                                        input.tokenBudget.maximum,
                                        input.tokenBudget.events,
                                        input.tokenBudget.perSource,
                                    ) }),
                            ...(input.semanticMatches === undefined
                                ? {}
                                : { semanticMatches:
                                    input.semanticMatches.slice(0, 32) }),
                            ...(input.entityHints === undefined
                                ? {}
                                : { entityHints: input.entityHints
                                    .slice(0, 12)
                                    .map((hint) => ({
                                        kind: hint.kind,
                                        names: hint.names.slice(0, 16)
                                            .map((name) => name.slice(0, 128)),
                                    })) }),
                            ...(input.sourceMatches === undefined
                                ? {}
                                : { sourceMatches:
                                    input.sourceMatches.slice(0, 32) }),
                            ...(input.sourceLimit === undefined
                                ? {}
                                : { sourceLimit: Math.max(0, Math.min(
                                    32,
                                    Math.trunc(input.sourceLimit)
                                )) }),
                            ...(input.rankedSourceIds?.length
                                ? { rankedSourceIds: input.rankedSourceIds.slice(0, 8) }
                                : {}),
                            ...(input.rankedDocumentIds?.length
                                ? { rankedDocumentIds: input.rankedDocumentIds.slice(0, 16) }
                                : {}),
                            ...(input.preferredOpenThread?.trim()
                                ? { preferredOpenThread: input.preferredOpenThread.trim().slice(0, 240) }
                                : {}),
                            ...(input.perspectiveCharacterIds?.length
                                ? { perspectiveCharacterIds: input.perspectiveCharacterIds.slice(0, 16) }
                                : {}),
                            ...(input.perspectiveMode
                                ? { perspectiveMode: input.perspectiveMode }
                                : {}),
                            ...(input.timeline === undefined || input.timeline.messages.length === 0
                                ? {}
                                : { timeline: { messages: input.timeline.messages.slice(-96)
                                    .map(({ chatId, role }) => ({ chatId, role })) } }),
                        }),
                    }
                )
                if (!response.ok) {
                    const failure = await response.json().catch(() => null)
                    throw new WikiInquiryError(failure?.code, response.status)
                }
                return response.json()
            })(),
            new Promise<never>((_, reject) => {
                timeout = setTimeout(() => {
                    controller.abort()
                    reject(new DOMException(
                        `RisuBard narrative inquiry timed out after ${timeoutMs} ms`,
                        'AbortError'
                    ))
                }, timeoutMs)
            }),
        ])
    }
    finally {
        if (timeout !== undefined) clearTimeout(timeout)
        input.signal?.removeEventListener('abort', onAbort)
    }
    if (!isRecord(value)
        || !hasRequiredAndOnlyKeys(value, [
            'mode',
            'graphRevision',
            'indexRevision',
            'cacheStatus',
            'sources',
            'metrics',
        ], [
            'evidenceRequests',
            'entityCandidates',
            'documentCandidates',
            'openThreads',
        ])
        || !['v2-current', 'bounded-v1-fallback'].includes(
            String(value.mode)
        )
        || !['current', 'missing-or-stale'].includes(
            String(value.cacheStatus)
        )
        || !Array.isArray(value.sources)
        || value.sources.length > 64
        || !isRecord(value.metrics)
        || !(hasExactKeys(value.metrics, [
                'candidateCount',
                'inspectedNodeCount',
                'inspectedEdgeCount',
                'selectedNodeCount',
                'selectedTokens',
                'hopCount',
                'auxiliaryModelCalls',
            ]) || hasExactKeys(value.metrics, [
                'candidateCount',
                'inspectedNodeCount',
                'inspectedEdgeCount',
                'selectedNodeCount',
                'selectedTokens',
                'semanticCandidateCount',
                'hopCount',
                'auxiliaryModelCalls',
            ]) || hasExactKeys(value.metrics, [
                'candidateCount',
                'inspectedNodeCount',
                'inspectedEdgeCount',
                'selectedNodeCount',
                'selectedTokens',
                'selectedEventTokens',
                'hopCount',
                'auxiliaryModelCalls',
            ]) || hasExactKeys(value.metrics, [
                'candidateCount',
                'inspectedNodeCount',
                'inspectedEdgeCount',
                'selectedNodeCount',
                'selectedTokens',
                'selectedEventTokens',
                'semanticCandidateCount',
                'hopCount',
                'auxiliaryModelCalls',
            ]))
        || (value.mode === 'v2-current'
            && value.cacheStatus !== 'current')
        || (value.mode === 'bounded-v1-fallback'
            && value.cacheStatus !== 'missing-or-stale')) {
        throw new Error(
            'RisuBard Memory Wiki 조회 응답이 현재 앱과 호환되지 않습니다. 앱과 서버를 다시 시작해 주세요.'
        )
    }
    const sources = value.sources.map((source): ContextSource => {
        if (!isRecord(source)
            || !(hasExactKeys(source, [
                'id',
                'kind',
                'role',
                'content',
                'tokens',
                'priority',
            ]) || hasExactKeys(source, [
                'id',
                'kind',
                'role',
                'content',
                'tokens',
                'priority',
                'occurredAt',
            ]) || hasExactKeys(source, [
                'id',
                'kind',
                'role',
                'content',
                'tokens',
                'priority',
                'displayName',
            ]) || hasExactKeys(source, [
                'id',
                'kind',
                'role',
                'content',
                'tokens',
                'priority',
                'occurredAt',
                'displayName',
            ]))
            || typeof source.id !== 'string'
            || source.kind !== 'memory'
            || source.role !== 'system'
            || typeof source.content !== 'string'
            || (source.displayName !== undefined
                && (typeof source.displayName !== 'string'
                    || source.displayName.trim().length === 0
                    || source.displayName.length > 1_024))) {
            throw new Error('Invalid RisuBard narrative inquiry source')
        }
        return {
            id: source.id,
            kind: 'memory',
            role: 'system',
            content: source.content,
            tokens: boundedMetric(source.tokens),
            priority: boundedMetric(source.priority),
            ...(source.occurredAt === undefined
                ? {}
                : { occurredAt: boundedMetric(source.occurredAt) }),
            ...(source.displayName === undefined
                ? {}
                : { displayName: String(source.displayName).slice(0, 1_024) }),
        }
    })
    const evidenceRequests = value.evidenceRequests === undefined
        ? []
        : Array.isArray(value.evidenceRequests)
            ? value.evidenceRequests.slice(0, 32).map((request) => {
                if (!isRecord(request)
                    || !hasRequiredAndOnlyKeys(request, ['messageId', 'eventTitle'], ['documentId'])
                    || typeof request.messageId !== 'string'
                    || request.messageId.trim().length === 0
                    || request.messageId.length > 1_024
                    || typeof request.eventTitle !== 'string'
                    || request.eventTitle.trim().length === 0
                    || request.eventTitle.length > 512
                    || (request.documentId !== undefined && (typeof request.documentId !== 'string'
                        || !request.documentId.trim() || request.documentId.length > 1024))) {
                    throw new Error('Invalid RisuBard evidence request')
                }
                return {
                    messageId: request.messageId,
                    eventTitle: request.eventTitle,
                    ...(request.documentId === undefined ? {} : { documentId: request.documentId as string }),
                }
            })
            : (() => {
                throw new Error('Invalid RisuBard evidence requests')
            })()
    const entityCandidates = value.entityCandidates === undefined
        ? []
        : Array.isArray(value.entityCandidates)
            ? value.entityCandidates.slice(0, 16).map((candidate) => {
                if (!isRecord(candidate)
                    || !hasExactKeys(candidate, ['id', 'title'])
                    || typeof candidate.id !== 'string'
                    || typeof candidate.title !== 'string'
                    || candidate.id.trim().length === 0
                    || candidate.title.trim().length === 0) {
                    throw new Error(
                        'Invalid RisuBard narrative entity candidate'
                    )
                }
                return { id: candidate.id, title: candidate.title }
            })
            : (() => {
                throw new Error(
                    'Invalid RisuBard narrative entity candidates'
                )
            })()
    const documentCandidates = value.documentCandidates === undefined
        ? undefined
        : Array.isArray(value.documentCandidates)
            ? value.documentCandidates.slice(0, 16).map((candidate) => {
                if (!isRecord(candidate)
                    || !hasExactKeys(candidate, ['id', 'type', 'title', 'snippet'])
                    || typeof candidate.id !== 'string'
                    || typeof candidate.type !== 'string'
                    || typeof candidate.title !== 'string'
                    || typeof candidate.snippet !== 'string'
                    || candidate.id.trim().length === 0) {
                    throw new Error('Invalid RisuBard narrative document candidate')
                }
                return {
                    id: candidate.id,
                    type: candidate.type,
                    title: candidate.title,
                    snippet: candidate.snippet,
                }
            })
            : (() => {
                throw new Error('Invalid RisuBard narrative document candidates')
            })()
    const openThreads = value.openThreads === undefined
        ? undefined
        : Array.isArray(value.openThreads)
            && value.openThreads.every((entry) => typeof entry === 'string')
            ? (value.openThreads as string[]).slice(0, 8)
            : (() => {
                throw new Error('Invalid RisuBard narrative open threads')
            })()
    const suppliedSourceIds = new Set(
        (input.sourceMatches ?? []).map((match) => match.messageId)
    )
    const missingSourceIds = evidenceRequests
        // A source the query already found keeps its excerpt; re-centring it on a summary passage lost the answer.
        .filter((request) => !suppliedSourceIds.has(request.messageId))
        .map((request) => request.messageId)
    if (input.resolveSourceMatches && missingSourceIds.length > 0) {
        const resolved = await input.resolveSourceMatches(missingSourceIds, evidenceRequests)
        const merged = [...(input.sourceMatches ?? []).filter(match => match.retrieval === 'semantic'), ...resolved, ...(input.sourceMatches ?? [])]
            .filter((match, index, matches) => matches.findIndex((candidate) =>
                candidate.messageId === match.messageId) === index)
            .slice(0, Math.max(0, Math.min(
                32,
                Number.isSafeInteger(input.sourceLimit)
                    ? input.sourceLimit as number
                    : 8
            )))
        if (merged.some((match) => !suppliedSourceIds.has(match.messageId)
            || (input.sourceMatches ?? []).find(item => item.messageId === match.messageId)?.content !== match.content)) {
            return loadNarrativeInquiry({
                ...input,
                sourceMatches: merged,
                resolveSourceMatches: undefined,
            })
        }
    }
    return {
        mode: value.mode as NarrativeInquiryResponse['mode'],
        graphRevision: boundedMetric(value.graphRevision),
        indexRevision: boundedMetric(value.indexRevision),
        cacheStatus: value.cacheStatus as NarrativeInquiryResponse['cacheStatus'],
        sources,
        evidenceRequests,
        entityCandidates,
        ...(documentCandidates ? { documentCandidates } : {}),
        ...(openThreads ? { openThreads } : {}),
        metrics: {
            candidateCount: boundedMetric(value.metrics.candidateCount, input.retrievalLimits?.candidates ?? 128),
            inspectedNodeCount: boundedMetric(
                value.metrics.inspectedNodeCount,
                100_000
            ),
            inspectedEdgeCount: boundedMetric(
                value.metrics.inspectedEdgeCount,
                2_048
            ),
            selectedNodeCount: boundedMetric(
                value.metrics.selectedNodeCount,
                60
            ),
            selectedTokens: boundedMetric(
                value.metrics.selectedTokens
            ),
            selectedEventTokens: boundedMetric(
                value.metrics.selectedEventTokens ?? 0
            ),
            ...(value.metrics.semanticCandidateCount === undefined
                ? {}
                : { semanticCandidateCount: boundedMetric(
                    value.metrics.semanticCandidateCount,
                    32
                ) }),
            hopCount: boundedMetric(value.metrics.hopCount, 2),
            auxiliaryModelCalls: boundedMetric(
                value.metrics.auxiliaryModelCalls,
                1,
            ),
        },
    }
}

export function createNarrativeSourcesPrompt(
    sources: readonly ContextSource[],
    baseline = '',
    characterBudget = Number.POSITIVE_INFINITY,
    responseGuide = ''
): string | null {
    const selectedSources = sources
    const sections = [
        selectedSources.length > 0 ? NARRATIVE_EVIDENCE_RULES : '',
        selectedSources.length > 0 && responseGuide.trim().length > 0
            ? `Wiki preset response guidance:\n${responseGuide.trim()}`
            : '',
        baseline.trim().length > 0
            ? `Current narrative baseline:\n${baseline.trim()}`
            : '',
        selectedSources.length > 0
            ? `Relevant narrative memory:\n${selectedSources
                .map((source) =>
                    `- [source ${JSON.stringify(source.id)}] ${source.content}`
                )
                .join('\n')}`
            : '',
    ].filter(Boolean)
    if (sections.length === 0) return null
    return sections.join('\n\n').slice(
        0,
        Math.max(0, characterBudget)
    )
}

export type WikiPromptPlacement =
    | 'static-prefix'
    | 'before-latest-user'
    | 'after-last-cache-point'

export interface CacheSafeWikiPlacementResult<Message> {
    messages: Message[]
    index: number
    placement: Exclude<WikiPromptPlacement, 'static-prefix'>
    cachePrefixRisk: boolean
}

function hasExplicitCacheMarker(message: {
    cachePoint?: unknown
    cache_control?: unknown
    isCache?: unknown
}): boolean {
    return Boolean(message.cachePoint || message.cache_control || message.isCache)
}

// Cache-friendly placement: the latest user turn is the first message that
// changes every turn anyway, so per-turn memory placed just before it keeps
// the preset, description, lorebook and earlier chat as a stable prefix.
// Explicit cache breakpoints are never crossed by dynamic per-turn memory.
export function resolveCacheSafeWikiPlacement<Message extends {
    role: string
    cachePoint?: unknown
    cache_control?: unknown
    isCache?: unknown
}>(
    messages: readonly Message[],
    inserted: readonly Message[],
): CacheSafeWikiPlacementResult<Message> {
    if (inserted.length === 0) {
        return {
            messages: [...messages],
            index: messages.length,
            placement: 'before-latest-user',
            cachePrefixRisk: false,
        }
    }
    let lastCacheIndex = -1
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (hasExplicitCacheMarker(messages[index])) {
            lastCacheIndex = index
            break
        }
    }
    let at = messages.findLastIndex((message) => message.role === 'user')
    // Chat sent as system has no user turn: append, but keep a trailing
    // assistant prefill last.
    if (at < 0) {
        at = messages.length
        while (at > 0 && messages[at - 1].role === 'assistant') at--
    }
    let placement: Exclude<WikiPromptPlacement, 'static-prefix'> = 'before-latest-user'
    if (lastCacheIndex >= 0 && at <= lastCacheIndex) {
        at = lastCacheIndex + 1
        placement = 'after-last-cache-point'
    }
    // System-role insertions before the first user/assistant turn coalesce into
    // the provider's leading system prompt on Claude/Gemini.
    const hasConversationBefore = messages
        .slice(0, at)
        .some((message) => message.role === 'user' || message.role === 'assistant')
    const cachePrefixRisk = !hasConversationBefore && messages.length > 0
    return {
        messages: [...messages.slice(0, at), ...inserted, ...messages.slice(at)],
        index: at,
        placement,
        cachePrefixRisk,
    }
}

export function insertBeforeLatestUserMessage<Message extends {
    role: string
    cachePoint?: unknown
    cache_control?: unknown
    isCache?: unknown
}>(
    messages: readonly Message[],
    inserted: readonly Message[],
): Message[] {
    return resolveCacheSafeWikiPlacement(messages, inserted).messages
}

export function mergeNarrativeContextWithStaticPrompt<
    DescriptionPrompt,
    LorePrompt,
>(input: {
    currentContext: DescriptionPrompt
    baseline: string | null
    baseDescription: DescriptionPrompt | null
    descriptionPrompts: readonly DescriptionPrompt[]
    afterDescriptionPrompts: readonly DescriptionPrompt[]
    activeLorePrompts: readonly LorePrompt[]
}): {
    baseDescription: DescriptionPrompt | null
    descriptionPrompts: DescriptionPrompt[]
    afterDescriptionPrompts: DescriptionPrompt[]
    activeLorePrompts: LorePrompt[]
} {
    if (input.baseline?.trim()) {
        return {
            baseDescription: input.currentContext,
            descriptionPrompts: [input.currentContext],
            afterDescriptionPrompts: [],
            activeLorePrompts: [],
        }
    }
    return {
        baseDescription: input.baseDescription,
        descriptionPrompts: [
            ...input.descriptionPrompts,
            input.currentContext,
        ],
        afterDescriptionPrompts: [
            ...input.afterDescriptionPrompts,
            input.currentContext,
        ],
        activeLorePrompts: [...input.activeLorePrompts],
    }
}

export function selectPromptedNarrativeSources(
    sources: readonly ContextSource[],
    prompt: string
): ContextSource[] {
    return sources.slice(0, 16).filter((source) =>
        prompt.includes(`[source ${JSON.stringify(source.id)}]`)
    )
}

export function isNarrativeContextOptedIn(storage: Pick<
    Storage,
    'getItem'
> = localStorage): boolean {
    return storage.getItem(NARRATIVE_CONTEXT_OPT_IN_KEY) !== 'false'
}

export function selectNarrativeWorkingMessages<T>(
    messages: readonly T[],
    limit = 12,
    includeHistoricalUserMessages = true,
    ignoreOocTurns = false,
    includeTrailingOocTurns = false,
    // Drop old responses in blocks of this size instead of one per turn, so
    // the start of the history stays fixed for several turns and prompt
    // caches keep hitting. 1 keeps the plain sliding window.
    stepSize = 1,
): T[] {
    if (!Number.isSafeInteger(limit) || limit < 1) {
        throw new Error('Narrative working-message limit must be positive')
    }
    if (!Number.isSafeInteger(stepSize) || stepSize < 1) stepSize = 1
    const roleOf = (message: T): unknown =>
        typeof message === 'object'
        && message !== null
        && 'role' in message
            ? (message as { role?: unknown }).role
            : undefined
    const isAssistant = (message: T) => {
        const role = roleOf(message)
        return role === 'char' || role === 'assistant'
    }
    let latestPendingUserIndex = -1
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (roleOf(messages[index]) === 'user') {
            latestPendingUserIndex = index
            break
        }
    }
    let lastAssistantIndex = -1
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (isAssistant(messages[index])) {
            lastAssistantIndex = index
            break
        }
    }
    if (latestPendingUserIndex <= lastAssistantIndex) latestPendingUserIndex = -1
    const excludedOocIndices = oocTurnIndices(messages.map((message) => {
        const record = typeof message === 'object' && message !== null
            ? message as { data?: unknown, disabled?: unknown, isComment?: unknown }
            : {}
        return {
            role: roleOf(message) === 'assistant' ? 'char' : roleOf(message),
            data: record.data,
            disabled: record.disabled,
            isComment: record.isComment,
        }
    }), ignoreOocTurns)
    // The OOC turns after the last story reply stay outside the recent-turn limit.
    const trailingOocIndices = new Set<number>()
    if (includeTrailingOocTurns && excludedOocIndices.size > 0) {
        let lastStoryAssistantIndex = -1
        for (let index = messages.length - 1; index >= 0; index -= 1) {
            const record = messages[index] as { disabled?: unknown, isComment?: unknown }
            if (isAssistant(messages[index]) && !record?.disabled && !record?.isComment
                && !excludedOocIndices.has(index)) {
                lastStoryAssistantIndex = index
                break
            }
        }
        for (const index of excludedOocIndices) {
            if (index > lastStoryAssistantIndex && index !== latestPendingUserIndex) trailingOocIndices.add(index)
        }
    }
    const eligible = messages.flatMap((_, index) =>
        (!excludedOocIndices.has(index) || index === latestPendingUserIndex) && !trailingOocIndices.has(index)
            ? [index] : []
    )
    const assistantIndices = eligible.flatMap((messageIndex, index) =>
        isAssistant(messages[messageIndex]) ? [index] : []
    )
    let selected: number[]
    if (assistantIndices.length === 0) selected = eligible.slice(-limit)
    else {
        const dropped = Math.floor(
            Math.max(0, assistantIndices.length - limit) / stepSize
        ) * stepSize
        const firstAssistantIndex = assistantIndices[dropped]
        let startIndex = firstAssistantIndex
        for (let index = firstAssistantIndex - 1; index >= 0; index -= 1) {
            if (isAssistant(messages[eligible[index]])) break
            startIndex = index
        }
        selected = eligible.slice(startIndex)
        if (!includeHistoricalUserMessages) {
            let selectedLatestUserIndex = -1
            for (let index = selected.length - 1; index >= 0; index -= 1) {
                if (roleOf(messages[selected[index]]) === 'user') {
                    selectedLatestUserIndex = index
                    break
                }
            }
            selected = selected.filter((messageIndex, index) =>
                roleOf(messages[messageIndex]) !== 'user' || index === selectedLatestUserIndex
            )
        }
    }
    return [...selected, ...trailingOocIndices]
        .sort((left, right) => left - right)
        .map((index) => messages[index])
}

export function countNarrativeTurns<T>(messages: readonly T[]): number {
    return messages.filter((message) => {
        if (typeof message !== 'object' || message === null
            || !('role' in message)) return false
        const role = (message as { role?: unknown }).role
        return role === 'char' || role === 'assistant'
    }).length
}

export function normalizeNarrativeWorkingMessageLimit(
    value: unknown,
    fallback = 12
): number {
    return Number.isSafeInteger(value)
        && (value as number) >= 1
        ? value as number
        : fallback
}

export function shouldIncludeNarrativeFirstMessage(
    availableHistoryMessages: number,
    limit = 12,
    stepSize = 1
): boolean {
    // With a stepped window the greeting leaves together with the first
    // dropped block, so it does not cost a separate cache miss.
    return availableHistoryMessages < (stepSize > 1 ? limit + stepSize : limit)
}

// Cache-friendly mode keeps between `limit` and `limit + step - 1` responses.
export function cacheStableWorkingMessageStep(limit: number): number {
    return Math.max(1, Math.ceil(limit / 2))
}
