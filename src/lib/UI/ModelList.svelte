<script lang="ts">

    import { DBState } from 'src/ts/stores.svelte';
    import { getHordeModels } from "src/ts/horde/getModels";
    import { language } from "src/lang";
    import { getModelInfo, getModelList } from 'src/ts/model/modellist';
    import { normalizeRecentModelLimit, readRecentModels, recordRecentModel, type RecentModelSlot } from 'src/ts/model/recentModels';
    import { ArrowLeft, CheckIcon, ChevronRight, ListIcon, TriangleAlert } from "@lucide/svelte";
    import ShButton from "./GUI/ShButton.svelte";
    import ShSwitch from "./GUI/ShSwitch.svelte";
    import ShDropdownMenu from "./GUI/ShDropdownMenu.svelte";
    import ShDropdownMenuTrigger from "./GUI/ShDropdownMenuTrigger.svelte";
    import ShDropdownMenuContent from "./GUI/ShDropdownMenuContent.svelte";
    import ShDropdownMenuItem from "./GUI/ShDropdownMenuItem.svelte";
    import ShDropdownMenuSeparator from "./GUI/ShDropdownMenuSeparator.svelte";

    interface Props {
        value?: string;
        onChange?: (v:string) => void;
        onclick?: (event: MouseEvent & {
            currentTarget: EventTarget & HTMLDivElement;
        }) => any
        blankable?: boolean
        excludesPrefix?: string
        compact?: boolean
        label?: string
        disabled?: boolean
        blankLabel?: string
        /** Compact button tooltip prefix; the tooltip then shows "prefix: full model name". */
        titleLabel?: string
        /** When set with `compact`, clicking opens a flyout menu of recently used models for this slot. */
        recentSlot?: RecentModelSlot
        recentAlign?: 'start' | 'end'
    }

    let { value = $bindable(""), onChange = (v) => {}, onclick, blankable, excludesPrefix, compact, label, disabled = false, blankLabel, titleLabel, recentSlot, recentAlign = 'start' }: Props = $props();
    let openOptions = $state(false)
    let showUnrec = $state(false)
    let recentIds = $state<string[]>([])
    const TAB_KEY = 'risubard.modelList.lastTab'
    function readLastTab(): 'base' | 'plugin' {
        try { return localStorage.getItem(TAB_KEY) === 'plugin' ? 'plugin' : 'base' } catch { return 'base' }
    }
    function setTab(tab: 'base' | 'plugin'){
        activeTab = tab
        try { localStorage.setItem(TAB_KEY, tab) } catch {}
    }
    let activeTab = $state<'base' | 'plugin'>(readLastTab())
    let expandedGroups = $state<Set<string>>(new Set())

    let recentLimit = $derived(normalizeRecentModelLimit(DBState?.db?.sidebarRecentModelLimit))

    function changeModel(name:string){
        value = name
        openOptions = false
        if (recentSlot && name) {
            recentIds = recordRecentModel(recentSlot, name, recentLimit)
        }
        onChange(name)
    }
    function toggleGroup(name:string){
        const next = new Set(expandedGroups)
        next.has(name) ? next.delete(name) : next.add(name)
        expandedGroups = next
    }
    function notExcluded(id:string){
        return !excludesPrefix || !id.startsWith(excludesPrefix)
    }

    let recProviders = $derived(getModelList({ recommendedOnly: true, groupedByProvider: true }))
    let recIds = $derived(new Set(recProviders.flatMap(g => g.models.map(m => m.id))))
    let providers = $derived(getModelList({ recommendedOnly: !showUnrec, groupedByProvider: true }))
    let pluginModels = $derived(providers.find(g => g.providerName === 'Plugins')?.models ?? [])
    let hasPlugins = $derived(pluginModels.length > 0)

    let currentFullLabel = $derived((blankable && !value && blankLabel) ? blankLabel : (getModelInfo(value)?.fullName || getModelInfo(value)?.name || language.none))
    let currentShortLabel = $derived((blankable && !value && blankLabel) ? blankLabel : (getModelInfo(value)?.shortName || getModelInfo(value)?.name || language.none))

    $effect(() => {
        if (!recentSlot) return
        const current = value
        const limit = recentLimit
        recentIds = current ? recordRecentModel(recentSlot, current, limit) : readRecentModels(recentSlot, limit)
    })

    let visibleRecentModels = $derived.by(() => {
        if (!recentSlot) return []
        const customIds = new Set((DBState?.db?.customModels ?? []).map(m => m.id))
        const pluginIds = new Set(pluginModels.map(m => m.id))
        return recentIds
            .filter((id) => {
                if (!notExcluded(id)) return false
                if (id.startsWith('xcustom:::') && !customIds.has(id)) return false
                if (id.startsWith('pluginmodel:::') && !pluginIds.has(id)) return false
                return true
            })
            .map((id) => {
                const info = getModelInfo(id)
                return {
                    id,
                    name: info?.shortName || info?.name || id,
                    fullName: info?.fullName || info?.name || id,
                }
            })
    })
