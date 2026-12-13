import type { Chat, Message } from '../storage/database.svelte'
import { Packr, Unpackr } from 'msgpackr/index-no-eval'
import { invokeBrowserFetch } from './browserFetch'
import { rebindPainterChatScope } from '../bardPainter/chatScope'

const chatPacker = new Packr({ useRecords: false })
const chatUnpacker = new Unpackr({
    int64AsType: 'number',
    useRecords: false,
})
const MEMORY_SAVE_REQUEST_TIMEOUT_MS = 10 * 60_000

export type StoryNodeRole = 'checkpoint' | 'auto_tip'
export type StoryNodeTag = 'main' | 'branch' | 'side' | 'ending' | 'bad_ending'

const STORY_NODE_ROLES = new Set<StoryNodeRole>(['checkpoint', 'auto_tip'])
const STORY_NODE_TAGS = new Set<StoryNodeTag>(['main', 'branch', 'side', 'ending', 'bad_ending'])

export interface MemorySaveEventPreview {
    title: string
    excerpt: string
}

export interface MemorySaveSlotSummary {
    saveId: string
    sourceChatId: string
    sourceChatName: string
    nodeName?: string
    createdAt: string
    turnCount: number
    latestMessageId?: string
    latestEvent?: MemorySaveEventPreview
    parentSaveId?: string
    nodeRole?: StoryNodeRole
    nodeTag?: StoryNodeTag
    memo?: string
    isMainPath?: boolean
}

export interface MemorySavePreviewMessage {
    role: 'user' | 'char'
    data: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function boundedId(value: string, label: string): string {
    if (typeof value !== 'string'
        || value.trim().length === 0
        || value.length > 1_024) {
        throw new Error(`${label} must be a non-empty bounded ID`)
    }
    return value
}

function encodeBase64Url(value: string): string {
    return Buffer.from(value, 'utf8').toString('base64')
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '')
}

function parseEvent(value: unknown): MemorySaveEventPreview {
    if (!isRecord(value)
        || Object.keys(value).length !== 2
        || typeof value.title !== 'string'
        || value.title.trim().length === 0
        || value.title.length > 512
        || typeof value.excerpt !== 'string'
        || value.excerpt.length > 1_000) {
        throw new Error('Invalid memory save event preview')
    }
    return { title: value.title, excerpt: value.excerpt }
}

function parseSummary(value: unknown): MemorySaveSlotSummary {
    if (!isRecord(value)) throw new Error('Invalid memory save summary')
    const requiredKeys = [
        'saveId', 'sourceChatId', 'sourceChatName', 'createdAt', 'turnCount',
    ] as const
    const allowedKeys = new Set<string>([
        ...requiredKeys,
        'nodeName', 'latestMessageId', 'latestEvent', 'parentSaveId',
        'nodeRole', 'nodeTag', 'memo', 'isMainPath',
    ])
    if (!requiredKeys.every((key) => Object.hasOwn(value, key))
        || Object.keys(value).some((key) => !allowedKeys.has(key))
        || typeof value.saveId !== 'string'
        || typeof value.sourceChatId !== 'string'
        || typeof value.sourceChatName !== 'string'
        || value.sourceChatName.length > 512
        || (value.nodeName !== undefined && (typeof value.nodeName !== 'string' || value.nodeName.length > 512))
        || typeof value.createdAt !== 'string'
        || !Number.isFinite(Date.parse(value.createdAt))
        || !Number.isSafeInteger(value.turnCount)
        || (value.turnCount as number) < 0
        || (value.nodeRole !== undefined && (typeof value.nodeRole !== 'string' || !STORY_NODE_ROLES.has(value.nodeRole as StoryNodeRole)))
        || (value.nodeTag !== undefined && (typeof value.nodeTag !== 'string' || !STORY_NODE_TAGS.has(value.nodeTag as StoryNodeTag)))
        || (value.memo !== undefined && (typeof value.memo !== 'string' || value.memo.length > 500))
        || (value.isMainPath !== undefined && typeof value.isMainPath !== 'boolean')) {
        throw new Error('Invalid memory save summary')
    }
    return {
        saveId: boundedId(value.saveId, 'Saved slot ID'),
        sourceChatId: boundedId(value.sourceChatId, 'Saved source chat ID'),
        sourceChatName: value.sourceChatName,
        ...(typeof value.nodeName === 'string' ? { nodeName: value.nodeName } : {}),
        createdAt: value.createdAt,
        turnCount: value.turnCount as number,
        ...(value.latestMessageId !== undefined ? {
            latestMessageId: boundedId(
                value.latestMessageId as string,
                'Latest saved message ID'
            ),
        } : {}),
        ...(value.latestEvent !== undefined ? { latestEvent: parseEvent(value.latestEvent) } : {}),
        ...(value.parentSaveId !== undefined ? {
            parentSaveId: boundedId(value.parentSaveId as string, 'Parent save ID'),
        } : {}),
        ...(value.nodeRole !== undefined ? { nodeRole: value.nodeRole as StoryNodeRole } : {}),
        ...(value.nodeTag !== undefined ? { nodeTag: value.nodeTag as StoryNodeTag } : {}),
        ...(typeof value.memo === 'string' && value.memo.length > 0 ? { memo: value.memo } : {}),
        ...(value.isMainPath === true ? { isMainPath: true } : {}),
    }
}

