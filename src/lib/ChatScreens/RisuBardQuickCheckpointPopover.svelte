<script lang="ts">
    import { GitBranchIcon, LoaderCircleIcon, SaveIcon, XIcon } from '@lucide/svelte'
    import type { StoryNodeTag } from 'src/ts/risubard/memorySaveSlots'
    import { STORY_NODE_TAGS, STORY_NODE_TAG_LABELS } from 'src/ts/risubard/storyTreeState'

    interface Props {
        open: boolean
        saving?: boolean
        turnCount: number
        activeNodeLabel?: string
        onClose: () => void
        onOpenTree: () => void
        onSubmit: (payload: { name?: string; nodeTag: StoryNodeTag; memo?: string }) => Promise<void> | void
    }

    let {
        open,
        saving = false,
        turnCount,
        activeNodeLabel = '',
        onClose,
        onOpenTree,
        onSubmit,
    }: Props = $props()

    let title = $state('')
    let memo = $state('')
    let nodeTag = $state<StoryNodeTag>('branch')
    let titleInput = $state<HTMLInputElement | null>(null)
    let popoverEl = $state<HTMLElement | null>(null)

    $effect(() => {
        if (!open) return
        title = ''
        memo = ''
        nodeTag = 'branch'
        const timer = setTimeout(() => { titleInput?.focus() }, 10)
        const handlePointerDown = (event: PointerEvent) => {
            if (!popoverEl) return
            const target = event.target as HTMLElement | null
            if (target && !popoverEl.contains(target) && !target.closest('[data-shortcut-save-chat]')) {
                onClose()
            }
        }
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault()
                onClose()
            }
        }
        document.addEventListener('pointerdown', handlePointerDown)
        document.addEventListener('keydown', handleKeyDown)
        return () => {
            clearTimeout(timer)
            document.removeEventListener('pointerdown', handlePointerDown)
            document.removeEventListener('keydown', handleKeyDown)
        }
    })

    async function handleSubmit(event?: Event): Promise<void> {
        event?.preventDefault()
        if (saving) return
        await onSubmit({
            ...(title.trim() ? { name: title.trim() } : {}),
            nodeTag,
            ...(memo.trim() ? { memo: memo.trim() } : {}),
        })
    }
</script>

