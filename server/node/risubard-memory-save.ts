import * as nodeFs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import {
    completeMemoryWorkspaceFork,
    forkMemoryWorkspace,
    replaceMemoryWorkspace,
    resolveMemoryReplacementStaging,
    type MemoryForkReceipt,
} from './risubard-memory-fork'
import { resolveMemoryWorkspace } from './risubard-memory-workspace'
import {
    SAVE_FILES,
    SAVE_MESSAGES,
    chatMessageManifestHashes,
    parseSavedChatMessages,
    parseSavedFiles,
    readPreviewChatFromSaveStore,
    releaseStorePages,
    restoreChatFromSaveStore,
    restoreWorkspaceFromStore,
    saveStoreDirectory,
    serializeSavedChatMessages,
    serializeSavedFiles,
    snapshotWorkspaceToStore,
    storeChatToSaveStore,
} from './risubard-memory-save-store'

const SAVE_MANIFEST = 'risubard-save.json'
const SAVE_CHAT = 'chat.bin'
const SAVE_PREFIX = 'save-slot:'
const SAVE_DIRECTORY_PREFIX = `id-${Buffer.from(
    SAVE_PREFIX.slice(0, -1), 'utf8'
).toString('base64url')}`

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

// 1: full workspace copy + chat.bin.
// 2: deduplicated wiki page list (SAVE_FILES) + chat.bin.
// 3: deduplicated wiki page list (SAVE_FILES) + deduplicated chat/messages (SAVE_MESSAGES).
interface StoredMemorySaveManifest extends MemorySaveSlotSummary {
    schemaVersion: 1 | 2 | 3
}

type SaveFileSystem = Pick<
    typeof nodeFs,
    'lstat' | 'mkdir' | 'readdir' | 'readFile' | 'rm' | 'writeFile'
    | 'copyFile' | 'rename' | 'realpath'
>

function required(value: unknown, label: string, maximum = 1_024): string {
    if (typeof value !== 'string'
        || value.trim().length === 0
        || value.length > maximum) {
        throw new Error(`${label} must be a non-empty bounded string`)
    }
    return value
}

