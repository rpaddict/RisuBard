require('sucrase/register/ts')

const {
    createMarkdownNarrativeWiki,
} = require('./risubard-markdown-wiki.ts')
const {
    completeMemoryWorkspaceFork,
    forkMemoryWorkspace,
    removeRebootMemoryWorkspace,
    replaceMemoryWorkspace,
} = require('./risubard-memory-fork.ts')
const {
    createMemorySaveSlot,
    deleteMemorySaveNode,
    deleteMemorySaveSlot,
    listMemorySaveSlots,
    memorySaveWorkspaceId,
    prepareMemorySaveLoad,
    readMemorySavePreview,
    renameMemorySaveSlot,
    syncMemorySaveChatName,
    updateMemorySaveSlotMeta,
} = require('./risubard-memory-save.ts')
const { revealLocalFile } = require('./reveal-local-file.cjs')
const { inheritWikiWorkspace, importWikiWorkspace } = require('./risubard-wiki-transfer.ts')

function createRuntimeMemoryService(userDataDirectory, options = {}) {
    const wiki = createMarkdownNarrativeWiki(userDataDirectory)
    const revealFile = options.revealFile || revealLocalFile
    const forkWorkspace = options.forkWorkspace || forkMemoryWorkspace
    const completeForkWorkspace = options.completeForkWorkspace
        || completeMemoryWorkspaceFork
    const replaceWorkspace = options.replaceWorkspace || replaceMemoryWorkspace
    const removeRebootWorkspace = options.removeRebootWorkspace
        || removeRebootMemoryWorkspace
    const createSaveSlot = options.createSaveSlot || createMemorySaveSlot
    const listSaveSlots = options.listSaveSlots || listMemorySaveSlots
    const prepareSaveLoad = options.prepareSaveLoad || prepareMemorySaveLoad
    const previewSaveSlot = options.previewSaveSlot || readMemorySavePreview
    const renameSaveSlot = options.renameSaveSlot || renameMemorySaveSlot
    const syncSaveChatName = options.syncSaveChatName || syncMemorySaveChatName
    const updateSaveMeta = options.updateSaveMeta || updateMemorySaveSlotMeta
    const deleteSaveSlot = options.deleteSaveSlot || deleteMemorySaveSlot
    const deleteSaveNode = options.deleteSaveNode || deleteMemorySaveNode
    // Per-workspace reader/writer lanes: a write waits for every earlier
    // operation; a read waits only for earlier writes, so views and save
    // copies of the same chat do not queue behind each other.
    const queues = new Map()
    // Saves of one character share a page store; releasing unused pages must
    // not race another save that is still adding pages.
    const SAVE_STORE_LANE = '\u0000save-store'
    const scheduled = (readPairs, writePairs, operation) => {
        const keyOf = (pair) => JSON.stringify(pair)
        const writeKeys = [...new Set(writePairs.map(keyOf))].sort()
        const readKeys = [...new Set(readPairs.map(keyOf))]
            .filter((key) => !writeKeys.includes(key)).sort()
        const laneFor = (key) => {
            let lane = queues.get(key)
            if (!lane) {
                lane = { write: null, reads: new Set() }
                queues.set(key, lane)
            }
            return lane
        }
        const previous = []
        for (const key of writeKeys) {
            const lane = laneFor(key)
            if (lane.write) previous.push(lane.write)
            previous.push(...lane.reads)
        }
        for (const key of readKeys) {
            const lane = laneFor(key)
            if (lane.write) previous.push(lane.write)
        }
        const current = Promise.all(previous).then(operation)
        const settled = current.then(() => undefined, () => undefined)
        for (const key of writeKeys) {
            const lane = laneFor(key)
            lane.write = settled
            lane.reads = new Set()
        }
        for (const key of readKeys) laneFor(key).reads.add(settled)
        settled.then(() => {
            for (const key of [...writeKeys, ...readKeys]) {
                const lane = queues.get(key)
                if (!lane) continue
                lane.reads.delete(settled)
                if (lane.write === settled) lane.write = null
                if (!lane.write && lane.reads.size === 0) queues.delete(key)
            }
        })
        return current
    }
    const serializedMany = (pairs, operation) => scheduled([], pairs, operation)
    const serialized = (characterId, chatId, operation) => serializedMany(
        [[characterId, chatId]],
        operation
    )
    const readSerialized = (characterId, chatId, operation) => scheduled(
        [[characterId, chatId]],
        [],
        operation
    )
    return {
        inheritWiki: (input) => serializedMany([
            [input.characterId, input.sourceChatId],
            [input.characterId, input.destinationChatId],
        ], () => inheritWikiWorkspace({ userDataDirectory, ...input })),
        importWiki: (input) => serialized(input.characterId, input.chatId, async () => {
            try { return await importWikiWorkspace({ userDataDirectory, ...input }) }
            finally { wiki.invalidateCache(input.characterId, input.chatId) }
        }),
        forkMemory: (input) => serializedMany([
            [input.characterId, input.sourceChatId],
            [input.destinationCharacterId || input.characterId,
                input.destinationChatId],
        ], () => forkWorkspace({
            userDataDirectory,
            ...input,
        })),
        replaceMemory: (input) => serializedMany([
            [input.characterId, input.sourceChatId],
            [input.characterId, input.destinationChatId],
        ], () => replaceWorkspace({ userDataDirectory, ...input })),
        removeRebootMemory: (input) => serialized(
            input.characterId,
            input.chatId,
            async () => {
                const removed = await removeRebootWorkspace({
                    userDataDirectory,
                    ...input,
                })
                wiki.invalidateCache(input.characterId, input.chatId)
                return removed
            }
        ),
        completeMemoryFork: (input) => serialized(
            input.characterId,
            input.destinationChatId,
            async () => {
                const completed = await completeForkWorkspace({
                    userDataDirectory,
                    ...input,
                })
                wiki.invalidateCache(
                    input.characterId,
                    input.destinationChatId
                )
                return completed
            }
        ),
        createMemorySave: (input) => scheduled([
            [input.characterId, input.sourceChatId],
        ], [
            [input.characterId, memorySaveWorkspaceId(input.saveId)],
            [input.characterId, SAVE_STORE_LANE],
        ], async () => {
            const latest = await wiki.latestActiveEvent(
                input.characterId,
                input.sourceChatId
            )
            const excerpt = latest?.content
                .replace(/^#\s+[^\r\n]+\r?\n*/, '')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 500)
            return createSaveSlot({
                userDataDirectory,
                ...input,
                ...(latest ? {
                    latestEvent: {
                        title: latest.title,
                        excerpt: excerpt || latest.title,
                    },
                } : {}),
            })
        }),
        listMemorySaves: (input) => listSaveSlots({
            userDataDirectory,
            ...input,
        }),
        previewMemorySave: (input) => serialized(
            input.characterId,
            memorySaveWorkspaceId(input.saveId),
            () => previewSaveSlot({ userDataDirectory, ...input })
        ),
        renameMemorySave: (input) => serialized(
            input.characterId,
            memorySaveWorkspaceId(input.saveId),
            () => renameSaveSlot({ userDataDirectory, ...input })
        ),
        updateMemorySaveMeta: (input) => serializedMany([
            [input.characterId, memorySaveWorkspaceId(input.saveId)],
            [input.characterId, SAVE_STORE_LANE],
        ], () => updateSaveMeta({ userDataDirectory, ...input })),
        syncMemorySaveChatName: (input) => serializedMany([
            [input.characterId, input.sourceChatId],
            [input.characterId, SAVE_STORE_LANE],
        ], () => syncSaveChatName({ userDataDirectory, ...input })),
        deleteMemorySave: (input) => serializedMany([
            [input.characterId, memorySaveWorkspaceId(input.saveId)],
            [input.characterId, SAVE_STORE_LANE],
        ], () => deleteSaveSlot({ userDataDirectory, ...input })),
        deleteMemorySaveNode: (input) => serializedMany([
            [input.characterId, memorySaveWorkspaceId(input.saveId)],
            [input.characterId, SAVE_STORE_LANE],
        ], () => deleteSaveNode({ userDataDirectory, ...input })),
        prepareMemorySaveLoad: (input) => serializedMany([
            [input.characterId, memorySaveWorkspaceId(input.saveId)],
            [input.characterId, input.destinationChatId],
            [input.characterId, SAVE_STORE_LANE],
        ], () => prepareSaveLoad({
            userDataDirectory,
            ...input,
        })),
        inquireNarrative: (input) => readSerialized(
            input.characterId,
            input.chatId,
            () => wiki.inquire(input)
        ),
        embeddingCatalog: (input) => readSerialized(
            input.characterId,
            input.chatId,
            () => wiki.embeddingCatalog(input)
        ),
        saveMarkdownWikiTurn: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.saveConfirmedTurn(input)
        ),
        saveCanonicalWikiDocument: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.saveCanonicalDocument(input)
        ),
        reviewCanonicalWikiDocument: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.reviewCanonicalDocument(input)
        ),
        beginBardChatUndo: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.beginBardChatUndo(input)
        ),
        finalizeBardChatUndo: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.finalizeBardChatUndo(input)
        ),
        getBardChatUndoStatus: (input) => readSerialized(
            input.characterId,
            input.chatId,
            () => wiki.getBardChatUndoStatus(input)
        ),
        restoreBardChatUndo: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.restoreBardChatUndo(input)
        ),
        saveManualWikiDocument: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.saveManualDocument(input)
        ),
        replaceWikiText: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.replaceAllText(input)
        ),
        setWikiDocumentContextMode: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.setDocumentContextMode(input)
        ),
        setWikiDocumentGrade: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.setDocumentGrade(input)
        ),
        setWikiEventStoryTimes: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.setEventStoryTimes(input)
        ),
        trashWikiDocument: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.trashDocument(input)
        ),
        retractWikiEvent: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.retractEvent(input)
        ),
        retractWikiEventsBySourceMessages: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.retractEventsBySourceMessages(input)
        ),
        revealWikiDocument: (input) => serialized(
            input.characterId,
            input.chatId,
            async () => {
                revealFile(await wiki.resolveDocumentFile(input))
                return { ok: true }
            }
        ),
        beginWikiRebootBatch: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.beginRebootBatch(input)
        ),
        recordWikiRebootBatch: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.recordRebootBatchReceipt(input)
        ),
        recoverWikiRebootBatch: (input) => serialized(
            input.characterId,
            input.chatId,
            async () => ({ receipt: await wiki.recoverRebootBatch(input) })
        ),
        completeWikiRebootBatch: (input) => serialized(
            input.characterId,
            input.chatId,
            () => wiki.completeRebootBatch(input)
        ),
        loadCatalog: (characterId, chatId) => readSerialized(characterId, chatId,
            () => wiki.loadCatalog(characterId, chatId)),
        readDocumentBodies: (characterId, chatId, documentIds) => readSerialized(characterId, chatId,
            () => wiki.readDocumentBodies(characterId, chatId, documentIds)),
        searchDocumentIds: (characterId, chatId, query) => readSerialized(characterId, chatId,
            () => wiki.searchDocumentIds(characterId, chatId, query)),
        storySummaries: (characterId, chatId) => readSerialized(characterId, chatId,
            () => wiki.storySummaries(characterId, chatId)),
        warmWiki: (characterId, chatId) => readSerialized(characterId, chatId,
            () => wiki.warm(characterId, chatId)),
        async loadView(characterId, chatId) {
            return readSerialized(characterId, chatId, async () => {
                return wiki.loadView(characterId, chatId)
            })
        },
    }
}

module.exports = {
    createRuntimeMemoryService,
}
