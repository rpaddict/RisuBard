<script lang="ts">
    import {
        ArrowDownIcon,
        ArrowRightIcon,
        ArrowUpIcon,
        BracesIcon,
        CheckSquareIcon,
        ChevronsDownIcon,
        ChevronsUpIcon,
        ClipboardCopyIcon,
        ClipboardPasteIcon,
        CopyPlusIcon,
        PlusIcon,
        ReplaceAllIcon,
        ReplaceIcon,
        SearchIcon,
        Trash2Icon,
        XIcon,
    } from '@lucide/svelte'
    import { language } from 'src/lang'
    import type { PromptItem } from 'src/ts/process/prompt'
    import {
        canMovePromptV2Blocks,
        countPromptV2BodyMatches,
        getPromptV2TextSource,
        normalizePromptV2Selection,
        parsePromptV2Text,
    } from 'src/ts/promptV2'
    import ShButton from 'src/lib/UI/GUI/ShButton.svelte'

    let {
        items,
        selectedIndex,
        selectedIndices,
        clipboardCount = 0,
        onSelect,
        onSelectionChange,
        onAdd,
        onDuplicate,
        onCopy,
        onPaste,
        onRemove,
        onRemoveSelected,
        onMove,
        onMoveSelected,
        onFind,
        onReplaceOne,
        onReplaceAll,
    }: {
        items: PromptItem[]
        selectedIndex: number
        selectedIndices?: number[]
        clipboardCount?: number
        onSelect: (index: number) => void
        onSelectionChange?: (indices: number[], primaryIndex: number, openEditor?: boolean) => void
        onAdd: () => void
        onDuplicate: () => void
        onCopy?: () => void
        onPaste?: () => void
        onRemove: (index: number) => void
        onRemoveSelected?: (indices: number[]) => void
        onMove: (index: number, direction: -1 | 1) => void
        onMoveSelected?: (delta: number) => void
        onFind: (query: string) => void
        onReplaceOne?: (query: string, replacement: string) => void
        onReplaceAll?: (query: string, replacement: string) => void
    } = $props()

    let search = $state('')
    let replacement = $state('')
    let rangeAnchor = $state<number | null>(null)

    const hasSearch = $derived(search.trim().length > 0)
    const activeSelection = $derived(
        normalizePromptV2Selection(
            selectedIndices ?? (selectedIndex >= 0 ? [selectedIndex] : []),
            items.length,
            selectedIndex,
        ),
    )
    const selectedSet = $derived(new Set(activeSelection))
    const hasSelection = $derived(activeSelection.length > 0)
    const isMultiSelected = $derived(activeSelection.length > 1)
    const canMoveUp = $derived(canMovePromptV2Blocks(items.length, activeSelection, -1))
    const canMoveDown = $derived(canMovePromptV2Blocks(items.length, activeSelection, 1))

    const selectedMatchCount = $derived(hasSearch && items[selectedIndex]
        ? countPromptV2BodyMatches(items[selectedIndex], search)
        : 0)
    const canFind = $derived(selectedMatchCount > 0)
    const totalMatchCount = $derived(hasSearch ? items.reduce(
        (total, item) => total + countPromptV2BodyMatches(item, search),
        0,
    ) : 0)

    function blockName(item: PromptItem): string {
        if (item.name?.trim()) return item.name.trim()
        if (item.type === 'plain') return language.formating.plain
        if (item.type === 'jailbreak') return language.formating.jailbreak
        if (item.type === 'chat') return language.Chat
        if (item.type === 'persona') return language.formating.personaPrompt
        if (item.type === 'description') return language.formating.description
        if (item.type === 'authornote') return language.formating.authorNote
        if (item.type === 'lorebook') return language.formating.lorebook
        if (item.type === 'memory') return language.formating.memory
        if (item.type === 'postEverything') return language.formating.postEverything
        if (item.type === 'cot') return language.cot
        if (item.type === 'chatML') return 'ChatML'
        if (item.type === 'cache') return language.cachePoint
        return item.type
    }

    function blockBody(item: PromptItem) {
        const text = getPromptV2TextSource(item)
        return text ? parsePromptV2Text(text.source).body : ''
    }

    const visibleItems = $derived.by(() => {
        const query = search.trim().toLocaleLowerCase()
        return items
            .map((item, index) => ({
                item,
                index,
                name: blockName(item),
                body: query ? blockBody(item) : '',
                matchCount: query ? countPromptV2BodyMatches(item, search) : 0,
            }))
            .filter(({ name, item, body }) => !query
                || name.toLocaleLowerCase().includes(query)
                || item.type.toLocaleLowerCase().includes(query)
                || body.toLocaleLowerCase().includes(query))
    })

    const allVisibleSelected = $derived(
        visibleItems.length > 0 && visibleItems.every((row) => selectedSet.has(row.index)),
    )

    function commitSelection(indices: number[], primaryIndex: number, openEditor = false) {
        const normalized = normalizePromptV2Selection(indices, items.length, primaryIndex)
        const resolvedPrimary = normalized.includes(primaryIndex)
            ? primaryIndex
            : (normalized[0] ?? -1)
        if (onSelectionChange) {
            onSelectionChange(normalized, resolvedPrimary, openEditor)
        } else if (resolvedPrimary >= 0) {
            onSelect(resolvedPrimary)
        }
    }

    function toggleIndex(index: number) {
        const next = new Set(activeSelection)
        let primary = selectedIndex
        if (next.has(index)) {
            if (next.size <= 1) return
            next.delete(index)
            if (primary === index) {
                primary = Array.from(next).sort((a, b) => a - b)[0] ?? -1
            }
        } else {
            next.add(index)
            primary = index
        }
        rangeAnchor = index
        commitSelection(Array.from(next), primary, false)
    }

    function handleRowClick(event: MouseEvent, index: number) {
        if (event.shiftKey) {
            const anchor = rangeAnchor ?? (selectedIndex >= 0 ? selectedIndex : index)
            const visibleOrder = visibleItems.map((row) => row.index)
            const anchorPos = visibleOrder.indexOf(anchor)
            const targetPos = visibleOrder.indexOf(index)
            let range: number[]
            if (anchorPos >= 0 && targetPos >= 0) {
                const start = Math.min(anchorPos, targetPos)
                const end = Math.max(anchorPos, targetPos)
                range = visibleOrder.slice(start, end + 1)
            } else {
                const start = Math.min(anchor, index)
                const end = Math.max(anchor, index)
                range = Array.from({ length: end - start + 1 }, (_, offset) => start + offset)
            }
            const next = event.ctrlKey || event.metaKey
                ? Array.from(new Set([...activeSelection, ...range]))
                : range
            commitSelection(next, index, false)
            return
        }
        if (event.ctrlKey || event.metaKey) {
            toggleIndex(index)
            return
        }
        rangeAnchor = index
        commitSelection([index], index, true)
    }

    function toggleSelectAllVisible() {
        if (visibleItems.length === 0) return
        if (allVisibleSelected) {
            const keep = selectedIndex >= 0 && selectedIndex < items.length
                ? selectedIndex
                : visibleItems[0].index
            rangeAnchor = keep
            commitSelection([keep], keep, false)
        } else {
            const allIndices = visibleItems.map((row) => row.index)
            const primary = allIndices.includes(selectedIndex) ? selectedIndex : allIndices[0]
            rangeAnchor = primary
            commitSelection(allIndices, primary, false)
        }
    }

    function clearMultiSelection() {
        const keep = selectedIndex >= 0 && selectedIndex < items.length
            ? selectedIndex
            : (activeSelection[0] ?? -1)
        if (keep < 0) return
        rangeAnchor = keep
        commitSelection([keep], keep, false)
    }

    function handleMove(delta: number) {
        if (!hasSelection) return
        if (onMoveSelected) {
            onMoveSelected(delta)
            return
        }
        const direction: -1 | 1 = delta < 0 ? -1 : 1
        onMove(selectedIndex, direction)
    }

    function handleDelete() {
        if (!hasSelection) return
        if (onRemoveSelected) {
            onRemoveSelected(activeSelection)
            return
        }
        onRemove(selectedIndex)
    }

    const pasteTitle = $derived(
        clipboardCount > 0
            ? language.promptV2.pasteBlocksCount(clipboardCount)
            : language.promptV2.pasteBlocks,
    )
