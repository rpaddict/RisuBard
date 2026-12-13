// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'
import type { MemorySaveSlotSummary } from 'src/ts/risubard/memorySaveSlots'

const mocks = vi.hoisted(() => ({
    listMemorySaveSlots: vi.fn(),
    previewMemorySaveSlot: vi.fn(),
    renameMemorySaveSlot: vi.fn(),
    updateMemorySaveSlotMeta: vi.fn(),
    deleteMemorySaveSlot: vi.fn(),
    deleteMemorySaveNode: vi.fn(),
    alertConfirm: vi.fn(async () => true),
    alertInput: vi.fn(async () => null),
    createAuth: vi.fn(async () => 'test-auth'),
}))

vi.mock('src/ts/risubard/memorySaveSlots', () => ({
    listMemorySaveSlots: mocks.listMemorySaveSlots,
    previewMemorySaveSlot: mocks.previewMemorySaveSlot,
    renameMemorySaveSlot: mocks.renameMemorySaveSlot,
    updateMemorySaveSlotMeta: mocks.updateMemorySaveSlotMeta,
    deleteMemorySaveSlot: mocks.deleteMemorySaveSlot,
    deleteMemorySaveNode: mocks.deleteMemorySaveNode,
    shouldConfirmMemorySaveLoad: () => true,
}))

vi.mock('src/ts/alert', () => ({
    alertConfirm: mocks.alertConfirm,
    alertInput: mocks.alertInput,
}))

vi.mock('src/ts/globalApi.svelte', () => ({
    forageStorage: { createAuth: mocks.createAuth },
}))

import RisuBardSaveSlotsDialog from './RisuBardSaveSlotsDialog.svelte'
import RisuBardQuickCheckpointPopover from '../ChatScreens/RisuBardQuickCheckpointPopover.svelte'
import { autoSaveId } from 'src/ts/risubard/memorySavePolicy'

let mounted: ReturnType<typeof mount> | undefined

async function settle(): Promise<void> {
    for (let i = 0; i < 6; i += 1) {
        await Promise.resolve()
        flushSync()
    }
}