async function failureDetail(response: Response): Promise<string> {
    const value: unknown = await response.json().catch(() => undefined)
    return isRecord(value)
        && typeof value.error === 'string'
        && value.error.length <= 1_000
        ? `: ${value.error}`
        : ''
}

export function countChatTurns(messages: readonly Message[]): number {
    return messages.filter((message) =>
        message.role === 'char'
        && !message.isComment
        && !message.disabled
    ).length
}

export function latestChatMessageId(
    messages: readonly Message[]
): string | undefined {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index]
        if (message.isComment || message.disabled) continue
        return typeof message.chatId === 'string' && message.chatId.trim()
            ? message.chatId
            : undefined
    }
    return undefined
}

export function shouldConfirmMemorySaveLoad(
    currentLatestMessageId: string | undefined,
    slots: readonly MemorySaveSlotSummary[]
): boolean {
    const newest = [...slots].sort((left, right) =>
        right.createdAt.localeCompare(left.createdAt)
        || right.saveId.localeCompare(left.saveId)
    )[0]
    return !currentLatestMessageId
        || !newest?.latestMessageId
        || newest.latestMessageId !== currentLatestMessageId
}

export function encodeMemorySaveChat(chat: Chat): Uint8Array {
    return chatPacker.pack(chat)
}

export function decodeMemorySaveChat(bytes: Uint8Array): unknown {
    return chatUnpacker.unpack(bytes)
}

function applyMemorySavePromptSettings(chat: Chat, currentChat?: Chat): void {
    // Save slots rewind story state, not the current sidebar preferences.
    for (const key of [
        'bindedPersona', 'bindedBotPreset', 'usePromptPresetParams',
        'useModelPreset', 'subUseModelPreset', 'modelBinding', 'useLocallySetGlobalVariables',
        'togglePresetBaseline',
    ] as const) {
        delete chat[key]
        if (currentChat?.[key] !== undefined) {
            Object.assign(chat, { [key]: currentChat[key] })
        }
    }
    delete chat.savedToggleValues
    const legacyToggles = currentChat?.GLGlobalVariables === undefined
        ? currentChat?.savedToggleValues
        : undefined
    const currentVariables = currentChat?.GLGlobalVariables ?? legacyToggles ?? {}
    const variables = Object.fromEntries([
        ...Object.entries(chat.GLGlobalVariables ?? {})
            .filter(([key]) => !key.startsWith('toggle_')),
        ...Object.entries(currentVariables)
            .filter(([key]) => key.startsWith('toggle_')),
    ])
    if (Object.keys(variables).length > 0) chat.GLGlobalVariables = variables
    else delete chat.GLGlobalVariables
    // Normalize only the current chat's old pin format; never migrate saved settings.
    if (legacyToggles) chat.useLocallySetGlobalVariables = true
}

