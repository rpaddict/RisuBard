import * as nodeFs from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { Packr, Unpackr } from 'msgpackr'

// Content-addressed page store for save slots. A slot lists its files as
// { path, hash }; unchanged pages are shared between slots, so a save only
// copies pages written since the previous one. Schema v3 also stores chat
// shells and individual messages as deduplicated blobs in the same store.

export const SAVE_FILES = 'risubard-save-files.json'
export const SAVE_MESSAGES = 'risubard-save-messages.json'
const EXCLUDED_NAMES = new Set(['.risubard-snapshots', '.risubard-history', '.risubard-recovery'])
const HASH_PATTERN = /^[0-9a-f]{64}$/

const chatPacker = new Packr({ useRecords: false })
const chatUnpacker = new Unpackr({
    int64AsType: 'number',
    useRecords: false,
})

export interface SavedFileEntry {
    path: string
    hash: string
    size: number
}

export interface SavedBlobRef {
    hash: string
    size: number
}

export interface SavedChatMessagesManifest {
    schemaVersion: 1
    shell: SavedBlobRef
    messages: SavedBlobRef[]
}

export type SaveStoreFileSystem = Pick<
    typeof nodeFs,
    'lstat' | 'mkdir' | 'readdir' | 'readFile' | 'rename' | 'rm' | 'writeFile'
>

type HashedFile = { signature: string; hash: string; size: number }
// Absolute source path -> last hash, keyed by its stat stamp.
const hashedFiles = new Map<string, HashedFile>()
// Store directory -> blobs known to exist (written or verified here).
const knownBlobs = new Map<string, Set<string>>()
// Slot file list path -> referenced hashes, keyed by its stat stamp.
const slotReferences = new Map<string, { signature: string; hashes: Set<string> }>()

const stamp = (status: Awaited<ReturnType<SaveStoreFileSystem['lstat']>>) =>
    `${status.mtimeMs}:${status.ctimeMs}:${status.size}:${status.ino}`

/** Store shared by every save slot of one character: characters/<id>/save-store. */
export function saveStoreDirectory(slotWorkspaceDirectory: string): string {
    return join(dirname(dirname(slotWorkspaceDirectory)), 'save-store')
}

function blobPath(store: string, hash: string): string {
    if (!HASH_PATTERN.test(hash)) throw new Error('Invalid memory save page hash')
    return join(store, hash.slice(0, 2), hash)
}

function knownIn(store: string): Set<string> {
    let known = knownBlobs.get(store)
    if (!known) {
        known = new Set()
        knownBlobs.set(store, known)
    }
    return known
}

async function blobExists(
    fileSystem: SaveStoreFileSystem,
    store: string,
    hash: string
): Promise<boolean> {
    if (knownIn(store).has(hash)) return true
    try {
        const status = await fileSystem.lstat(blobPath(store, hash))
        if (status.isSymbolicLink() || !status.isFile()) {
            throw new Error('Memory save page store is unsafe')
        }
        knownIn(store).add(hash)
        return true
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
        throw error
    }
}

// Identical files in one workspace hash to the same page; write it once.
const pendingBlobs = new Map<string, Promise<void>>()

function writeBlob(
    fileSystem: SaveStoreFileSystem,
    store: string,
    hash: string,
    contents: Uint8Array
): Promise<void> {
    const target = blobPath(store, hash)
    const pending = pendingBlobs.get(target)
    if (pending) return pending
    const write = writeBlobOnce(fileSystem, store, hash, contents)
        .finally(() => pendingBlobs.delete(target))
    pendingBlobs.set(target, write)
    return write
}

async function writeBlobOnce(
    fileSystem: SaveStoreFileSystem,
    store: string,
    hash: string,
    contents: Uint8Array
): Promise<void> {
    const target = blobPath(store, hash)
    await fileSystem.mkdir(dirname(target), { recursive: true })
    const temporary = `${target}.${randomUUID()}.tmp`
    await fileSystem.writeFile(temporary, contents, { flag: 'wx', mode: 0o600 })
    try {
        await fileSystem.rename(temporary, target)
    }
    catch (error) {
        await fileSystem.rm(temporary, { force: true }).catch(() => undefined)
        throw error
    }
    knownIn(store).add(hash)
}

