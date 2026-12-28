import { oocTurnIndices, isOocAssistantTurn } from './oocTurns'
import { wikiBacklogMessages, type WikiAnalysisPending } from './wikiBacklog'
import {
    createMemoryAnalysisRunner,
    type AnalysisInputReport,
    type MemoryAnalysisInput,
    type MemoryAnalysisMessage,
} from './analysis/memoryAnalysis'
export type {
    MemoryAnalysisInput,
    MemoryAnalysisMessage,
} from './analysis/memoryAnalysis'
import { invokeBrowserFetch } from './browserFetch'
import {
    parseSingleJsonObject,
} from '../../../packages/risubard-core/src/modelOutput'
import {
    modelOutputRepairInstruction,
    NativeStructuredOutputUnavailableError,
    readModelResponseText,
    runValidatedModelRequest,
    type ModelOutputError,
    type ModelResponse,
} from '../../../packages/risubard-core/src/modelResponse'
import {
    loadNarrativeInquiry,
    selectNarrativeWorkingMessages,
} from './narrativeContext'
import {
    loadNarrativeMemoryWiki,
    loadNarrativeMemoryWikiCatalog,
    loadWikiDocumentBodies,
    type NarrativeMemoryWikiDocument,
} from './memoryWiki'
import {
    beginWikiRebootBatch,
    recordWikiRebootBatchReceipt,
} from './wikiRebootTransport'
import { countCl100kTokens } from '../../../packages/risubard-core/src/tiktoken'
import { saveCanonicalWikiDocument } from './markdownWikiWriter'
import type { WikiWritingLanguage } from './wikiWritingLanguage'
import {
    RISUBARD_ANALYSIS_TOKEN_LIMIT_DEFAULT,
    RISUBARD_INQUIRY_TIMEOUT_MS_DEFAULT,
} from './risuBardSettings'
import {
    announceRisuBardMemoryUpdated,
} from './memoryEvents'
import {
    canonicalBatchSchema,
    memoryWriterDraftSchema,
    rebootBatchDraftSchema,
} from './analysis/memoryWriter'
import { createStructuredOutputFallbackMessage } from '../process/request/structuredOutputFallback'
import { requestWithProviderOutputLimit } from './providerOutputTokenLimit'
import { createCanonMaintenanceStore } from './canonMaintenanceStore'

interface StoredMessage {
    role?: unknown
    data?: unknown
    chatId?: unknown
    isComment?: unknown
    disabled?: unknown
    risubardMemoryConfirmed?: unknown
    risubardWikiPending?: WikiAnalysisPending
}

export interface MemoryAnalysisModelResponse extends ModelResponse {
    bindingFailure?: 'main-unset' | 'sub-unset'
}

export interface MemoryAnalysisModelCall {
    formated: Array<{
        role: 'system' | 'user' | 'assistant'
        content: string
        cachePoint?: boolean
    }>
    useStreaming: false
    noMultiGen: true
    tools: []
    maxTokens: number
    temperature: number
    bias: Record<string, never>
    extractJson: ''
    schema?: string
    realChatId?: string
    logSource?: 'memory'
    logPurpose?: 'bardwiki-analysis' | 'bardwiki-canonical-update' | 'bardwiki-canonical-maintenance'
}

interface MemoryAnalysisClientOptions {
    requestModel(
        request: MemoryAnalysisModelCall,
        model: 'memory' | 'model',
        signal?: AbortSignal
    ): Promise<MemoryAnalysisModelResponse>
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
    onError(error: unknown): void | Promise<void>
    getModelMode?(chatId?: string): 'memory' | 'model'
    getInquiryTimeoutMs?(chatId?: string): number
    /** User baseline output cap; dynamic memory growth must never exceed it. */
    getAnalysisOutputTokenLimit?(chatId?: string): number
}

// Background analysis does not block a chat response, so it may wait longer
// than the prompt-time inquiry setting before continuing without references.
const MEMORY_ANALYSIS_INQUIRY_TIMEOUT_MS = 120_000