function requestBody(bytes: Uint8Array): ArrayBuffer {
    return Uint8Array.from(bytes).buffer
}

async function withMemorySaveTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>
): Promise<T> {
    const controller = new AbortController()
    const timeout = setTimeout(() => {
        controller.abort(new DOMException(
            'Memory save request timed out',
            'TimeoutError'
        ))
    }, MEMORY_SAVE_REQUEST_TIMEOUT_MS)
    const running = operation(controller.signal)
    try {
        return await new Promise<T>((resolve, reject) => {
            const onAbort = () => reject(controller.signal.reason)
            controller.signal.addEventListener('abort', onAbort, { once: true })
            void running.then(resolve, reject).finally(() => {
                controller.signal.removeEventListener('abort', onAbort)
            })
        })
    }
    finally {
        clearTimeout(timeout)
    }
}

export async function createMemorySaveSlot(input: {
    characterId: string
    chat: Chat
    saveId: string
    overwrite?: boolean
    storageSchema?: 2 | 3
    name?: string
    parentSaveId?: string
    nodeRole?: StoryNodeRole
    nodeTag?: StoryNodeTag
    memo?: string
    isMainPath?: boolean
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
}): Promise<MemorySaveSlotSummary> {
    const characterId = boundedId(input.characterId, 'Character ID')
    const sourceChatId = boundedId(input.chat.id ?? '', 'Chat ID')
    const saveId = boundedId(input.saveId, 'Save slot ID')
    const explicitName = (input.name?.trim() || '').slice(0, 512)
    const displayName = (explicitName || input.chat.name?.trim() || '').slice(0, 512)
    if (displayName.length === 0) {
        throw new Error('Chat name must be a non-empty bounded string')
    }
    const snapshot = structuredClone(input.chat)
    applyMemorySavePromptSettings(snapshot)
    delete snapshot._placeholder
    // A reboot job points at this chat's staging wiki; a restored copy must not inherit it.
    delete snapshot.risuBardWikiReboot
    delete snapshot.risuBardActiveSaveId
    delete snapshot.risuBardActiveSaveFingerprint
    delete snapshot.risuBardActiveSaveEphemeral
    snapshot.isStreaming = false
    delete snapshot.activeStreamingDisplayOptimizationMode
    const latestMessageId = latestChatMessageId(snapshot.message)
    const trimmedMemo = input.memo?.trim()
    const response = await withMemorySaveTimeout(async (signal) =>
        invokeBrowserFetch(
            input.fetchImpl,
            '/api/risubard/memory/save-slot',
            {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    'content-type': 'application/octet-stream',
                    'risu-auth': await input.createAuth(),
                    'x-risubard-character-id': characterId,
                    'x-risubard-source-chat-id': sourceChatId,
                    'x-risubard-save-id': saveId,
                    ...(input.overwrite
                        ? { 'x-risubard-save-overwrite': 'true' }
                        : {}),
                    ...(input.storageSchema
                        ? { 'x-risubard-save-schema': String(input.storageSchema) }
                        : {}),
                    'x-risubard-chat-name': encodeBase64Url(displayName),
                    ...(explicitName
                        ? { 'x-risubard-node-name': encodeBase64Url(explicitName) }
                        : !input.overwrite
                            ? { 'x-risubard-node-name-unset': 'true' }
                            : {}),
                    'x-risubard-turn-count': String(
                        countChatTurns(snapshot.message)
                    ),
                    ...(latestMessageId ? {
                        'x-risubard-latest-message-id': latestMessageId,
                    } : {}),
                    ...(input.parentSaveId ? {
                        'x-risubard-parent-save-id': boundedId(input.parentSaveId, 'Parent save ID'),
                    } : {}),
                    ...(input.nodeRole ? {
                        'x-risubard-node-role': input.nodeRole,
                    } : {}),
                    ...(input.nodeTag ? {
                        'x-risubard-node-tag': input.nodeTag,
                    } : {}),
                    ...(trimmedMemo ? {
                        'x-risubard-node-memo': encodeBase64Url(trimmedMemo.slice(0, 500)),
                    } : {}),
                    ...(input.isMainPath !== undefined ? {
                        'x-risubard-main-path': input.isMainPath ? 'true' : 'false',
                    } : {}),
                },
                body: requestBody(encodeMemorySaveChat(snapshot)),
                signal,
            }
        )
    )
    if (!response.ok) {
        throw new Error(
            `Memory save failed with status ${response.status}`
            + await failureDetail(response)
        )
    }
    return parseSummary(await response.json())
}

