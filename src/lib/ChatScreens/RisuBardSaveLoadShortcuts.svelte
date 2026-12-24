<script lang="ts">
    import { ArrowRightToLineIcon, ChevronLeftIcon, ChevronRightIcon, CompassIcon, LoaderCircleIcon, XIcon } from '@lucide/svelte'
    import { tick } from 'svelte'
    import SolarBoldIcon from 'src/lib/UI/Icons/SolarBoldIcon.svelte'
    import SolarAssetIcon from 'src/lib/UI/Icons/SolarAssetIcon.svelte'
    import feedIcon from 'src/assets/solar-bold/feed-bold.svg'
    import loadIcon from 'src/assets/solar-bold/undo-left-square-bold.svg'
    import disketteIcon from 'src/assets/solar-bold/diskette-bold.svg'
    import lightningIcon from 'src/assets/solar-bold/lightning-bold.svg'
    import { language } from 'src/lang'
    import type { StoryNodeTag } from 'src/ts/risubard/memorySaveSlots'
    import RisuBardQuickCheckpointPopover from './RisuBardQuickCheckpointPopover.svelte'

    interface Props {
        saving?: boolean
        onSave: () => void | Promise<void>
        onLoad: () => void | Promise<void>
        onQuickSave: () => void | Promise<void>
        onQuickLoad: () => void | Promise<void>
        page?: number
        turn?: number
        pageCount?: number
        /** The 1-based page on screen, not the number typed in the field. */
        currentPage?: number
        /** Turns in the whole chat; the turn field takes the chat's own turn numbers. */
        turnCount?: number
        onJumpPage?: () => void | Promise<void>
        onJumpTurn?: () => void | Promise<void>
        onPreviousPage?: () => void | Promise<void>
        onNextPage?: () => void | Promise<void>
        onFindReplace?: () => void
        findReplaceDisabled?: boolean
        storyTreeEnabled?: boolean
        quickCheckpointOpen?: boolean
        activeNodeLabel?: string
        onCloseQuickCheckpoint?: () => void
        onOpenStoryTree?: () => void
        onSubmitQuickCheckpoint?: (payload: { name?: string; nodeTag: StoryNodeTag; memo?: string }) => Promise<void> | void
    }

    let {
        saving = false,
        onSave,
        onLoad,
        onQuickSave,
        onQuickLoad,
        page = $bindable(1),
        turn = $bindable(1),
        pageCount = 1,
        currentPage = 1,
        turnCount = 0,
        onJumpPage = () => {},
        onJumpTurn = () => {},
        onPreviousPage = () => {},
        onNextPage = () => {},
        onFindReplace = () => {},
        findReplaceDisabled = false,
        storyTreeEnabled = false,
        quickCheckpointOpen = false,
        activeNodeLabel = '',
        onCloseQuickCheckpoint = () => {},
        onOpenStoryTree = () => {},
        onSubmitQuickCheckpoint = () => {},
    }: Props = $props()

    let jumpPopoverOpen = $state(false)
    let jumpPopoverEl = $state<HTMLElement | null>(null)

    const compactLabel = $derived(
        pageCount > 1
            ? `${currentPage}/${pageCount}`
            : turnCount > 0
                ? `T${turnCount}`
                : '1/1'
    )

    $effect(() => {
        if (quickCheckpointOpen) {
            jumpPopoverOpen = false
        }
    })

    $effect(() => {
        if (!jumpPopoverOpen) return
        const handlePointerDown = (event: PointerEvent) => {
            if (!jumpPopoverEl) return
            const target = event.target as HTMLElement | null
            if (target && !jumpPopoverEl.contains(target) && !target.closest('[data-chat-jump-trigger]')) {
                jumpPopoverOpen = false
            }
        }
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault()
                jumpPopoverOpen = false
            }
        }
        document.addEventListener('pointerdown', handlePointerDown)
        document.addEventListener('keydown', handleKeyDown)
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown)
            document.removeEventListener('keydown', handleKeyDown)
        }
    })

    function toggleJumpPopover() {
        const next = !jumpPopoverOpen
        if (next && quickCheckpointOpen) {
            onCloseQuickCheckpoint()
        }
        jumpPopoverOpen = next
    }

    async function submitPageJump(targetPage?: number) {
        if (typeof targetPage === 'number') {
            page = targetPage
            await tick()
        }
        await onJumpPage()
        jumpPopoverOpen = false
    }

    async function submitTurnJump() {
        if (turnCount === 0) return
        await onJumpTurn()
        jumpPopoverOpen = false
    }
</script>