function emptyNarrativeInquiry(): Awaited<ReturnType<typeof loadNarrativeInquiry>> {
    return {
        mode: 'bounded-v1-fallback',
        graphRevision: 0,
        indexRevision: 0,
        cacheStatus: 'missing-or-stale',
        sources: [],
        evidenceRequests: [],
        entityCandidates: [],
        metrics: {
            candidateCount: 0,
            inspectedNodeCount: 0,
            inspectedEdgeCount: 0,
            selectedNodeCount: 0,
            selectedTokens: 0,
            selectedEventTokens: 0,
            hopCount: 0,
            auxiliaryModelCalls: 0,
        },
    }
}

const NATIVE_SCHEMA_REJECTION = /(?:json[ _-]?schema|response[_ ]?format|response[_ ]?schema|responseformat|structured[ -]?output|response[_ ]?mime)/i
const AMBIGUOUS_INVALID_ARGUMENT = /^(?:\[[^\]\r\n]{1,80}\]\s*)?(?:request contains an )?invalid[_ ]argument\.?$/i
const BARE_HTTP_400 = /^HTTP\s+400\.?$/i
// OpenRouter's generic upstream failure; often a provider that refuses the
// schema without saying so, so the prompt-schema path gets one try.
const OPENROUTER_PROVIDER_ERROR = /provider returned error/i

function rejectsNativeSchema(response: MemoryAnalysisModelResponse): boolean {
    if (response.type === 'success' || response.noRetry
        || response.toolExecuted || typeof response.result !== 'string') {
        return false
    }
    const reason = response.result.trim()
    return NATIVE_SCHEMA_REJECTION.test(reason)
        || AMBIGUOUS_INVALID_ARGUMENT.test(reason)
        || BARE_HTTP_400.test(reason)
        || OPENROUTER_PROVIDER_ERROR.test(reason)
}

function countAnalysisTokens(value: string): number {
    return countCl100kTokens(value)
}

// Optional material, dropped whole and in this order: least useful first.
// Confirmed messages, reboot turns and canonical targets are evidence and are
// never shortened; when they alone exceed the limit they are sent in full.
const OPTIONAL_ANALYSIS_INPUTS: ReadonlyArray<{ key: string; label: string }> = [
    { key: 'existingNotes', label: '참고 문서' },
    { key: 'settingReference', label: '로어 참고' },
    { key: 'previousStoryEvent', label: '직전 사건 요약' },
]
// Context windows around manuscript evidence may still be shortened.
const SHORTENABLE_CONTEXT_KEYS = ['priorContext', 'currentContext']

function fitAnalysisInput(
    system: string,
    input: string,
    limit?: number
): { input: string; report?: AnalysisInputReport } {
    const fits = (value: string) => countAnalysisTokens(`${system}\n${value}`) <= limit!
    if (!limit || fits(input)) return { input }
    let root: Record<string, unknown>
    try {
        const payload = JSON.parse(input)
        if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) throw new Error()
        root = payload as Record<string, unknown>
    }
    catch {
        return { input, report: { omitted: [], overLimitTokens: countAnalysisTokens(`${system}\n${input}`), limit } }
    }
    const omitted: string[] = []
    let serialized = JSON.stringify(root)
    for (const { key, label } of OPTIONAL_ANALYSIS_INPUTS) {
        const value = root[key]
        if (value === undefined) continue
        if (Array.isArray(value)) {
            let dropped = 0
            while (value.length > 0 && !fits(serialized)) {
                value.pop()
                dropped += 1
                serialized = JSON.stringify(root)
            }
            if (value.length === 0) delete root[key]
            if (dropped > 0) omitted.push(`${label} ${dropped}개`)
        }
        else if (!fits(serialized)) {
            delete root[key]
            omitted.push(label)
        }
        serialized = JSON.stringify(root)
        if (fits(serialized)) return { input: serialized, report: { omitted, limit } }
    }
    for (let pass = 0; pass < 48 && !fits(serialized); pass += 1) {
        const largest = SHORTENABLE_CONTEXT_KEYS
            .filter((key) => typeof root[key] === 'string' && (root[key] as string).length > 256)
            .sort((left, right) => (root[right] as string).length - (root[left] as string).length)[0]
        if (!largest) break
        const value = root[largest] as string
        root[largest] = value.slice(-Math.max(256, Math.floor(value.length * 0.75)))
        serialized = JSON.stringify(root)
    }
    return {
        input: serialized,
        report: fits(serialized)
            ? { omitted, limit }
            : { omitted, overLimitTokens: countAnalysisTokens(`${system}\n${serialized}`), limit },
    }
}