/**
 * Records every file of a workspace in the store and returns its file list.
 * Files whose stat stamp is unchanged since the last save are not reread.
 */
export async function snapshotWorkspaceToStore(
    fileSystem: SaveStoreFileSystem,
    sourceDirectory: string,
    store: string
): Promise<SavedFileEntry[]> {
    const entries: SavedFileEntry[] = []
    const walk = async (directory: string, prefix: string): Promise<void> => {
        const names = await fileSystem.readdir(directory, { withFileTypes: true })
        await Promise.all(names.map(async (entry) => {
            if (EXCLUDED_NAMES.has(entry.name)) return
            const path = join(directory, entry.name)
            const relativePath = `${prefix}${entry.name}`
            const status = await fileSystem.lstat(path)
            if (status.isSymbolicLink()) {
                throw new Error('Memory save source contains a symbolic link')
            }
            if (status.isDirectory()) {
                await walk(path, `${relativePath}/`)
                return
            }
            if (!status.isFile()) {
                throw new Error('Memory save source contains a non-regular file')
            }
            const signature = stamp(status)
            const cached = hashedFiles.get(path)
            if (cached?.signature === signature
                && await blobExists(fileSystem, store, cached.hash)) {
                entries.push({ path: relativePath, hash: cached.hash, size: cached.size })
                return
            }
            const contents = await fileSystem.readFile(path)
            const hash = createHash('sha256').update(contents).digest('hex')
            if (!await blobExists(fileSystem, store, hash)) {
                await writeBlob(fileSystem, store, hash, contents)
            }
            hashedFiles.set(path, { signature, hash, size: contents.byteLength })
            entries.push({ path: relativePath, hash, size: contents.byteLength })
        }))
    }
    await walk(sourceDirectory, '')
    return entries.sort((left, right) =>
        left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
}

export function parseSavedFiles(text: string): SavedFileEntry[] {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null
        || (value as { schemaVersion?: unknown }).schemaVersion !== 1
        || !Array.isArray((value as { files?: unknown }).files)) {
        throw new Error('Invalid memory save file list')
    }
    const seen = new Set<string>()
    return (value as { files: unknown[] }).files.map((item) => {
        const entry = item as Partial<SavedFileEntry>
        const segments = typeof entry.path === 'string' ? entry.path.split('/') : []
        if (segments.length === 0
            || segments.some((segment) => segment === '' || segment === '.'
                || segment === '..' || /[\\:\0]/.test(segment))
            || typeof entry.hash !== 'string' || !HASH_PATTERN.test(entry.hash)
            || !Number.isSafeInteger(entry.size) || (entry.size as number) < 0
            || seen.has(entry.path as string)) {
            throw new Error('Invalid memory save file list')
        }
        seen.add(entry.path as string)
        return { path: entry.path as string, hash: entry.hash, size: entry.size as number }
    })
}

export function serializeSavedFiles(entries: readonly SavedFileEntry[]): string {
    return JSON.stringify({ schemaVersion: 1, files: entries })
}

/** Rebuilds a workspace from a slot's file list, verifying every page. */
export async function restoreWorkspaceFromStore(
    fileSystem: SaveStoreFileSystem,
    entries: readonly SavedFileEntry[],
    store: string,
    destination: string
): Promise<void> {
    for (const entry of entries) {
        const contents = await fileSystem.readFile(blobPath(store, entry.hash))
        if (contents.byteLength !== entry.size
            || createHash('sha256').update(contents).digest('hex') !== entry.hash) {
            throw new Error('Memory save page is damaged')
        }
        const target = join(destination, ...entry.path.split('/'))
        await fileSystem.mkdir(dirname(target), { recursive: true })
        await fileSystem.writeFile(target, contents, { flag: 'wx' })
    }
}

