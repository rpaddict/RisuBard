import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { Packr, Unpackr } from 'msgpackr'
import {
    createMemorySaveSlot,
    deleteMemorySaveNode,
    listMemorySaveSlots,
    prepareMemorySaveLoad,
    readMemorySavePreview,
    syncMemorySaveChatName,
    updateMemorySaveSlotMeta,
} from './risubard-memory-save'
import { completeMemoryWorkspaceFork } from './risubard-memory-fork'
import { resolveMemoryWorkspace } from './risubard-memory-workspace'
import { saveStoreDirectory } from './risubard-memory-save-store'

const packer = new Packr({ useRecords: false })
const unpacker = new Unpackr({ int64AsType: 'number', useRecords: false })

const roots: string[] = []

async function createRoot(): Promise<string> {
    const root = await fs.mkdtemp(join(tmpdir(), 'risubard-story-tree-'))
    roots.push(root)
    return root
}

async function listBlobFiles(storeDir: string): Promise<string[]> {
    const files: string[] = []
    let buckets
    try {
        buckets = await fs.readdir(storeDir, { withFileTypes: true })
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
    }
    for (const bucket of buckets) {
        if (!bucket.isDirectory()) continue
        const entries = await fs.readdir(join(storeDir, bucket.name), { withFileTypes: true })
        for (const entry of entries) {
            if (entry.isFile()) files.push(join(storeDir, bucket.name, entry.name))
        }
    }
    return files
}

function packChat(messages: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): Buffer {
    return Buffer.from(packer.pack({
        id: 'chat-main',
        name: '모험 챗',
        note: '',
        localLore: [],
        scriptstate: { hp: 100 },
        ...extra,
        message: messages,
    }))
}

afterEach(async () => {
    while (roots.length > 0) {
        await fs.rm(roots.pop()!, { recursive: true, force: true })
    }
})