async function readJson(response: Response): Promise<unknown> {
    if (!response.ok) {
        throw new Error(
            `RisuBard memory API failed with status ${response.status}`
        )
    }
    return response.json()
}

async function postJson(
    fetchImpl: typeof fetch,
    createAuth: () => Promise<string>,
    url: string,
    body: unknown,
    signal?: AbortSignal
): Promise<Response> {
    const auth = await createAuth()
    return invokeBrowserFetch(fetchImpl, url, {
        method: 'POST',
        credentials: 'same-origin',
        signal,
        headers: {
            'content-type': 'application/json',
            'risu-auth': auth,
        },
        body: JSON.stringify(body),
    })
}

function abortable<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return operation
    signal.throwIfAborted()
    return new Promise<T>((resolve, reject) => {
        const onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
        void operation.then(resolve, reject).finally(() => {
            signal.removeEventListener('abort', onAbort)
        })
    })
}

function createMemoryAnalysisSignal(parent?: AbortSignal): {
    signal: AbortSignal
    dispose(): void
} {
    const controller = new AbortController()
    const onParentAbort = () => controller.abort(parent?.reason)
    if (parent?.aborted) onParentAbort()
    else parent?.addEventListener('abort', onParentAbort, { once: true })
    // No time limit: a slow model must not turn into a lost turn. Only the
    // caller's cancel signal stops an analysis.
    return {
        signal: controller.signal,
        dispose() {
            parent?.removeEventListener('abort', onParentAbort)
        },
    }
}

export function projectRecentMemoryMessages(
    storedMessages: readonly StoredMessage[],
    limit = 12,
    throughMessageId?: string,
    firstMessage?: MemoryAnalysisMessage,
    includeUserMessages = true,
    ignoreOocTurns = true,
): MemoryAnalysisMessage[] {
    const boundedLimit = Number.isSafeInteger(limit)
        ? Math.max(1, limit)
        : 12
    const throughIndex = throughMessageId === undefined
        ? storedMessages.length - 1
        : storedMessages.findIndex((message) =>
            message.chatId === throughMessageId
        )
    const source = throughIndex < 0
        ? storedMessages
        : storedMessages.slice(0, throughIndex + 1)
    const excluded = oocTurnIndices(storedMessages, ignoreOocTurns)
    const eligible = source.filter((message, index) =>
            !excluded.has(index) &&
            (message.role === 'user' || message.role === 'char')
            && typeof message.data === 'string'
            && typeof message.chatId === 'string'
            && message.chatId.trim().length > 0
            && !message.isComment
            && !message.disabled
        )
    const projected: MemoryAnalysisMessage[] = selectNarrativeWorkingMessages(
        eligible,
        boundedLimit,
        true,
    )
        .map((message): MemoryAnalysisMessage => ({
            messageId: message.chatId as string,
            role: message.role === 'user' ? 'user' : 'assistant',
            content: message.data as string,
        }))
        .filter((message) => includeUserMessages || message.role !== 'user')
    const turnCount = eligible.filter((message) => message.role === 'char').length
    return firstMessage && (!ignoreOocTurns || !isOocAssistantTurn({ role: 'char', data: firstMessage.content })) && turnCount <= boundedLimit
        ? [firstMessage, ...projected]
        : projected
}

export function buildBoundedNarrativeInquiryFallback(
    messages: readonly MemoryAnalysisMessage[],
    maximumCharacters = 4_096,
): string {
    const maximum = Number.isSafeInteger(maximumCharacters)
        ? Math.max(0, maximumCharacters)
        : 4_096
    const parts: string[] = []
    let remaining = maximum
    for (let index = messages.length - 1;
        index >= 0 && remaining > 0;
        index -= 1) {
        const separatorLength = parts.length > 0 ? 1 : 0
        if (remaining <= separatorLength) break
        const content = messages[index].content.slice(
            -(remaining - separatorLength)
        )
        if (content.length === 0) continue
        parts.unshift(content)
        remaining -= content.length + separatorLength
    }
    return parts.join('\n')
}

