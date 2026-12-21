// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { writable } from 'svelte/store'
import type { PromptItem } from 'src/ts/process/prompt'
import {
    clonePromptV2Blocks,
    duplicatePromptV2Blocks,
    movePromptV2Blocks,
    pastePromptV2BlocksBelow,
    removePromptV2Blocks,
} from 'src/ts/promptV2'
import PromptV2BlockList from './PromptV2BlockList.svelte'

vi.mock(import('src/ts/storage/database.svelte'), () => ({
    appVer: '1234.5.67',
    getCurrentCharacter: () => ({}),
    getDatabase: () => ({}),
}) as typeof import('src/ts/storage/database.svelte'))

vi.mock(import('src/ts/globalApi.svelte'), () => ({
    aiWatermarkingLawApplies: () => false,
    getFileSrc: () => Promise.resolve(''),
}))

vi.mock(import('src/ts/stores.svelte'), () => ({
    DBState: { db: { globalChatVariables: {} } },
    selIdState: { selId: 0 },
    selectedCharID: writable(0),
}) as typeof import('src/ts/stores.svelte'))

let mounted: ReturnType<typeof mount> | undefined

afterEach(async () => {
    if (mounted) await unmount(mounted)
    mounted = undefined
    document.body.replaceChildren()
})

const makeBlock = (name: string, text = name): PromptItem => ({
    type: 'plain',
    type2: 'normal',
    role: 'system',
    name,
    text,
})

describe('Prompt V2 multi-block helpers', () => {
    it('moves single, contiguous, and non-contiguous selections up and down while preserving order', () => {
        const items = ['A', 'B', 'C', 'D', 'E'].map((n) => makeBlock(n))

        // Move scattered [1, 3] (B, D) up by 1 -> [B, A, D, C, E]
        const up = movePromptV2Blocks(items, [1, 3], -1, 3)
        expect(up.items.map((b) => b.name)).toEqual(['B', 'A', 'D', 'C', 'E'])
        expect(up.selectedIndices).toEqual([0, 2])
        expect(up.selectedIndex).toBe(2)

        // Move contiguous [0, 1] down by 5 (clamps cleanly to bottom) -> [C, D, E, A, B]
        const down = movePromptV2Blocks(items, [0, 1], 5, 0)
        expect(down.items.map((b) => b.name)).toEqual(['C', 'D', 'E', 'A', 'B'])
        expect(down.selectedIndices).toEqual([3, 4])
        expect(down.selectedIndex).toBe(3)
    })

    it('removes multiple selected blocks and clamps selection cleanly', () => {
        const items = ['A', 'B', 'C', 'D'].map((n) => makeBlock(n))
        const removed = removePromptV2Blocks(items, [1, 3])
        expect(removed.items.map((b) => b.name)).toEqual(['A', 'C'])
        expect(removed.selectedIndices).toEqual([1])
        expect(removed.selectedIndex).toBe(1)
    })

    it('duplicates selected blocks below the last selected block and deep-clones paste below anchor', () => {
        const source = ['A', 'B', 'C'].map((n) => makeBlock(n))
        const dup = duplicatePromptV2Blocks(source, [0, 1], 0)
        expect(dup.items.map((b) => b.name)).toEqual(['A', 'B', 'A', 'B', 'C'])
        expect(dup.selectedIndices).toEqual([2, 3])

        const copied = clonePromptV2Blocks(source, [0, 2])
        const target = ['X', 'Y', 'Z'].map((n) => makeBlock(n))
        const pasted = pastePromptV2BlocksBelow(target, copied, 0)
        expect(pasted.items.map((b) => b.name)).toEqual(['X', 'A', 'C', 'Y', 'Z'])
        expect(pasted.selectedIndices).toEqual([1, 2])
        expect(pasted.selectedIndex).toBe(1)

        // Mutating pasted block must not mutate clipboard or source
        pasted.items[1].name = 'Edited'
        expect(source[0].name).toBe('A')
        expect(copied[0].name).toBe('A')
    })
})

