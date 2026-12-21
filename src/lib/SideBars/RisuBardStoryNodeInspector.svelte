<script lang="ts">
    import {
        ChevronDownIcon,
        ChevronUpIcon,
        Clock3Icon,
        CopyPlusIcon,
        LoaderCircleIcon,
        PinIcon,
        SaveIcon,
        Trash2Icon,
        XIcon,
    } from '@lucide/svelte'
    import type {
        MemorySavePreviewMessage,
        MemorySaveSlotSummary,
        StoryNodeRole,
        StoryNodeTag,
    } from 'src/ts/risubard/memorySaveSlots'
    import {
        STORY_NODE_TAGS,
        STORY_NODE_TAG_LABELS,
        findNodeDescendants,
        isTreeNodeSlot,
        resolveNodeDisplayName,
    } from 'src/ts/risubard/storyTreeState'
    import ShButton from '../UI/GUI/ShButton.svelte'

    interface Props {
        node?: MemorySaveSlotSummary
        liveSelected?: boolean
        liveIsEphemeral?: boolean
        allSlots: readonly MemorySaveSlotSummary[]
        activeSaveId?: string
        isMainPath?: boolean
        hasUnsavedProgress: boolean
        liveTurnCount: number
        currentChatName?: string
        previewMessages: readonly MemorySavePreviewMessage[]
        previewLoading?: boolean
        busy?: boolean
        onClose?: () => void
        onSaveLive?: () => void
        onSwitch: (saveId: string) => void
        onDetach: (saveId: string) => void
        onOverwrite: (saveId: string) => void
        onUpdateMeta: (
            saveId: string,
            patch: {
                name?: string | null
                nodeTag?: StoryNodeTag | null
                memo?: string | null
                nodeRole?: StoryNodeRole | null
                parentSaveId?: string | null
                isMainPath?: boolean
            },
        ) => Promise<void> | void
        onDeleteNode: (saveId: string, mode: 'single' | 'subtree') => void
    }

    let {
        node,
        liveSelected = false,
        liveIsEphemeral = false,
        allSlots,
        activeSaveId,
        isMainPath = false,
        hasUnsavedProgress,
        liveTurnCount,
        currentChatName = '',
        previewMessages,
        previewLoading = false,
        busy = false,
        onClose,
        onSaveLive,
        onSwitch,
        onDetach,
        onOverwrite,
        onUpdateMeta,
        onDeleteNode,
    }: Props = $props()

    let titleDraft = $state('')
    let memoDraft = $state('')
    let metaExpanded = $state(true)

    const displayInfo = $derived(
        node ? resolveNodeDisplayName(node, allSlots, currentChatName) : undefined
    )

    $effect(() => {
        titleDraft = displayInfo?.explicit ?? ''
        memoDraft = node?.memo ?? ''
    })

    const isActiveHead = $derived(Boolean(node && activeSaveId === node.saveId))
    const canRefreshCurrentTurn = $derived(
        Boolean(node && isActiveHead && hasUnsavedProgress && liveTurnCount === node.turnCount)
    )
    const effectiveTag = $derived<StoryNodeTag>(
        node?.nodeTag ?? (isMainPath ? 'main' : 'branch')
    )
    const userPreviewMessages = $derived(previewMessages.filter((message) => message.role === 'user'))
    const descendants = $derived(node ? findNodeDescendants(allSlots.filter(isTreeNodeSlot), node.saveId) : new Set<string>())

    function commitTitle(): void {
        if (!node || busy) return
        const next = titleDraft.trim()
        if (next === (displayInfo?.explicit ?? '')) return
        if (!next) {
            void onUpdateMeta(node.saveId, { name: null })
            return
        }
        void onUpdateMeta(node.saveId, { name: next })
    }

    function commitMemo(): void {
        if (!node || busy) return
        const next = memoDraft.trim()
        if (next === (node.memo ?? '')) return
        void onUpdateMeta(node.saveId, { memo: next || null })
    }
</script>

