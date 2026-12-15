import { oocTurnIndices } from './oocTurns'

/** Set on an assistant turn queued for wiki analysis and cleared once it is confirmed or skipped. */
export interface WikiAnalysisPending {
    /** Why the last attempt did not confirm the turn; absent while it simply waits. */
    reason?: string
    failedAt?: string
}

export interface WikiBacklogMessage {
    role?: unknown
    data?: unknown
    chatId?: unknown
    isComment?: unknown
    disabled?: unknown
    risubardMemoryConfirmed?: unknown
    risubardWikiPending?: WikiAnalysisPending
    risubardWikiMissingDismissed?: unknown
}

export interface WikiMissingTurn {
    messageId: string
    index: number
    responseNumber: number
    preview: string
    betweenConfirmed: boolean
    confirmed: boolean
}

/**
 * Queued assistant turns not yet confirmed, oldest first, through the target
 * (which counts as queued). Turns never queued, such as history from before
 * the wiki was on, are left alone.
 */
export function wikiBacklogMessages<T extends WikiBacklogMessage>(
    messages: readonly T[],
    targetMessageId?: string,
    ignoreOocTurns?: boolean,
): T[] {
    const isActive = (message: T) => !message.isComment && !message.disabled
    const targetIndex = targetMessageId === undefined
        ? messages.length - 1
        : messages.findIndex((message) =>
            message.role === 'char' && message.chatId === targetMessageId && isActive(message))
    if (targetIndex < 0) return []
    const excluded = oocTurnIndices(messages, ignoreOocTurns !== false)
    return messages.slice(0, targetIndex + 1).filter((message, index) =>
        message.role === 'char' && isActive(message) && !excluded.has(index)
        && typeof message.chatId === 'string' && message.chatId.trim().length > 0
        && message.risubardMemoryConfirmed !== true
        && (message.risubardWikiPending !== undefined
            || (index === targetIndex && targetMessageId !== undefined)))
}

/**
 * Turns after the last confirmed one that were never queued, such as replies
 * written while automatic analysis was off. History before the first confirmed
 * turn is left alone, so a chat that never used the wiki reports no gap.
 */
export function summarizeWikiAnalysisGap(
    messages: readonly WikiBacklogMessage[],
    options: { beforeMessageId?: string; excludeMessageIds?: ReadonlySet<string>; ignoreOocTurns?: boolean } = {},
): { messageIds: string[]; startResponseNumber: number } {
    const isTurn = (message: WikiBacklogMessage) => message.role === 'char'
        && !message.isComment && !message.disabled
    // Automatic analysis confirms the previous reply, so the reply just written lies after the target and is not a gap.
    const targetIndex = options.beforeMessageId === undefined ? -1
        : messages.findIndex((message) => isTurn(message) && message.chatId === options.beforeMessageId)
    if (options.beforeMessageId !== undefined && targetIndex < 0) return { messageIds: [], startResponseNumber: 0 }
    const end = targetIndex < 0 ? messages.length : targetIndex
    const lastConfirmed = messages.slice(0, end).findLastIndex((message) =>
        isTurn(message) && message.risubardMemoryConfirmed === true)
    if (lastConfirmed < 0) return { messageIds: [], startResponseNumber: 0 }
    const excluded = oocTurnIndices(messages, options.ignoreOocTurns !== false)
    const messageIds: string[] = []
    let startIndex = -1
    for (let index = lastConfirmed + 1; index < end; index++) {
        const message = messages[index]
        if (!isTurn(message) || excluded.has(index)
            || typeof message.chatId !== 'string' || message.chatId.trim().length === 0
            || message.risubardMemoryConfirmed === true
            || message.risubardWikiPending !== undefined
            || options.excludeMessageIds?.has(message.chatId)) continue
        if (startIndex < 0) startIndex = index
        messageIds.push(message.chatId)
    }
    const startResponseNumber = startIndex < 0 ? 0 : messages.slice(0, startIndex + 1)
        .filter((message) => message.role === 'char' && !message.isComment).length
    return { messageIds, startResponseNumber }
}

/**
 * Unconfirmed, unqueued assistant turns stranded strictly between the first
 * and last confirmed turns (middle holes that summarizeWikiAnalysisGap misses).
 */
export function summarizeWikiMissingTurns(
    messages: readonly WikiBacklogMessage[],
    options: { ignoreOocTurns?: boolean; includeDismissed?: boolean } = {},
): WikiMissingTurn[] {
    const isTurn = (message: WikiBacklogMessage) => message.role === 'char'
        && !message.isComment && !message.disabled
    const firstConfirmed = messages.findIndex((message) =>
        isTurn(message) && message.risubardMemoryConfirmed === true)
    if (firstConfirmed < 0) return []
    const lastConfirmed = messages.findLastIndex((message) =>
        isTurn(message) && message.risubardMemoryConfirmed === true)
    if (lastConfirmed <= firstConfirmed + 1) return []
    const excluded = oocTurnIndices(messages, options.ignoreOocTurns !== false)
    const missing: WikiMissingTurn[] = []
    let responseNumber = 0
    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index]
        if (message.role === 'char' && !message.isComment) responseNumber += 1
        if (index <= firstConfirmed || index >= lastConfirmed) continue
        if (!isTurn(message) || excluded.has(index)
            || typeof message.chatId !== 'string' || message.chatId.trim().length === 0
            || message.risubardMemoryConfirmed === true
            || message.risubardWikiPending !== undefined
            || (!options.includeDismissed && message.risubardWikiMissingDismissed === true)) {
            continue
        }
        const preview = typeof message.data === 'string'
            ? message.data.replace(/\s+/gu, ' ').trim().slice(0, 90)
            : ''
        missing.push({
            messageId: message.chatId,
            index,
            responseNumber,
            preview,
            betweenConfirmed: true,
            confirmed: false,
        })
    }
    return missing
}