export async function listMemorySaveSlots(input: {
    characterId: string
    sourceChatId: string
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
}): Promise<MemorySaveSlotSummary[]> {
    const response = await invokeBrowserFetch(
        input.fetchImpl,
        '/api/risubard/memory/save-slot/list',
        {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'content-type': 'application/json',
                'risu-auth': await input.createAuth(),
            },
            body: JSON.stringify({
                characterId: boundedId(input.characterId, 'Character ID'),
                sourceChatId: boundedId(input.sourceChatId, 'Chat ID'),
            }),
        }
    )
    if (!response.ok) {
        throw new Error(
            `Memory save list failed with status ${response.status}`
            + await failureDetail(response)
        )
    }
    const value: unknown = await response.json()
    if (!Array.isArray(value) || value.length > 10_000) {
        throw new Error('Invalid memory save list')
    }
    return value.map(parseSummary)
}

export async function renameMemorySaveSlot(input: {
    characterId: string
    saveId: string
    name: string
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
}): Promise<MemorySaveSlotSummary> {
    const name = input.name.trim()
    if (!name || name.length > 512) {
        throw new Error('Saved file name must be a non-empty bounded string')
    }
    const response = await invokeBrowserFetch(
        input.fetchImpl,
        '/api/risubard/memory/save-slot/rename',
        {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'content-type': 'application/json',
                'risu-auth': await input.createAuth(),
            },
            body: JSON.stringify({
                characterId: boundedId(input.characterId, 'Character ID'),
                saveId: boundedId(input.saveId, 'Saved file ID'),
                name,
            }),
        }
    )
    if (!response.ok) {
        throw new Error(
            `Memory save rename failed with status ${response.status}`
            + await failureDetail(response)
        )
    }
    return parseSummary(await response.json())
}

export async function updateMemorySaveSlotMeta(input: {
    characterId: string
    saveId: string
    name?: string | null
    nodeRole?: StoryNodeRole | null
    nodeTag?: StoryNodeTag | null
    memo?: string | null
    parentSaveId?: string | null
    isMainPath?: boolean
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
}): Promise<MemorySaveSlotSummary> {
    const body: Record<string, unknown> = {
        characterId: boundedId(input.characterId, 'Character ID'),
        saveId: boundedId(input.saveId, 'Saved file ID'),
    }
    if (input.name !== undefined) {
        if (input.name === null) {
            body.name = null
        }
        else {
            const trimmed = input.name.trim()
            if (trimmed.length > 512) {
                throw new Error('Saved file name must be a non-empty bounded string')
            }
            body.name = trimmed.length > 0 ? trimmed : null
        }
    }
    if (input.nodeRole !== undefined) body.nodeRole = input.nodeRole
    if (input.nodeTag !== undefined) body.nodeTag = input.nodeTag
    if (input.memo !== undefined) {
        body.memo = input.memo === null ? null : input.memo.slice(0, 500)
    }
    if (input.parentSaveId !== undefined) {
        body.parentSaveId = input.parentSaveId === null
            ? null
            : boundedId(input.parentSaveId, 'Parent save ID')
    }
    if (input.isMainPath !== undefined) body.isMainPath = input.isMainPath
    const response = await invokeBrowserFetch(
        input.fetchImpl,
        '/api/risubard/memory/save-slot/update',
        {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'content-type': 'application/json',
                'risu-auth': await input.createAuth(),
            },
            body: JSON.stringify(body),
        }
    )
    if (!response.ok) {
        throw new Error(
            `Memory save update failed with status ${response.status}`
            + await failureDetail(response)
        )
    }
    return parseSummary(await response.json())
}