describe('Story Tree schemaVersion 3 save store and tree operations', () => {
    test('deduplicates shared messages across branches and restores exact chat and wiki', async () => {
        const root = await createRoot()
        const source = resolveMemoryWorkspace(root, 'char-1', 'chat-main')
        const scenePath = join(source.directory, 'wiki', 'current-scene.md')
        await fs.mkdir(dirname(scenePath), { recursive: true })
        await fs.writeFile(scenePath, '# 성문 앞\n경비병이 길을 막았다.\n', 'utf8')

        const sharedMessages = Array.from({ length: 10 }, (_, index) => ({
            role: index % 2 === 0 ? 'user' : 'char',
            chatId: `m-${index}`,
            data: `공통 대화 ${index}`,
        }))

        const rootSlot = await createMemorySaveSlot({
            userDataDirectory: root,
            characterId: 'char-1',
            sourceChatId: 'chat-main',
            saveId: 'node-root',
            storageSchema: 3,
            sourceChatName: '성문 앞 선택',
            turnCount: 5,
            latestMessageId: 'm-9',
            nodeRole: 'checkpoint',
            nodeTag: 'main',
            memo: '첫 분기점',
            isMainPath: true,
            chatBytes: packChat(sharedMessages),
        })

        const storeDir = saveStoreDirectory(
            resolveMemoryWorkspace(root, 'char-1', 'save-slot:node-root').directory
        )
        const blobsAfterRoot = await listBlobFiles(storeDir)
        // 1 wiki file + 1 chat shell + 10 message blobs = 12 blobs
        expect(blobsAfterRoot).toHaveLength(12)

        const branchAMessages = [
            ...sharedMessages,
            { role: 'user', chatId: 'm-a1', data: '정면 돌파한다' },
            { role: 'char', chatId: 'm-a2', data: '경비병에게 제압당했다.' },
        ]
        const branchA = await createMemorySaveSlot({
            userDataDirectory: root,
            characterId: 'char-1',
            sourceChatId: 'chat-main',
            saveId: 'node-bad',
            storageSchema: 3,
            sourceChatName: '배드엔딩: 체포',
            turnCount: 6,
            latestMessageId: 'm-a2',
            parentSaveId: rootSlot.saveId,
            nodeRole: 'checkpoint',
            nodeTag: 'bad_ending',
            chatBytes: packChat(branchAMessages, { scriptstate: { hp: 0 } }),
        })
        expect(branchA.parentSaveId).toBe('node-root')
        expect(branchA.nodeTag).toBe('bad_ending')

        const blobsAfterBranch = await listBlobFiles(storeDir)
        // Only 1 new shell + 2 new messages added; 10 shared messages and 1 wiki file reused!
        expect(blobsAfterBranch).toHaveLength(15)

        // Preview reads tail visible user + char messages without loading full chat
        const previewBuf = await readMemorySavePreview({
            userDataDirectory: root,
            characterId: 'char-1',
            saveId: 'node-bad',
        })
        const preview = unpacker.unpack(previewBuf) as { message: Array<{ role: string; data: string }> }
        expect(preview.message.map((m) => m.data)).toEqual([
            '정면 돌파한다',
            '경비병에게 제압당했다.',
        ])

        // Full load restores exact messages, scriptstate, and wiki
        const prepared = await prepareMemorySaveLoad({
            userDataDirectory: root,
            characterId: 'char-1',
            saveId: 'node-bad',
            destinationChatId: 'chat-restored',
        })
        const restored = unpacker.unpack(prepared.chatBytes) as {
            scriptstate: { hp: number }
            message: Array<{ data: string }>
        }
        expect(restored.scriptstate.hp).toBe(0)
        expect(restored.message).toHaveLength(12)
        expect(restored.message[11].data).toBe('경비병에게 제압당했다.')
        await completeMemoryWorkspaceFork({
            userDataDirectory: root,
            characterId: 'char-1',
            destinationChatId: 'chat-restored',
            forkToken: prepared.fork.forkToken,
            action: 'finalize',
        })
        const restoredScene = await fs.readFile(
            join(resolveMemoryWorkspace(root, 'char-1', 'chat-restored').directory, 'wiki', 'current-scene.md'),
            'utf8'
        )
        expect(restoredScene).toContain('성문 앞')
    })

    test('updates metadata, enforces exclusive main path, and rejects parent cycles', async () => {
        const root = await createRoot()
        const msgs = [{ role: 'char', chatId: 'm-1', data: '시작' }]
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'n1', storageSchema: 3, sourceChatName: '루트', turnCount: 1,
            isMainPath: true, chatBytes: packChat(msgs),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'n2', storageSchema: 3, sourceChatName: '중간', turnCount: 2,
            parentSaveId: 'n1', chatBytes: packChat(msgs),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'n3', storageSchema: 3, sourceChatName: '끝', turnCount: 3,
            parentSaveId: 'n2', chatBytes: packChat(msgs),
        })

        // Setting isMainPath on n3 clears it from n1
        const updated = await updateMemorySaveSlotMeta({
            userDataDirectory: root, characterId: 'char-1', saveId: 'n3',
            nodeTag: 'ending', memo: '해피엔딩 달성', isMainPath: true,
        })
        expect(updated.nodeTag).toBe('ending')
        expect(updated.memo).toBe('해피엔딩 달성')
        expect(updated.isMainPath).toBe(true)

        const all = await listMemorySaveSlots({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
        })
        expect(all.find((s) => s.saveId === 'n1')?.isMainPath).toBeUndefined()
        expect(all.find((s) => s.saveId === 'n3')?.isMainPath).toBe(true)

        // Setting n1's parent to n3 must fail (cycle)
        await expect(updateMemorySaveSlotMeta({
            userDataDirectory: root, characterId: 'char-1', saveId: 'n1',
            parentSaveId: 'n3',
        })).rejects.toThrow(/cycle/i)
    })

    test('propagates main tag across the entire ancestor line and clears stale main tags on divergent branches', async () => {
        const root = await createRoot()
        const msgs = [{ role: 'char', chatId: 'm-1', data: '시작' }]
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 't7', storageSchema: 3, sourceChatName: '시작', turnCount: 7,
            nodeTag: 'main', isMainPath: true, chatBytes: packChat(msgs),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 't10', storageSchema: 3, sourceChatName: '갈림길', turnCount: 10,
            parentSaveId: 't7', nodeTag: 'main', chatBytes: packChat(msgs),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 't11-mirko', storageSchema: 3, sourceChatName: '미르코', turnCount: 11,
            parentSaveId: 't10', nodeTag: 'main', isMainPath: true, chatBytes: packChat(msgs),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 't12-side', storageSchema: 3, sourceChatName: '사이드', turnCount: 12,
            parentSaveId: 't11-mirko', nodeTag: 'side', chatBytes: packChat(msgs),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 't11-upper', storageSchema: 3, sourceChatName: '상단1', turnCount: 11,
            parentSaveId: 't10', nodeTag: 'branch', chatBytes: packChat(msgs),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 't13', storageSchema: 3, sourceChatName: '상단2', turnCount: 13,
            parentSaveId: 't11-upper', nodeTag: 'branch', chatBytes: packChat(msgs),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 't15', storageSchema: 3, sourceChatName: '현재', turnCount: 15,
            parentSaveId: 't13', nodeTag: 'branch', chatBytes: packChat(msgs),
        })

        // Selecting t15 as main must promote t7 -> t10 -> t11-upper -> t13 -> t15 to main
        // and demote divergent t11-mirko while preserving t12-side
        await updateMemorySaveSlotMeta({
            userDataDirectory: root, characterId: 'char-1', saveId: 't15',
            nodeTag: 'main', isMainPath: true,
        })

        const all = await listMemorySaveSlots({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
        })
        const byId = new Map(all.map((slot) => [slot.saveId, slot]))
        expect(byId.get('t7')?.nodeTag).toBe('main')
        expect(byId.get('t10')?.nodeTag).toBe('main')
        expect(byId.get('t11-upper')?.nodeTag).toBe('main')
        expect(byId.get('t13')?.nodeTag).toBe('main')
        expect(byId.get('t15')?.nodeTag).toBe('main')
        expect(byId.get('t15')?.isMainPath).toBe(true)

        expect(byId.get('t11-mirko')?.isMainPath).toBeUndefined()
        expect(byId.get('t11-mirko')?.nodeTag).toBeUndefined()
        expect(byId.get('t12-side')?.nodeTag).toBe('side')
    })

    test('deletes single intermediate node with child reparenting and deletes subtrees with blob GC', async () => {
        const root = await createRoot()
        const base = [{ role: 'char', chatId: 'm-0', data: '공통' }]
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'root', storageSchema: 3, sourceChatName: '루트', turnCount: 1,
            chatBytes: packChat(base),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'mid', storageSchema: 3, sourceChatName: '중간', turnCount: 2,
            parentSaveId: 'root',
            chatBytes: packChat([...base, { role: 'char', chatId: 'm-mid', data: '중간 전용' }]),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'leaf-a', storageSchema: 3, sourceChatName: '리프A', turnCount: 3,
            parentSaveId: 'mid',
            chatBytes: packChat([...base, { role: 'char', chatId: 'm-a', data: '리프A 전용' }]),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'leaf-b', storageSchema: 3, sourceChatName: '리프B', turnCount: 3,
            parentSaveId: 'mid',
            chatBytes: packChat([...base, { role: 'char', chatId: 'm-b', data: '리프B 전용' }]),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'leaf-b-child', storageSchema: 3, sourceChatName: '리프B-자식', turnCount: 4,
            parentSaveId: 'leaf-b',
            chatBytes: packChat([...base, { role: 'char', chatId: 'm-bc', data: '리프B 자식 전용' }]),
        })

        // Single delete of 'mid' reparents leaf-a and leaf-b to 'root'
        const singleResult = await deleteMemorySaveNode({
            userDataDirectory: root, characterId: 'char-1', saveId: 'mid', mode: 'single',
        })
        expect(singleResult.deletedIds).toEqual(['mid'])
        expect(singleResult.reparented.map((r) => r.saveId).sort()).toEqual(['leaf-a', 'leaf-b'])
        expect(singleResult.reparented.every((r) => r.parentSaveId === 'root')).toBe(true)

        // Subtree delete of 'leaf-b' removes leaf-b and leaf-b-child, preserving root and leaf-a
        const storeDir = saveStoreDirectory(
            resolveMemoryWorkspace(root, 'char-1', 'save-slot:root').directory
        )
        const blobsBeforeSubtree = await listBlobFiles(storeDir)
        const subtreeResult = await deleteMemorySaveNode({
            userDataDirectory: root, characterId: 'char-1', saveId: 'leaf-b', mode: 'subtree',
        })
        expect(subtreeResult.deletedIds.sort()).toEqual(['leaf-b', 'leaf-b-child'])

        const remaining = await listMemorySaveSlots({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
        })
        expect(remaining.map((s) => s.saveId).sort()).toEqual(['leaf-a', 'root'])

        const blobsAfterSubtree = await listBlobFiles(storeDir)
        expect(blobsAfterSubtree.length).toBeLessThan(blobsBeforeSubtree.length)

        // Shared base message in leaf-a is still intact and loadable
        const loaded = await prepareMemorySaveLoad({
            userDataDirectory: root, characterId: 'char-1',
            saveId: 'leaf-a', destinationChatId: 'chat-verify',
        })
        const chat = unpacker.unpack(loaded.chatBytes) as { message: Array<{ data: string }> }
        expect(chat.message.map((m) => m.data)).toEqual(['공통', '리프A 전용'])
    })

    test('persists explicit and unset nodeName across overwrites, clears names, and migrates legacy slots on chat rename', async () => {
        const root = await createRoot()
        const msgs = [{ role: 'char', chatId: 'm-1', data: '시작' }]

        // New explicitly named root and explicitly unnamed child
        const namedRoot = await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'n-named', storageSchema: 3, sourceChatName: '성문 앞', nodeName: '성문 앞',
            turnCount: 1, chatBytes: packChat(msgs),
        })
        expect(namedRoot.nodeName).toBe('성문 앞')

        const unnamedChild = await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'n-unnamed', storageSchema: 3, sourceChatName: '이전 챗 제목', nodeName: '',
            parentSaveId: 'n-named', turnCount: 2, chatBytes: packChat(msgs),
        })
        expect(unnamedChild.nodeName).toBe('')

        // Overwrite without nodeName preserves existing nodeName
        const overwrittenNamed = await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'n-named', overwrite: true, storageSchema: 3, sourceChatName: '새 챗 제목',
            turnCount: 1, chatBytes: packChat(msgs),
        })
        expect(overwrittenNamed.nodeName).toBe('성문 앞')

        // Clearing node name via updateMemorySaveSlotMeta({ name: null }) sets nodeName: ''
        const cleared = await updateMemorySaveSlotMeta({
            userDataDirectory: root, characterId: 'char-1', saveId: 'n-named', name: null,
        })
        expect(cleared.nodeName).toBe('')

        // Legacy slots (no nodeName) created under '이전 챗 제목'
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'legacy-unnamed', storageSchema: 3, sourceChatName: '이전 챗 제목',
            turnCount: 3, chatBytes: packChat(msgs),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'legacy-named', storageSchema: 3, sourceChatName: '새 챗 제목',
            turnCount: 4, chatBytes: packChat(msgs),
        })
        await createMemorySaveSlot({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
            saveId: 'legacy-tip', storageSchema: 3, sourceChatName: '자동 보존 (T5)',
            nodeRole: 'auto_tip', turnCount: 5, chatBytes: packChat(msgs),
        })

        // Renaming chat from '이전 챗 제목' -> '새 챗 제목' migrates legacy unnamed slots to nodeName: ''
        // and freezes legacy explicit names (even if it matches the new chat title!)
        const synced = await syncMemorySaveChatName({
            userDataDirectory: root,
            characterId: 'char-1',
            sourceChatId: 'chat-main',
            previousChatName: '이전 챗 제목',
            nextChatName: '새 챗 제목',
        })
        expect(synced.updatedCount).toBeGreaterThanOrEqual(3)

        const all = await listMemorySaveSlots({
            userDataDirectory: root, characterId: 'char-1', sourceChatId: 'chat-main',
        })
        expect(all.find((s) => s.saveId === 'legacy-unnamed')).toMatchObject({
            nodeName: '',
            sourceChatName: '새 챗 제목',
        })
        expect(all.find((s) => s.saveId === 'legacy-named')).toMatchObject({
            nodeName: '새 챗 제목',
        })
        expect(all.find((s) => s.saveId === 'legacy-tip')).toMatchObject({
            nodeName: '',
            sourceChatName: '새 챗 제목',
        })
        expect(all.find((s) => s.saveId === 'n-unnamed')).toMatchObject({
            nodeName: '',
            sourceChatName: '새 챗 제목',
        })
    })
})