</script>

<section class="flex h-full min-h-0 flex-col" aria-label={language.promptV2.blockList}>
    <header class="prompt-v2-pane-header prompt-v2-block-list-header border-b border-darkborderc px-3 py-3">
        <div class="flex items-center gap-2">
            <div class="flex min-w-0 items-center gap-2 font-medium">
                <BracesIcon size={16} class="shrink-0 text-borderc" />
                <span class="truncate">{language.promptV2.blockList}</span>
            </div>
            <div class="ml-auto flex shrink-0 items-center gap-1">
                {#if items.length > 0}
                    <ShButton
                        data-prompt-v2-select-all
                        size="icon-xs"
                        variant={allVisibleSelected && isMultiSelected ? 'soft-primary' : 'ghost'}
                        onclick={toggleSelectAllVisible}
                        title={allVisibleSelected && isMultiSelected ? language.promptV2.clearBlockSelection : language.promptV2.selectAllBlocks}
                        aria-label={allVisibleSelected && isMultiSelected ? language.promptV2.clearBlockSelection : language.promptV2.selectAllBlocks}
                    >
                        <CheckSquareIcon size={14} />
                    </ShButton>
                {/if}
                <span class="rounded-full bg-darkbutton px-2 py-0.5 text-[11px] text-textcolor2 tabular-nums">
                    {language.promptV2.blockCount(items.length)}
                </span>
            </div>
        </div>
        <div class="relative mt-2.5">
            <SearchIcon size={14} class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-textcolor2" />
            <input
                data-prompt-v2-find
                class="h-9 w-full rounded-md border border-darkborderc bg-transparent pl-9 pr-11 text-sm outline-none placeholder:text-textcolor2 focus:border-borderc focus:ring-2 focus:ring-borderc/50"
                bind:value={search}
                placeholder={language.promptV2.searchBlocks}
                onkeydown={(event) => {
                    if (event.key === 'Enter' && !event.isComposing && canFind) {
                        event.preventDefault()
                        onFind(search)
                    }
                }}
            />
            <button
                type="button"
                class="absolute right-1 top-0.5 flex h-8 w-8 items-center justify-center rounded text-textcolor2 hover:bg-selected hover:text-textcolor disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-borderc"
                disabled={!canFind}
                title={language.promptV2.jumpToMatch}
                aria-label={language.promptV2.jumpToMatch}
                onclick={() => onFind(search)}
            ><ArrowRightIcon size={16} /></button>
        </div>
        <div class="replacement-row mt-2">
            <input
                data-prompt-v2-replacement
                class="h-8 min-w-0 rounded-md border border-darkborderc bg-transparent px-2.5 text-sm outline-none placeholder:text-textcolor2 focus:border-borderc focus:ring-2 focus:ring-borderc/50"
                bind:value={replacement}
                placeholder={language.promptV2.replaceWith}
                onkeydown={(event) => {
                    if (event.key === 'Enter' && !event.isComposing && selectedMatchCount > 0 && search !== replacement) {
                        event.preventDefault()
                        onReplaceOne?.(search, replacement)
                    }
                }}
            />
            <ShButton
                data-prompt-v2-replace-one
                size="xs"
                variant="secondary"
                disabled={selectedMatchCount === 0 || search === replacement}
                onclick={() => onReplaceOne?.(search, replacement)}
                title={language.promptV2.replaceOneHint}
            >
                <ReplaceIcon size={13} />
                {language.promptV2.replaceOne}
                <span data-prompt-v2-selected-match-count class="match-count">{selectedMatchCount}</span>
            </ShButton>
            <ShButton
                data-prompt-v2-replace-all
                size="xs"
                variant="secondary"
                disabled={totalMatchCount === 0 || search === replacement}
                onclick={() => onReplaceAll?.(search, replacement)}
                title={language.promptV2.replaceAllHint}
            >
                <ReplaceAllIcon size={13} />
                {language.promptV2.replaceAll}
                <span data-prompt-v2-total-match-count class="match-count">{totalMatchCount}</span>
            </ShButton>
        </div>
        {#if isMultiSelected}
            <div data-prompt-v2-selection-bar class="selection-bar mt-2">
                <span class="selection-bar__count tabular-nums">{language.promptV2.selectedBlocksCount(activeSelection.length)}</span>
                <button
                    type="button"
                    class="selection-bar__clear"
                    onclick={clearMultiSelection}
                    aria-label={language.promptV2.clearBlockSelection}
                >
                    <XIcon size={12} />
                    <span>{language.promptV2.clearBlockSelection}</span>
                </button>
            </div>
        {/if}
    </header>

    <div class="block-list-body">
        <div class="block-toolbar" role="toolbar" aria-orientation="vertical" aria-label={language.promptV2.blockToolbar}>
            <button
                type="button"
                data-prompt-v2-action="add"
                aria-label={language.promptV2.newBlock}
                title={language.promptV2.newBlock}
                onclick={onAdd}
            ><PlusIcon size={16} /></button>
            <button
                type="button"
                data-prompt-v2-action="duplicate"
                disabled={!hasSelection}
                aria-label={language.promptV2.duplicateBlock}
                title={language.promptV2.duplicateBlock}
                onclick={onDuplicate}
            ><CopyPlusIcon size={16} /></button>
            <span class="toolbar-divider" role="separator"></span>
            <button
                type="button"
                data-prompt-v2-action="copy"
                disabled={!hasSelection || !onCopy}
                aria-label={language.promptV2.copyBlocks}
                title={language.promptV2.copyBlocks}
                onclick={() => onCopy?.()}
            ><ClipboardCopyIcon size={16} /></button>
            <button
                type="button"
                data-prompt-v2-action="paste"
                class:has-clipboard={clipboardCount > 0}
                disabled={clipboardCount === 0 || !onPaste}
                aria-label={pasteTitle}
                title={pasteTitle}
                onclick={() => onPaste?.()}
            >
                <ClipboardPasteIcon size={16} />
                {#if clipboardCount > 0}
                    <span data-prompt-v2-clipboard-count class="clipboard-badge tabular-nums">{clipboardCount}</span>
                {/if}
            </button>
            <span class="toolbar-divider" role="separator"></span>
            <button
                type="button"
                data-prompt-v2-action="move-up-5"
                disabled={!canMoveUp}
                aria-label={language.promptV2.moveUpFive}
                title={language.promptV2.moveUpFive}
                onclick={() => handleMove(-5)}
            ><ChevronsUpIcon size={16} /></button>
            <button
                type="button"
                data-prompt-v2-action="move-up"
                disabled={!canMoveUp}
                aria-label={language.promptV2.moveUp}
                title={language.promptV2.moveUp}
                onclick={() => handleMove(-1)}
            ><ArrowUpIcon size={16} /></button>
            <button
                type="button"
                data-prompt-v2-action="move-down"
                disabled={!canMoveDown}
                aria-label={language.promptV2.moveDown}
                title={language.promptV2.moveDown}
                onclick={() => handleMove(1)}
            ><ArrowDownIcon size={16} /></button>
            <button
                type="button"
                data-prompt-v2-action="move-down-5"
                disabled={!canMoveDown}
                aria-label={language.promptV2.moveDownFive}
                title={language.promptV2.moveDownFive}
                onclick={() => handleMove(5)}
            ><ChevronsDownIcon size={16} /></button>
            <span class="toolbar-divider" role="separator"></span>
            <button
                type="button"
                data-prompt-v2-action="delete"
                class="danger"
                disabled={!hasSelection}
                aria-label={language.promptV2.deleteBlock}
                title={language.promptV2.deleteBlock}
                onclick={handleDelete}
            ><Trash2Icon size={16} /></button>
        </div>

        <div
            class="block-list-scroll"
            role="listbox"
            aria-multiselectable="true"
            aria-label={language.promptV2.blockList}
        >
            {#if visibleItems.length > 0}
                <div class="flex flex-col gap-0.5">
                    {#each visibleItems as row (row.item)}
                        {@const isFocused = row.index === selectedIndex}
                        {@const isChecked = selectedSet.has(row.index)}
                        <div
                            class="prompt-v2-list-row"
                            class:prompt-v2-list-row--selected={isFocused}
                            class:prompt-v2-list-row--checked={isChecked && !isFocused}
                            role="option"
                            aria-selected={isChecked}
                        >
                            <input
                                type="checkbox"
                                class="block-select-checkbox"
                                checked={isChecked}
                                aria-label={`${language.promptV2.toggleBlockSelection}: ${row.name}`}
                                onclick={(event) => event.stopPropagation()}
                                onchange={() => toggleIndex(row.index)}
                            />
                            <button
                                type="button"
                                class="block-row-trigger"
                                onclick={(event) => handleRowClick(event, row.index)}
                            >
                                <span class="truncate" title={row.name}>{row.name}</span>
                                {#if row.matchCount > 0}
                                    <span class="match-badge">{language.promptV2.matchCount(row.matchCount)}</span>
                                {/if}
                            </button>
                        </div>
                    {/each}
                </div>
            {:else}
                <div class="flex min-h-44 items-center justify-center px-5 text-center text-sm text-textcolor2">
                    {items.length === 0 ? language.promptV2.noBlocks : language.promptV2.noSearchResults}
                </div>
            {/if}
        </div>
    </div>
</section>

<style>
    .block-list-body {
        display: flex;
        min-height: 0;
        flex: 1;
        overflow: hidden;
    }

    .block-toolbar {
        display: flex;
        flex: 0 0 auto;
        flex-direction: column;
        gap: .2rem;
        border-right: 1px solid var(--color-darkborderc);
        padding: .4rem .3rem;
        overflow-x: hidden;
        overflow-y: auto;
        scrollbar-width: thin;
        background: color-mix(in srgb, var(--color-darkbutton) 22%, transparent);
    }

    .block-toolbar button {
        position: relative;
        display: grid;
        width: 2.15rem;
        min-height: 2.15rem;
        flex-shrink: 0;
        border: 1px solid transparent;
        border-radius: calc(var(--risu-radius-lg) * 0.85);
        padding: 0;
        place-items: center;
        color: var(--color-textcolor);
        background: color-mix(in srgb, var(--color-darkbutton) 45%, transparent);
        cursor: pointer;
        transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease, opacity 150ms ease;
    }

    .block-toolbar button:hover:not(:disabled) {
        border-color: color-mix(in srgb, var(--color-borderc) 65%, var(--color-darkborderc));
        background: color-mix(in srgb, var(--color-selected) 36%, var(--color-darkbg));
    }

    .block-toolbar button:focus-visible {
        outline: 2px solid var(--color-borderc);
        outline-offset: 1px;
    }

    .block-toolbar button:disabled {
        opacity: .38;
        cursor: not-allowed;
    }

    .block-toolbar button.has-clipboard {
        border-color: color-mix(in srgb, var(--color-borderc) 55%, var(--color-darkborderc));
        color: var(--color-binding-text);
        background: color-mix(in srgb, var(--color-binding) 62%, var(--color-darkbg));
    }

    .block-toolbar button.danger {
        color: var(--color-danger);
    }

    .block-toolbar button.danger:hover:not(:disabled) {
        border-color: var(--color-danger);
        background: color-mix(in srgb, var(--color-danger) 16%, var(--color-darkbg));
    }

    .clipboard-badge {
        position: absolute;
        top: 2px;
        right: 2px;
        min-width: .95rem;
        border-radius: 999px;
        padding: 0 .2rem;
        color: var(--color-binding-text);
        background: var(--color-binding);
        font-size: .58rem;
        font-weight: 700;
        line-height: 1.3;
        text-align: center;
    }

    .toolbar-divider {
        width: 100%;
        height: 1px;
        margin: .1rem 0;
        background: var(--color-darkborderc);
    }

    .block-list-scroll {
        min-width: 0;
        min-height: 0;
        flex: 1;
        overflow-y: auto;
        scrollbar-gutter: stable;
        padding: .35rem;
    }

    .prompt-v2-list-row {
        display: flex;
        width: 100%;
        align-items: center;
        gap: .4rem;
        border-radius: calc(var(--risu-radius-lg) * 0.9);
        padding: .25rem .45rem;
        transition: background-color 160ms ease, box-shadow 160ms ease;
    }

    .prompt-v2-list-row:hover {
        background: color-mix(in srgb, var(--color-selected) 24%, transparent);
    }

    .prompt-v2-list-row--checked {
        background: color-mix(in srgb, var(--color-selected) 26%, transparent);
    }

    .prompt-v2-list-row--selected {
        background: color-mix(in srgb, var(--color-selected) 42%, transparent);
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-borderc) 65%, transparent);
    }

    .block-select-checkbox {
        width: .95rem;
        height: .95rem;
        flex: 0 0 auto;
        margin: 0;
        accent-color: var(--color-borderc);
        cursor: pointer;
    }

    .block-row-trigger {
        display: flex;
        min-width: 0;
        flex: 1;
        align-items: center;
        gap: .4rem;
        border: 0;
        padding: .3rem .1rem;
        color: inherit;
        background: transparent;
        text-align: left;
        cursor: pointer;
    }

    .block-row-trigger:focus-visible {
        outline: 2px solid color-mix(in srgb, var(--color-borderc) 55%, transparent);
        outline-offset: 1px;
        border-radius: var(--risu-radius-sm);
    }

    .selection-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: .4rem;
        border-radius: calc(var(--risu-radius-lg) * 0.8);
        padding: .25rem .5rem;
        color: var(--color-binding-text);
        background: color-mix(in srgb, var(--color-binding) 65%, var(--color-darkbg));
        font-size: .72rem;
    }

    .selection-bar__count {
        font-weight: 600;
    }

    .selection-bar__clear {
        display: inline-flex;
        align-items: center;
        gap: .2rem;
        border: 0;
        border-radius: var(--risu-radius-sm);
        padding: .1rem .3rem;
        color: inherit;
        background: transparent;
        font-size: .7rem;
        cursor: pointer;
    }

    .selection-bar__clear:hover {
        background: color-mix(in srgb, var(--color-darkbg) 35%, transparent);
    }

    .replacement-row {
        display: grid;
        grid-template-columns: minmax(4.5rem, 1fr) auto auto;
        gap: .3rem;
    }

    .match-count,
    .match-badge {
        border-radius: 999px;
        color: var(--color-textcolor2);
        background: color-mix(in srgb, var(--color-selected) 42%, transparent);
        font-size: .62rem;
        line-height: 1.2;
    }
    .match-count { min-width: 1.05rem; padding: .08rem .28rem; text-align: center; }
    .match-badge { padding: .08rem .38rem; flex-shrink: 0; }

    @media (prefers-reduced-motion: reduce) {
        .block-toolbar button,
        .prompt-v2-list-row { transition: none; }
    }
</style>