{#if open}
    <div
        bind:this={popoverEl}
        data-story-tree-quick-save
        class="checkpoint-popover"
        role="dialog"
        aria-label="빠른 체크포인트 저장"
    >
        <div class="checkpoint-popover__head">
            <div class="checkpoint-popover__title">
                <GitBranchIcon size={15} />
                <strong>체크포인트 저장</strong>
                <span class="checkpoint-popover__turn">T{turnCount}</span>
            </div>
            <button type="button" class="checkpoint-popover__close" aria-label="닫기" onclick={onClose}>
                <XIcon size={14} />
            </button>
        </div>

        {#if activeNodeLabel}
            <p class="checkpoint-popover__parent">기준 분기: <span>{activeNodeLabel}</span></p>
        {/if}

        <form class="checkpoint-popover__form" onsubmit={(event) => void handleSubmit(event)}>
            <input
                bind:this={titleInput}
                type="text"
                maxlength="120"
                class="checkpoint-popover__input"
                placeholder={`이름 (비워두면 T${turnCount} 자동 표시)`}
                bind:value={title}
                disabled={saving}
            />

            <div class="checkpoint-popover__tags" role="radiogroup" aria-label="노드 태그">
                {#each STORY_NODE_TAGS as tag}
                    <button
                        type="button"
                        role="radio"
                        aria-checked={nodeTag === tag}
                        data-checkpoint-tag={tag}
                        class="checkpoint-tag checkpoint-tag--{tag}"
                        class:checkpoint-tag--active={nodeTag === tag}
                        disabled={saving}
                        onclick={() => { nodeTag = tag }}
                    >
                        {STORY_NODE_TAG_LABELS[tag]}
                    </button>
                {/each}
            </div>

            <input
                type="text"
                maxlength="500"
                class="checkpoint-popover__input checkpoint-popover__input--memo"
                placeholder="짧은 메모 (선택)"
                bind:value={memo}
                disabled={saving}
            />

            <div class="checkpoint-popover__actions">
                <button
                    type="button"
                    class="checkpoint-popover__link"
                    disabled={saving}
                    onclick={() => { onClose(); onOpenTree() }}
                >
                    스토리 트리 열기
                </button>
                <button
                    type="submit"
                    data-checkpoint-submit
                    class="checkpoint-popover__submit"
                    disabled={saving}
                >
                    {#if saving}
                        <LoaderCircleIcon size={14} class="animate-spin" />
                    {:else}
                        <SaveIcon size={14} />
                    {/if}
                    저장 (Enter)
                </button>
            </div>
        </form>
    </div>
{/if}

<style>
    .checkpoint-popover {
        position: absolute;
        left: 0;
        bottom: calc(100% + .45rem);
        z-index: 40;
        width: min(21rem, calc(100vw - 1.5rem));
        padding: .75rem;
        border: 1px solid var(--color-borderc);
        border-radius: var(--risu-radius-xl, 1rem);
        background: var(--color-darkbg);
        box-shadow: var(--risu-shadow-floating, 0 .75rem 2rem color-mix(in srgb, var(--color-shadow) 38%, transparent));
    }
    .checkpoint-popover__head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: .5rem;
        margin-bottom: .45rem;
    }
    .checkpoint-popover__title {
        display: flex;
        align-items: center;
        gap: .35rem;
        color: var(--color-textcolor);
        font-size: .82rem;
    }
    .checkpoint-popover__turn {
        padding: .08rem .4rem;
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-primary) 18%, var(--color-darkbg));
        color: var(--color-primary);
        font: 700 .68rem ui-monospace, monospace;
    }
    .checkpoint-popover__close {
        display: grid;
        width: 1.6rem;
        height: 1.6rem;
        place-items: center;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--color-textcolor2);
    }
    .checkpoint-popover__close:hover {
        background: color-mix(in srgb, var(--color-selected) 55%, transparent);
        color: var(--color-textcolor);
    }
    .checkpoint-popover__parent {
        margin: 0 0 .5rem;
        color: var(--color-textcolor2);
        font-size: .7rem;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .checkpoint-popover__parent span {
        color: var(--color-textcolor);
        font-weight: 600;
    }
    .checkpoint-popover__form {
        display: flex;
        flex-direction: column;
        gap: .48rem;
    }
    .checkpoint-popover__input {
        width: 100%;
        padding: .46rem .62rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .5rem);
        background: var(--color-bgcolor);
        color: var(--color-textcolor);
        font-size: .78rem;
        outline: none;
    }
    .checkpoint-popover__input:focus {
        border-color: var(--color-primary);
    }
    .checkpoint-popover__input--memo {
        font-size: .73rem;
    }
    .checkpoint-popover__tags {
        display: flex;
        flex-wrap: wrap;
        gap: .3rem;
    }
    .checkpoint-tag {
        padding: .22rem .54rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 999px;
        background: var(--color-bgcolor);
        color: var(--color-textcolor2);
        font-size: .68rem;
        font-weight: 600;
        transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
    }
    .checkpoint-tag:hover:not(:disabled) {
        border-color: var(--color-borderc);
        color: var(--color-textcolor);
    }
    .checkpoint-tag--active {
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 22%, var(--color-darkbg));
        color: var(--color-textcolor);
    }
    .checkpoint-tag--bad_ending.checkpoint-tag--active {
        border-color: var(--color-danger);
        background: color-mix(in srgb, var(--color-danger) 20%, var(--color-darkbg));
    }
    .checkpoint-tag--ending.checkpoint-tag--active {
        border-color: var(--color-success);
        background: color-mix(in srgb, var(--color-success) 20%, var(--color-darkbg));
    }
    .checkpoint-tag--side.checkpoint-tag--active {
        border-color: var(--color-warning);
        background: color-mix(in srgb, var(--color-warning) 20%, var(--color-darkbg));
    }
    .checkpoint-popover__actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: .5rem;
        margin-top: .15rem;
    }
    .checkpoint-popover__link {
        padding: .25rem .35rem;
        border: 0;
        background: transparent;
        color: var(--color-textcolor2);
        font-size: .72rem;
        text-decoration: underline;
        text-underline-offset: 2px;
    }
    .checkpoint-popover__link:hover:not(:disabled) {
        color: var(--color-textcolor);
    }
    .checkpoint-popover__submit {
        display: inline-flex;
        align-items: center;
        gap: .35rem;
        padding: .42rem .75rem;
        border: 0;
        border-radius: var(--risu-radius-md, .5rem);
        background: var(--color-primary);
        color: var(--color-on-primary, var(--color-textcolor));
        font-size: .75rem;
        font-weight: 700;
    }
    .checkpoint-popover__submit:disabled {
        opacity: .55;
    }
</style>
