<script lang="ts">
    import {
        ArrowDownIcon,
        ArrowUpIcon,
        BracesIcon,
        CheckIcon,
        ChevronDownIcon,
        ChevronRightIcon,
        ClipboardIcon,
        Code2Icon,
        EyeIcon,
        PlusIcon,
        RotateCcwIcon,
        SlidersHorizontalIcon,
        Trash2Icon,
        XIcon,
    } from '@lucide/svelte'
    import { language } from 'src/lang'
    import ShAccordion from 'src/lib/UI/GUI/ShAccordion.svelte'
    import ShButton from 'src/lib/UI/GUI/ShButton.svelte'
    import ShSwitch from 'src/lib/UI/GUI/ShSwitch.svelte'
    import SelectInput from 'src/lib/UI/GUI/SelectInput.svelte'
    import OptionInput from 'src/lib/UI/GUI/OptionInput.svelte'
    import { tooltip } from 'src/ts/gui/tooltip'
    import {
        buildPersonaToggleBranchesSnippet,
        createPersonaToggleItem,
        findDuplicatePersonaToggleKeys,
        isValueToggleKind,
        parsePersonaToggleItems,
        parsePersonaToggleTree,
        sanitizeToggleKey,
        serializePersonaToggleItems,
        type PersonaToggleDesignerItem,
        type PersonaToggleItemKind,
        type PersonaToggleTreeItem,
    } from 'src/ts/personaToggleDesigner'

    type DesignerTab = 'designer' | 'source' | 'preview'

    let {
        personaKey,
        value = '',
        previewValues = {},
        onChange,
        onPreviewValueChange,
        onResetPreview,
        onInsertSnippet,
    }: {
        personaKey: string
        value?: string
        previewValues?: Record<string, string>
        onChange: (value: string) => void
        onPreviewValueChange?: (key: string, value: string) => void
        onResetPreview?: () => void
        onInsertSnippet?: (snippet: string) => void
    } = $props()

    let open = $state(false)
    let activeTab = $state<DesignerTab>('designer')
    let items = $state<PersonaToggleDesignerItem[]>([])
    let lastSyncedPersonaKey = ''
    let lastCommittedValue = ''
    let copiedItemId = $state('')
    let copyTimer: ReturnType<typeof setTimeout> | undefined

    const labels = $derived(language.settingsWorkspace.personaManager.toggles)
    const tree = $derived(parsePersonaToggleTree(value))
    const duplicateKeys = $derived(findDuplicatePersonaToggleKeys(items))
    const toggleCount = $derived(tree.definitions.length)

    $effect(() => {
        const nextValue = value ?? ''
        if (personaKey !== lastSyncedPersonaKey) {
            lastSyncedPersonaKey = personaKey
            lastCommittedValue = nextValue
            items = parsePersonaToggleItems(nextValue)
            return
        }
        if (nextValue !== lastCommittedValue) {
            lastCommittedValue = nextValue
            items = parsePersonaToggleItems(nextValue)
        }
    })

    function commitItems(nextItems: PersonaToggleDesignerItem[]): void {
        items = nextItems
        const serialized = serializePersonaToggleItems(nextItems)
        lastCommittedValue = serialized
        onChange(serialized)
    }

    function existingKeys(): string[] {
        return items.filter((item) => isValueToggleKind(item.kind)).map((item) => item.key)
    }

    function addItem(kind: PersonaToggleItemKind): void {
        open = true
        activeTab = 'designer'
        const defaults = kind === 'select'
            ? {
                label: labels.defaultLabel,
                options: [labels.defaultSelectOption1, labels.defaultSelectOption2],
            }
            : kind === 'group'
                ? { label: labels.defaultGroupLabel }
                : kind === 'switch' || kind === 'text' || kind === 'textarea'
                    ? { label: labels.defaultLabel }
                    : undefined
        const created = createPersonaToggleItem(kind, existingKeys(), defaults)
        const next = [...items, created]
        if (kind === 'group') {
            next.push(createPersonaToggleItem('groupEnd', existingKeys()))
        }
        commitItems(next)
    }

    function updateItem(id: string, patch: Partial<PersonaToggleDesignerItem>): void {
        const next = items.map((item) => {
            if (item.id !== id) return item
            const updated: PersonaToggleDesignerItem = { ...item, ...patch }
            if (patch.kind && patch.kind !== item.kind) {
                if (patch.kind === 'select' && updated.options.length === 0) {
                    updated.options = [labels.defaultSelectOption1, labels.defaultSelectOption2]
                }
                if (isValueToggleKind(patch.kind) && !sanitizeToggleKey(updated.key)) {
                    updated.key = createPersonaToggleItem(patch.kind, existingKeys()).key
                }
                if (patch.kind === 'groupEnd') {
                    updated.key = ''
                    updated.label = ''
                    updated.options = []
                }
            }
            return updated
        })
        commitItems(next)
    }

    function updateOption(itemId: string, optionIndex: number, text: string): void {
        const next = items.map((item) => {
            if (item.id !== itemId) return item
            const options = [...item.options]
            options[optionIndex] = text
            return { ...item, options }
        })
        commitItems(next)
    }

    function addOption(itemId: string): void {
        const next = items.map((item) => {
            if (item.id !== itemId) return item
            const index = item.options.length + 1
            return { ...item, options: [...item.options, `${labels.optionPlaceholder} ${index}`] }
        })
        commitItems(next)
    }

    function removeOption(itemId: string, optionIndex: number): void {
        const next = items.map((item) => {
            if (item.id !== itemId) return item
            return { ...item, options: item.options.filter((_, idx) => idx !== optionIndex) }
        })
        commitItems(next)
    }

    function moveItem(index: number, delta: -1 | 1): void {
        const target = index + delta
        if (target < 0 || target >= items.length) return
        const next = [...items]
        const [moved] = next.splice(index, 1)
        next.splice(target, 0, moved)
        commitItems(next)
    }

    function removeItem(id: string): void {
        commitItems(items.filter((item) => item.id !== id))
    }

    function handleSourceInput(nextValue: string): void {
        lastCommittedValue = nextValue
        items = parsePersonaToggleItems(nextValue)
        onChange(nextValue)
    }

    async function copyVariableKey(item: PersonaToggleDesignerItem): Promise<void> {
        const key = sanitizeToggleKey(item.key)
        if (!key || !navigator.clipboard?.writeText) return
        await navigator.clipboard.writeText(`toggle_${key}`)
        copiedItemId = item.id
        if (copyTimer) clearTimeout(copyTimer)
        copyTimer = setTimeout(() => { copiedItemId = '' }, 1400)
    }

    function insertItemSnippet(item: PersonaToggleDesignerItem): void {
        const snippet = buildPersonaToggleBranchesSnippet(item)
        if (snippet) onInsertSnippet?.(snippet)
    }

    function insertActionLabel(kind: PersonaToggleItemKind): string {
        if (kind === 'select') return labels.insertBranches
        if (kind === 'switch') return labels.insertCondition
        return labels.insertVariable
    }

    function placeholderForLabel(kind: PersonaToggleItemKind): string {
        if (kind === 'group') return labels.groupLabelPlaceholder
        if (kind === 'divider') return labels.dividerLabelPlaceholder
        if (kind === 'caption') return labels.captionPlaceholder
        return labels.labelPlaceholder
    }