describe('Story Tree Svelte UI components', () => {
    beforeEach(() => {
        localStorage.clear()
        document.body.innerHTML = ''
        mocks.alertConfirm.mockReset().mockResolvedValue(true)
        mocks.previewMemorySaveSlot.mockReset().mockResolvedValue([
            { role: 'user', data: '정면 돌파한다' },
            { role: 'char', data: '경비병에게 체포되었다.' },
        ])
    })

    afterEach(() => {
        if (mounted) {
            void unmount(mounted)
            mounted = undefined
        }
        document.body.innerHTML = ''
    })

    test('renders Story Tree canvas, inspector, tag update, branch switch, and single-node delete', async () => {
        const slots: MemorySaveSlotSummary[] = [
            {
                saveId: 'node-root',
                sourceChatId: 'chat-1',
                sourceChatName: '성문 앞',
                createdAt: '2026-11-28T01:00:00.000Z',
                turnCount: 10,
                nodeRole: 'checkpoint',
                nodeTag: 'main',
                isMainPath: true,
            },
            {
                saveId: 'node-bad',
                sourceChatId: 'chat-1',
                sourceChatName: '배드엔딩: 체포',
                createdAt: '2026-11-28T02:00:00.000Z',
                turnCount: 15,
                parentSaveId: 'node-root',
                nodeRole: 'checkpoint',
                nodeTag: 'bad_ending',
                memo: '정면 돌파 실패',
            },
        ]
        mocks.listMemorySaveSlots.mockReset().mockResolvedValue(slots)
        mocks.updateMemorySaveSlotMeta.mockReset().mockImplementation(async (input: {
            saveId: string
            name?: string
            nodeTag?: string | null
            memo?: string | null
            isMainPath?: boolean
        }) => {
            const target = slots.find((s) => s.saveId === input.saveId)!
            return {
                ...target,
                ...(input.name !== undefined ? { sourceChatName: input.name } : {}),
                ...(input.nodeTag !== undefined ? { nodeTag: input.nodeTag ?? undefined } : {}),
                ...(input.memo !== undefined ? { memo: input.memo ?? undefined } : {}),
                ...(input.isMainPath !== undefined ? { isMainPath: input.isMainPath } : {}),
            }
        })
        mocks.deleteMemorySaveNode.mockReset().mockResolvedValue({
            deletedIds: ['node-bad'],
            reparented: [],
        })

        const onLoad = vi.fn(async () => {})
        const onSave = vi.fn(async () => slots[0])
        const onToggle = vi.fn()
        const onConfirmDeleteChange = vi.fn()

        mounted = mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '모험가',
                currentChatId: 'chat-1',
                currentChatName: '메인 챗',
                storyTreeEnabled: true,
                confirmStoryTreeDelete: true,
                onConfirmStoryTreeDeleteChange: onConfirmDeleteChange,
                activeSaveId: 'node-root',
                hasUnsavedProgress: true,
                liveTurnCount: 18,
                onToggleStoryTreeForBot: onToggle,
                onOpenChange: () => {},
                onLoad,
                onSave,
            },
        })
        await settle()

        // Help toggle opens top help banner
        ;(document.querySelector('[data-story-tree-help-toggle]') as HTMLButtonElement).click()
        await settle()
        expect(document.querySelector('[data-story-tree-help-card]')).not.toBeNull()

        expect(document.querySelector('[data-story-node="node-root"]')).not.toBeNull()
        expect(document.querySelector('[data-story-node="node-bad"]')).not.toBeNull()
        expect(document.querySelector('[data-story-node="__risubard_live_head__"]')).not.toBeNull()

        // Clicking live ghost node opens inline popover without auto-saving immediately
        ;(document.querySelector('[data-story-node="__risubard_live_head__"]') as HTMLButtonElement).click()
        await settle()
        expect(onSave).not.toHaveBeenCalled()
        expect(document.querySelector('[data-story-live-popover]')).not.toBeNull()
        expect(document.querySelector('[data-story-live-save]')).not.toBeNull()

        // Select bad ending node: below-node bubble shows recent user message only
        ;(document.querySelector('[data-story-node="node-bad"]') as HTMLButtonElement).click()
        await settle()
        const bubbleText = document.querySelector('[data-story-node-bubble]')?.textContent ?? ''
        expect(bubbleText).toContain('정면 돌파한다')
        expect(bubbleText).not.toContain('경비병에게 체포되었다.')

        // Inline quick-switch button right on the node works directly
        ;(document.querySelector('[data-story-node-quick-switch="node-bad"]') as HTMLButtonElement).click()
        await settle()
        expect(onLoad).toHaveBeenCalledWith('node-bad', false)

        // Top quick bar shows rename + main/branch/bad_ending/ending; bottom bar has no pencil icon; no edit popover
        const topActions = document.querySelector('[data-story-node-top-actions]')
        expect(topActions).not.toBeNull()
        expect(topActions?.querySelector('[data-story-node-quick-edit="node-bad"]')).not.toBeNull()
        expect(document.querySelector('[data-story-node-quick-actions] [data-story-node-quick-edit]')).toBeNull()
        expect(document.querySelector('[data-story-node-edit-popover]')).toBeNull()

        // One-click tag update via top quick bar (main sets isMainPath + nodeTag, ending preserves isMainPath)
        ;(topActions?.querySelector('[data-story-node-quick-tag="main"]') as HTMLButtonElement).click()
        await settle()
        expect(mocks.updateMemorySaveSlotMeta).toHaveBeenCalledWith(
            expect.objectContaining({ saveId: 'node-bad', nodeTag: 'main', isMainPath: true }),
        )
        ;(topActions?.querySelector('[data-story-node-quick-tag="ending"]') as HTMLButtonElement).click()
        await settle()
        expect(mocks.updateMemorySaveSlotMeta).toHaveBeenCalledWith(
            expect.objectContaining({ saveId: 'node-bad', nodeTag: 'ending' }),
        )

        // Top pencil button activates inline title input directly inside the node (no popover)
        ;(topActions?.querySelector('[data-story-node-quick-edit="node-bad"]') as HTMLButtonElement).click()
        await settle()
        expect(document.querySelector('[data-story-node-edit-popover]')).toBeNull()
        const inlineTitle = document.querySelector('[data-story-node-inline-title="node-bad"]') as HTMLInputElement
        expect(inlineTitle).not.toBeNull()
        inlineTitle.value = '진엔딩 분기'
        inlineTitle.dispatchEvent(new Event('input', { bubbles: true }))
        inlineTitle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        await settle()
        expect(mocks.updateMemorySaveSlotMeta).toHaveBeenCalledWith(
            expect.objectContaining({ saveId: 'node-bad', name: '진엔딩 분기' }),
        )
        expect(document.querySelector('[data-story-node-inline-title="node-bad"]')).toBeNull()

        // Memo input below node name in corner preview commits on blur
        const memoInput = document.querySelector('[data-story-node-memo-input]') as HTMLInputElement
        expect(memoInput).not.toBeNull()
        expect(memoInput.value).toBe('정면 돌파 실패')
        memoInput.value = '열쇠 획득 후 돌파'
        memoInput.dispatchEvent(new Event('input', { bubbles: true }))
        memoInput.dispatchEvent(new Event('blur', { bubbles: true }))
        await settle()
        expect(mocks.updateMemorySaveSlotMeta).toHaveBeenCalledWith(
            expect.objectContaining({ saveId: 'node-bad', memo: '열쇠 획득 후 돌파' }),
        )

        // Unrelated node shows detach directly in bottom toolbar and NO overwrite/refresh button
        expect(document.querySelector('[data-story-node-detach="node-bad"]')).not.toBeNull()
        expect(document.querySelector('[data-story-node-refresh-turn="node-bad"]')).toBeNull()

        // Leaf HEAD with advanced unsaved turns shows overwrite button; non-leaf HEAD with advanced turns does not
        ;(document.querySelector('[data-story-node="node-root"]') as HTMLButtonElement).click()
        await settle()
        expect(document.querySelector('[data-story-node-refresh-turn="node-root"]')).toBeNull()

        // Collapse child branch from root node toggle and expand it back
        ;(document.querySelector('[data-branch-collapse="node-root"]') as HTMLButtonElement).click()
        await settle()
        expect(document.querySelector('[data-story-node="node-bad"]')).toBeNull()
        ;(document.querySelector('[data-branch-collapse="node-root"]') as HTMLButtonElement).click()
        await settle()
        expect(document.querySelector('[data-story-node="node-bad"]')).not.toBeNull()

        // Re-select bad node and delete single node via inline trash button -> opens confirm dialog with "don't ask again" checkbox
        ;(document.querySelector('[data-story-node="node-bad"]') as HTMLButtonElement).click()
        await settle()
        ;(document.querySelector('[data-story-node-quick-delete="node-bad"]') as HTMLButtonElement).click()
        await settle()
        expect(document.querySelector('[data-story-delete-confirm-dialog]')).not.toBeNull()
        const dontAsk = document.querySelector('[data-story-delete-dont-ask]') as HTMLInputElement
        dontAsk.click()
        await settle()
        ;(document.querySelector('[data-story-delete-confirm-submit]') as HTMLButtonElement).click()
        await settle()
        expect(onConfirmDeleteChange).toHaveBeenCalledWith(false)
        expect(mocks.deleteMemorySaveNode).toHaveBeenCalledWith(
            expect.objectContaining({ saveId: 'node-bad', mode: 'single' }),
        )
        expect(document.querySelector('[data-story-node="node-bad"]')).toBeNull()

        // Now node-root is a leaf HEAD (T10) with advanced unsaved progress (T18): overwrite button appears and saves with overwrite=true
        ;(document.querySelector('[data-story-node="node-root"]') as HTMLButtonElement).click()
        await settle()
        const overwriteBtn = document.querySelector('[data-story-node-refresh-turn="node-root"]') as HTMLButtonElement
        expect(overwriteBtn).not.toBeNull()
        expect(overwriteBtn.getAttribute('aria-label')).toBe('현재 진행분(T18)으로 덮어쓰기')
        overwriteBtn.click()
        await settle()
        expect(onSave).toHaveBeenCalledWith('node-root', true)

        // Selection mode: toggle on, verify top-right guide, select remaining root node, and bulk-delete it
        ;(document.querySelector('[data-story-tree-select-mode]') as HTMLButtonElement).click()
        await settle()
        expect(document.querySelector('[data-story-tree-select-guide]')).not.toBeNull()
        expect(document.querySelector('[data-story-tree-multi-delete]')).not.toBeNull()
        ;(document.querySelector('[data-story-node="node-root"]') as HTMLButtonElement).click()
        await settle()
        expect(document.querySelector('[data-story-node="node-root"]')?.getAttribute('data-story-node-multi-selected')).toBe('true')
        mocks.deleteMemorySaveNode.mockResolvedValueOnce({ deletedIds: ['node-root'], reparented: [] })
        ;(document.querySelector('[data-story-tree-multi-delete]') as HTMLButtonElement).click()
        await settle()
        ;(document.querySelector('[data-story-delete-confirm-submit]') as HTMLButtonElement).click()
        await settle()
        expect(mocks.deleteMemorySaveNode).toHaveBeenCalledWith(
            expect.objectContaining({ saveId: 'node-root', mode: 'single' }),
        )
        expect(document.querySelector('[data-story-node="node-root"]')).toBeNull()

        // Verify 목록 and 트리 view switch buttons exist and no experimental toggle or save-now button
        expect(document.querySelector('[data-story-view="list"]')).not.toBeNull()
        expect(document.querySelector('[data-story-view="tree"]')).not.toBeNull()
        expect(document.querySelector('[data-story-tree-bot-toggle]')).toBeNull()
        expect(document.querySelector('[data-story-tree-save-now]')).toBeNull()
    })

    test('QuickCheckpointPopover submits title, tag, and memo cleanly', async () => {
        const onSubmit = vi.fn()
        mounted = mount(RisuBardQuickCheckpointPopover, {
            target: document.body,
            props: {
                open: true,
                turnCount: 42,
                activeNodeLabel: '성문 앞',
                onClose: () => {},
                onOpenTree: () => {},
                onSubmit,
            },
        })
        await settle()

        const inputs = document.querySelectorAll<HTMLInputElement>('input[type="text"]')
        inputs[0].value = '숨겨진 통로 발견'
        inputs[0].dispatchEvent(new Event('input', { bubbles: true }))
        ;(document.querySelector('[data-checkpoint-tag="side"]') as HTMLButtonElement).click()
        inputs[1].value = '열쇠 필요'
        inputs[1].dispatchEvent(new Event('input', { bubbles: true }))
        await settle()

        const form = document.querySelector('form')!
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        await settle()

        expect(onSubmit).toHaveBeenCalledWith({
            name: '숨겨진 통로 발견',
            nodeTag: 'side',
            memo: '열쇠 필요',
        })
    })

    test('supports repeated vertical drag-to-swap between sibling branches including main spine', async () => {
        const rootSlot: MemorySaveSlotSummary = {
            saveId: 'node-root',
            sourceChatId: 'chat-1',
            sourceChatName: 'T50 돼지마을',
            turnCount: 50,
            createdAt: '2026-04-16T00:01:00.000Z',
            nodeRole: 'checkpoint',
        }
        const mainLeaf: MemorySaveSlotSummary = {
            saveId: 'node-pig',
            sourceChatId: 'chat-1',
            sourceChatName: '돼지마을',
            turnCount: 52,
            parentSaveId: 'node-root',
            nodeRole: 'checkpoint',
            nodeTag: 'main',
            createdAt: '2026-04-16T00:02:00.000Z',
        }
        const branchLeaf: MemorySaveSlotSummary = {
            saveId: 'node-defeat',
            sourceChatId: 'chat-1',
            sourceChatName: '피그맨 패배',
            turnCount: 52,
            parentSaveId: 'node-root',
            nodeRole: 'checkpoint',
            nodeTag: 'branch',
            createdAt: '2026-04-16T00:03:00.000Z',
        }
        const slotState = new Map<string, MemorySaveSlotSummary>([
            [rootSlot.saveId, rootSlot],
            [mainLeaf.saveId, mainLeaf],
            [branchLeaf.saveId, branchLeaf],
        ])
        mocks.listMemorySaveSlots.mockResolvedValue([rootSlot, mainLeaf, branchLeaf])
        mocks.updateMemorySaveSlotMeta.mockImplementation(async (args: {
            saveId: string
            isMainPath?: boolean
            nodeTag?: string | null
        }) => {
            const current = slotState.get(args.saveId)!
            const next: MemorySaveSlotSummary = { ...current }
            if (args.isMainPath === true) {
                for (const [id, entry] of slotState.entries()) {
                    if (id !== args.saveId && entry.isMainPath) {
                        const { isMainPath: _removed, ...rest } = entry
                        slotState.set(id, rest)
                    }
                }
                next.isMainPath = true
            }
            if (args.nodeTag === null) {
                delete next.nodeTag
            } else if (args.nodeTag) {
                next.nodeTag = args.nodeTag as MemorySaveSlotSummary['nodeTag']
            }
            slotState.set(args.saveId, next)
            return next
        })

        mounted = mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '리리아',
                currentChatId: 'chat-1',
                currentChatName: '모험',
                storyTreeEnabled: true,
                activeSaveId: 'node-pig',
                liveTurnCount: 52,
                hasUnsavedProgress: false,
                onOpenChange: () => {},
                onLoad: async () => {},
                onSave: async () => rootSlot,
            },
        })
        await settle()

        const getNodeTop = (id: string) => {
            const btn = document.querySelector(`[data-story-node="${id}"]`) as HTMLElement
            return Number.parseFloat((btn.parentElement as HTMLElement).style.top)
        }
        const dragVertically = async (id: string, deltaY: number) => {
            const btn = document.querySelector(`[data-story-node="${id}"]`) as HTMLButtonElement
            btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientY: 200 }))
            document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, clientY: 200 + deltaY }))
            document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, clientY: 200 + deltaY }))
            await settle()
            await settle()
        }

        // Initially pig is main (y=0 -> top=-43), defeat is branch (above or below)
        const initialPigTop = getNodeTop('node-pig')
        const initialDefeatTop = getNodeTop('node-defeat')
        expect(initialPigTop).not.toBe(initialDefeatTop)

        // Swap 1: drag defeat toward pig (even with large overshoot!)
        const dir1 = initialPigTop < initialDefeatTop ? -220 : 220
        await dragVertically('node-defeat', dir1)
        expect(document.querySelector('[data-story-node="node-defeat"]')?.getAttribute('data-story-node-main')).toBe('true')
        expect(document.querySelector('[data-story-node="node-pig"]')?.getAttribute('data-story-node-main')).toBeNull()
        // Promoted branch clears explicit 'branch' tag so it shows '메인'
        expect(document.querySelector('[data-story-node="node-defeat"]')?.textContent).toContain('메인')

        // Swap 2: drag pig BACK onto defeat — must NOT be stuck!
        const afterSwap1PigTop = getNodeTop('node-pig')
        const afterSwap1DefeatTop = getNodeTop('node-defeat')
        const dir2 = afterSwap1DefeatTop < afterSwap1PigTop ? -220 : 220
        await dragVertically('node-pig', dir2)
        expect(document.querySelector('[data-story-node="node-pig"]')?.getAttribute('data-story-node-main')).toBe('true')
        expect(document.querySelector('[data-story-node="node-defeat"]')?.getAttribute('data-story-node-main')).toBeNull()
    })

    test('creates a new save slot from the top plus button when the story tree has no saves', async () => {
        const createdSlot: MemorySaveSlotSummary = {
            saveId: 'node-first',
            sourceChatId: 'chat-1',
            sourceChatName: '첫 저장',
            createdAt: '2026-12-02T09:00:00.000Z',
            turnCount: 3,
            nodeRole: 'checkpoint',
            isMainPath: true,
        }
        mocks.listMemorySaveSlots.mockReset().mockResolvedValue([])
        const onSave = vi.fn(async () => createdSlot)

        mounted = mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '리리아',
                currentChatId: 'chat-1',
                currentChatName: '모험',
                storyTreeEnabled: true,
                activeSaveId: '',
                liveTurnCount: 3,
                hasUnsavedProgress: false,
                onOpenChange: () => {},
                onLoad: async () => {},
                onSave,
            },
        })
        await settle()

        const saveBtn = document.querySelector<HTMLButtonElement>('[data-story-tree-save-new]')
        expect(saveBtn).toBeTruthy()
        expect(saveBtn?.textContent?.trim()).toBe('')
        expect(document.querySelector('.tree-empty')).toBeTruthy()

        saveBtn!.click()
        await settle()

        expect(onSave).toHaveBeenCalledTimes(1)
        expect(document.querySelector('[data-story-node="node-first"]')).toBeTruthy()
    })

    test('heals dangling activeSaveId, saves current progress under a chosen node, and reparents nodes', async () => {
        const t12: MemorySaveSlotSummary = {
            saveId: 'node-t12',
            sourceChatId: 'chat-1',
            sourceChatName: '메인 챗',
            createdAt: '2026-12-01T01:00:00.000Z',
            turnCount: 12,
            nodeRole: 'checkpoint',
            nodeTag: 'main',
            isMainPath: true,
        }
        const t15: MemorySaveSlotSummary = {
            saveId: 'node-t15',
            sourceChatId: 'chat-1',
            sourceChatName: '메인 챗',
            createdAt: '2026-12-01T02:00:00.000Z',
            turnCount: 15,
            parentSaveId: 'node-t12',
            nodeRole: 'checkpoint',
        }
        const savedT19: MemorySaveSlotSummary = {
            saveId: 'node-t19',
            sourceChatId: 'chat-1',
            sourceChatName: '메인 챗',
            createdAt: '2026-12-01T03:00:00.000Z',
            turnCount: 19,
            parentSaveId: 'node-t15',
            nodeRole: 'checkpoint',
        }
        mocks.listMemorySaveSlots.mockReset().mockResolvedValue([t12, t15])
        mocks.updateMemorySaveSlotMeta.mockReset().mockImplementation(async (args: {
            saveId: string
            parentSaveId?: string | null
        }) => ({
            ...savedT19,
            saveId: args.saveId,
            ...(args.parentSaveId ? { parentSaveId: args.parentSaveId } : { parentSaveId: undefined }),
        }))
        mocks.deleteMemorySaveNode.mockReset().mockResolvedValue({
            deletedIds: ['node-t19'],
            reparented: [],
        })

        const onSave = vi.fn(async () => savedT19)
        const onActiveSaveInvalidated = vi.fn()

        mounted = mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '모험가',
                currentChatId: 'chat-1',
                currentChatName: '메인 챗',
                storyTreeEnabled: true,
                confirmStoryTreeDelete: false,
                // Stale/deleted activeSaveId with hasUnsavedProgress=false (simulates the broken pre-fix state)
                activeSaveId: 'deleted-t19',
                hasUnsavedProgress: false,
                liveTurnCount: 19,
                onOpenChange: () => {},
                onLoad: async () => {},
                onSave,
                onActiveSaveInvalidated,
            },
        })
        await settle()

        // Self-heals dangling activeSaveId and immediately exposes the live T19 ghost node
        expect(onActiveSaveInvalidated).toHaveBeenCalledWith(undefined)
        expect(document.querySelector('[data-story-node="__risubard_live_head__"]')).not.toBeNull()

        // Select T15 and click "이 노드 뒤에 현재 위치(T19) 저장"
        ;(document.querySelector('[data-story-node="node-t15"]') as HTMLButtonElement).click()
        await settle()
        const saveUnderBtn = document.querySelector('[data-story-node-save-child="node-t15"]') as HTMLButtonElement
        expect(saveUnderBtn).not.toBeNull()
        saveUnderBtn.click()
        await settle()
        expect(onSave).toHaveBeenCalledWith(undefined, false, {
            parentSaveId: 'node-t15',
            nodeRole: 'checkpoint',
        })
        expect(document.querySelector('[data-story-node="node-t19"]')).not.toBeNull()

        // Reparent node-t19 from node-t15 to node-t12 directly on canvas
        ;(document.querySelector('[data-story-node="node-t19"]') as HTMLButtonElement).click()
        await settle()
        const reparentBtn = document.querySelector('[data-story-node-reparent="node-t19"]') as HTMLButtonElement
        expect(reparentBtn).not.toBeNull()
        reparentBtn.click()
        await settle()
        expect(document.querySelector('[data-story-reparent-guide]')).not.toBeNull()

        ;(document.querySelector('[data-story-node="node-t12"]') as HTMLButtonElement).click()
        await settle()
        expect(mocks.updateMemorySaveSlotMeta).toHaveBeenCalledWith(
            expect.objectContaining({ saveId: 'node-t19', parentSaveId: 'node-t12' }),
        )
        expect(document.querySelector('[data-story-reparent-guide]')).toBeNull()
    })

    test('notifies parent fallback when deleting the currently active HEAD node', async () => {
        const t12: MemorySaveSlotSummary = {
            saveId: 'node-t12',
            sourceChatId: 'chat-1',
            sourceChatName: '메인 챗',
            createdAt: '2026-12-01T01:00:00.000Z',
            turnCount: 12,
            nodeRole: 'checkpoint',
        }
        const t19: MemorySaveSlotSummary = {
            saveId: 'node-t19',
            sourceChatId: 'chat-1',
            sourceChatName: '자동 보존 (T19)',
            createdAt: '2026-12-01T02:00:00.000Z',
            turnCount: 19,
            parentSaveId: 'node-t12',
            nodeRole: 'auto_tip',
        }
        mocks.listMemorySaveSlots.mockReset().mockResolvedValue([t12, t19])
        mocks.deleteMemorySaveNode.mockReset().mockResolvedValue({
            deletedIds: ['node-t19'],
            reparented: [],
        })
        const onActiveSaveInvalidated = vi.fn()

        mounted = mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '모험가',
                currentChatId: 'chat-1',
                currentChatName: '메인 챗',
                storyTreeEnabled: true,
                confirmStoryTreeDelete: false,
                activeSaveId: 'node-t19',
                hasUnsavedProgress: false,
                liveTurnCount: 19,
                onOpenChange: () => {},
                onLoad: async () => {},
                onSave: async () => t19,
                onActiveSaveInvalidated,
            },
        })
        await settle()

        // Legacy baked auto_tip name displays cleanly without truncated turn suffix
        expect(document.querySelector('[data-story-node="node-t19"]')?.textContent).toContain('자동 보존')
        expect(document.querySelector('[data-story-node="node-t19"]')?.textContent).not.toContain('(T19)')

        ;(document.querySelector('[data-story-node="node-t19"]') as HTMLButtonElement).click()
        await settle()
        ;(document.querySelector('[data-story-node-quick-delete="node-t19"]') as HTMLButtonElement).click()
        await settle()

        expect(onActiveSaveInvalidated).toHaveBeenCalledWith('node-t12')
    })

    test('renders top-aligned badge and turn header, wrapped title body, and toggles persisted 1:1 / 3:4 node shapes', async () => {
        const slots: MemorySaveSlotSummary[] = [
            {
                saveId: 'node-t50',
                sourceChatId: 'chat-1',
                sourceChatName: '돼지마을',
                createdAt: '2026-12-01T01:00:00.000Z',
                turnCount: 50,
                nodeRole: 'checkpoint',
                nodeTag: 'main',
                isMainPath: true,
            },
            {
                saveId: 'node-t52',
                sourceChatId: 'chat-1',
                sourceChatName: '피그맨 처치 후 마을 귀환',
                createdAt: '2026-12-01T02:00:00.000Z',
                turnCount: 52,
                parentSaveId: 'node-t50',
                nodeRole: 'checkpoint',
            },
        ]
        mocks.listMemorySaveSlots.mockReset().mockResolvedValue(slots)

        const mountDialog = () => mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '모험가',
                currentChatId: 'chat-1',
                currentChatName: '메인 챗',
                storyTreeEnabled: true,
                activeSaveId: 'node-t50',
                hasUnsavedProgress: false,
                liveTurnCount: 52,
                onOpenChange: () => {},
                onLoad: async () => {},
                onSave: async () => slots[0],
            },
        })

        mounted = mountDialog()
        await settle()

        const canvas = document.querySelector('[data-story-tree-canvas]') as HTMLElement
        expect(canvas.getAttribute('data-story-node-shape')).toBe('square')

        const nodeEl = document.querySelector('[data-story-node="node-t52"]') as HTMLElement
        const headEl = nodeEl.querySelector('.tree-node__head')
        const bodyEl = nodeEl.querySelector('.tree-node__body')
        expect(headEl?.querySelector('.tree-node__badge')).not.toBeNull()
        expect(headEl?.querySelector('.tree-node__turn-hero')?.textContent).toBe('T52')
        expect(bodyEl?.querySelector('.tree-node__label')?.textContent).toBe('피그맨 처치 후 마을 귀환')

        const wrapEl = nodeEl.parentElement as HTMLElement
        expect(wrapEl.style.width).toBe('78px')
        expect(wrapEl.style.height).toBe('78px')

        // Toggle to 3:4 portrait shape
        const portraitBtn = document.querySelector('[data-story-tree-shape="portrait"]') as HTMLButtonElement
        const squareBtn = document.querySelector('[data-story-tree-shape="square"]') as HTMLButtonElement
        expect(squareBtn.getAttribute('aria-pressed')).toBe('true')
        expect(portraitBtn.getAttribute('aria-pressed')).toBe('false')

        portraitBtn.click()
        await settle()

        expect(canvas.getAttribute('data-story-node-shape')).toBe('portrait')
        expect(portraitBtn.getAttribute('aria-pressed')).toBe('true')
        expect(squareBtn.getAttribute('aria-pressed')).toBe('false')
        expect(wrapEl.style.width).toBe('66px')
        expect(wrapEl.style.height).toBe('88px')
        expect(nodeEl.classList.contains('tree-node--portrait')).toBe(true)
        expect(localStorage.getItem('risubard.storyTree.nodeShape')).toBe('portrait')

        // Reopen dialog -> persisted 3:4 choice is restored
        void unmount(mounted)
        mounted = mountDialog()
        await settle()

        const reopenedCanvas = document.querySelector('[data-story-tree-canvas]') as HTMLElement
        const reopenedNodeWrap = document.querySelector('[data-story-node="node-t52"]')?.parentElement as HTMLElement
        expect(reopenedCanvas.getAttribute('data-story-node-shape')).toBe('portrait')
        expect(reopenedNodeWrap.style.width).toBe('66px')
        expect(reopenedNodeWrap.style.height).toBe('88px')
    })

    test('clearing an inline node title sends name: null and keeps parent inheritance after chat rename', async () => {
        const slots: MemorySaveSlotSummary[] = [
            {
                saveId: 'node-root',
                sourceChatId: 'chat-1',
                sourceChatName: '돼지마을',
                nodeName: '돼지마을',
                createdAt: '2026-12-01T01:00:00.000Z',
                turnCount: 10,
                nodeRole: 'checkpoint',
                isMainPath: true,
            },
            {
                saveId: 'node-child',
                sourceChatId: 'chat-1',
                sourceChatName: '이전 챗 제목',
                nodeName: '임시 이름',
                createdAt: '2026-12-01T02:00:00.000Z',
                turnCount: 12,
                parentSaveId: 'node-root',
                nodeRole: 'checkpoint',
            },
        ]
        mocks.listMemorySaveSlots.mockReset().mockResolvedValue(slots)
        mocks.updateMemorySaveSlotMeta.mockReset().mockImplementation(async (input: {
            saveId: string
            name?: string | null
        }) => {
            const target = slots.find((s) => s.saveId === input.saveId)!
            return {
                ...target,
                ...(input.name === null ? { nodeName: '' } : input.name !== undefined ? { nodeName: input.name, sourceChatName: input.name } : {}),
            }
        })

        mounted = mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '모험가',
                currentChatId: 'chat-1',
                currentChatName: '바뀐 챗 제목',
                storyTreeEnabled: true,
                activeSaveId: 'node-child',
                hasUnsavedProgress: false,
                liveTurnCount: 12,
                onOpenChange: () => {},
                onLoad: async () => {},
                onSave: async () => slots[0],
            },
        })
        await settle()

        ;(document.querySelector('[data-story-node="node-child"]') as HTMLButtonElement).click()
        await settle()
        ;(document.querySelector('[data-story-node-quick-edit="node-child"]') as HTMLButtonElement).click()
        await settle()
        const inlineTitle = document.querySelector('[data-story-node-inline-title="node-child"]') as HTMLInputElement
        inlineTitle.value = ''
        inlineTitle.dispatchEvent(new Event('input', { bubbles: true }))
        inlineTitle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        await settle()

        expect(mocks.updateMemorySaveSlotMeta).toHaveBeenCalledWith(
            expect.objectContaining({ saveId: 'node-child', name: null }),
        )
        const childLabel = document.querySelector('[data-story-node="node-child"] .tree-node__label')?.textContent?.trim()
        expect(childLabel).toBe('돼지마을')
    })

    test('renders minimal autosave strip at top of Story Tree view with preview and direct restore', async () => {
        const auto0 = autoSaveId('chat-1', 1, 1)
        const auto1 = autoSaveId('chat-1', 2, 1)
        const slots: MemorySaveSlotSummary[] = [
            {
                saveId: 'node-root',
                sourceChatId: 'chat-1',
                sourceChatName: '성문 앞',
                createdAt: '2026-12-01T01:00:00.000Z',
                turnCount: 10,
                nodeRole: 'checkpoint',
                isMainPath: true,
            },
            {
                saveId: auto0,
                sourceChatId: 'chat-1',
                sourceChatName: '성문 앞',
                createdAt: '2026-12-01T02:00:00.000Z',
                turnCount: 11,
            },
            {
                saveId: auto1,
                sourceChatId: 'chat-1',
                sourceChatName: '성문 앞',
                createdAt: '2026-12-01T03:00:00.000Z',
                turnCount: 12,
            },
        ]
        mocks.listMemorySaveSlots.mockReset().mockResolvedValue(slots)
        const onLoad = vi.fn(async () => {})

        mounted = mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '모험가',
                currentChatId: 'chat-1',
                currentChatName: '성문 앞',
                storyTreeEnabled: true,
                activeSaveId: 'node-root',
                hasUnsavedProgress: true,
                liveTurnCount: 12,
                onOpenChange: () => {},
                onLoad,
                onSave: async () => slots[0],
            },
        })
        await settle()

        const chips = [...document.querySelectorAll<HTMLElement>('[data-story-tree-autosave-slot]')]
        expect(chips.map((el) => el.dataset.storyTreeAutosaveSlot)).toEqual([auto1, auto0])

        // Click chip to preview its latest message
        ;(chips[0].querySelector('.tree-autosave-chip__select') as HTMLButtonElement).click()
        await settle()
        const preview = document.querySelector('[data-story-tree-autosave-preview]')
        expect(preview).not.toBeNull()
        expect(preview?.textContent).toContain('AUTO 2')
        expect(preview?.textContent).toContain('경비병에게 체포되었다.')

        // Click direct load button without switching to list view
        ;(document.querySelector(`[data-story-tree-autosave-load="${auto0}"]`) as HTMLButtonElement).click()
        await settle()
        expect(mocks.alertConfirm).toHaveBeenCalled()
        expect(onLoad).toHaveBeenCalledWith(auto0, false)
    })

    test('persists intermediate linear-chain folding across closing and reopening Story Tree', async () => {
        const slots: MemorySaveSlotSummary[] = [
            { saveId: 'n1', sourceChatId: 'chat-1', sourceChatName: '시작', createdAt: '2026-12-01T01:00:00.000Z', turnCount: 1, nodeRole: 'checkpoint', isMainPath: true },
            { saveId: 'n2', sourceChatId: 'chat-1', sourceChatName: '중간1', createdAt: '2026-12-01T02:00:00.000Z', turnCount: 2, parentSaveId: 'n1', nodeRole: 'checkpoint' },
            { saveId: 'n3', sourceChatId: 'chat-1', sourceChatName: '중간2', createdAt: '2026-12-01T03:00:00.000Z', turnCount: 3, parentSaveId: 'n2', nodeRole: 'checkpoint' },
            { saveId: 'n4', sourceChatId: 'chat-1', sourceChatName: '분기점', createdAt: '2026-12-01T04:00:00.000Z', turnCount: 4, parentSaveId: 'n3', nodeRole: 'checkpoint' },
            { saveId: 'n5a', sourceChatId: 'chat-1', sourceChatName: '루트A', createdAt: '2026-12-01T05:00:00.000Z', turnCount: 5, parentSaveId: 'n4', nodeRole: 'checkpoint', isMainPath: true },
            { saveId: 'n5b', sourceChatId: 'chat-1', sourceChatName: '루트B', createdAt: '2026-12-01T06:00:00.000Z', turnCount: 5, parentSaveId: 'n4', nodeRole: 'checkpoint' },
        ]
        mocks.listMemorySaveSlots.mockReset().mockResolvedValue(slots)

        const mountDialog = () => mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '모험가',
                currentChatId: 'chat-1',
                currentChatName: '시작',
                storyTreeEnabled: true,
                activeSaveId: 'n5a',
                hasUnsavedProgress: false,
                liveTurnCount: 5,
                onOpenChange: () => {},
                onLoad: async () => {},
                onSave: async () => slots[0],
            },
        })

        mounted = mountDialog()
        await settle()

        const foldBtn = document.querySelector('[data-story-tree-fold-linear]') as HTMLButtonElement
        expect(foldBtn.getAttribute('aria-pressed')).toBe('false')
        expect(document.querySelector('[data-story-node="n2"]')).not.toBeNull()

        foldBtn.click()
        await settle()
        expect(foldBtn.getAttribute('aria-pressed')).toBe('true')
        expect(localStorage.getItem('risubard.storyTree.collapseLinearChains')).toBe('true')
        expect(document.querySelector('[data-story-node="n2"]')).toBeNull()
        expect(document.querySelector('[data-story-chain-expand]')).not.toBeNull()

        // Close and reopen Story Tree
        await unmount(mounted)
        mounted = undefined
        document.body.innerHTML = ''

        mounted = mountDialog()
        await settle()

        const reopenedFoldBtn = document.querySelector('[data-story-tree-fold-linear]') as HTMLButtonElement
        expect(reopenedFoldBtn.getAttribute('aria-pressed')).toBe('true')
        expect(document.querySelector('[data-story-node="n2"]')).toBeNull()
        expect(document.querySelector('[data-story-chain-expand]')).not.toBeNull()
    })

    test('saves the first story tree node as main instead of branch even when autosaves exist', async () => {
        const auto0 = autoSaveId('chat-1', 1, 1)
        mocks.listMemorySaveSlots.mockReset().mockResolvedValue([
            {
                saveId: auto0,
                sourceChatId: 'chat-1',
                sourceChatName: '모험',
                createdAt: '2026-12-02T08:00:00.000Z',
                turnCount: 2,
            },
        ])
        const onSave = vi.fn(async (_saveId?: string, _overwrite?: boolean, options?: {
            nodeRole?: 'checkpoint' | 'auto_tip'
            nodeTag?: 'main' | 'branch' | 'side' | 'ending' | 'bad_ending'
            isMainPath?: boolean
        }) => ({
            saveId: 'node-first',
            sourceChatId: 'chat-1',
            sourceChatName: '모험',
            nodeName: '',
            createdAt: '2026-12-02T09:00:00.000Z',
            turnCount: 3,
            nodeRole: options?.nodeRole ?? 'checkpoint',
            ...(options?.nodeTag ? { nodeTag: options.nodeTag } : {}),
            ...(options?.isMainPath ? { isMainPath: true } : {}),
        }))

        mounted = mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '리리아',
                currentChatId: 'chat-1',
                currentChatName: '모험',
                storyTreeEnabled: true,
                activeSaveId: '',
                hasUnsavedProgress: true,
                liveTurnCount: 3,
                onOpenChange: () => {},
                onLoad: async () => {},
                onSave,
            },
        })
        await settle()

        const saveBtn = document.querySelector<HTMLButtonElement>('[data-story-tree-save-new]')
        expect(saveBtn).toBeTruthy()
        saveBtn!.click()
        await settle()

        expect(onSave).toHaveBeenCalledWith(undefined, false, {
            nodeRole: 'checkpoint',
            nodeTag: 'main',
            isMainPath: true,
        })
        const firstNode = document.querySelector('[data-story-node="node-first"]') as HTMLElement
        expect(firstNode).not.toBeNull()
        expect(firstNode.querySelector('.tree-node__label')?.textContent?.trim()).toBe('메인')
        expect(document.querySelector('[data-story-node-bubble]')?.textContent).toContain('T3 메인')
    })

    test('double-clicking a story tree node opens inline rename mode instead of loading the slot', async () => {
        const slots: MemorySaveSlotSummary[] = [
            {
                saveId: 'node-root',
                sourceChatId: 'chat-1',
                sourceChatName: '모험',
                nodeName: '성문 앞',
                createdAt: '2026-12-01T01:00:00.000Z',
                turnCount: 10,
                nodeRole: 'checkpoint',
                nodeTag: 'main',
                isMainPath: true,
            },
            {
                saveId: 'node-branch',
                sourceChatId: 'chat-1',
                sourceChatName: '모험',
                nodeName: '지하 통로',
                createdAt: '2026-12-01T02:00:00.000Z',
                turnCount: 12,
                parentSaveId: 'node-root',
                nodeRole: 'checkpoint',
                nodeTag: 'branch',
            },
        ]
        mocks.listMemorySaveSlots.mockReset().mockResolvedValue(slots)
        mocks.updateMemorySaveSlotMeta.mockReset().mockImplementation(async (input: {
            saveId: string
            name?: string | null
        }) => {
            const target = slots.find((s) => s.saveId === input.saveId)!
            return {
                ...target,
                ...(input.name !== undefined ? { nodeName: input.name ?? '' } : {}),
            }
        })
        const onLoad = vi.fn(async () => {})

        mounted = mount(RisuBardSaveSlotsDialog, {
            target: document.body,
            props: {
                open: true,
                characterId: 'char-1',
                characterName: '모험가',
                currentChatId: 'chat-1',
                currentChatName: '모험',
                storyTreeEnabled: true,
                activeSaveId: 'node-root',
                hasUnsavedProgress: false,
                liveTurnCount: 10,
                onOpenChange: () => {},
                onLoad,
                onSave: async () => slots[0],
            },
        })
        await settle()

        // Help banner reflects double-click inline rename
        ;(document.querySelector('[data-story-tree-help-toggle]') as HTMLButtonElement).click()
        await settle()
        expect(document.querySelector('[data-story-tree-help-card]')?.textContent).toContain('노드 이름 인라인 편집')

        const branchBtn = document.querySelector<HTMLButtonElement>('[data-story-node="node-branch"]')!
        branchBtn.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
        await settle()

        // Must NOT load the slot on double-click
        expect(onLoad).not.toHaveBeenCalled()

        // Must enter inline title editing mode for the double-clicked node
        const inlineInput = document.querySelector<HTMLInputElement>('[data-story-node-inline-title="node-branch"]')
        expect(inlineInput).not.toBeNull()
        expect(inlineInput?.value).toBe('지하 통로')

        inlineInput!.value = '비밀 배수로'
        inlineInput!.dispatchEvent(new Event('input', { bubbles: true }))
        inlineInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        await settle()

        expect(mocks.updateMemorySaveSlotMeta).toHaveBeenCalledWith(
            expect.objectContaining({ saveId: 'node-branch', name: '비밀 배수로' }),
        )
        expect(document.querySelector('[data-story-node-inline-title="node-branch"]')).toBeNull()
        expect(document.querySelector('[data-story-node="node-branch"] .tree-node__label')?.textContent?.trim()).toBe('비밀 배수로')
    })
})