describe('Prompt V2 block list actions', () => {
    it('offers replacement text with replace-one and replace-all actions under block search', async () => {
        const items: PromptItem[] = [
            makeBlock('First', 'Body body'),
            makeBlock('Second', 'Body'),
        ]
        const onReplaceOne = vi.fn()
        const onReplaceAll = vi.fn()
        mounted = mount(PromptV2BlockList, {
            target: document.body,
            props: {
                items,
                selectedIndex: 0,
                onSelect: vi.fn(),
                onAdd: vi.fn(),
                onDuplicate: vi.fn(),
                onRemove: vi.fn(),
                onMove: vi.fn(),
                onFind: vi.fn(),
                onReplaceOne,
                onReplaceAll,
            },
        })
        await tick()

        const find = document.querySelector<HTMLInputElement>('[data-prompt-v2-find]')!
        const replacement = document.querySelector<HTMLInputElement>('[data-prompt-v2-replacement]')!
        find.value = 'body'
        find.dispatchEvent(new Event('input', { bubbles: true }))
        replacement.value = 'Copy'
        replacement.dispatchEvent(new Event('input', { bubbles: true }))
        await tick()

        expect(document.querySelector('[data-prompt-v2-selected-match-count]')?.textContent).toContain('2')
        expect(document.querySelector('[data-prompt-v2-total-match-count]')?.textContent).toContain('3')
        document.querySelector<HTMLButtonElement>('[data-prompt-v2-replace-one]')!.click()
        document.querySelector<HTMLButtonElement>('[data-prompt-v2-replace-all]')!.click()

        expect(onReplaceOne).toHaveBeenCalledWith('body', 'Copy')
        expect(onReplaceAll).toHaveBeenCalledWith('body', 'Copy')
    })

    it('renders vertical block toolbar with add, duplicate, copy, paste, move, and delete actions without reading bodies', async () => {
        let bodyReads = 0
        const items: PromptItem[] = [
            {
                type: 'plain', type2: 'normal', role: 'system', name: 'Block 1',
                get text() { bodyReads++; return 'Body 1' },
            },
            {
                type: 'plain', type2: 'normal', role: 'system', name: 'Block 2',
                get text() { bodyReads++; return 'Body 2' },
            },
            {
                type: 'plain', type2: 'normal', role: 'system', name: 'Block 3',
                get text() { bodyReads++; return 'Body 3' },
            },
        ]
        const onAdd = vi.fn()
        const onDuplicate = vi.fn()
        const onCopy = vi.fn()
        const onPaste = vi.fn()
        const onMoveSelected = vi.fn()
        const onRemoveSelected = vi.fn()
        const onSelectionChange = vi.fn()

        mounted = mount(PromptV2BlockList, {
            target: document.body,
            props: {
                items,
                selectedIndex: 1,
                selectedIndices: [0, 1],
                clipboardCount: 2,
                onSelect: vi.fn(),
                onSelectionChange,
                onAdd,
                onDuplicate,
                onCopy,
                onPaste,
                onRemove: vi.fn(),
                onRemoveSelected,
                onMove: vi.fn(),
                onMoveSelected,
                onFind: vi.fn(),
            },
        })
        await tick()

        expect(bodyReads).toBe(0)
        expect(document.querySelector('footer')).toBeNull()
        expect(document.querySelector('[data-prompt-v2-selection-bar]')).not.toBeNull()
        expect(document.querySelector('[data-prompt-v2-clipboard-count]')?.textContent).toBe('2')

        document.querySelector<HTMLButtonElement>('[data-prompt-v2-action="add"]')!.click()
        document.querySelector<HTMLButtonElement>('[data-prompt-v2-action="duplicate"]')!.click()
        document.querySelector<HTMLButtonElement>('[data-prompt-v2-action="copy"]')!.click()
        document.querySelector<HTMLButtonElement>('[data-prompt-v2-action="paste"]')!.click()
        document.querySelector<HTMLButtonElement>('[data-prompt-v2-action="move-down"]')!.click()
        document.querySelector<HTMLButtonElement>('[data-prompt-v2-action="move-down-5"]')!.click()
        document.querySelector<HTMLButtonElement>('[data-prompt-v2-action="delete"]')!.click()

        expect(onAdd).toHaveBeenCalledOnce()
        expect(onDuplicate).toHaveBeenCalledOnce()
        expect(onCopy).toHaveBeenCalledOnce()
        expect(onPaste).toHaveBeenCalledOnce()
        expect(onMoveSelected).toHaveBeenNthCalledWith(1, 1)
        expect(onMoveSelected).toHaveBeenNthCalledWith(2, 5)
        expect(onRemoveSelected).toHaveBeenCalledWith([0, 1])

        // Checking the third block checkbox adds index 2 to selection
        const checkboxes = document.querySelectorAll<HTMLInputElement>('.block-select-checkbox')
        checkboxes[2].click()
        expect(onSelectionChange).toHaveBeenCalledWith([0, 1, 2], 2, false)
    })
})
