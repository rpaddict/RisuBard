<script lang="ts">
    import { onMount } from 'svelte'
    import { language } from 'src/lang'
    import Button from 'src/lib/UI/GUI/Button.svelte'
    import { notifyError, notifySuccess } from 'src/ts/alert'
    import {
        ensureRapidCbsReady,
        formatCbsBenchmarkMarkdown,
        getCbsBenchmarkSnapshot,
        resetCbsBenchmark,
        setCbsCompatMode,
        setCbsEngineMode,
        subscribeCbsBenchmark,
        type CbsBenchmarkSnapshot,
        type CbsCompatMode,
        type CbsEngineMode,
    } from 'src/ts/parser/rapidCbs'

    const TARGET_TURNS = 5

    let snapshot = $state<CbsBenchmarkSnapshot>(getCbsBenchmarkSnapshot())
    let showHistory = $state(false)

    const copy = $derived(language.settingsWorkspace.advancedWorkspace.cbsEngine)

    onMount(() => {
        snapshot = getCbsBenchmarkSnapshot()
        return subscribeCbsBenchmark(() => {
            snapshot = getCbsBenchmarkSnapshot()
        })
    })

    function selectEngine(mode: CbsEngineMode) {
        setCbsEngineMode(mode)
        snapshot = getCbsBenchmarkSnapshot()
    }

    function selectCompat(mode: CbsCompatMode) {
        setCbsCompatMode(mode)
        snapshot = getCbsBenchmarkSnapshot()
    }

    async function retryLoad() {
        await ensureRapidCbsReady()
        snapshot = getCbsBenchmarkSnapshot()
    }

    async function copyMarkdown() {
        const text = formatCbsBenchmarkMarkdown(snapshot)
        try {
            await navigator.clipboard.writeText(text)
            notifySuccess(copy.copied)
        } catch {
            notifyError(copy.copyFailed)
        }
    }

    function handleReset() {
        resetCbsBenchmark()
        snapshot = getCbsBenchmarkSnapshot()
    }

    function formatMs(val: number): string {
        if (!Number.isFinite(val) || val <= 0) return '0.00 ms'
        return `${val.toFixed(2)} ms`
    }

    function formatSpeedup(jsVal: number, rapidVal: number): string | null {
        if (jsVal <= 0 || rapidVal <= 0) return null
        const ratio = jsVal / rapidVal
        if (ratio >= 1.05) return `${ratio.toFixed(2)}x ${copy.faster}`
        if (ratio <= 0.95) return `${(1 / ratio).toFixed(2)}x ${copy.slower}`
        return copy.similar
    }

    let turnSpeedup = $derived(
        snapshot.summary.js.turns > 0 && snapshot.summary.rapidcbs.turns > 0
            ? formatSpeedup(snapshot.summary.js.avgMsPerTurn, snapshot.summary.rapidcbs.avgMsPerTurn)
            : null,
    )

    let normalizedSpeedup = $derived(
        snapshot.summary.js.totalCalls > 0 && snapshot.summary.rapidcbs.totalCalls > 0
            ? formatSpeedup(snapshot.summary.js.avgMsPer1kCalls, snapshot.summary.rapidcbs.avgMsPer1kCalls)
            : null,
    )

    let statusTone = $derived.by(() => {
        if (snapshot.engine === 'js') return 'neutral'
        if (snapshot.status === 'ready') return 'success'
        if (snapshot.status === 'loading') return 'info'
        if (snapshot.status === 'error') return 'danger'
        return 'neutral'
    })

    let statusLabel = $derived.by(() => {
        if (snapshot.engine === 'js') return copy.statusJsActive
        if (snapshot.status === 'ready') return copy.statusReady
        if (snapshot.status === 'loading') return copy.statusLoading
        if (snapshot.status === 'error') return copy.statusError
        return copy.statusIdle
    })

    let recentTurns = $derived([...snapshot.turns].reverse().slice(0, 12))
</script>