export function projectMemoryAnalysisEvidence(
    confirmedMessages: readonly MemoryAnalysisMessage[],
    recentMessages: readonly MemoryAnalysisMessage[],
    firstMessage?: MemoryAnalysisMessage,
): MemoryAnalysisMessage[] {
    if (!firstMessage
        || !recentMessages.some((message) =>
            message.messageId === firstMessage.messageId
        )
        || confirmedMessages.some((message) =>
            message.messageId === firstMessage.messageId
        )) {
        return [...confirmedMessages]
    }
    return [firstMessage, ...confirmedMessages]
}

export function projectConfirmedMemoryTurn(
    storedMessages: readonly StoredMessage[],
    targetMessageId?: string,
    options: { includeConfirmed?: boolean; ignoreOocTurns?: boolean } = {}
): {
    targetMessageId: string
    messages: MemoryAnalysisMessage[]
} | null {
    const isActive = (message: StoredMessage) =>
        !message.isComment && !message.disabled
    let assistantIndex = -1
    if (targetMessageId !== undefined) {
        assistantIndex = storedMessages.findIndex((message) =>
            message.role === 'char'
            && message.chatId === targetMessageId
            && isActive(message)
        )
    }
    else {
        const latestActiveIndex = storedMessages.findLastIndex(isActive)
        if (latestActiveIndex < 0
            || storedMessages[latestActiveIndex].role !== 'user') {
            return null
        }
        for (let index = latestActiveIndex - 1; index >= 0; index -= 1) {
            const message = storedMessages[index]
            if (!isActive(message)) continue
            if (message.role === 'char') {
                assistantIndex = index
                break
            }
        }
    }
    if (assistantIndex < 0) return null
    const excluded = oocTurnIndices(storedMessages, options.ignoreOocTurns !== false)
    if (excluded.has(assistantIndex)) return null
    const assistant = storedMessages[assistantIndex]
    if ((!options.includeConfirmed
            && assistant.risubardMemoryConfirmed === true)
        || typeof assistant.data !== 'string'
        || typeof assistant.chatId !== 'string'
        || assistant.chatId.trim().length === 0) {
        return null
    }
    let user: StoredMessage | undefined
    for (let index = assistantIndex - 1; index >= 0; index -= 1) {
        const message = storedMessages[index]
        if (!isActive(message)) continue
        if (message.role === 'user') {
            if (excluded.has(index)) break
            user = message
            break
        }
    }
    const messages: MemoryAnalysisMessage[] = []
    if (user
        && typeof user.data === 'string'
        && typeof user.chatId === 'string'
        && user.chatId.trim().length > 0) {
        messages.push({
            messageId: user.chatId,
            role: 'user',
            content: user.data,
        })
    }
    messages.push({
        messageId: assistant.chatId,
        role: 'assistant',
        content: assistant.data,
    })
    return {
        targetMessageId: assistant.chatId,
        messages,
    }
}

/**
 * Turns to analyze now, oldest first: every queued turn not yet confirmed, up
 * to and including the target. The wiki follows story order, so a turn that
 * keeps failing holds back the ones after it instead of being overtaken.
 * Turns that were never queued (wiki off, imported history) are not revived.
 */
export function projectMemoryBacklog(
    storedMessages: readonly StoredMessage[],
    targetMessageId?: string,
    options: { limit?: number; ignoreOocTurns?: boolean } = {}
): { targetMessageId: string; messages: MemoryAnalysisMessage[] }[] {
    const limit = Number.isSafeInteger(options.limit)
        ? Math.max(0, options.limit as number)
        : 4
    const backlog: { targetMessageId: string; messages: MemoryAnalysisMessage[] }[] = []
    for (const message of wikiBacklogMessages(storedMessages, targetMessageId, options.ignoreOocTurns)) {
        if (backlog.length >= limit) break
        const projected = projectConfirmedMemoryTurn(storedMessages, message.chatId as string, options)
        if (projected) backlog.push(projected)
    }
    return backlog
}