</script>

{#snippet renderPreviewItems(treeItems: PersonaToggleTreeItem[])}
    {#each treeItems as entry, index}
        {#if index > 0 && entry.type !== 'divider' && treeItems[index - 1]?.type !== 'divider' && entry.type !== 'caption'}
            <div class="preview-sep"></div>
        {/if}

        {#if entry.type === 'group'}
            <ShAccordion class="w-full" name={entry.label}>
                <div class="flex flex-col px-1 pb-1">
                    {@render renderPreviewItems(entry.children)}
                </div>
            </ShAccordion>
        {:else if entry.type === 'caption'}
            <p class="preview-caption">{entry.label}</p>
        {:else if entry.type === 'divider'}
            <div class="preview-divider">
                {#if entry.label}<span>{entry.label}</span>{/if}
                <div class="preview-divider-line"></div>
            </div>
        {:else if entry.type === 'toggle'}
            {@const def = entry.definition}
            <div class="preview-row" data-persona-toggle-preview={def.key}>
                <span class="preview-label">{def.label}</span>
                {#if def.type === 'select'}
                    <SelectInput
                        className="w-36 shrink-0"
                        size="sm"
                        value={previewValues[def.key] ?? '0'}
                        onchange={(event) => onPreviewValueChange?.(def.key, event.currentTarget.value)}
                    >
                        {#each def.options as option, optionIndex}
                            <OptionInput value={String(optionIndex)}>{option}</OptionInput>
                        {/each}
                    </SelectInput>
                {:else if def.type === 'text'}
                    <input
                        class="preview-input"
                        value={previewValues[def.key] ?? ''}
                        aria-label={def.label}
                        oninput={(event) => onPreviewValueChange?.(def.key, event.currentTarget.value)}
                    />
                {:else if def.type === 'textarea'}
                    <textarea
                        class="preview-textarea"
                        rows="2"
                        value={previewValues[def.key] ?? ''}
                        aria-label={def.label}
                        oninput={(event) => onPreviewValueChange?.(def.key, event.currentTarget.value)}
                    ></textarea>
                {:else}
                    <ShSwitch
                        className="shrink-0"
                        checked={(previewValues[def.key] ?? '0') === '1'}
                        onCheckedChange={(checked) => onPreviewValueChange?.(def.key, checked ? '1' : '0')}
                    />
                {/if}
            </div>
        {/if}
    {/each}
{/snippet}

<section class="toggle-designer" data-persona-toggle-designer>
    <div class="designer-header">
        <button
            type="button"
            class="designer-collapse"
            data-persona-toggle-collapse
            aria-expanded={open}
            onclick={() => { open = !open }}
        >
            {#if open}
                <ChevronDownIcon size={15} />
            {:else}
                <ChevronRightIcon size={15} />
            {/if}
            <SlidersHorizontalIcon size={15} class="designer-title-icon" />
            <span class="designer-title">{labels.sectionTitle}</span>
            <span class="designer-count" data-persona-toggle-count>{labels.count(toggleCount)}</span>
        </button>

        {#if open}
            <div class="designer-tabs" role="tablist" aria-label={labels.sectionTitle}>
                <button
                    type="button"
                    role="tab"
                    data-persona-toggle-tab="designer"
                    aria-selected={activeTab === 'designer'}
                    class:active={activeTab === 'designer'}
                    onclick={() => { activeTab = 'designer' }}
                >
                    <SlidersHorizontalIcon size={13} />
                    <span>{labels.designerTab}</span>
                </button>
                <button
                    type="button"
                    role="tab"
                    data-persona-toggle-tab="source"
                    aria-selected={activeTab === 'source'}
                    class:active={activeTab === 'source'}
                    onclick={() => { activeTab = 'source' }}
                >
                    <Code2Icon size={13} />
                    <span>{labels.sourceTab}</span>
                </button>
                <button
                    type="button"
                    role="tab"
                    data-persona-toggle-tab="preview"
                    aria-selected={activeTab === 'preview'}
                    class:active={activeTab === 'preview'}
                    onclick={() => { activeTab = 'preview' }}
                >
                    <EyeIcon size={13} />
                    <span>{labels.previewTab}</span>
                </button>
            </div>
        {:else if toggleCount === 0}
            <ShButton
                size="sm"
                variant="outline"
                data-persona-toggle-quick-add
                onclick={() => addItem('select')}
            >
                <PlusIcon size={14} />
                <span>{labels.addSelect}</span>
            </ShButton>
        {/if}
    </div>

    {#if open}
        <div class="designer-body">
            {#if activeTab === 'designer'}
                {#if items.length === 0}
                    <div class="designer-empty" data-persona-toggle-empty>
                        <p>{labels.emptyHint}</p>
                        <div class="quick-add-row">
                            <ShButton size="sm" variant="primary" data-persona-toggle-add="select" onclick={() => addItem('select')}>
                                <PlusIcon size={14} />{labels.addSelect}
                            </ShButton>
                            <ShButton size="sm" variant="outline" data-persona-toggle-add="switch" onclick={() => addItem('switch')}>
                                <PlusIcon size={14} />{labels.addSwitch}
                            </ShButton>
                            <ShButton size="sm" variant="outline" data-persona-toggle-add="text" onclick={() => addItem('text')}>
                                <PlusIcon size={14} />{labels.addText}
                            </ShButton>
                            <ShButton size="sm" variant="outline" data-persona-toggle-add="group" onclick={() => addItem('group')}>
                                <PlusIcon size={14} />{labels.addGroup}
                            </ShButton>
                        </div>
                    </div>
                {:else}
                    <div class="designer-list" data-persona-toggle-list>
                        {#each items as item, index (item.id)}
                            {@const isValue = isValueToggleKind(item.kind)}
                            {@const sanitizedKey = sanitizeToggleKey(item.key)}
                            {@const isDuplicate = isValue && sanitizedKey.length > 0 && duplicateKeys.has(sanitizedKey)}
                            <div
                                class="toggle-item"
                                class:toggle-item--structural={!isValue}
                                class:toggle-item--duplicate={isDuplicate}
                                data-persona-toggle-item={item.kind}
                            >
                                <div class="toggle-item-main">
                                    <div class="item-order">
                                        <button
                                            type="button"
                                            class="mini-icon-btn"
                                            disabled={index === 0}
                                            aria-label={labels.moveUp}
                                            title={labels.moveUp}
                                            use:tooltip={labels.moveUp}
                                            onclick={() => moveItem(index, -1)}
                                        ><ArrowUpIcon size={13} /></button>
                                        <button
                                            type="button"
                                            class="mini-icon-btn"
                                            disabled={index === items.length - 1}
                                            aria-label={labels.moveDown}
                                            title={labels.moveDown}
                                            use:tooltip={labels.moveDown}
                                            onclick={() => moveItem(index, 1)}
                                        ><ArrowDownIcon size={13} /></button>
                                    </div>

                                    <select
                                        class="designer-control kind-select"
                                        aria-label={labels.kindLabel}
                                        value={item.kind}
                                        onchange={(event) => updateItem(item.id, { kind: event.currentTarget.value as PersonaToggleItemKind })}
                                    >
                                        <option value="select">{labels.kind.select}</option>
                                        <option value="switch">{labels.kind.switch}</option>
                                        <option value="text">{labels.kind.text}</option>
                                        <option value="textarea">{labels.kind.textarea}</option>
                                        <option value="group">{labels.kind.group}</option>
                                        <option value="groupEnd">{labels.kind.groupEnd}</option>
                                        <option value="divider">{labels.kind.divider}</option>
                                        <option value="caption">{labels.kind.caption}</option>
                                    </select>

                                    {#if item.kind !== 'groupEnd'}
                                        <input
                                            class="designer-control label-input"
                                            value={item.label}
                                            placeholder={placeholderForLabel(item.kind)}
                                            aria-label={placeholderForLabel(item.kind)}
                                            data-persona-toggle-label
                                            oninput={(event) => updateItem(item.id, { label: event.currentTarget.value })}
                                        />
                                    {:else}
                                        <span class="group-end-note">{labels.kind.groupEnd}</span>
                                    {/if}

                                    {#if isValue}
                                        <label class="key-input-wrap" class:duplicate={isDuplicate}>
                                            <span class="key-prefix">toggle_</span>
                                            <input
                                                class="key-input"
                                                value={item.key}
                                                placeholder={labels.keyPlaceholder}
                                                aria-label={labels.keyPlaceholder}
                                                data-persona-toggle-key
                                                oninput={(event) => updateItem(item.id, { key: event.currentTarget.value })}
                                            />
                                        </label>
                                    {/if}

                                    <div class="item-actions">
                                        {#if isValue && sanitizedKey}
                                            <button
                                                type="button"
                                                class="action-chip"
                                                data-persona-toggle-insert
                                                aria-label={insertActionLabel(item.kind)}
                                                title={insertActionLabel(item.kind)}
                                                use:tooltip={insertActionLabel(item.kind)}
                                                onclick={() => insertItemSnippet(item)}
                                            >
                                                <BracesIcon size={13} />
                                                <span>{insertActionLabel(item.kind)}</span>
                                            </button>
                                            <button
                                                type="button"
                                                class="mini-icon-btn"
                                                aria-label={labels.copyKey}
                                                title={labels.copyKey}
                                                use:tooltip={labels.copyKey}
                                                onclick={() => void copyVariableKey(item)}
                                            >
                                                {#if copiedItemId === item.id}
                                                    <CheckIcon size={13} class="text-success" />
                                                {:else}
                                                    <ClipboardIcon size={13} />
                                                {/if}
                                            </button>
                                        {/if}
                                        <button
                                            type="button"
                                            class="mini-icon-btn danger"
                                            data-persona-toggle-remove
                                            aria-label={labels.removeItem}
                                            title={labels.removeItem}
                                            use:tooltip={labels.removeItem}
                                            onclick={() => removeItem(item.id)}
                                        ><Trash2Icon size={13} /></button>
                                    </div>
                                </div>

                                {#if isDuplicate}
                                    <p class="duplicate-warning">{labels.duplicateKeyWarning}</p>
                                {/if}

                                {#if item.kind === 'select'}
                                    <div class="options-editor" data-persona-toggle-options>
                                        <span class="options-label">{labels.optionsLabel}</span>
                                        <div class="options-chips">
                                            {#each item.options as option, optionIndex}
                                                <div class="option-chip">
                                                    <span class="option-index">{optionIndex}</span>
                                                    <input
                                                        class="option-input"
                                                        value={option}
                                                        aria-label={`${labels.optionPlaceholder} ${optionIndex + 1}`}
                                                        placeholder={labels.optionPlaceholder}
                                                        data-persona-toggle-option
                                                        oninput={(event) => updateOption(item.id, optionIndex, event.currentTarget.value)}
                                                    />
                                                    <button
                                                        type="button"
                                                        class="option-remove"
                                                        aria-label={labels.removeOption}
                                                        title={labels.removeOption}
                                                        disabled={item.options.length <= 1}
                                                        onclick={() => removeOption(item.id, optionIndex)}
                                                    ><XIcon size={12} /></button>
                                                </div>
                                            {/each}
                                            <button
                                                type="button"
                                                class="option-add"
                                                data-persona-toggle-add-option
                                                onclick={() => addOption(item.id)}
                                            >
                                                <PlusIcon size={12} />
                                                <span>{labels.addOption}</span>
                                            </button>
                                        </div>
                                    </div>
                                {/if}
                            </div>
                        {/each}
                    </div>

                    <div class="designer-footer">
                        <ShButton size="sm" variant="outline" data-persona-toggle-add="select" onclick={() => addItem('select')}>
                            <PlusIcon size={14} />{labels.addSelect}
                        </ShButton>
                        <ShButton size="sm" variant="outline" data-persona-toggle-add="switch" onclick={() => addItem('switch')}>
                            <PlusIcon size={14} />{labels.addSwitch}
                        </ShButton>
                        <ShButton size="sm" variant="outline" data-persona-toggle-add="text" onclick={() => addItem('text')}>
                            <PlusIcon size={14} />{labels.addText}
                        </ShButton>
                        <ShButton size="sm" variant="ghost" data-persona-toggle-add="group" onclick={() => addItem('group')}>
                            <PlusIcon size={14} />{labels.addGroup}
                        </ShButton>
                        <ShButton size="sm" variant="ghost" data-persona-toggle-add="divider" onclick={() => addItem('divider')}>
                            {labels.addDivider}
                        </ShButton>
                        <ShButton size="sm" variant="ghost" data-persona-toggle-add="caption" onclick={() => addItem('caption')}>
                            {labels.addCaption}
                        </ShButton>
                    </div>
                {/if}
            {:else if activeTab === 'source'}
                <div class="source-pane" data-persona-toggle-source>
                    <p class="pane-hint">{labels.sourceHint}</p>
                    <textarea
                        class="source-textarea"
                        rows="6"
                        spellcheck="false"
                        value={value}
                        placeholder={labels.sourcePlaceholder}
                        aria-label={labels.sourceTab}
                        oninput={(event) => handleSourceInput(event.currentTarget.value)}
                    ></textarea>
                </div>
            {:else}
                <div class="preview-pane" data-persona-toggle-preview-pane>
                    <div class="preview-toolbar">
                        <p class="pane-hint">{labels.previewHint}</p>
                        {#if tree.definitions.length > 0}
                            <ShButton size="sm" variant="outline" onclick={() => onResetPreview?.()}>
                                <RotateCcwIcon size={13} />
                                <span>{labels.resetPreview}</span>
                            </ShButton>
                        {/if}
                    </div>
                    {#if tree.items.length > 0}
                        <div class="preview-list">
                            {@render renderPreviewItems(tree.items)}
                        </div>
                    {:else}
                        <div class="designer-empty compact">
                            <p>{labels.noPreviewItems}</p>
                        </div>
                    {/if}
                </div>
            {/if}
        </div>
    {/if}
</section>

<style>
    .toggle-designer {
        grid-column: 1 / -1;
        min-width: 0;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.1);
        background: color-mix(in srgb, var(--color-surface-inset) 55%, var(--color-surface-raised));
    }
    .designer-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .5rem;
        padding: .5rem .7rem;
    }
    .designer-collapse {
        display: inline-flex;
        align-items: center;
        gap: .4rem;
        min-height: 2rem;
        padding: .15rem .3rem;
        border-radius: var(--risu-radius-md, .45rem);
        color: var(--color-textcolor);
        font-size: .84rem;
        font-weight: 600;
        cursor: pointer;
    }
    .designer-collapse:hover {
        background: color-mix(in srgb, var(--color-selected) 55%, transparent);
    }
    .designer-collapse :global(.designer-title-icon) {
        color: var(--color-borderc);
    }
    .designer-count {
        padding: .1rem .45rem;
        border-radius: 999px;
        background: var(--color-darkbutton);
        color: var(--color-textcolor2);
        font-size: .72rem;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
    }
    .designer-tabs {
        display: inline-flex;
        align-items: center;
        gap: .15rem;
        padding: .18rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-lg);
        background: var(--color-darkbg);
    }
    .designer-tabs button {
        display: inline-flex;
        align-items: center;
        gap: .3rem;
        min-height: 1.7rem;
        padding: .2rem .55rem;
        border-radius: calc(var(--risu-radius-lg) * 0.8);
        color: var(--color-textcolor2);
        font-size: .75rem;
        font-weight: 600;
        cursor: pointer;
    }
    .designer-tabs button.active {
        color: var(--color-textcolor);
        background: var(--color-selected);
    }
    .designer-body {
        padding: .65rem .75rem .75rem;
        border-top: 1px solid var(--color-darkborderc);
    }
    .designer-empty {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: .7rem;
        padding: 1.15rem .9rem;
        border: 1px dashed var(--color-darkborderc);
        border-radius: var(--risu-radius-lg);
        text-align: center;
        color: var(--color-textcolor2);
        font-size: .82rem;
        line-height: 1.45;
    }
    .designer-empty.compact {
        padding: .9rem;
    }
    .quick-add-row,
    .designer-footer {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .4rem;
    }
    .designer-footer {
        margin-top: .65rem;
        padding-top: .6rem;
        border-top: 1px solid color-mix(in srgb, var(--color-darkborderc) 75%, transparent);
    }
    .designer-list {
        display: flex;
        flex-direction: column;
        gap: .5rem;
    }
    .toggle-item {
        display: flex;
        flex-direction: column;
        gap: .45rem;
        padding: .5rem .55rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-lg);
        background: var(--color-darkbg);
    }
    .toggle-item--structural {
        background: color-mix(in srgb, var(--color-selected) 16%, var(--color-darkbg));
    }
    .toggle-item--duplicate {
        border-color: color-mix(in srgb, var(--color-draculared) 70%, var(--color-darkborderc));
    }
    .toggle-item-main {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .4rem;
        min-width: 0;
    }
    .item-order {
        display: inline-flex;
        align-items: center;
        gap: .1rem;
        flex-shrink: 0;
    }
    .designer-control {
        height: 2rem;
        min-width: 0;
        padding: 0 .55rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .4rem);
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-size: .8rem;
        outline: none;
    }
    .designer-control:focus {
        border-color: var(--color-borderc);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-borderc) 35%, transparent);
    }
    .kind-select {
        flex: 0 0 6.5rem;
    }
    .label-input {
        flex: 1 1 8.5rem;
    }
    .group-end-note {
        flex: 1 1 8rem;
        color: var(--color-textcolor2);
        font-size: .78rem;
    }
    .key-input-wrap {
        display: inline-flex;
        flex: 1 1 8.5rem;
        align-items: center;
        height: 2rem;
        min-width: 0;
        padding: 0 .45rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .4rem);
        background: var(--color-surface-inset);
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: .76rem;
    }
    .key-input-wrap:focus-within {
        border-color: var(--color-borderc);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-borderc) 35%, transparent);
    }
    .key-input-wrap.duplicate {
        border-color: var(--color-draculared);
    }
    .key-prefix {
        flex-shrink: 0;
        color: var(--color-textcolor2);
        user-select: none;
    }
    .key-input {
        width: 100%;
        min-width: 0;
        border: 0;
        background: transparent;
        color: var(--color-textcolor);
        font: inherit;
        outline: none;
    }
    .item-actions {
        display: inline-flex;
        align-items: center;
        gap: .2rem;
        margin-left: auto;
        flex-shrink: 0;
    }
    .action-chip {
        display: inline-flex;
        align-items: center;
        gap: .28rem;
        height: 1.85rem;
        padding: 0 .5rem;
        border: 1px solid color-mix(in srgb, var(--color-primary) 35%, var(--color-darkborderc));
        border-radius: var(--risu-radius-md, .4rem);
        background: color-mix(in srgb, var(--color-primary) 10%, var(--color-darkbg));
        color: var(--color-textcolor);
        font-size: .73rem;
        font-weight: 600;
        cursor: pointer;
    }
    .action-chip:hover {
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 18%, var(--color-darkbg));
    }
    .mini-icon-btn {
        display: grid;
        width: 1.8rem;
        height: 1.8rem;
        place-items: center;
        border: 1px solid transparent;
        border-radius: var(--risu-radius-md, .4rem);
        color: var(--color-textcolor2);
        background: transparent;
        cursor: pointer;
    }
    .mini-icon-btn:hover:not(:disabled) {
        border-color: var(--color-darkborderc);
        color: var(--color-textcolor);
        background: var(--color-selected);
    }
    .mini-icon-btn.danger:hover:not(:disabled) {
        border-color: color-mix(in srgb, var(--color-draculared) 65%, var(--color-darkborderc));
        color: var(--color-draculared);
        background: color-mix(in srgb, var(--color-draculared) 12%, var(--color-darkbg));
    }
    .mini-icon-btn:disabled {
        opacity: .32;
        cursor: not-allowed;
    }
    .duplicate-warning {
        margin: 0;
        color: var(--color-draculared);
        font-size: .74rem;
    }
    .options-editor {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .4rem .55rem;
        padding-top: .35rem;
        border-top: 1px solid color-mix(in srgb, var(--color-darkborderc) 65%, transparent);
    }
    .options-label {
        color: var(--color-textcolor2);
        font-size: .74rem;
        font-weight: 600;
        flex-shrink: 0;
    }
    .options-chips {
        display: flex;
        flex: 1 1 12rem;
        flex-wrap: wrap;
        align-items: center;
        gap: .35rem;
        min-width: 0;
    }
    .option-chip {
        display: inline-flex;
        align-items: center;
        gap: .25rem;
        height: 1.85rem;
        padding: 0 .25rem 0 .4rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .4rem);
        background: var(--color-surface-inset);
    }
    .option-chip:focus-within {
        border-color: var(--color-borderc);
    }
    .option-index {
        color: var(--color-textcolor2);
        font-size: .68rem;
        font-variant-numeric: tabular-nums;
        user-select: none;
    }
    .option-input {
        width: 5.5rem;
        min-width: 3rem;
        border: 0;
        background: transparent;
        color: var(--color-textcolor);
        font-size: .78rem;
        outline: none;
    }
    .option-remove {
        display: grid;
        width: 1.3rem;
        height: 1.3rem;
        place-items: center;
        border-radius: 999px;
        color: var(--color-textcolor2);
        cursor: pointer;
    }
    .option-remove:hover:not(:disabled) {
        color: var(--color-draculared);
        background: color-mix(in srgb, var(--color-draculared) 14%, transparent);
    }
    .option-remove:disabled {
        opacity: .3;
        cursor: not-allowed;
    }
    .option-add {
        display: inline-flex;
        align-items: center;
        gap: .2rem;
        height: 1.85rem;
        padding: 0 .5rem;
        border: 1px dashed var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .4rem);
        color: var(--color-textcolor2);
        font-size: .74rem;
        cursor: pointer;
    }
    .option-add:hover {
        border-color: var(--color-borderc);
        color: var(--color-textcolor);
        background: var(--color-selected);
    }
    .pane-hint {
        margin: 0;
        color: var(--color-textcolor2);
        font-size: .76rem;
        line-height: 1.45;
    }
    .source-pane,
    .preview-pane {
        display: flex;
        flex-direction: column;
        gap: .5rem;
    }
    .source-textarea {
        width: 100%;
        min-height: 7.5rem;
        padding: .6rem .75rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-lg);
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: .8rem;
        line-height: 1.55;
        resize: vertical;
        outline: none;
    }
    .source-textarea:focus {
        border-color: var(--color-borderc);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-borderc) 35%, transparent);
    }
    .preview-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .5rem;
    }
    .preview-list {
        display: flex;
        flex-direction: column;
        padding: .45rem .6rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-lg);
        background: var(--color-darkbg);
    }
    .preview-sep {
        margin: .15rem .25rem;
        border-top: 1px solid color-mix(in srgb, var(--color-darkborderc) 45%, transparent);
    }
    .preview-row {
        display: flex;
        min-height: 2.35rem;
        align-items: center;
        justify-content: space-between;
        gap: .75rem;
        padding: .25rem .2rem;
    }
    .preview-label {
        min-width: 0;
        flex: 1 1 auto;
        color: var(--color-textcolor);
        font-size: .84rem;
        overflow-wrap: anywhere;
    }
    .preview-caption {
        margin: 0;
        padding: .25rem .2rem;
        color: var(--color-textcolor2);
        font-size: .75rem;
        line-height: 1.4;
    }
    .preview-divider {
        display: flex;
        align-items: center;
        gap: .5rem;
        min-height: 1.5rem;
        padding: .15rem .2rem;
        color: var(--color-textcolor2);
        font-size: .74rem;
    }
    .preview-divider-line {
        flex: 1;
        border-top: 1px solid var(--color-darkborderc);
    }
    .preview-input,
    .preview-textarea {
        width: 9rem;
        flex-shrink: 0;
        padding: .35rem .55rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .4rem);
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-size: .8rem;
        outline: none;
    }
    .preview-input:focus,
    .preview-textarea:focus {
        border-color: var(--color-borderc);
    }
    @media (max-width: 600px) {
        .toggle-designer { grid-column: 1; }
        .item-actions { width: 100%; justify-content: flex-end; }
    }
</style>