<div class="cbs-panel" data-testid="cbs-engine-benchmark-panel">
    <div class="cbs-control-row">
        <div class="cbs-control-info">
            <div class="cbs-label-line">
                <span class="cbs-control-label">{copy.engineLabel}</span>
                <span class="cbs-status-pill" data-tone={statusTone} data-testid="cbs-engine-status">
                    {statusLabel}
                </span>
            </div>
            <p class="cbs-control-desc">{copy.engineDesc}</p>
        </div>

        <div class="cbs-segmented" role="radiogroup" aria-label={copy.engineLabel}>
            <button
                type="button"
                role="radio"
                aria-checked={snapshot.engine === 'js'}
                class="cbs-seg-btn"
                class:active={snapshot.engine === 'js'}
                data-testid="cbs-engine-js"
                onclick={() => selectEngine('js')}
            >
                {copy.jsOption}
            </button>
            <button
                type="button"
                role="radio"
                aria-checked={snapshot.engine === 'rapidcbs'}
                class="cbs-seg-btn"
                class:active={snapshot.engine === 'rapidcbs'}
                data-testid="cbs-engine-rapidcbs"
                onclick={() => selectEngine('rapidcbs')}
            >
                {copy.rapidOption}
            </button>
        </div>
    </div>

    {#if snapshot.engine === 'rapidcbs'}
        <div class="cbs-subrow">
            <div class="cbs-control-info">
                <span class="cbs-sub-label">{copy.compatLabel}</span>
                <p class="cbs-control-desc">{copy.compatDesc}</p>
            </div>
            <div class="cbs-segmented cbs-segmented-sm" role="radiogroup" aria-label={copy.compatLabel}>
                <button
                    type="button"
                    role="radio"
                    aria-checked={snapshot.compat === 'compat'}
                    class="cbs-seg-btn"
                    class:active={snapshot.compat === 'compat'}
                    data-testid="cbs-compat-compat"
                    onclick={() => selectCompat('compat')}
                >
                    {copy.compatOptionCompat}
                </button>
                <button
                    type="button"
                    role="radio"
                    aria-checked={snapshot.compat === 'panpka'}
                    class="cbs-seg-btn"
                    class:active={snapshot.compat === 'panpka'}
                    data-testid="cbs-compat-panpka"
                    onclick={() => selectCompat('panpka')}
                >
                    {copy.compatOptionPanpka}
                </button>
            </div>
        </div>
    {/if}

    {#if snapshot.status === 'error' && snapshot.lastError}
        <div class="cbs-error-banner" role="alert">
            <span>{copy.loadErrorPrefix}: {snapshot.lastError}</span>
            <Button size="sm" styled="outlined" onclick={retryLoad}>{copy.retry}</Button>
        </div>
    {/if}

    <div class="cbs-compare-grid">
        <div class="cbs-metric-card" class:selected-card={snapshot.engine === 'js'} data-testid="cbs-card-js">
            <div class="cbs-card-head">
                <span class="cbs-card-title">{copy.jsCardTitle}</span>
                <span class="cbs-turn-badge" class:done={snapshot.summary.js.turns >= TARGET_TURNS}>
                    {snapshot.summary.js.turns} / {TARGET_TURNS} {copy.turnUnit}
                </span>
            </div>
            <dl class="cbs-metric-list">
                <div>
                    <dt>{copy.avgPerTurn}</dt>
                    <dd>{formatMs(snapshot.summary.js.avgMsPerTurn)}</dd>
                </div>
                <div>
                    <dt>{copy.avgPer1kCalls}</dt>
                    <dd>{formatMs(snapshot.summary.js.avgMsPer1kCalls)}</dd>
                </div>
                <div>
                    <dt>{copy.maxSingleCall}</dt>
                    <dd>{formatMs(snapshot.summary.js.maxCallMs)}</dd>
                </div>
                <div>
                    <dt>{copy.callsPerTurn}</dt>
                    <dd>{snapshot.summary.js.avgCallsPerTurn.toFixed(1)}</dd>
                </div>
            </dl>
            <div class="cbs-card-foot">
                {copy.sessionTotal}: {snapshot.totals.js.calls.toLocaleString()} ({formatMs(snapshot.totals.js.totalMs)})
            </div>
        </div>

        <div class="cbs-metric-card" class:selected-card={snapshot.engine === 'rapidcbs'} data-testid="cbs-card-rapidcbs">
            <div class="cbs-card-head">
                <span class="cbs-card-title">{copy.rapidCardTitle}</span>
                <span class="cbs-turn-badge" class:done={snapshot.summary.rapidcbs.turns >= TARGET_TURNS}>
                    {snapshot.summary.rapidcbs.turns} / {TARGET_TURNS} {copy.turnUnit}
                </span>
            </div>
            <dl class="cbs-metric-list">
                <div>
                    <dt>{copy.avgPerTurn}</dt>
                    <dd>{formatMs(snapshot.summary.rapidcbs.avgMsPerTurn)}</dd>
                </div>
                <div>
                    <dt>{copy.avgPer1kCalls}</dt>
                    <dd>{formatMs(snapshot.summary.rapidcbs.avgMsPer1kCalls)}</dd>
                </div>
                <div>
                    <dt>{copy.maxSingleCall}</dt>
                    <dd>{formatMs(snapshot.summary.rapidcbs.maxCallMs)}</dd>
                </div>
                <div>
                    <dt>{copy.fallbacks}</dt>
                    <dd>{snapshot.summary.rapidcbs.fallbacks}</dd>
                </div>
            </dl>
            <div class="cbs-card-foot">
                {copy.sessionTotal}: {snapshot.totals.rapidcbs.calls.toLocaleString()} ({formatMs(snapshot.totals.rapidcbs.totalMs)})
            </div>
        </div>
    </div>

    {#if turnSpeedup || normalizedSpeedup}
        <div class="cbs-verdict" data-testid="cbs-speedup-verdict">
            {#if turnSpeedup}
                <span>{copy.turnSpeedupLabel}: <strong>{turnSpeedup}</strong></span>
            {/if}
            {#if normalizedSpeedup}
                <span>{copy.normalizedSpeedupLabel}: <strong>{normalizedSpeedup}</strong></span>
            {/if}
        </div>
    {:else}
        <p class="cbs-guide-hint">{copy.measureHint}</p>
    {/if}

    <div class="cbs-actions">
        <Button size="sm" styled="outlined" onclick={copyMarkdown}>
            {copy.copyReport}
        </Button>
        <Button size="sm" styled="outlined" onclick={handleReset}>
            {copy.resetData}
        </Button>
        {#if snapshot.turns.length > 0}
            <Button size="sm" styled="outlined" onclick={() => { showHistory = !showHistory }}>
                {showHistory ? copy.hideTurns : `${copy.showTurns} (${snapshot.turns.length})`}
            </Button>
        {/if}
    </div>

    {#if showHistory && recentTurns.length > 0}
        <div class="cbs-table-wrap">
            <table class="cbs-table">
                <thead>
                    <tr>
                        <th>#</th>
                        <th>{copy.colEngine}</th>
                        <th>{copy.colCalls}</th>
                        <th>{copy.colTotalMs}</th>
                        <th>{copy.colMaxMs}</th>
                        <th>{copy.colChars}</th>
                        <th>{copy.colFallbacks}</th>
                    </tr>
                </thead>
                <tbody>
                    {#each recentTurns as turn (turn.id)}
                        <tr>
                            <td>#{turn.id}</td>
                            <td>{turn.engine === 'rapidcbs' ? 'RapidCBS' : 'JS'}</td>
                            <td>{turn.calls}</td>
                            <td>{turn.totalMs.toFixed(2)} ms</td>
                            <td>{turn.maxCallMs.toFixed(2)} ms</td>
                            <td>{turn.inputChars.toLocaleString()}</td>
                            <td>{turn.fallbacks}</td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>
    {/if}
</div>

<style>
    .cbs-panel {
        display: flex;
        flex-direction: column;
        gap: 1rem;
        padding: 1rem 1.1rem;
        border: 1px solid var(--risu-theme-borderc);
        border-radius: var(--risu-radius-lg, 0.75rem);
        background: var(--risu-theme-darkbg);
    }

    .cbs-control-row,
    .cbs-subrow {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        flex-wrap: wrap;
    }

    .cbs-subrow {
        padding-top: 0.75rem;
        border-top: 1px solid var(--risu-theme-borderc);
    }

    .cbs-control-info {
        flex: 1 1 16rem;
        min-width: 0;
    }

    .cbs-label-line {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        flex-wrap: wrap;
    }

    .cbs-control-label {
        font-size: 0.875rem;
        font-weight: 600;
        color: var(--risu-theme-textcolor);
    }

    .cbs-sub-label {
        font-size: 0.8rem;
        font-weight: 560;
        color: var(--risu-theme-textcolor);
    }

    .cbs-control-desc {
        margin: 0.25rem 0 0;
        font-size: 0.75rem;
        line-height: 1.45;
        color: var(--risu-theme-textcolor2);
    }

    .cbs-status-pill {
        display: inline-flex;
        align-items: center;
        padding: 0.12rem 0.5rem;
        border-radius: 999px;
        font-size: 0.7rem;
        font-weight: 600;
        border: 1px solid var(--risu-theme-borderc);
        color: var(--risu-theme-textcolor2);
        background: var(--risu-theme-bgcolor);
    }

    .cbs-status-pill[data-tone="success"] {
        color: var(--risu-theme-success);
        background: var(--risu-theme-success-bg);
        border-color: var(--risu-theme-success-border);
    }

    .cbs-status-pill[data-tone="info"] {
        color: var(--risu-theme-info);
        background: var(--risu-theme-info-bg);
        border-color: var(--risu-theme-info-border);
    }

    .cbs-status-pill[data-tone="danger"] {
        color: var(--risu-theme-danger);
        background: var(--risu-theme-danger-bg);
        border-color: var(--risu-theme-danger-border);
    }

    .cbs-segmented {
        display: inline-flex;
        padding: 0.2rem;
        gap: 0.2rem;
        border-radius: var(--risu-radius-md, 0.5rem);
        border: 1px solid var(--risu-theme-borderc);
        background: var(--risu-theme-bgcolor);
    }

    .cbs-seg-btn {
        padding: 0.38rem 0.75rem;
        border-radius: var(--risu-radius-sm, 0.375rem);
        font-size: 0.78rem;
        font-weight: 560;
        color: var(--risu-theme-textcolor2);
        background: transparent;
        border: 1px solid transparent;
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
    }

    .cbs-segmented-sm .cbs-seg-btn {
        padding: 0.28rem 0.62rem;
        font-size: 0.74rem;
    }

    .cbs-seg-btn:hover {
        color: var(--risu-theme-textcolor);
    }

    .cbs-seg-btn.active {
        color: var(--risu-theme-binding-text);
        background: var(--risu-theme-binding);
        border-color: var(--risu-theme-binding-border);
    }

    .cbs-error-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        padding: 0.65rem 0.85rem;
        border-radius: var(--risu-radius-md, 0.5rem);
        border: 1px solid var(--risu-theme-danger-border);
        background: var(--risu-theme-danger-bg);
        color: var(--risu-theme-danger);
        font-size: 0.76rem;
    }

    .cbs-compare-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.75rem;
    }

    @media (max-width: 640px) {
        .cbs-compare-grid {
            grid-template-columns: 1fr;
        }
    }

    .cbs-metric-card {
        display: flex;
        flex-direction: column;
        gap: 0.65rem;
        padding: 0.85rem 0.95rem;
        border-radius: var(--risu-radius-md, 0.5rem);
        border: 1px solid var(--risu-theme-borderc);
        background: var(--risu-theme-bgcolor);
    }

    .cbs-metric-card.selected-card {
        border-color: var(--risu-theme-binding-border);
    }

    .cbs-card-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
    }

    .cbs-card-title {
        font-size: 0.82rem;
        font-weight: 620;
        color: var(--risu-theme-textcolor);
    }

    .cbs-turn-badge {
        padding: 0.1rem 0.45rem;
        border-radius: 999px;
        font-size: 0.7rem;
        font-weight: 600;
        color: var(--risu-theme-textcolor2);
        background: var(--risu-theme-darkbg);
        border: 1px solid var(--risu-theme-borderc);
    }

    .cbs-turn-badge.done {
        color: var(--risu-theme-success);
        background: var(--risu-theme-success-bg);
        border-color: var(--risu-theme-success-border);
    }

    .cbs-metric-list {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.5rem 0.75rem;
        margin: 0;
    }

    .cbs-metric-list dt {
        font-size: 0.7rem;
        color: var(--risu-theme-textcolor2);
    }

    .cbs-metric-list dd {
        margin: 0.1rem 0 0;
        font-size: 0.86rem;
        font-weight: 620;
        font-variant-numeric: tabular-nums;
        color: var(--risu-theme-textcolor);
    }

    .cbs-card-foot {
        padding-top: 0.5rem;
        border-top: 1px solid var(--risu-theme-borderc);
        font-size: 0.7rem;
        font-variant-numeric: tabular-nums;
        color: var(--risu-theme-textcolor2);
    }

    .cbs-verdict {
        display: flex;
        align-items: center;
        gap: 1.25rem;
        flex-wrap: wrap;
        padding: 0.6rem 0.85rem;
        border-radius: var(--risu-radius-md, 0.5rem);
        border: 1px solid var(--risu-theme-info-border);
        background: var(--risu-theme-info-bg);
        color: var(--risu-theme-info);
        font-size: 0.78rem;
    }

    .cbs-guide-hint {
        margin: 0;
        font-size: 0.74rem;
        line-height: 1.45;
        color: var(--risu-theme-textcolor2);
    }

    .cbs-actions {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        flex-wrap: wrap;
    }

    .cbs-table-wrap {
        overflow-x: auto;
        border: 1px solid var(--risu-theme-borderc);
        border-radius: var(--risu-radius-md, 0.5rem);
    }

    .cbs-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 0.74rem;
        font-variant-numeric: tabular-nums;
    }

    .cbs-table th,
    .cbs-table td {
        padding: 0.42rem 0.6rem;
        text-align: right;
        border-bottom: 1px solid var(--risu-theme-borderc);
        color: var(--risu-theme-textcolor);
        white-space: nowrap;
    }

    .cbs-table th:first-child,
    .cbs-table td:first-child,
    .cbs-table th:nth-child(2),
    .cbs-table td:nth-child(2) {
        text-align: left;
    }

    .cbs-table th {
        font-weight: 600;
        color: var(--risu-theme-textcolor2);
        background: var(--risu-theme-bgcolor);
    }

    .cbs-table tbody tr:last-child td {
        border-bottom: none;
    }
</style>