/**
 * Active non-OOC assistant turns that currently have no active wiki event
 * bound to their message ID, ordered oldest first for event-only backfill.
 */
export function listEventBackfillTurns(
    messages: readonly WikiBacklogMessage[],
    activeEventSourceIds: ReadonlySet<string>,
    options: { ignoreOocTurns?: boolean } = {},
): WikiMissingTurn[] {
    const isTurn = (message: WikiBacklogMessage) => message.role === 'char'
        && !message.isComment && !message.disabled
    const firstConfirmed = messages.findIndex((message) =>
        isTurn(message) && message.risubardMemoryConfirmed === true)
    const lastConfirmed = messages.findLastIndex((message) =>
        isTurn(message) && message.risubardMemoryConfirmed === true)
    const excluded = oocTurnIndices(messages, options.ignoreOocTurns !== false)
    const turns: WikiMissingTurn[] = []
    let responseNumber = 0
    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index]
        if (message.role === 'char' && !message.isComment) responseNumber += 1
        if (!isTurn(message) || excluded.has(index)
            || typeof message.chatId !== 'string' || message.chatId.trim().length === 0) {
            continue
        }
        if (activeEventSourceIds.has(message.chatId)) continue
        const preview = typeof message.data === 'string'
            ? message.data.replace(/\s+/gu, ' ').trim().slice(0, 90)
            : ''
        turns.push({
            messageId: message.chatId,
            index,
            responseNumber,
            preview,
            betweenConfirmed: firstConfirmed >= 0 && lastConfirmed > firstConfirmed
                && index > firstConfirmed && index < lastConfirmed,
            confirmed: message.risubardMemoryConfirmed === true,
        })
    }
    return turns
}

/** The waiting turns, and where and why the oldest one stopped, for the dock banner. */
export function summarizeWikiBacklog(messages: readonly WikiBacklogMessage[]): {
    count: number
    oldest?: { messageId: string; index: number; responseNumber: number; reason?: string }
} {
    const waiting = wikiBacklogMessages(messages)
    const oldest = waiting[0]
    if (!oldest) return { count: 0 }
    const index = messages.indexOf(oldest)
    const responseNumber = messages.slice(0, index + 1)
        .filter((message) => message.role === 'char' && !message.isComment).length
    return {
        count: waiting.length,
        oldest: {
            messageId: oldest.chatId as string,
            index,
            responseNumber,
            ...(oldest.risubardWikiPending?.reason ? { reason: oldest.risubardWikiPending.reason } : {}),
        },
    }
}

/**
 * Whether queued turns were cut off rather than refused: each one is either
 * still waiting or failed after `hiddenSince`, while the app was out of view
 * and losing the connection is expected. Turns that failed in view keep
 * waiting for the next reply, so a real error is not retried on every return.
 */
export function wikiBacklogInterrupted(
    queued: readonly WikiBacklogMessage[],
    hiddenSince?: string,
): boolean {
    return queued.length > 0 && queued.every((message) => {
        const pending = message.risubardWikiPending
        if (!pending?.reason) return true
        return hiddenSince !== undefined && (pending.failedAt ?? '') >= hiddenSince
    })
}

/** The turn whose catch-up prompt was shown but not answered yet. */
export interface WikiGapPrompt {
    characterId: string
    chatId: string
    targetMessageId: string
}

/** How long an unanswered catch-up prompt is kept to be asked again. */
export const WIKI_GAP_PROMPT_TTL_MS = 24 * 60 * 60 * 1000

/**
 * Reads a stored WikiGapPrompt, or undefined when it is missing, malformed, or
 * older than WIKI_GAP_PROMPT_TTL_MS (its `at` is when the prompt was shown).
 */
export function parseWikiGapPrompt(raw: string | null | undefined, now = Date.now()): WikiGapPrompt | undefined {
    if (!raw) return undefined
    try {
        const value = JSON.parse(raw) as Partial<Record<keyof WikiGapPrompt | 'at', unknown>> | null
        if (!value || typeof value.characterId !== 'string' || typeof value.chatId !== 'string'
            || typeof value.targetMessageId !== 'string' || typeof value.at !== 'number'
            || !(now - value.at < WIKI_GAP_PROMPT_TTL_MS)) return undefined
        return { characterId: value.characterId, chatId: value.chatId, targetMessageId: value.targetMessageId }
    } catch {
        return undefined
    }
}