export async function syncMemorySaveChatName(input: {
    characterId: string
    sourceChatId: string
    previousChatName: string
    nextChatName: string
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
}): Promise<{ updatedCount: number }> {
    const previousChatName = input.previousChatName.trim()
    const nextChatName = input.nextChatName.trim()
    if (!previousChatName || !nextChatName || previousChatName === nextChatName) {
        return { updatedCount: 0 }
    }
    if (previousChatName.length > 512 || nextChatName.length > 512) {
        throw new Error('Chat name must be a non-empty bounded string')
    }
    const response = await invokeBrowserFetch(
        input.fetchImpl,
        '/api/risubard/memory/save-slot/sync-chat-name',
        {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'content-type': 'application/json',
                'risu-auth': await input.createAuth(),
            },
            body: JSON.stringify({
                characterId: boundedId(input.characterId, 'Character ID'),
                sourceChatId: boundedId(input.sourceChatId, 'Chat ID'),
                previousChatName,
                nextChatName,
            }),
        }
    )
    if (!response.ok) {
        throw new Error(
            `Memory save chat-name sync failed with status ${response.status}`
            + await failureDetail(response)
        )
    }
    const payload = await response.json() as { updatedCount?: unknown }
    return {
        updatedCount: typeof payload?.updatedCount === 'number' ? payload.updatedCount : 0,
    }
}

export async function deleteMemorySaveSlot(input: {
    characterId: string
    saveId: string
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
}): Promise<void> {
    const response = await invokeBrowserFetch(
        input.fetchImpl,
        '/api/risubard/memory/save-slot/delete',
        {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'content-type': 'application/json',
                'risu-auth': await input.createAuth(),
            },
            body: JSON.stringify({
                characterId: boundedId(input.characterId, 'Character ID'),
                saveId: boundedId(input.saveId, 'Saved file ID'),
            }),
        }
    )
    if (!response.ok) {
        throw new Error(
            `Memory save deletion failed with status ${response.status}`
            + await failureDetail(response)
        )
    }
}

export async function deleteMemorySaveNode(input: {
    characterId: string
    saveId: string
    mode: 'single' | 'subtree'
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
}): Promise<{
    deletedIds: string[]
    reparented: Array<{ saveId: string; parentSaveId?: string }>
}> {
    const response = await invokeBrowserFetch(
        input.fetchImpl,
        '/api/risubard/memory/save-slot/delete-node',
        {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'content-type': 'application/json',
                'risu-auth': await input.createAuth(),
            },
            body: JSON.stringify({
                characterId: boundedId(input.characterId, 'Character ID'),
                saveId: boundedId(input.saveId, 'Saved file ID'),
                mode: input.mode,
            }),
        }
    )
    if (!response.ok) {
        throw new Error(
            `Memory save node deletion failed with status ${response.status}`
            + await failureDetail(response)
        )
    }
    const payload = await response.json() as {
        deletedIds?: unknown
        reparented?: unknown
    }
    if (!isRecord(payload)
        || !Array.isArray(payload.deletedIds)
        || !Array.isArray(payload.reparented)) {
        throw new Error('Invalid memory save node deletion response')
    }
    return {
        deletedIds: payload.deletedIds.filter((id): id is string => typeof id === 'string'),
        reparented: payload.reparented.filter(
            (item): item is { saveId: string; parentSaveId?: string } =>
                isRecord(item) && typeof item.saveId === 'string'
        ),
    }
}