<div class="save-load-toolbar-wrap">
{#if storyTreeEnabled}
    <RisuBardQuickCheckpointPopover
        open={quickCheckpointOpen}
        {saving}
        {turnCount}
        {activeNodeLabel}
        onClose={onCloseQuickCheckpoint}
        onOpenTree={onOpenStoryTree}
        onSubmit={onSubmitQuickCheckpoint}
    />
{/if}
{#if jumpPopoverOpen}
    <div
        bind:this={jumpPopoverEl}
        class="jump-popover"
        data-chat-jump-popover
        role="dialog"
        aria-label={language.chatPageTurnJumpAria}
    >
        <div class="jump-popover__head">
            <div class="jump-popover__title">
                <CompassIcon size={15} />
                <strong>{language.chatPageNavigation}</strong>
                <span class="jump-popover__badge">P{currentPage}/{pageCount}{#if turnCount > 0} / T{turnCount}{/if}</span>
            </div>
            <button type="button" class="jump-popover__close" aria-label={language.close} onclick={() => { jumpPopoverOpen = false }}>
                <XIcon size={14} />
            </button>
        </div>

        <div class="jump-popover__rows">
            <div class="jump-row" data-chat-page-jump>
                <label class="jump-row__label" for="chat-jump-page-input">{language.chatPageJumpLabel}</label>
                <div class="jump-row__control">
                    <input
                        id="chat-jump-page-input"
                        type="number"
                        inputmode="numeric"
                        min="1"
                        max={pageCount}
                        bind:value={page}
                        aria-label={language.chatPageJumpAria}
                        onfocus={(event) => event.currentTarget.select()}
                        onkeydown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault()
                                void submitPageJump()
                            }
                        }}
                    />
                    <span class="jump-row__total" data-chat-page-total>/ {pageCount}</span>
                    <button
                        type="button"
                        class="jump-row__go"
                        data-chat-page-jump-button
                        aria-label={language.chatPageJumpAria}
                        title={language.chatPageJumpAria}
                        onclick={() => void submitPageJump()}
                    >
                        <ArrowRightToLineIcon size={16} />
                    </button>
                </div>
            </div>

            <div class="jump-row" data-chat-turn-jump>
                <label class="jump-row__label" for="chat-jump-turn-input">{language.chatTurnLabel}</label>
                <div class="jump-row__control">
                    <input
                        id="chat-jump-turn-input"
                        type="number"
                        inputmode="numeric"
                        min="1"
                        max={Math.max(1, turnCount)}
                        disabled={turnCount === 0}
                        bind:value={turn}
                        aria-label={language.chatTurnJumpAria}
                        onfocus={(event) => event.currentTarget.select()}
                        onkeydown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault()
                                void submitTurnJump()
                            }
                        }}
                    />
                    <span class="jump-row__total" data-chat-turn-total>/ {turnCount}</span>
                    <button
                        type="button"
                        class="jump-row__go"
                        data-chat-page-turn-jump-button
                        disabled={turnCount === 0}
                        aria-label={language.chatTurnJumpAria}
                        title={language.chatTurnJumpAria}
                        onclick={() => void submitTurnJump()}
                    >
                        <ArrowRightToLineIcon size={16} />
                    </button>
                </div>
            </div>
        </div>

        {#if pageCount > 1}
            <div class="jump-popover__quick">
                <button
                    type="button"
                    class="jump-quick-btn"
                    data-chat-page-first
                    disabled={currentPage <= 1}
                    onclick={() => void submitPageJump(1)}
                >
                    {language.chatPageJumpLabel} 1
                </button>
                <button
                    type="button"
                    class="jump-quick-btn"
                    data-chat-page-latest-jump
                    disabled={currentPage >= pageCount}
                    onclick={() => void submitPageJump(pageCount)}
                >
                    {language.chatPageLatest} ({pageCount})
                </button>
            </div>
        {/if}
    </div>
{/if}
<div class="save-load-toolbar" data-chat-file-shortcuts data-composer-save-toolbar role="group" aria-label={language.risuBardShowSaveLoadShortcuts}>
    <button type="button" class="toolbar-button" data-shortcut-save-chat disabled={saving} aria-label={language.saveChatFileAction} title={language.saveChatFileAction} onclick={() => void onSave()}>
        {#if saving}<LoaderCircleIcon size={18} class="animate-spin" />{:else}<SolarAssetIcon src={feedIcon} name="feed-bold" size={19} />{/if}
    </button>
    <button type="button" class="toolbar-button" data-shortcut-load-chat aria-label={language.loadChatFileAction} title={language.loadChatFileAction} onclick={() => void onLoad()}>
        <SolarAssetIcon src={loadIcon} name="undo-left-square-bold" size={19} />
    </button>
    <span class="toolbar-divider" aria-hidden="true"></span>
    <button type="button" class="toolbar-button" data-shortcut-quicksave-chat disabled={saving} aria-label={language.risuBardQuickSave} title={language.risuBardQuickSave} onclick={() => void onQuickSave()}>
        <span class="quick-icon" aria-hidden="true"><SolarAssetIcon src={disketteIcon} name="diskette-bold" size={19} /><span class="quick-icon__bolt"><SolarAssetIcon src={lightningIcon} name="lightning-bold" size={10} /></span></span>
    </button>
    <button type="button" class="toolbar-button" data-shortcut-quickload-chat aria-label={language.risuBardQuickLoad} title={language.risuBardQuickLoad} onclick={() => void onQuickLoad()}>
        <span class="quick-icon" aria-hidden="true"><SolarAssetIcon src={loadIcon} name="undo-left-square-bold" size={19} /><span class="quick-icon__bolt"><SolarAssetIcon src={lightningIcon} name="lightning-bold" size={10} /></span></span>
    </button>
    <button type="button" class="toolbar-button" data-chat-find-replace aria-label="찾기/바꾸기" title="찾기/바꾸기" disabled={findReplaceDisabled} onclick={onFindReplace}>
        <SolarBoldIcon name="magnifier" size={19} />
    </button>
    <span class="toolbar-divider toolbar-divider--jump" aria-hidden="true"></span>
    <div class="compact-jump" data-chat-jump-compact>
        {#if pageCount > 1}
            <button type="button" class="page-step" data-chat-page-previous aria-label={language.chatPagePrevious} title={language.chatPagePrevious} disabled={currentPage <= 1} onclick={() => void onPreviousPage()}>
                <ChevronLeftIcon size={16} />
            </button>
        {/if}
        <button
            type="button"
            class="jump-chip"
            class:jump-chip--active={jumpPopoverOpen}
            data-chat-jump-trigger
            aria-label={language.chatPageTurnJumpAria}
            title={language.chatPageTurnJumpAria}
            aria-haspopup="dialog"
            aria-expanded={jumpPopoverOpen}
            onclick={toggleJumpPopover}
        >
            <span data-chat-page-summary>{compactLabel}</span>
        </button>
        {#if pageCount > 1}
            <button type="button" class="page-step" data-chat-page-next aria-label={language.chatPageNext} title={language.chatPageNext} disabled={currentPage >= pageCount} onclick={() => void onNextPage()}>
                <ChevronRightIcon size={16} />
            </button>
        {/if}
    </div>
</div>
</div>

<style>
    .save-load-toolbar-wrap { position: relative; width: fit-content; max-width: 100%; margin: 0 auto; }
    /* One row at every width: compact controls fit mobile cleanly without clipping. */
    .save-load-toolbar { display: flex; flex-wrap: nowrap; width: fit-content; max-width: 100%; align-items: center; gap: .2rem; margin: 0 auto .5rem; padding: .25rem .45rem; overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; scrollbar-width: thin; border: 1px solid var(--color-darkborderc); border-radius: var(--risu-radius-3xl); background: var(--color-bgcolor); transition: border-color .14s ease; }
    .save-load-toolbar > * { flex-shrink: 0; }
    .save-load-toolbar:focus-within { border-color: var(--color-textcolor); }
    .toolbar-button { display: grid; width: 2.25rem; height: 2.25rem; flex: 0 0 2.25rem; place-items: center; border: 0; border-radius: 999px; color: var(--color-textcolor); background: transparent; transition: color .14s ease, background .14s ease; }
    .toolbar-button:hover:not(:disabled) { color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 16%, transparent); }
    .toolbar-button:disabled { pointer-events: none; opacity: .5; }
    .toolbar-divider { width: 1px; height: 1.2rem; margin: 0 .1rem; background: var(--color-darkborderc); }
    .quick-icon { position: relative; display: grid; place-items: center; }
    .quick-icon__bolt { position: absolute; right: -.28rem; bottom: -.18rem; display: grid; width: .82rem; height: .82rem; place-items: center; border: 1px solid var(--color-bgcolor); border-radius: 999px; color: var(--color-primary); background: var(--color-bgcolor); }

    .compact-jump { display: flex; flex: 0 0 auto; align-items: center; gap: .1rem; }
    .page-step { display: grid; width: 1.75rem; height: 2.25rem; flex: 0 0 1.75rem; place-items: center; border: 0; border-radius: 999px; color: var(--color-textcolor); background: transparent; transition: color .14s ease, background .14s ease; }
    .page-step:hover:not(:disabled) { color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 16%, transparent); }
    .page-step:disabled { pointer-events: none; opacity: .35; }
    .jump-chip { display: inline-flex; height: 2.1rem; min-width: 2.8rem; align-items: center; justify-content: center; padding: 0 .55rem; border: 1px solid var(--color-darkborderc); border-radius: 999px; background: var(--color-darkbg); color: var(--color-textcolor); font-size: .75rem; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; transition: border-color .14s ease, background .14s ease, color .14s ease; }
    .jump-chip:hover { border-color: var(--color-borderc); color: var(--color-primary); }
    .jump-chip--active { border-color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 16%, var(--color-darkbg)); color: var(--color-primary); }

    .jump-popover {
        position: absolute;
        left: 50%;
        transform: translateX(-50%);
        bottom: calc(100% + .45rem);
        z-index: 40;
        width: min(19.5rem, calc(100vw - 1.5rem));
        padding: .75rem;
        border: 1px solid var(--color-borderc);
        border-radius: var(--risu-radius-xl, 1rem);
        background: var(--color-darkbg);
        box-shadow: var(--risu-shadow-floating, 0 .75rem 2rem color-mix(in srgb, var(--color-shadow) 38%, transparent));
    }
    .jump-popover__head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: .5rem;
        margin-bottom: .55rem;
    }
    .jump-popover__title {
        display: flex;
        align-items: center;
        gap: .35rem;
        min-width: 0;
        color: var(--color-textcolor);
        font-size: .8rem;
    }
    .jump-popover__badge {
        padding: .08rem .4rem;
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-primary) 18%, var(--color-bgcolor));
        color: var(--color-primary);
        font: 700 .68rem ui-monospace, monospace;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }
    .jump-popover__close {
        display: grid;
        width: 1.6rem;
        height: 1.6rem;
        flex-shrink: 0;
        place-items: center;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--color-textcolor2);
    }
    .jump-popover__close:hover {
        background: color-mix(in srgb, var(--color-selected) 55%, transparent);
        color: var(--color-textcolor);
    }
    .jump-popover__rows {
        display: flex;
        flex-direction: column;
        gap: .45rem;
    }
    .jump-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: .5rem;
    }
    .jump-row__label {
        min-width: 3rem;
        color: var(--color-textcolor2);
        font-size: .75rem;
        font-weight: 600;
    }
    .jump-row__control {
        display: flex;
        flex: 1;
        align-items: center;
        justify-content: flex-end;
        gap: .35rem;
    }
    .jump-row__control input {
        width: 4.5rem;
        height: 2.15rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .5rem);
        background: var(--color-bgcolor);
        color: var(--color-textcolor);
        text-align: center;
        font-size: .8rem;
        font-variant-numeric: tabular-nums;
        outline: none;
        appearance: textfield;
        -moz-appearance: textfield;
    }
    .jump-row__control input::-webkit-outer-spin-button,
    .jump-row__control input::-webkit-inner-spin-button {
        -webkit-appearance: none;
        margin: 0;
    }
    .jump-row__control input:focus {
        border-color: var(--color-primary);
    }
    .jump-row__control input:disabled {
        opacity: .45;
    }
    .jump-row__total {
        min-width: 2.4rem;
        color: var(--color-textcolor2);
        font-size: .75rem;
        font-variant-numeric: tabular-nums;
        text-align: left;
    }
    .jump-row__go {
        display: grid;
        width: 2.15rem;
        height: 2.15rem;
        flex-shrink: 0;
        place-items: center;
        border: 1px solid color-mix(in srgb, var(--color-primary) 45%, var(--color-darkborderc));
        border-radius: var(--risu-radius-md, .5rem);
        background: color-mix(in srgb, var(--color-primary) 14%, var(--color-bgcolor));
        color: var(--color-primary);
        transition: background .14s ease, border-color .14s ease;
    }
    .jump-row__go:hover:not(:disabled) {
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 24%, var(--color-bgcolor));
    }
    .jump-row__go:disabled {
        pointer-events: none;
        opacity: .4;
    }
    .jump-popover__quick {
        display: flex;
        gap: .4rem;
        margin-top: .6rem;
        padding-top: .55rem;
        border-top: 1px solid var(--color-darkborderc);
    }
    .jump-quick-btn {
        flex: 1;
        height: 1.95rem;
        padding: 0 .5rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .5rem);
        background: var(--color-bgcolor);
        color: var(--color-textcolor2);
        font-size: .72rem;
        font-weight: 600;
        transition: border-color .14s ease, color .14s ease;
    }
    .jump-quick-btn:hover:not(:disabled) {
        border-color: var(--color-borderc);
        color: var(--color-textcolor);
    }
    .jump-quick-btn:disabled {
        pointer-events: none;
        opacity: .4;
    }

    .page-step:focus-visible,
    .jump-chip:focus-visible,
    .jump-row__go:focus-visible,
    .jump-quick-btn:focus-visible,
    .toolbar-button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }
    @media (prefers-reduced-motion: reduce) { .toolbar-button, .page-step, .jump-chip, .jump-row__go, .jump-quick-btn { transition: none; } }
</style>