async function writeDeduplicatedBlob(
    fileSystem: SaveStoreFileSystem,
    store: string,
    contents: Uint8Array
): Promise<SavedBlobRef> {
    const hash = createHash('sha256').update(contents).digest('hex')
    if (!await blobExists(fileSystem, store, hash)) {
        await writeBlob(fileSystem, store, hash, contents)
    }
    return { hash, size: contents.byteLength }
}

async function readVerifiedBlob(
    fileSystem: SaveStoreFileSystem,
    store: string,
    ref: SavedBlobRef,
    label: string
): Promise<Buffer> {
    const contents = await fileSystem.readFile(blobPath(store, ref.hash))
    if (contents.byteLength !== ref.size
        || createHash('sha256').update(contents).digest('hex') !== ref.hash) {
        throw new Error(`${label} is damaged`)
    }
    return Buffer.from(contents)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseBlobRef(value: unknown, label: string): SavedBlobRef {
    if (!isPlainObject(value)
        || typeof value.hash !== 'string'
        || !HASH_PATTERN.test(value.hash)
        || !Number.isSafeInteger(value.size)
        || (value.size as number) < 0) {
        throw new Error(`Invalid ${label}`)
    }
    return { hash: value.hash, size: value.size as number }
}

/**
 * Splits a msgpack-encoded Chat into its metadata shell and individual
 * message blobs in the character's shared save-store.
 */
export async function storeChatToSaveStore(
    fileSystem: SaveStoreFileSystem,
    chatBytes: Uint8Array,
    store: string
): Promise<SavedChatMessagesManifest> {
    const decoded: unknown = chatUnpacker.unpack(chatBytes)
    if (!isPlainObject(decoded) || !Array.isArray(decoded.message)) {
        throw new Error('Invalid memory save chat snapshot')
    }
    const { message: rawMessages, ...shellObj } = decoded
    const shellBytes = chatPacker.pack(shellObj)
    const shell = await writeDeduplicatedBlob(fileSystem, store, shellBytes)
    const messages: SavedBlobRef[] = []
    for (const item of rawMessages) {
        const packed = chatPacker.pack(item)
        messages.push(await writeDeduplicatedBlob(fileSystem, store, packed))
    }
    return { schemaVersion: 1, shell, messages }
}

export function parseSavedChatMessages(text: string): SavedChatMessagesManifest {
    const value: unknown = JSON.parse(text)
    if (!isPlainObject(value)
        || value.schemaVersion !== 1
        || !Array.isArray(value.messages)) {
        throw new Error('Invalid memory save chat message list')
    }
    const shell = parseBlobRef(value.shell, 'memory save chat shell')
    const messages = value.messages.map((item) =>
        parseBlobRef(item, 'memory save message entry')
    )
    return { schemaVersion: 1, shell, messages }
}

export function serializeSavedChatMessages(
    manifest: SavedChatMessagesManifest
): string {
    return JSON.stringify(manifest)
}

export function chatMessageManifestHashes(
    manifest: SavedChatMessagesManifest
): string[] {
    return [manifest.shell.hash, ...manifest.messages.map((entry) => entry.hash)]
}

/** Reassembles a full msgpack-encoded Chat from deduplicated store blobs. */
export async function restoreChatFromSaveStore(
    fileSystem: SaveStoreFileSystem,
    manifest: SavedChatMessagesManifest,
    store: string
): Promise<Buffer> {
    const shellBytes = await readVerifiedBlob(
        fileSystem, store, manifest.shell, 'Memory save chat shell'
    )
    const shell: unknown = chatUnpacker.unpack(shellBytes)
    if (!isPlainObject(shell)) {
        throw new Error('Memory save chat shell is damaged')
    }
    const messages: unknown[] = []
    for (const ref of manifest.messages) {
        const bytes = await readVerifiedBlob(
            fileSystem, store, ref, 'Memory save message'
        )
        messages.push(chatUnpacker.unpack(bytes))
    }
    return Buffer.from(chatPacker.pack({ ...shell, message: messages }))
}

/**
 * Reads only the latest visible user and char messages from the tail of a v3
 * slot for fast O(1) preview without hydrating the whole conversation.
 */
export async function readPreviewChatFromSaveStore(
    fileSystem: SaveStoreFileSystem,
    manifest: SavedChatMessagesManifest,
    store: string
): Promise<Buffer> {
    const latestByRole = new Map<'user' | 'char', { index: number; message: Record<string, unknown> }>()
    for (let index = manifest.messages.length - 1; index >= 0; index -= 1) {
        const bytes = await readVerifiedBlob(
            fileSystem, store, manifest.messages[index], 'Memory save message'
        )
        const decoded: unknown = chatUnpacker.unpack(bytes)
        if (!isPlainObject(decoded)
            || (decoded.role !== 'user' && decoded.role !== 'char')
            || typeof decoded.data !== 'string'
            || decoded.isComment
            || decoded.disabled) {
            continue
        }
        const role = decoded.role as 'user' | 'char'
        if (!latestByRole.has(role)) {
            latestByRole.set(role, { index, message: decoded })
        }
        if (latestByRole.size === 2) break
    }
    const previewMessages = [...latestByRole.values()]
        .sort((left, right) => left.index - right.index)
        .map((entry) => entry.message)
    return Buffer.from(chatPacker.pack({ message: previewMessages }))
}

async function referencedFileHashes(
    fileSystem: SaveStoreFileSystem,
    filesPath: string
): Promise<Set<string>> {
    let status: Awaited<ReturnType<SaveStoreFileSystem['lstat']>>
    try {
        status = await fileSystem.lstat(filesPath)
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set()
        throw error
    }
    const cached = slotReferences.get(filesPath)
    if (cached?.signature === stamp(status)) return cached.hashes
    const hashes = new Set(parseSavedFiles(
        await fileSystem.readFile(filesPath, 'utf8')
    ).map((entry) => entry.hash))
    slotReferences.set(filesPath, { signature: stamp(status), hashes })
    return hashes
}

async function referencedMessageHashes(
    fileSystem: SaveStoreFileSystem,
    messagesPath: string
): Promise<Set<string>> {
    let status: Awaited<ReturnType<SaveStoreFileSystem['lstat']>>
    try {
        status = await fileSystem.lstat(messagesPath)
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set()
        throw error
    }
    const cached = slotReferences.get(messagesPath)
    if (cached?.signature === stamp(status)) return cached.hashes
    const hashes = new Set(chatMessageManifestHashes(parseSavedChatMessages(
        await fileSystem.readFile(messagesPath, 'utf8')
    )))
    slotReferences.set(messagesPath, { signature: stamp(status), hashes })
    return hashes
}

/**
 * Removes candidate pages that no slot in `slotDirectories` references.
 * Only pages a replaced or deleted slot used are candidates, so the cost
 * follows what changed rather than the size of the store.
 */
export async function releaseStorePages(
    fileSystem: SaveStoreFileSystem,
    store: string,
    candidates: Iterable<string>,
    slotDirectories: readonly string[]
): Promise<void> {
    const pending = new Set(candidates)
    if (pending.size === 0) return
    for (const directory of slotDirectories) {
        for (const hash of await referencedFileHashes(fileSystem, join(directory, SAVE_FILES))) {
            pending.delete(hash)
        }
        if (pending.size === 0) return
        for (const hash of await referencedMessageHashes(fileSystem, join(directory, SAVE_MESSAGES))) {
            pending.delete(hash)
        }
        if (pending.size === 0) return
    }
    for (const hash of pending) {
        await fileSystem.rm(blobPath(store, hash), { force: true })
        knownIn(store).delete(hash)
    }
}