</script>

{#snippet modelRow(id:string, name:string, unrec:boolean)}
    <button class="shrink-0 w-full flex items-center gap-1 text-left px-3 py-1.5 text-sm hover:bg-selected rounded" onclick={() => changeModel(id)}>
        {#if showUnrec}
            <span class="shrink-0 w-4 flex items-center justify-center">
                {#if unrec}<TriangleAlert size={12} class="text-warning" />{/if}
            </span>
        {/if}
        <span class="truncate">{name}</span>
    </button>
{/snippet}

{#snippet groupHeader(key:string, label:string, unrec:boolean)}
    <button class="shrink-0 w-full flex items-center gap-1 px-3 py-1.5 text-sm font-medium hover:bg-selected rounded" onclick={() => toggleGroup(key)}>
        {#if showUnrec}
            <span class="shrink-0 w-4 flex items-center justify-center">
                {#if unrec}<TriangleAlert size={12} class="text-warning" />{/if}
            </span>
        {/if}
        <span class="truncate flex-1 text-left">{label}</span>
        <ChevronRight size={14} class={`transition-transform shrink-0${expandedGroups.has(key) ? ' rotate-90' : ''}`} />
    </button>
{/snippet}

{#snippet providerList(groups:{providerName:string, models:{id:string, name:string}[]}[])}
    {#each groups as group}
        {#if group.providerName === 'Plugins'}
            <!-- plugins live under their own tab -->
        {:else if group.providerName === '@as-is'}
            {#each group.models.filter(m => notExcluded(m.id)) as model}
                {@render modelRow(model.id, model.name, !recIds.has(model.id))}
            {/each}
        {:else}
            {@render groupHeader(group.providerName, group.providerName, false)}
            {#if expandedGroups.has(group.providerName)}
                <div class="pl-4 flex flex-col">
                    {#each group.models.filter(m => notExcluded(m.id)) as model}
                        {@render modelRow(model.id, model.name, !recIds.has(model.id))}
                    {/each}
                </div>
            {/if}
        {/if}
    {/each}
{/snippet}

{#if openOptions}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div class="risu-modal-overlay fixed top-0 w-full h-full left-0 bg-overlay/50 z-50 flex justify-center items-center" role="button" tabindex="0" onclick={() => {
        openOptions = false
    }}>
        <div data-skin-part="modal" class="risu-modal-surface w-96 max-w-full max-h-full overflow-x-hidden bg-bgcolor p-4 flex flex-col" role="button" tabindex="0" onclick={(e)=>{
            e.stopPropagation()
            onclick?.(e)
        }}>
            <div class="shrink-0 flex items-center gap-3 mb-3">
                <button
                    class="flex items-center justify-center p-2 rounded-lg hover:bg-selected transition-colors shrink-0"
                    onclick={() => {
                        openOptions = false
                    }}
                    title="Back"
                >
                    <ArrowLeft size={20} />
                </button>
                <h1 class="font-bold text-xl flex-1">{language.model}</h1>
            </div>

            {#if hasPlugins}
                <div class="shrink-0 flex w-full rounded-md border border-selected mb-2">
                    <button class="p-1.5 flex-1 text-sm" class:bg-selected={activeTab === 'base'} onclick={() => { setTab('base') }}>{language.modelTabBuiltin}</button>
                    <button class="p-1.5 flex-1 text-sm" class:bg-selected={activeTab === 'plugin'} onclick={() => { setTab('plugin') }}>{language.modelTabPlugin}</button>
                </div>
            {:else}
                <div class="shrink-0 border-t-1 border-y-selected mb-2"></div>
            {/if}

            <div class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col">
                {#if hasPlugins && activeTab === 'plugin'}
                    {#each pluginModels as model}
                        {@render modelRow(model.id, model.name, false)}
                    {/each}
                {:else}
                    {@render providerList(providers)}

                    {#if DBState?.db.customModels?.length > 0}
                        {@render groupHeader('__custom', language.customModels, false)}
                        {#if expandedGroups.has('__custom')}
                            <div class="pl-4 flex flex-col">
                                {#each DBState.db.customModels as model}
                                    {@render modelRow(model.id, model.name ?? "Unnamed", false)}
                                {/each}
                            </div>
                        {/if}
                    {/if}

                    {#if blankable}
                        {@render modelRow('', blankLabel ?? language.none, false)}
                    {/if}

                    {#if showUnrec}
                        {@render groupHeader('Horde', 'Horde', true)}
                        {#if expandedGroups.has('Horde')}
                            <div class="pl-4 flex flex-col">
                                {#await getHordeModels()}
                                    <div class="px-3 py-1.5 text-sm text-textcolor2">Loading...</div>
                                {:then models}
                                    {@render modelRow('horde:::auto', 'Auto Model', true)}
                                    {#each models as model}
                                        {@render modelRow('horde:::' + model.name, model.name.trim(), true)}
                                    {/each}
                                {/await}
                            </div>
                        {/if}
                    {/if}
                {/if}
            </div>

            {#if !(hasPlugins && activeTab === 'plugin')}
                <div class="shrink-0 border-t border-selected mt-2 pt-2 flex items-center justify-between gap-2 px-1">
                    <span class="text-sm text-textcolor2">{language.showUnrecommended}</span>
                    <ShSwitch className="shrink-0" bind:checked={showUnrec} />
                </div>
            {/if}
        </div>
    </div>

{/if}

{#if compact && recentSlot}
    <ShDropdownMenu onOpenChange={(open) => { if (open && recentSlot) recentIds = readRecentModels(recentSlot, recentLimit) }}>
        <ShDropdownMenuTrigger disabled={disabled}>
            {#snippet child({ props })}
                <ShButton
                    {...props}
                    data-model-recent-trigger={recentSlot}
                    className={`w-full min-w-0 justify-start${disabled ? ' opacity-50 pointer-events-none' : ''}`}
                    title={titleLabel ? `${titleLabel}: ${currentFullLabel}` : undefined}
                >
                    <span class="truncate">{currentShortLabel}</span>
                </ShButton>
            {/snippet}
        </ShDropdownMenuTrigger>
        <ShDropdownMenuContent align={recentAlign} class="w-64 max-w-[calc(100vw-2rem)]">
            <div class="px-2 pt-1 pb-1.5">
                <div class="text-[11px] text-textcolor2">{titleLabel || language.model}</div>
                <div class="flex min-w-0 items-baseline gap-1 text-sm">
                    <span class="truncate font-semibold" title={currentFullLabel}>{currentFullLabel}</span>
                </div>
            </div>
            <ShDropdownMenuSeparator />
            {#if visibleRecentModels.length > 0}
                <div class="px-2 py-1 text-[11px] text-textcolor2">{language.recentModels}</div>
                {#each visibleRecentModels as item (item.id)}
                    <ShDropdownMenuItem data-recent-model-id={item.id} onSelect={() => changeModel(item.id)}>
                        <CheckIcon size={14} class={`shrink-0 ${item.id === value ? 'opacity-100 text-primary' : 'opacity-0'}`} />
                        <span class="truncate flex-1" title={item.fullName}>{item.name}</span>
                    </ShDropdownMenuItem>
                {/each}
                <ShDropdownMenuSeparator />
            {/if}
            <ShDropdownMenuItem data-open-all-models onSelect={() => { if (!disabled) openOptions = true }}>
                <ListIcon size={16} />
                <span>{language.allModels}</span>
            </ShDropdownMenuItem>
        </ShDropdownMenuContent>
    </ShDropdownMenu>
{:else if compact}
    <ShButton
        className={`w-full min-w-0 justify-start${disabled ? ' opacity-50 pointer-events-none' : ''}`}
        title={titleLabel ? `${titleLabel}: ${currentFullLabel}` : undefined}
        onclick={() => { if(!disabled){ openOptions = true } }}>
        <span class="truncate">{currentShortLabel}</span>
    </ShButton>
{:else}
    <button onclick={() => { if(!disabled){ openOptions = true } }} class:opacity-50={disabled} class:pointer-events-none={disabled}
        class="mt-4 drop-shadow-lg p-3 flex justify-center items-center ml-2 mr-2 rounded-lg bg-darkbutton mb-4 border-darkborderc border">
            {currentFullLabel}
    </button>
{/if}