export function createStoredResponseMemoryAnalysis(
    options: MemoryAnalysisClientOptions
) {
    const documentBodyCache = new Map<string, Map<string, NarrativeMemoryWikiDocument>>()
    async function requestMemoryModel(
        request: MemoryAnalysisModelCall,
        signal?: AbortSignal
    ): Promise<MemoryAnalysisModelResponse> {
        signal?.throwIfAborted()
        const outputLimit = options.getAnalysisOutputTokenLimit?.(request.realChatId)
        if (outputLimit !== undefined && Number.isSafeInteger(outputLimit)
            && outputLimit > 0 && request.maxTokens > outputLimit) {
            request = { ...request, maxTokens: outputLimit }
        }
        const requestWithModel = (model: 'memory' | 'model') =>
            requestWithProviderOutputLimit(request, (attempt) => signal
                ? options.requestModel(structuredClone(attempt), model, signal)
                : options.requestModel(structuredClone(attempt), model))
        if (options.getModelMode?.(request.realChatId) === 'model') {
            return requestWithModel('model')
        }
        const response = await requestWithModel('memory')
        if (response.type !== 'fail'
            || response.bindingFailure !== 'sub-unset') {
            return response
        }
        signal?.throwIfAborted()
        return requestWithModel('model')
    }

    function modelFailureMessage(
        label: string,
        response: MemoryAnalysisModelResponse
    ): string {
        const reason = typeof response.result === 'string'
            ? response.result.trim().slice(0, 512)
            : ''
        return reason.length > 0 ? `${label}: ${reason}` : label
    }

    const markdownWikiService = {
        async inquire(input: {
            characterId: string
            chatId: string
            currentInput: string
            tokenBudget?: {
                target: number
                events?: number
                maximum: number
            }
        }, signal?: AbortSignal) {
            try {
                return await loadNarrativeInquiry({
                    ...input,
                    timeoutMs: Math.max(
                        options.getInquiryTimeoutMs?.(input.chatId)
                            ?? RISUBARD_INQUIRY_TIMEOUT_MS_DEFAULT,
                        MEMORY_ANALYSIS_INQUIRY_TIMEOUT_MS
                    ),
                    fetchImpl: options.fetchImpl,
                    createAuth: options.createAuth,
                    signal,
                })
            }
            catch (error) {
                // A slow reference lookup must not abort analysis or reboot.
                if (signal?.aborted || !(error instanceof Error
                    && error.name === 'AbortError')) throw error
                console.warn(`[RisuBard memory analysis] ${error.message}; continuing without wiki references`)
                return emptyNarrativeInquiry()
            }
        },
        async beginRebootBatch(input: {
            characterId: string
            chatId: string
            sourceMessageIds: string[]
            eventSourceGroups: string[][]
        }, signal?: AbortSignal) {
            return beginWikiRebootBatch({
                characterId: input.characterId,
                stagingChatId: input.chatId,
                sourceMessageIds: input.sourceMessageIds,
                eventSourceGroups: input.eventSourceGroups,
                fetchImpl: options.fetchImpl,
                createAuth: options.createAuth,
                signal,
            })
        },
        async loadDocuments(
            characterId: string,
            chatId: string,
            signal?: AbortSignal
        ) {
            const scope = { characterId, chatId, fetchImpl: options.fetchImpl, createAuth: options.createAuth, signal }
            // Each turn reads the body-less catalog and fetches only pages whose
            // hash changed, so the transfer follows changes, not the wiki's size.
            try {
                const catalog = await loadNarrativeMemoryWikiCatalog({
                    ...scope,
                    useCache: true,
                    includeHealth: false,
                })
                const key = JSON.stringify([characterId, chatId])
                const cached = documentBodyCache.get(key) ?? new Map<string, NarrativeMemoryWikiDocument>()
                const stale = catalog.documents.filter((document) =>
                    cached.get(document.id)?.contentHash !== document.contentHash).map((document) => document.id)
                for (const document of stale.length > 0 ? await loadWikiDocumentBodies({ ...scope, documentIds: stale }) : []) {
                    cached.set(document.id, document)
                }
                const listed = new Set(catalog.documents.map((document) => document.id))
                for (const id of [...cached.keys()]) if (!listed.has(id)) cached.delete(id)
                documentBodyCache.delete(key)
                documentBodyCache.set(key, cached)
                while (documentBodyCache.size > 8) {
                    const oldestKey = documentBodyCache.keys().next().value
                    if (oldestKey === undefined) break
                    documentBodyCache.delete(oldestKey)
                }
                return catalog.documents.flatMap((document) => {
                    const body = cached.get(document.id)
                    return body?.contentHash === document.contentHash ? [body] : []
                })
            }
            catch (error) {
                if (signal?.aborted) throw error
                const view = await loadNarrativeMemoryWiki(scope)
                return view.mode === 'markdown' ? view.documents : []
            }
        },
        async saveCanonicalDocument(input: {
            characterId: string
            chatId: string
            documentId?: string
            type: 'character' | 'location' | 'scene' | 'faction' | 'item'
                | 'creature' | 'concept' | 'other'
            title: string
            aliases?: string[]
            sourceMessageIds: string[]
            markdown: string
            expectedContentHash?: string
            reviewStatus?: 'unreviewed' | 'reviewed'
            writingLanguage?: WikiWritingLanguage
            retrievalMetadata?: import('../../../packages/risubard-core/src/memoryMetadata').MemoryRetrievalMetadata
        }, signal?: AbortSignal) {
            return saveCanonicalWikiDocument({
                ...input,
                fetchImpl: options.fetchImpl,
                createAuth: options.createAuth,
                signal,
            })
        },
        async saveConfirmedTurn(input: {
            characterId: string
            chatId: string
            sourceMessageIds: string[]
            markdown: string
            append?: boolean
            writingLanguage?: WikiWritingLanguage
            retrievalMetadata?: import('../../../packages/risubard-core/src/memoryMetadata').MemoryRetrievalMetadata
            storyOrder?: number
        }, signal?: AbortSignal) {
            const document = await readJson(await postJson(
                options.fetchImpl,
                options.createAuth,
                '/api/risubard/memory/wiki/save',
                input,
                signal
            )) as import('./memoryWiki').NarrativeMemoryWikiMarkdown[
                'documents'
            ][number]
            return {
                ...document,
                aliases: document.aliases ?? [],
            }
        },
        async recordRebootBatchReceipt(input: {
            characterId: string
            chatId: string
            receipt: import('./canonicalTurnReceipt').CanonicalTurnReceipt
        }, signal?: AbortSignal) {
            return recordWikiRebootBatchReceipt({
                characterId: input.characterId,
                stagingChatId: input.chatId,
                receipt: input.receipt,
                fetchImpl: options.fetchImpl,
                createAuth: options.createAuth,
                signal,
            })
        },
    }
    const runner = createMemoryAnalysisRunner({
        markdownWikiService,
        onError: options.onError,
        maintenanceStateStore: createCanonMaintenanceStore(),
        async analyze(request, signal) {
            const nativeDraft = ['memory-draft', 'reboot-batch', 'canonical-batch']
                .includes(request.format ?? '')
            const structuredSchema = request.format === 'markdown'
                ? undefined
                : request.format === 'memory-draft'
                    ? request.responseSchema ?? memoryWriterDraftSchema
                    : request.format === 'reboot-batch'
                        ? request.responseSchema ?? rebootBatchDraftSchema
                        : request.format === 'canonical-batch'
                            ? request.responseSchema ?? canonicalBatchSchema
                            : undefined
            const promptSchemaMessage = request.structuredOutputMode === 'prompt'
                && nativeDraft && structuredSchema
                ? createStructuredOutputFallbackMessage(
                    JSON.parse(structuredSchema) as Record<string, unknown>
                )
                : null
            const usePromptSchemaFallback = Boolean(
                promptSchemaMessage?.content
            )
            const requestSystem = [
                request.system,
                promptSchemaMessage?.content,
            ].filter(Boolean).join('\n\n')
            const trailing = (request.trailingMessages ?? []).map((message) => ({ ...message }))
            // Trailing preset blocks count against the input budget like the system prompt.
            const trailingText = trailing.map((message) => message.content).join('\n')
            const fitInput = (system: string) => fitAnalysisInput(
                trailingText ? `${system}\n${trailingText}` : system,
                request.input,
                request.inputTokenLimit
            )
            const fitted = fitInput(requestSystem)
            let inputReport = fitted.report
            const boundedInput = fitted.input
            const modelCall: MemoryAnalysisModelCall = {
                formated: [
                    { role: 'system', content: requestSystem, cachePoint: true },
                    { role: 'user', content: boundedInput },
                    ...trailing,
                ],
                useStreaming: false,
                noMultiGen: true,
                tools: [],
                maxTokens: request.inputTokenLimit
                    ?? RISUBARD_ANALYSIS_TOKEN_LIMIT_DEFAULT,
                temperature: 0,
                bias: {},
                extractJson: '',
                logSource: 'memory',
                ...(request.sessionChatId ? {
                    realChatId: request.sessionChatId,
                    logSource: 'memory' as const,
                    logPurpose: request.purpose === 'canonical-maintenance'
                        ? 'bardwiki-canonical-maintenance' as const
                        : request.format === 'canonical-batch'
                        || request.format === 'markdown'
                        ? 'bardwiki-canonical-update' as const
                        : 'bardwiki-analysis' as const,
                } : {}),
                ...(request.format === 'markdown'
                    || usePromptSchemaFallback
                    ? {}
                    : { schema: structuredSchema }),
            }
            const requestResponse = async (feedback?: ModelOutputError) => {
                    let response = await requestMemoryModel({
                        ...modelCall,
                        formated: [{ role: 'system', content: requestSystem
                            + (feedback ? `\n\n${modelOutputRepairInstruction(feedback)}` : ''),
                            cachePoint: true },
                        ...modelCall.formated.slice(1)],
                    }, signal)
                    if (nativeDraft && modelCall.schema
                        && rejectsNativeSchema(response)) {
                        if (request.structuredOutputMode === 'native') {
                            throw new NativeStructuredOutputUnavailableError()
                        }
                        const fallbackMessage = createStructuredOutputFallbackMessage(
                            JSON.parse(modelCall.schema) as Record<string, unknown>
                        )
                        if (fallbackMessage
                            && typeof fallbackMessage.content === 'string') {
                            const fallbackSystem = [
                                requestSystem,
                                feedback
                                    ? modelOutputRepairInstruction(feedback)
                                    : '',
                                fallbackMessage.content,
                            ].filter(Boolean).join('\n\n')
                            const fallbackFit = fitInput(fallbackSystem)
                            inputReport = fallbackFit.report
                            response = {
                                ...await requestMemoryModel({
                                    ...modelCall,
                                    schema: undefined,
                                    formated: [
                                        {
                                            role: 'system',
                                            content: fallbackSystem,
                                        },
                                        {
                                            role: 'user',
                                            content: fallbackFit.input,
                                        },
                                        ...trailing,
                                    ],
                                }, signal),
                                noRetry: true,
                            }
                        }
                    }
                    if (response.type !== 'success') {
                        throw new Error(modelFailureMessage('Memory analysis model request failed', response))
                    }
                    return response
            }
            // Preserve replay restrictions and completion metadata until the
            // runner's semantic validation, not merely until JSON parsing.
            if (nativeDraft) {
                const response = await requestResponse()
                return inputReport ? { ...response, inputReport } : response
            }
            return runValidatedModelRequest({
                request: requestResponse,
                parse: (text) => {
                    if (modelCall.schema) parseSingleJsonObject(text)
                    return text
                },
            })
        },
    })
    return {
        run: runner.run,
        async confirm(input: MemoryAnalysisInput, signal?: AbortSignal) {
            if (input.messages.length === 0) return undefined
            const operation = createMemoryAnalysisSignal(signal)
            try {
                operation.signal.throwIfAborted()
                const result = await abortable(
                    runner.run(input, operation.signal),
                    operation.signal
                )
                announceRisuBardMemoryUpdated({
                    characterId: input.characterId,
                    chatId: input.chatId,
                })
                return result.canonicalReceipt
            }
            finally {
                operation.dispose()
            }
        },
        schedule(input: MemoryAnalysisInput): void {
            if (input.messages.length === 0) return
            const completedScope = {
                characterId: input.characterId,
                chatId: input.chatId,
            }
            runner.schedule(input, () => {
                announceRisuBardMemoryUpdated(completedScope)
            })
        },
    }
}