{#if liveSelected}
    <aside class="inspector" data-story-node-inspector data-story-live-inspector>
        <div class="inspector__top-bar">
            <div class="inspector__top-title">
                <strong class="inspector__turn">T{liveTurnCount}</strong>
                <span class="inspector__top-name">{liveIsEphemeral ? '임시 위치 (자동저장)' : '미저장 진행분'}</span>
            </div>
            <div class="inspector__top-actions">
                {#if onSaveLive}
                    <ShButton
                        data-story-live-save
                        variant="primary"
                        size="sm"
                        disabled={busy}
                        onclick={onSaveLive}
                    >
                        <SaveIcon size={13} />이 시점을 트리에 저장
                    </ShButton>
                {/if}
                {#if onClose}
                    <button
                        type="button"
                        data-story-inspector-hide
                        class="inspector__icon-btn"
                        aria-label="하단 창 닫기"
                        title="하단 창 닫기"
                        onclick={onClose}
                    >
                        <XIcon size={15} />
                    </button>
                {/if}
            </div>
        </div>
        <p class="inspector__live-note">
            {#if liveIsEphemeral}
                자동저장이나 퀵세이브에서 불러온 임시 위치입니다. 대화를 더 진행하지 않고 다른 분기로 이동하면 트리에 남지 않고 사라집니다. 이 시점을 분기로 남기고 싶을 때만 위 버튼으로 저장하세요.
            {:else}
                아직 트리에 저장되지 않은 현재 진행 상태입니다. 지금 바로 체크포인트로 저장하거나, 다른 분기로 이동할 때 자동 보존되도록 둘 수 있습니다.
            {/if}
        </p>
    </aside>
{:else if node}
    <aside class="inspector" data-story-node-inspector>
        <div class="inspector__top-bar">
            <div class="inspector__top-title">
                <strong class="inspector__turn">T{node.turnCount}</strong>
                <span class="inspector__top-name">{displayInfo?.label}</span>
                {#if isActiveHead}
                    <span class="inspector__chip inspector__chip--head">HEAD</span>
                {/if}
                {#if node.nodeRole === 'auto_tip'}
                    <span class="inspector__chip inspector__chip--auto">자동 보존</span>
                {/if}
                <span class="inspector__time"><Clock3Icon size={11} />{new Date(node.createdAt).toLocaleString()}</span>
            </div>
            <div class="inspector__top-actions">
                <ShButton
                    data-story-node-switch
                    variant="primary"
                    size="sm"
                    disabled={busy || (isActiveHead && !hasUnsavedProgress)}
                    onclick={() => onSwitch(node.saveId)}
                >
                    {#if isActiveHead && !hasUnsavedProgress}
                        현재 위치
                    {:else}
                        이 분기로 이동
                    {/if}
                </ShButton>
                <button
                    type="button"
                    data-inspector-meta-toggle
                    class="inspector__icon-btn"
                    aria-expanded={metaExpanded}
                    title={metaExpanded ? '노드 설정 접기' : '노드 설정 펼치기'}
                    onclick={() => { metaExpanded = !metaExpanded }}
                >
                    {#if metaExpanded}<ChevronDownIcon size={15} />{:else}<ChevronUpIcon size={15} />{/if}
                </button>
                {#if onClose}
                    <button
                        type="button"
                        data-story-inspector-hide
                        class="inspector__icon-btn"
                        aria-label="하단 창 닫기"
                        title="하단 창 닫기"
                        onclick={onClose}
                    >
                        <XIcon size={15} />
                    </button>
                {/if}
            </div>
        </div>

        {#if hasUnsavedProgress && !isActiveHead}
            <p class="inspector__autopark-hint">
                이동 전 현재 T{liveTurnCount} 진행분은 자동 보존됩니다.
            </p>
        {/if}

        <div class="inspector__body">
            {#if metaExpanded}
                <div class="inspector__meta-col" data-inspector-meta-panel>
                    <div class="inspector__field">
                        <label class="inspector__field-label" for="story-node-title">분기 이름</label>
                        <input
                            id="story-node-title"
                            type="text"
                            class="inspector__title-input"
                            maxlength="120"
                            placeholder={displayInfo?.isInherited ? `상속 중: ${displayInfo.label} (비워두면 상속)` : '분기 이름 입력 (비워두면 부모 상속)'}
                            bind:value={titleDraft}
                            disabled={busy}
                            onblur={commitTitle}
                            onkeydown={(event) => { if (event.key === 'Enter') { event.currentTarget.blur() } }}
                        />
                    </div>

                    <div class="inspector__field">
                        <div class="inspector__label-row">
                            <span>태그</span>
                            <button
                                type="button"
                                data-story-node-pin-main
                                class="inspector__pin"
                                class:inspector__pin--active={Boolean(node.isMainPath)}
                                disabled={busy}
                                onclick={() => void onUpdateMeta(node.saveId, node.isMainPath ? { isMainPath: false } : { isMainPath: true, nodeTag: 'main' })}
                            >
                                <PinIcon size={11} />
                                {node.isMainPath ? '메인 루트' : '메인 지정'}
                            </button>
                        </div>
                        <div class="inspector__tags">
                            {#each STORY_NODE_TAGS as tag}
                                <button
                                    type="button"
                                    data-inspector-tag={tag}
                                    class="inspector__tag inspector__tag--{tag}"
                                    class:inspector__tag--active={effectiveTag === tag}
                                    disabled={busy}
                                    onclick={() => void onUpdateMeta(
                                        node.saveId,
                                        tag === 'main'
                                            ? { nodeTag: 'main', isMainPath: true }
                                            : tag === 'branch' && node.isMainPath
                                                ? { nodeTag: 'branch', isMainPath: false }
                                                : { nodeTag: tag },
                                    )}
                                >
                                    {STORY_NODE_TAG_LABELS[tag]}
                                </button>
                            {/each}
                        </div>
                        {#if node.nodeRole === 'auto_tip'}
                            <button
                                type="button"
                                class="inspector__promote"
                                disabled={busy}
                                onclick={() => void onUpdateMeta(node.saveId, { nodeRole: 'checkpoint' })}
                            >
                                수동 체크포인트로 고정하기
                            </button>
                        {/if}
                    </div>

                    <div class="inspector__field">
                        <label class="inspector__field-label" for="story-node-memo">메모</label>
                        <textarea
                            id="story-node-memo"
                            rows="2"
                            maxlength="500"
                            class="inspector__memo"
                            placeholder="선택지 메모나 엔딩 조건을 적어두세요"
                            bind:value={memoDraft}
                            disabled={busy}
                            onblur={commitMemo}
                        ></textarea>
                    </div>
                </div>
            {/if}

            <div class="inspector__content-col">
                <div class="inspector__preview">
                    <span class="inspector__field-label">최근 메시지</span>
                    {#if previewLoading}
                        <div class="inspector__preview-empty"><LoaderCircleIcon size={15} class="animate-spin" />불러오는 중...</div>
                    {:else if userPreviewMessages.length === 0}
                        <div class="inspector__preview-empty">표시할 최근 메시지가 없습니다.</div>
                    {:else}
                        <div class="inspector__preview-list">
                            {#each userPreviewMessages as message}
                                <article class="inspector__msg inspector__msg--user">
                                    <p>{message.data}</p>
                                </article>
                            {/each}
                        </div>
                    {/if}
                </div>

                <div class="inspector__actions">
                    <ShButton
                        variant="outline"
                        size="sm"
                        title="처음부터 이 시점까지의 대화와 위키만 독립된 새 챗으로 복제합니다"
                        disabled={busy}
                        onclick={() => onDetach(node.saveId)}
                    >
                        <CopyPlusIcon size={13} />이 시점으로 새 챗 만들기
                    </ShButton>
                    {#if canRefreshCurrentTurn}
                        <ShButton
                            data-story-node-refresh-turn
                            variant="outline"
                            size="sm"
                            title="같은 턴에서 리롤하거나 수정한 내용으로 현재 노드를 갱신합니다"
                            disabled={busy}
                            onclick={() => onOverwrite(node.saveId)}
                        >
                            <SaveIcon size={13} />현재 턴 갱신
                        </ShButton>
                    {/if}
                    <ShButton
                        data-story-node-delete-single
                        variant="destructive"
                        size="sm"
                        disabled={busy}
                        onclick={() => onDeleteNode(node.saveId, 'single')}
                    >
                        <Trash2Icon size={13} />이 노드만 삭제
                    </ShButton>
                    {#if descendants.size > 0}
                        <ShButton
                            data-story-node-delete-subtree
                            variant="destructive"
                            size="sm"
                            disabled={busy}
                            onclick={() => onDeleteNode(node.saveId, 'subtree')}
                        >
                            하위 삭제 ({descendants.size + 1})
                        </ShButton>
                    {/if}
                </div>
            </div>
        </div>
    </aside>
{/if}

<style>
    .inspector {
        position: absolute;
        left: .55rem;
        right: .55rem;
        bottom: .55rem;
        z-index: 12;
        display: flex;
        max-height: min(21rem, 48%);
        flex-direction: column;
        overflow: hidden;
        border: 1px solid var(--color-borderc);
        border-radius: calc(var(--risu-radius-lg) * 1.15);
        background: color-mix(in srgb, var(--color-darkbg) 96%, var(--color-selected) 4%);
        box-shadow: var(--risu-shadow-overlay, 0 -.5rem 1.8rem color-mix(in srgb, var(--color-shadow) 42%, transparent));
    }
    .inspector__top-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .45rem;
        padding: .45rem .65rem;
        border-bottom: 1px solid var(--color-darkborderc);
        background: var(--color-darkbg);
    }
    .inspector__top-title {
        display: flex;
        min-width: 0;
        flex: 1;
        align-items: center;
        gap: .38rem;
        overflow: hidden;
    }
    .inspector__top-name {
        overflow: hidden;
        color: var(--color-textcolor);
        font-size: .82rem;
        font-weight: 700;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .inspector__top-actions {
        display: flex;
        flex-shrink: 0;
        align-items: center;
        gap: .28rem;
    }
    .inspector__icon-btn {
        display: grid;
        width: 1.75rem;
        height: 1.75rem;
        place-items: center;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--color-textcolor2);
    }
    .inspector__icon-btn:hover {
        background: color-mix(in srgb, var(--color-selected) 55%, transparent);
        color: var(--color-textcolor);
    }
    .inspector__autopark-hint, .inspector__live-note {
        margin: 0;
        padding: .42rem .65rem;
        border-bottom: 1px solid var(--color-darkborderc);
        background: color-mix(in srgb, var(--color-primary) 10%, var(--color-darkbg));
        color: var(--color-textcolor2);
        font-size: .7rem;
        line-height: 1.45;
    }
    .inspector__live-note {
        border-bottom: 0;
        background: transparent;
    }
    .inspector__body {
        display: grid;
        grid-template-columns: minmax(15rem, 19rem) minmax(0, 1fr);
        gap: .75rem;
        padding: .65rem;
        overflow-y: auto;
        scrollbar-width: thin;
    }
    .inspector__body:not(:has(.inspector__meta-col)) {
        grid-template-columns: minmax(0, 1fr);
    }
    .inspector__meta-col {
        display: flex;
        flex-direction: column;
        gap: .48rem;
        padding-right: .65rem;
        border-right: 1px solid var(--color-darkborderc);
    }
    .inspector__content-col {
        display: flex;
        min-width: 0;
        flex-direction: column;
        justify-content: space-between;
        gap: .55rem;
    }
    .inspector__field {
        display: flex;
        flex-direction: column;
        gap: .22rem;
    }
    .inspector__turn {
        color: var(--color-primary);
        font-size: .82rem;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
    }
    .inspector__chip {
        padding: .06rem .36rem;
        border-radius: 999px;
        font-size: .58rem;
        font-weight: 700;
        white-space: nowrap;
    }
    .inspector__chip--head {
        background: color-mix(in srgb, var(--color-primary) 22%, var(--color-darkbg));
        color: var(--color-primary);
    }
    .inspector__chip--auto {
        background: color-mix(in srgb, var(--color-selected) 55%, var(--color-darkbg));
        color: var(--color-textcolor2);
    }
    .inspector__time {
        display: inline-flex;
        align-items: center;
        gap: .2rem;
        color: var(--color-textcolor2);
        font-size: .62rem;
        white-space: nowrap;
    }
    .inspector__title-input {
        width: 100%;
        padding: .36rem .48rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .5rem);
        background: var(--color-bgcolor);
        color: var(--color-textcolor);
        font-size: .76rem;
        font-weight: 600;
        outline: none;
    }
    .inspector__title-input:focus {
        border-color: var(--color-primary);
    }
    .inspector__label-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        color: var(--color-textcolor2);
        font-size: .65rem;
        font-weight: 600;
    }
    .inspector__field-label {
        color: var(--color-textcolor2);
        font-size: .65rem;
        font-weight: 600;
    }
    .inspector__pin {
        display: inline-flex;
        align-items: center;
        gap: .2rem;
        padding: .1rem .4rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 999px;
        background: transparent;
        color: var(--color-textcolor2);
        font-size: .6rem;
        font-weight: 600;
    }
    .inspector__pin--active {
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 18%, var(--color-darkbg));
        color: var(--color-primary);
    }
    .inspector__tags {
        display: flex;
        flex-wrap: wrap;
        gap: .24rem;
    }
    .inspector__tag {
        padding: .15rem .44rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 999px;
        background: var(--color-bgcolor);
        color: var(--color-textcolor2);
        font-size: .64rem;
        font-weight: 600;
    }
    .inspector__tag--active {
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 22%, var(--color-darkbg));
        color: var(--color-textcolor);
    }
    .inspector__tag--bad_ending.inspector__tag--active {
        border-color: var(--color-danger);
        background: color-mix(in srgb, var(--color-danger) 20%, var(--color-darkbg));
    }
    .inspector__tag--ending.inspector__tag--active {
        border-color: var(--color-success);
        background: color-mix(in srgb, var(--color-success) 20%, var(--color-darkbg));
    }
    .inspector__tag--side.inspector__tag--active {
        border-color: var(--color-warning);
        background: color-mix(in srgb, var(--color-warning) 20%, var(--color-darkbg));
    }
    .inspector__promote {
        align-self: flex-start;
        padding: .16rem .42rem;
        border: 1px dashed var(--color-primary);
        border-radius: var(--risu-radius-md, .5rem);
        background: transparent;
        color: var(--color-primary);
        font-size: .64rem;
        font-weight: 600;
    }
    .inspector__memo {
        width: 100%;
        padding: .34rem .46rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .5rem);
        background: var(--color-bgcolor);
        color: var(--color-textcolor);
        font-size: .72rem;
        outline: none;
    }
    .inspector__memo:focus {
        border-color: var(--color-primary);
    }
    .inspector__preview {
        display: flex;
        flex: 1;
        flex-direction: column;
        gap: .28rem;
    }
    .inspector__preview-empty {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: .35rem;
        min-height: 3.2rem;
        color: var(--color-textcolor2);
        font-size: .7rem;
    }
    .inspector__preview-list {
        display: flex;
        flex-direction: column;
        gap: .32rem;
    }
    .inspector__msg {
        padding: .48rem .56rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-md, .5rem);
        background: var(--color-darkbg);
    }
    .inspector__msg--user {
        background: color-mix(in srgb, var(--color-selected) 40%, var(--color-darkbg));
    }
    .inspector__msg p {
        margin: 0;
        color: var(--color-textcolor);
        font-size: .72rem;
        line-height: 1.48;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        max-height: 7.5rem;
        overflow-y: auto;
    }
    .inspector__actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .35rem;
    }
    @media (max-width: 767px) {
        .inspector {
            left: .35rem;
            right: .35rem;
            bottom: .35rem;
            max-height: 58%;
        }
        .inspector__time {
            display: none;
        }
        .inspector__body {
            grid-template-columns: minmax(0, 1fr);
            gap: .55rem;
        }
        .inspector__meta-col {
            padding-right: 0;
            padding-bottom: .55rem;
            border-right: 0;
            border-bottom: 1px solid var(--color-darkborderc);
        }
    }
</style>