export function memorySaveWorkspaceId(saveId: string): string {
    return `${SAVE_PREFIX}${required(saveId, 'saveId')}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseEventPreview(value: unknown): MemorySaveEventPreview {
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

function parseNodeRole(value: unknown): StoryNodeRole {
    if (typeof value !== 'string' || !STORY_NODE_ROLES.has(value as StoryNodeRole)) {
        throw new Error('Invalid memory save nodeRole')
    }
    return value as StoryNodeRole
}

function parseNodeTag(value: unknown): StoryNodeTag {
    if (typeof value !== 'string' || !STORY_NODE_TAGS.has(value as StoryNodeTag)) {
        throw new Error('Invalid memory save nodeTag')
    }
    return value as StoryNodeTag
}

const LEGACY_AUTO_TIP_NAME_RE = /^자동 보존(?:\s*\(T\d+\))?$/

function parseNodeName(value: unknown): string {
    if (typeof value !== 'string' || value.length > 512) {
        throw new Error('Invalid memory save nodeName')
    }
    return value.trim()
}

function parseMemo(value: unknown): string {
    if (typeof value !== 'string' || value.length > 500) {
        throw new Error('Invalid memory save memo')
    }
    return value
}

function parseManifest(value: unknown): StoredMemorySaveManifest {
    if (!isRecord(value)) throw new Error('Invalid memory save manifest')
    const optionalKeys = [
        'nodeName', 'latestMessageId', 'latestEvent', 'parentSaveId',
        'nodeRole', 'nodeTag', 'memo', 'isMainPath',
    ] as const
    const requiredKeys = [
        'schemaVersion', 'saveId', 'sourceChatId', 'sourceChatName',
        'createdAt', 'turnCount',
    ] as const
    const allowedKeys = new Set<string>([...requiredKeys, ...optionalKeys])
    const actualKeys = Object.keys(value)
    if (!requiredKeys.every((key) => Object.hasOwn(value, key))
        || actualKeys.some((key) => !allowedKeys.has(key))
        || (value.schemaVersion !== 1 && value.schemaVersion !== 2 && value.schemaVersion !== 3)
        || typeof value.saveId !== 'string'
        || typeof value.sourceChatId !== 'string'
        || typeof value.sourceChatName !== 'string'
        || typeof value.createdAt !== 'string'
        || !Number.isFinite(Date.parse(value.createdAt))
        || !Number.isSafeInteger(value.turnCount)
        || (value.turnCount as number) < 0
        || (value.isMainPath !== undefined && typeof value.isMainPath !== 'boolean')) {
        throw new Error('Invalid memory save manifest')
    }
    const nodeName = value.nodeName !== undefined ? parseNodeName(value.nodeName) : undefined
    const memo = value.memo !== undefined ? parseMemo(value.memo) : undefined
    return {
        schemaVersion: value.schemaVersion as 1 | 2 | 3,
        saveId: required(value.saveId, 'saved saveId'),
        sourceChatId: required(value.sourceChatId, 'saved sourceChatId'),
        sourceChatName: required(value.sourceChatName, 'saved chat name', 512),
        ...(nodeName !== undefined ? { nodeName } : {}),
        createdAt: value.createdAt,
        turnCount: value.turnCount as number,
        ...(value.latestMessageId !== undefined ? {
            latestMessageId: required(
                value.latestMessageId,
                'saved latest message ID'
            ),
        } : {}),
        ...(value.latestEvent !== undefined ? { latestEvent: parseEventPreview(value.latestEvent) } : {}),
        ...(value.parentSaveId !== undefined ? {
            parentSaveId: required(value.parentSaveId, 'saved parentSaveId'),
        } : {}),
        ...(value.nodeRole !== undefined ? { nodeRole: parseNodeRole(value.nodeRole) } : {}),
        ...(value.nodeTag !== undefined ? { nodeTag: parseNodeTag(value.nodeTag) } : {}),
        ...(memo !== undefined && memo.length > 0 ? { memo } : {}),
        ...(value.isMainPath === true ? { isMainPath: true } : {}),
    }
}

function summaryOf(manifest: StoredMemorySaveManifest): MemorySaveSlotSummary {
    const { schemaVersion: _schemaVersion, ...summary } = manifest
    return summary
}

function workspaceFor(
    userDataDirectory: string,
    characterId: string,
    saveId: string
) {
    return resolveMemoryWorkspace(
        userDataDirectory,
        characterId,
        memorySaveWorkspaceId(saveId)
    )
}

async function safeFile(
    fileSystem: SaveFileSystem,
    path: string,
    label: string
): Promise<void> {
    const status = await fileSystem.lstat(path)
    if (status.isSymbolicLink() || !status.isFile()) {
        throw new Error(`${label} is unsafe`)
    }
}

async function saveSlotDirectories(
    fileSystem: SaveFileSystem,
    userDataDirectory: string,
    characterId: string
): Promise<string[]> {
    const chatsDirectory = dirname(resolveMemoryWorkspace(
        userDataDirectory, characterId, 'save-list-probe'
    ).directory)
    let entries
    try {
        entries = await fileSystem.readdir(chatsDirectory, { withFileTypes: true })
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
    }
    // Staged and backup slot directories share the prefix and keep their pages.
    return entries
        .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()
            && entry.name.startsWith(SAVE_DIRECTORY_PREFIX))
        .map((entry) => join(chatsDirectory, entry.name))
}

async function slotStoreHashes(
    fileSystem: SaveFileSystem,
    directory: string
): Promise<string[]> {
    const hashes: string[] = []
    try {
        hashes.push(...parseSavedFiles(await fileSystem.readFile(
            join(directory, SAVE_FILES), 'utf8'
        )).map((entry) => entry.hash))
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    try {
        hashes.push(...chatMessageManifestHashes(parseSavedChatMessages(
            await fileSystem.readFile(join(directory, SAVE_MESSAGES), 'utf8')
        )))
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    return hashes
}

async function writeManifestAtomically(
    fileSystem: SaveFileSystem,
    manifestPath: string,
    manifest: StoredMemorySaveManifest
): Promise<void> {
    const temporary = `${manifestPath}.${randomUUID()}.tmp`
    await fileSystem.writeFile(
        temporary,
        JSON.stringify(manifest),
        { encoding: 'utf8', flag: 'wx', mode: 0o600 }
    )
    try {
        await fileSystem.rename(temporary, manifestPath)
    }
    catch (error) {
        await fileSystem.rm(temporary, { force: true }).catch(() => undefined)
        throw error
    }
}

async function validatedSave(
    fileSystem: SaveFileSystem,
    input: { userDataDirectory: string; characterId: string; saveId: string }
): Promise<{
    directory: string
    manifestPath: string
    chatPath: string
    messagesPath: string
    manifest: StoredMemorySaveManifest
}> {
    const characterId = required(input.characterId, 'characterId')
    const saveId = required(input.saveId, 'saveId')
    const workspace = workspaceFor(input.userDataDirectory, characterId, saveId)
    const manifestPath = join(workspace.directory, SAVE_MANIFEST)
    const chatPath = join(workspace.directory, SAVE_CHAT)
    const messagesPath = join(workspace.directory, SAVE_MESSAGES)
    await safeFile(fileSystem, manifestPath, 'Memory save manifest')
    const manifest = parseManifest(JSON.parse(
        await fileSystem.readFile(manifestPath, 'utf8')
    ))
    if (manifest.saveId !== saveId) {
        throw new Error('Invalid memory save manifest')
    }
    if (manifest.schemaVersion === 3) {
        await safeFile(fileSystem, messagesPath, 'Memory save chat messages')
    }
    else {
        await safeFile(fileSystem, chatPath, 'Memory save chat')
    }
    return {
        directory: workspace.directory,
        manifestPath,
        chatPath,
        messagesPath,
        manifest,
    }
}

async function readChatStoredManifests(
    fileSystem: SaveFileSystem,
    userDataDirectory: string,
    characterId: string,
    sourceChatId: string
): Promise<Array<{ directory: string; manifestPath: string; manifest: StoredMemorySaveManifest }>> {
    const directories = await saveSlotDirectories(fileSystem, userDataDirectory, characterId)
    const results = await Promise.all(directories.map(async (directory) => {
        const manifestPath = join(directory, SAVE_MANIFEST)
        try {
            await safeFile(fileSystem, manifestPath, 'Memory save manifest')
            const manifest = parseManifest(JSON.parse(
                await fileSystem.readFile(manifestPath, 'utf8')
            ))
            if (manifest.sourceChatId !== sourceChatId) return null
            if (workspaceFor(userDataDirectory, characterId, manifest.saveId).directory !== directory) {
                return null
            }
            return { directory, manifestPath, manifest }
        }
        catch {
            return null
        }
    }))
    return results.filter((item): item is NonNullable<typeof item> => item !== null)
}

async function syncMainPathChain(
    fileSystem: SaveFileSystem,
    userDataDirectory: string,
    characterId: string,
    sourceChatId: string,
    targetSaveId: string
): Promise<void> {
    const slots = await readChatStoredManifests(
        fileSystem, userDataDirectory, characterId, sourceChatId
    )
    const byId = new Map(slots.map((item) => [item.manifest.saveId, item.manifest]))
    const childrenByParent = new Map<string, string[]>()
    for (const slot of slots) {
        const parentId = slot.manifest.parentSaveId
        if (!parentId) continue
        const list = childrenByParent.get(parentId) ?? []
        list.push(slot.manifest.saveId)
        childrenByParent.set(parentId, list)
    }

    const ancestors = new Set<string>()
    const visitedAncestors = new Set<string>([targetSaveId])
    let cursor = byId.get(targetSaveId)?.parentSaveId
    while (cursor && !visitedAncestors.has(cursor)) {
        visitedAncestors.add(cursor)
        const parent = byId.get(cursor)
        if (!parent) break
        ancestors.add(parent.saveId)
        cursor = parent.parentSaveId
    }

    const descendants = new Set<string>()
    const queue = [...(childrenByParent.get(targetSaveId) ?? [])]
    while (queue.length > 0) {
        const current = queue.shift()!
        if (descendants.has(current) || current === targetSaveId) continue
        descendants.add(current)
        for (const child of childrenByParent.get(current) ?? []) {
            queue.push(child)
        }
    }

    for (const slot of slots) {
        const saveId = slot.manifest.saveId
        if (saveId === targetSaveId) continue
        if (saveId.startsWith('__risubard_')) continue

        if (ancestors.has(saveId)) {
            if (!slot.manifest.isMainPath && slot.manifest.nodeTag === 'main') continue
            const { isMainPath: _removed, ...rest } = slot.manifest
            await writeManifestAtomically(fileSystem, slot.manifestPath, {
                ...rest,
                nodeTag: 'main',
            })
            continue
        }

        if (descendants.has(saveId)) {
            if (!slot.manifest.isMainPath) continue
            const { isMainPath: _removed, ...next } = slot.manifest
            await writeManifestAtomically(fileSystem, slot.manifestPath, next)
            continue
        }

        if (!slot.manifest.isMainPath && slot.manifest.nodeTag !== 'main') continue
        const next: StoredMemorySaveManifest = { ...slot.manifest }
        delete next.isMainPath
        if (next.nodeTag === 'main') delete next.nodeTag
        await writeManifestAtomically(fileSystem, slot.manifestPath, next)
    }
}

export async function createMemorySaveSlot(input: {
    userDataDirectory: string
    characterId: string
    sourceChatId: string
    saveId: string
    overwrite?: boolean
    storageSchema?: 2 | 3
    sourceChatName: string
    nodeName?: string
    turnCount: number
    latestMessageId?: string
    chatBytes: Uint8Array
    createdAt?: string
    latestEvent?: MemorySaveEventPreview
    parentSaveId?: string
    nodeRole?: StoryNodeRole
    nodeTag?: StoryNodeTag
    memo?: string
    isMainPath?: boolean
}, options: { fileSystem?: SaveFileSystem } = {}): Promise<MemorySaveSlotSummary> {
    const fileSystem = options.fileSystem ?? nodeFs
    const saveId = required(input.saveId, 'saveId')
    const sourceChatId = required(input.sourceChatId, 'sourceChatId')
    const targetSchema: 2 | 3 = input.storageSchema === 3 ? 3 : 2
    let sourceChatName = required(input.sourceChatName, 'sourceChatName', 512)
    let replacedPages: string[] = []
    let existingManifest: StoredMemorySaveManifest | undefined
    if (input.overwrite) {
        const saved = await validatedSave(fileSystem, input)
        if (saved.manifest.sourceChatId !== sourceChatId) {
            throw new Error('Cannot overwrite a save from a different chat')
        }
        existingManifest = saved.manifest
        sourceChatName = saved.manifest.sourceChatName
        replacedPages = await slotStoreHashes(fileSystem, saved.directory)
    }
    const nodeName = input.nodeName !== undefined
        ? parseNodeName(input.nodeName)
        : existingManifest?.nodeName
    const parentSaveId = input.parentSaveId !== undefined
        ? required(input.parentSaveId, 'parentSaveId')
        : existingManifest?.parentSaveId
    if (parentSaveId !== undefined) {
        if (parentSaveId === saveId) {
            throw new Error('A save node cannot be its own parent')
        }
        const parent = await validatedSave(fileSystem, {
            userDataDirectory: input.userDataDirectory,
            characterId: input.characterId,
            saveId: parentSaveId,
        })
        if (parent.manifest.sourceChatId !== sourceChatId) {
            throw new Error('Parent save node must belong to the same chat')
        }
    }
    const nodeRole = input.nodeRole !== undefined
        ? parseNodeRole(input.nodeRole)
        : existingManifest?.nodeRole
    const nodeTag = input.nodeTag !== undefined
        ? parseNodeTag(input.nodeTag)
        : existingManifest?.nodeTag
    const memo = input.memo !== undefined
        ? parseMemo(input.memo).trim()
        : existingManifest?.memo
    const isMainPath = input.isMainPath !== undefined
        ? input.isMainPath
        : existingManifest?.isMainPath
    const store = saveStoreDirectory(
        workspaceFor(input.userDataDirectory, input.characterId, saveId).directory
    )
    // Unchanged pages are already in the store; only new pages are copied.
    const populate = async (staging: string, sourceDirectory: string | null) => {
        const entries = sourceDirectory
            ? await snapshotWorkspaceToStore(fileSystem, sourceDirectory, store)
            : []
        await fileSystem.writeFile(
            join(staging, SAVE_FILES),
            serializeSavedFiles(entries),
            { encoding: 'utf8', flag: 'wx', mode: 0o600 }
        )
    }
    if (!Number.isSafeInteger(input.turnCount) || input.turnCount < 0) {
        throw new Error('turnCount must be a non-negative safe integer')
    }
    if (!(input.chatBytes instanceof Uint8Array)
        || input.chatBytes.byteLength === 0) {
        throw new Error('chatBytes must not be empty')
    }
    const createdAt = input.createdAt ?? new Date().toISOString()
    if (!Number.isFinite(Date.parse(createdAt))) {
        throw new Error('createdAt must be an ISO-compatible date')
    }
    const manifest: StoredMemorySaveManifest = {
        schemaVersion: targetSchema,
        saveId,
        sourceChatId,
        sourceChatName,
        ...(nodeName !== undefined ? { nodeName } : {}),
        createdAt,
        turnCount: input.turnCount,
        ...(input.latestMessageId ? {
            latestMessageId: required(
                input.latestMessageId,
                'latestMessageId'
            ),
        } : {}),
        ...(input.latestEvent
            ? { latestEvent: parseEventPreview(input.latestEvent) }
            : {}),
        ...(parentSaveId ? { parentSaveId } : {}),
        ...(nodeRole ? { nodeRole } : {}),
        ...(nodeTag ? { nodeTag } : {}),
        ...(memo ? { memo } : {}),
        ...(isMainPath ? { isMainPath: true } : {}),
    }
    const destinationChatId = memorySaveWorkspaceId(saveId)
    let receipt: MemoryForkReceipt | undefined
    try {
        const forkInput = {
            userDataDirectory: input.userDataDirectory,
            characterId: required(input.characterId, 'characterId'),
            sourceChatId,
            destinationChatId,
        }
        receipt = input.overwrite
            ? await replaceMemoryWorkspace(forkInput, { fileSystem, populate })
            : await forkMemoryWorkspace({ ...forkInput, mode: 'copy' }, { fileSystem, populate })
        const directory = input.overwrite
            ? resolveMemoryReplacementStaging(
                input.userDataDirectory, input.characterId,
                destinationChatId, receipt.forkToken
            )
            : workspaceFor(input.userDataDirectory, input.characterId, saveId).directory
        if (targetSchema === 3) {
            const chatMessagesManifest = await storeChatToSaveStore(
                fileSystem, input.chatBytes, store
            )
            await fileSystem.writeFile(
                join(directory, SAVE_MESSAGES),
                serializeSavedChatMessages(chatMessagesManifest),
                { encoding: 'utf8', flag: 'wx', mode: 0o600 }
            )
        }
        else {
            await fileSystem.writeFile(
                join(directory, SAVE_CHAT),
                input.chatBytes,
                { flag: 'wx', mode: 0o600 }
            )
        }
        await fileSystem.writeFile(
            join(directory, SAVE_MANIFEST),
            JSON.stringify(manifest),
            { encoding: 'utf8', flag: 'wx', mode: 0o600 }
        )
        await completeMemoryWorkspaceFork({
            userDataDirectory: input.userDataDirectory,
            characterId: input.characterId,
            destinationChatId,
            forkToken: receipt.forkToken,
            action: 'finalize',
        }, { fileSystem })
        if (isMainPath) {
            await syncMainPathChain(
                fileSystem, input.userDataDirectory, input.characterId,
                sourceChatId, saveId
            )
        }
        // Pages only the replaced version used are released; a failure leaves
        // unused pages behind but never damages a slot.
        await releaseStorePages(fileSystem, store, replacedPages,
            await saveSlotDirectories(fileSystem, input.userDataDirectory, input.characterId)
        ).catch(() => undefined)
        return summaryOf(manifest)
    }
    catch (error) {
        if (receipt) {
            await completeMemoryWorkspaceFork({
                userDataDirectory: input.userDataDirectory,
                characterId: input.characterId,
                destinationChatId,
                forkToken: receipt.forkToken,
                action: 'discard',
            }, { fileSystem }).catch(() => undefined)
        }
        throw error
    }
}

export async function listMemorySaveSlots(input: {
    userDataDirectory: string
    characterId: string
    sourceChatId: string
}, options: { fileSystem?: SaveFileSystem } = {}): Promise<MemorySaveSlotSummary[]> {
    const fileSystem = options.fileSystem ?? nodeFs
    const sourceChatId = required(input.sourceChatId, 'sourceChatId')
    const probe = resolveMemoryWorkspace(
        input.userDataDirectory,
        required(input.characterId, 'characterId'),
        'save-list-probe'
    )
    const chatsDirectory = dirname(probe.directory)
    let entries
    try {
        entries = await fileSystem.readdir(chatsDirectory, { withFileTypes: true })
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
    }
    // Every slot of the character is read to find this chat's; read them
    // concurrently instead of one file at a time.
    const read = async (entry: (typeof entries)[number]): Promise<MemorySaveSlotSummary | null> => {
        if (!entry.isDirectory()
            || entry.isSymbolicLink()
            || !entry.name.startsWith(SAVE_DIRECTORY_PREFIX)) return null
        const directory = join(chatsDirectory, entry.name)
        const manifestPath = join(directory, SAVE_MANIFEST)
        const chatPath = join(directory, SAVE_CHAT)
        const messagesPath = join(directory, SAVE_MESSAGES)
        try {
            await safeFile(fileSystem, manifestPath, 'Memory save manifest')
            const manifest = parseManifest(JSON.parse(
                await fileSystem.readFile(manifestPath, 'utf8')
            ))
            if (manifest.schemaVersion === 3) {
                await safeFile(fileSystem, messagesPath, 'Memory save chat messages')
            }
            else {
                await safeFile(fileSystem, chatPath, 'Memory save chat')
            }
            if (manifest.sourceChatId !== sourceChatId) return null
            if (workspaceFor(
                input.userDataDirectory, input.characterId, manifest.saveId
            ).directory !== directory) return null
            return summaryOf(manifest)
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
            if (error instanceof SyntaxError
                || (error instanceof Error
                    && error.message.startsWith('Invalid memory save'))) return null
            throw error
        }
    }
    const summaries = (await Promise.all(entries.map(read)))
        .filter((summary): summary is MemorySaveSlotSummary => summary !== null)
    return summaries.sort((left, right) =>
        right.createdAt.localeCompare(left.createdAt)
        || left.saveId.localeCompare(right.saveId)
    )
}

export async function readMemorySaveChat(input: {
    userDataDirectory: string
    characterId: string
    saveId: string
}, options: { fileSystem?: SaveFileSystem } = {}): Promise<Buffer> {
    const fileSystem = options.fileSystem ?? nodeFs
    const saved = await validatedSave(fileSystem, input)
    if (saved.manifest.schemaVersion === 3) {
        const messagesManifest = parseSavedChatMessages(
            await fileSystem.readFile(saved.messagesPath, 'utf8')
        )
        return restoreChatFromSaveStore(
            fileSystem, messagesManifest, saveStoreDirectory(saved.directory)
        )
    }
    return Buffer.from(await fileSystem.readFile(saved.chatPath))
}

export async function readMemorySavePreview(input: {
    userDataDirectory: string
    characterId: string
    saveId: string
}, options: { fileSystem?: SaveFileSystem } = {}): Promise<Buffer> {
    const fileSystem = options.fileSystem ?? nodeFs
    const saved = await validatedSave(fileSystem, input)
    if (saved.manifest.schemaVersion === 3) {
        const messagesManifest = parseSavedChatMessages(
            await fileSystem.readFile(saved.messagesPath, 'utf8')
        )
        return readPreviewChatFromSaveStore(
            fileSystem, messagesManifest, saveStoreDirectory(saved.directory)
        )
    }
    return Buffer.from(await fileSystem.readFile(saved.chatPath))
}

export async function renameMemorySaveSlot(input: {
    userDataDirectory: string
    characterId: string
    saveId: string
    name: string
}, options: { fileSystem?: SaveFileSystem } = {}): Promise<MemorySaveSlotSummary> {
    return updateMemorySaveSlotMeta({
        userDataDirectory: input.userDataDirectory,
        characterId: input.characterId,
        saveId: input.saveId,
        name: input.name,
    }, options)
}

export async function updateMemorySaveSlotMeta(input: {
    userDataDirectory: string
    characterId: string
    saveId: string
    name?: string | null
    nodeRole?: StoryNodeRole | null
    nodeTag?: StoryNodeTag | null
    memo?: string | null
    parentSaveId?: string | null
    isMainPath?: boolean
}, options: { fileSystem?: SaveFileSystem } = {}): Promise<MemorySaveSlotSummary> {
    const fileSystem = options.fileSystem ?? nodeFs
    const saved = await validatedSave(fileSystem, input)
    const next: StoredMemorySaveManifest = { ...saved.manifest }
    if (input.name !== undefined) {
        if (input.name === null || input.name.trim().length === 0) {
            next.nodeName = ''
        }
        else {
            const trimmed = required(input.name.trim(), 'saved file name', 512)
            next.nodeName = trimmed
            next.sourceChatName = trimmed
        }
    }
    if (input.nodeRole !== undefined) {
        if (input.nodeRole === null) delete next.nodeRole
        else next.nodeRole = parseNodeRole(input.nodeRole)
    }
    if (input.nodeTag !== undefined) {
        if (input.nodeTag === null) delete next.nodeTag
        else next.nodeTag = parseNodeTag(input.nodeTag)
    }
    if (input.memo !== undefined) {
        if (input.memo === null || input.memo.trim().length === 0) delete next.memo
        else next.memo = parseMemo(input.memo).trim()
    }
    if (input.parentSaveId !== undefined) {
        if (input.parentSaveId === null) {
            delete next.parentSaveId
        }
        else {
            const parentId = required(input.parentSaveId, 'parentSaveId')
            if (parentId === saved.manifest.saveId) {
                throw new Error('A save node cannot be its own parent')
            }
            const siblings = await readChatStoredManifests(
                fileSystem, input.userDataDirectory, input.characterId,
                saved.manifest.sourceChatId
            )
            const byId = new Map(siblings.map((item) => [item.manifest.saveId, item.manifest]))
            if (!byId.has(parentId)) {
                throw new Error('Parent save node must belong to the same chat')
            }
            // Reject cycles by walking ancestors of the proposed parent.
            const visited = new Set<string>([saved.manifest.saveId])
            let cursor: string | undefined = parentId
            while (cursor) {
                if (visited.has(cursor)) {
                    throw new Error('Story tree parent link would create a cycle')
                }
                visited.add(cursor)
                cursor = byId.get(cursor)?.parentSaveId
            }
            next.parentSaveId = parentId
        }
    }
    if (input.isMainPath !== undefined) {
        if (input.isMainPath) next.isMainPath = true
        else delete next.isMainPath
    }
    await writeManifestAtomically(fileSystem, saved.manifestPath, next)
    if (input.isMainPath === true) {
        await syncMainPathChain(
            fileSystem, input.userDataDirectory, input.characterId,
            saved.manifest.sourceChatId, saved.manifest.saveId
        )
    }
    return summaryOf(next)
}

export async function syncMemorySaveChatName(input: {
    userDataDirectory: string
    characterId: string
    sourceChatId: string
    previousChatName: string
    nextChatName: string
}, options: { fileSystem?: SaveFileSystem } = {}): Promise<{ updatedCount: number }> {
    const fileSystem = options.fileSystem ?? nodeFs
    const characterId = required(input.characterId, 'characterId')
    const sourceChatId = required(input.sourceChatId, 'sourceChatId')
    const previousName = required(input.previousChatName, 'previousChatName', 512).trim()
    const nextName = required(input.nextChatName, 'nextChatName', 512).trim()
    if (previousName === nextName) return { updatedCount: 0 }
    const slots = await readChatStoredManifests(
        fileSystem, input.userDataDirectory, characterId, sourceChatId
    )
    let updatedCount = 0
    for (const slot of slots) {
        const current = slot.manifest
        let next: StoredMemorySaveManifest | undefined
        if (current.nodeName === undefined) {
            const trimmedSource = current.sourceChatName.trim()
            const isLegacyUnnamed = trimmedSource === previousName
                || (current.nodeRole === 'auto_tip' && LEGACY_AUTO_TIP_NAME_RE.test(trimmedSource))
            next = isLegacyUnnamed
                ? { ...current, nodeName: '', sourceChatName: nextName }
                : { ...current, nodeName: trimmedSource }
        }
        else if (current.nodeName === '' && current.sourceChatName !== nextName) {
            next = { ...current, sourceChatName: nextName }
        }
        if (next) {
            await writeManifestAtomically(fileSystem, slot.manifestPath, next)
            updatedCount += 1
        }
    }
    return { updatedCount }
}

export async function deleteMemorySaveNode(input: {
    userDataDirectory: string
    characterId: string
    saveId: string
    mode?: 'single' | 'subtree'
}, options: { fileSystem?: SaveFileSystem } = {}): Promise<{
    deletedIds: string[]
    reparented: Array<{ saveId: string; parentSaveId?: string }>
}> {
    const fileSystem = options.fileSystem ?? nodeFs
    const mode = input.mode ?? 'single'
    const saved = await validatedSave(fileSystem, input)
    const store = saveStoreDirectory(saved.directory)
    const siblings = await readChatStoredManifests(
        fileSystem, input.userDataDirectory, input.characterId,
        saved.manifest.sourceChatId
    )
    if (mode === 'subtree') {
        const childrenByParent = new Map<string, typeof siblings>()
        for (const item of siblings) {
            if (!item.manifest.parentSaveId) continue
            const list = childrenByParent.get(item.manifest.parentSaveId) ?? []
            list.push(item)
            childrenByParent.set(item.manifest.parentSaveId, list)
        }
        const toDelete: typeof siblings = []
        const seen = new Set<string>()
        const queue = [saved.manifest.saveId]
        const byId = new Map(siblings.map((item) => [item.manifest.saveId, item]))
        while (queue.length > 0) {
            const currentId = queue.shift()!
            if (seen.has(currentId)) continue
            seen.add(currentId)
            const entry = byId.get(currentId)
            if (entry) toDelete.push(entry)
            for (const child of childrenByParent.get(currentId) ?? []) {
                queue.push(child.manifest.saveId)
            }
        }
        const candidateHashes: string[] = []
        const deletedIds: string[] = []
        for (const entry of toDelete) {
            candidateHashes.push(...await slotStoreHashes(fileSystem, entry.directory))
            await fileSystem.rm(entry.directory, { recursive: true, force: false })
            deletedIds.push(entry.manifest.saveId)
        }
        await releaseStorePages(fileSystem, store, candidateHashes,
            await saveSlotDirectories(fileSystem, input.userDataDirectory, input.characterId)
        ).catch(() => undefined)
        return { deletedIds, reparented: [] }
    }

    // Single-node delete: reparent direct children to the deleted node's parent.
    const reparented: Array<{ saveId: string; parentSaveId?: string }> = []
    for (const item of siblings) {
        if (item.manifest.parentSaveId !== saved.manifest.saveId) continue
        const next: StoredMemorySaveManifest = { ...item.manifest }
        if (saved.manifest.parentSaveId) {
            next.parentSaveId = saved.manifest.parentSaveId
        }
        else {
            delete next.parentSaveId
        }
        await writeManifestAtomically(fileSystem, item.manifestPath, next)
        reparented.push({
            saveId: item.manifest.saveId,
            ...(next.parentSaveId ? { parentSaveId: next.parentSaveId } : {}),
        })
    }
    if (saved.manifest.isMainPath && saved.manifest.parentSaveId) {
        const parent = siblings.find(
            (item) => item.manifest.saveId === saved.manifest.parentSaveId
        )
        if (parent) {
            await writeManifestAtomically(fileSystem, parent.manifestPath, {
                ...parent.manifest,
                isMainPath: true,
            })
        }
    }
    const pages = await slotStoreHashes(fileSystem, saved.directory)
    await fileSystem.rm(saved.directory, { recursive: true, force: false })
    await releaseStorePages(fileSystem, store, pages,
        await saveSlotDirectories(fileSystem, input.userDataDirectory, input.characterId)
    ).catch(() => undefined)
    return { deletedIds: [saved.manifest.saveId], reparented }
}

export async function deleteMemorySaveSlot(input: {
    userDataDirectory: string
    characterId: string
    saveId: string
}, options: { fileSystem?: SaveFileSystem } = {}): Promise<void> {
    await deleteMemorySaveNode({ ...input, mode: 'single' }, options)
}

export async function prepareMemorySaveLoad(input: {
    userDataDirectory: string
    characterId: string
    saveId: string
    destinationChatId: string
}, options: { fileSystem?: SaveFileSystem } = {}): Promise<{
    chatBytes: Buffer
    save: MemorySaveSlotSummary
    fork: MemoryForkReceipt
}> {
    const fileSystem = options.fileSystem ?? nodeFs
    const sourceChatId = memorySaveWorkspaceId(input.saveId)
    const saved = await validatedSave(fileSystem, input)
    const manifest = saved.manifest
    const store = saveStoreDirectory(saved.directory)
    const chatBytes = manifest.schemaVersion === 3
        ? await restoreChatFromSaveStore(
            fileSystem,
            parseSavedChatMessages(
                await fileSystem.readFile(saved.messagesPath, 'utf8')
            ),
            store
        )
        : Buffer.from(await fileSystem.readFile(saved.chatPath))
    const pages = manifest.schemaVersion >= 2
        ? parseSavedFiles(await fileSystem.readFile(
            join(saved.directory, SAVE_FILES), 'utf8'
        ))
        : null
    const fork = await replaceMemoryWorkspace({
        userDataDirectory: input.userDataDirectory,
        characterId: required(input.characterId, 'characterId'),
        sourceChatId,
        destinationChatId: required(
            input.destinationChatId, 'destinationChatId'
        ),
    }, {
        fileSystem: fileSystem as typeof nodeFs,
        ...(pages ? {
            populate: (staging: string) => restoreWorkspaceFromStore(
                fileSystem, pages, store, staging
            ),
        } : {}),
    })
    try {
        if (!pages) {
            const destinationDirectory = resolveMemoryReplacementStaging(
                input.userDataDirectory,
                input.characterId,
                input.destinationChatId,
                fork.forkToken
            )
            await fileSystem.rm(join(destinationDirectory, SAVE_MANIFEST), {
                force: false,
            })
            await fileSystem.rm(join(destinationDirectory, SAVE_CHAT), {
                force: false,
            })
        }
        return { chatBytes, save: summaryOf(manifest), fork }
    }
    catch (error) {
        await completeMemoryWorkspaceFork({
            userDataDirectory: input.userDataDirectory,
            characterId: input.characterId,
            destinationChatId: input.destinationChatId,
            forkToken: fork.forkToken,
            action: 'discard',
        }).catch(() => undefined)
        throw error
    }
}