export async function previewMemorySaveSlot(input: {
    characterId: string
    saveId: string
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
}): Promise<MemorySavePreviewMessage[]> {
    const response = await invokeBrowserFetch(
        input.fetchImpl,
        '/api/risubard/memory/save-slot/preview',
        {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'content-type': 'application/json',
                'risu-auth': await input.createAuth(),
            },
            body: JSON.stringify({
                characterId: boundedId(input.characterId, 'Character ID'),
                saveId: boundedId(input.saveId, 'Saved file ID'),
            }),
        }
    )
    if (!response.ok) {
        throw new Error(
            `Memory save preview failed with status ${response.status}`
            + await failureDetail(response)
        )
    }
    const decoded = decodeMemorySaveChat(
        new Uint8Array(await response.arrayBuffer())
    )
    if (!isRecord(decoded) || !Array.isArray(decoded.message)) {
        throw new Error('Memory save preview returned an invalid chat snapshot')
    }
    const visibleMessages = decoded.message
        .filter((message): message is Record<string, unknown> =>
            isRecord(message)
            && (message.role === 'user' || message.role === 'char')
            && typeof message.data === 'string'
            && !message.isComment
            && !message.disabled
        )
    const latestByRole = new Map<'user' | 'char', {
        index: number
        role: 'user' | 'char'
        data: string
    }>()
    for (let index = visibleMessages.length - 1; index >= 0; index -= 1) {
        const message = visibleMessages[index]
        const role = message.role as 'user' | 'char'
        if (!latestByRole.has(role)) {
            latestByRole.set(role, { index, role, data: message.data as string })
        }
        if (latestByRole.size === 2) break
    }
    return [...latestByRole.values()]
        .sort((left, right) => left.index - right.index)
        .map(({ role, data }) => ({ role, data }))
}

export async function prepareMemorySaveLoad(input: {
    characterId: string
    saveId: string
    currentChat: Chat
    destinationChatId: string
    fetchImpl: typeof fetch
    createAuth(): Promise<string>
}): Promise<{ chat: Chat; forkToken: string }> {
    const response = await invokeBrowserFetch(
        input.fetchImpl,
        '/api/risubard/memory/save-slot/load',
        {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'content-type': 'application/json',
                'risu-auth': await input.createAuth(),
            },
            body: JSON.stringify({
                characterId: boundedId(input.characterId, 'Character ID'),
                saveId: boundedId(input.saveId, 'Save slot ID'),
                destinationChatId: boundedId(
                    input.destinationChatId, 'Destination chat ID'
                ),
            }),
        }
    )
    if (!response.ok) {
        throw new Error(
            `Memory save load failed with status ${response.status}`
            + await failureDetail(response)
        )
    }
    const forkToken = response.headers.get('x-risubard-fork-token')
    if (!forkToken || forkToken.length > 1_024) {
        throw new Error('Memory save load response is missing its fork token')
    }
    const decoded: unknown = decodeMemorySaveChat(
        new Uint8Array(await response.arrayBuffer())
    )
    if (!isRecord(decoded)
        || !Array.isArray(decoded.message)
        || typeof decoded.name !== 'string') {
        throw new Error('Memory save load returned an invalid chat snapshot')
    }
    const chat = decoded as unknown as Chat
    // Older saves may carry a reboot job whose staging wiki belongs to another chat.
    delete chat.risuBardWikiReboot
    applyMemorySavePromptSettings(chat, input.currentChat)
    if (typeof chat.note !== 'string') chat.note = ''
    if (!Array.isArray(chat.localLore)) chat.localLore = []
    // The caller assigns the destination chat ID after preparation; bind painter
    // scenes to that same destination without changing the decoded snapshot's ID.
    rebindPainterChatScope({ id: input.destinationChatId, bardPainter: chat.bardPainter }, input.characterId)
    return { chat, forkToken }
}
