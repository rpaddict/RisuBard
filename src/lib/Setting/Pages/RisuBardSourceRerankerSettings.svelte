<script lang="ts">
    import { onDestroy, untrack } from 'svelte'
    import { DBState } from 'src/ts/stores.svelte'
    import SelectInput from 'src/lib/UI/GUI/SelectInput.svelte'
    import OptionInput from 'src/lib/UI/GUI/OptionInput.svelte'
    import TextInput from 'src/lib/UI/GUI/TextInput.svelte'
    import Button from 'src/lib/UI/GUI/Button.svelte'
    import { globalFetch } from 'src/ts/globalApi.svelte'
    import { isLocalNetworkUrl } from 'src/ts/network/localNetwork'
    import {
        deleteSourceRerankerPreset,
        getSourceRerankPresetBucket,
        loadSourceRerankerPreset,
        normalizeRisuBardSourceRerankerSettings,
        overwriteSourceRerankerPreset,
        saveSourceRerankerPreset,
        testSourceRerankerConnection,
        type SourceRerankerConnectionTestResult,
    } from 'src/ts/risubard/sourceRerankerApi'

    type ModeOption = 'model' | 'reranker' | 'decisions:vertex' | 'decisions:openrouter' | 'decisions:google'

    const id = $props.id()
    // Older databases may predate per-provider profiles or presets; normalization fills them safely.
    if (
        !DBState.db.risuBardSourceReranker
        || !DBState.db.risuBardSourceReranker.decisionsProfiles
        || !DBState.db.risuBardSourceReranker.presets
        || !DBState.db.risuBardSourceReranker.selectedPresetIds
    ) {
        DBState.db.risuBardSourceReranker = normalizeRisuBardSourceRerankerSettings(DBState.db.risuBardSourceReranker)
    }
    let settings = $derived(DBState.db.risuBardSourceReranker!)
    let testing = $state(false)
    let testResult = $state<SourceRerankerConnectionTestResult | null>(null)
    let presetNameDraft = $state('')
    let presetNotice = $state<{ ok: boolean; text: string } | null>(null)
    let activeAbort: AbortController | null = null

    let selectedMode = $derived<ModeOption>(
        settings.method === 'decisions'
            ? (`decisions:${settings.decisionsProvider}` as ModeOption)
            : settings.method,
    )

    let activeBucket = $derived(getSourceRerankPresetBucket(settings))
    let currentPresets = $derived(activeBucket ? settings.presets[activeBucket] : [])
    let selectedPresetId = $derived(activeBucket ? settings.selectedPresetIds[activeBucket] : '')
    let selectedPreset = $derived(currentPresets.find(item => item.id === selectedPresetId) ?? null)
    let presetSelectKey = $derived(
        `${activeBucket ?? 'none'}:${currentPresets.map(item => `${item.id}:${item.name}`).join('|')}`,
    )

    function handleModeChange(next: string) {
        if (next === 'model' || next === 'reranker') {
            settings.method = next
        }
        else if (next === 'decisions:vertex' || next === 'decisions:openrouter' || next === 'decisions:google') {
            settings.method = 'decisions'
            settings.decisionsProvider = next.slice('decisions:'.length) as 'vertex' | 'openrouter' | 'google'
        }
    }

    function handlePresetSelect(nextId: string) {
        if (!activeBucket) return
        presetNotice = null
        testResult = null
        if (!nextId) {
            settings.selectedPresetIds[activeBucket] = ''
            presetNameDraft = ''
            return
        }
        const loaded = loadSourceRerankerPreset(settings, activeBucket, nextId)
        if (loaded) {
            presetNameDraft = loaded.name
            presetNotice = { ok: true, text: `프리셋 '${loaded.name}'을 불러왔습니다.` }
        }
    }

    function handleSaveNewPreset() {
        if (!activeBucket) return
        const name = presetNameDraft.trim()
        if (!name) {
            presetNotice = { ok: false, text: '저장할 프리셋 이름을 입력해 주세요.' }
            return
        }
        const saved = saveSourceRerankerPreset(settings, activeBucket, name)
        presetNameDraft = saved.name
        presetNotice = { ok: true, text: `새 프리셋 '${saved.name}'으로 저장했습니다.` }
    }

    function handleOverwritePreset() {
        if (!activeBucket || !selectedPreset) return
        const updated = overwriteSourceRerankerPreset(settings, activeBucket, selectedPreset.id, presetNameDraft)
        if (updated) {
            presetNameDraft = updated.name
            presetNotice = { ok: true, text: `프리셋 '${updated.name}'에 덮어썼습니다.` }
        }
    }

    function handleDeletePreset() {
        if (!activeBucket || !selectedPreset) return
        const removed = deleteSourceRerankerPreset(settings, activeBucket, selectedPreset.id)
        if (removed) {
            presetNameDraft = ''
            presetNotice = { ok: true, text: `프리셋 '${removed.name}'을 삭제했습니다.` }
        }
    }

    // Sync the draft name and clear transient notices only when the active mode bucket changes.
    $effect(() => {
        const bucket = activeBucket
        untrack(() => {
            testResult = null
            presetNotice = null
            if (!bucket) {
                presetNameDraft = ''
                return
            }
            const currentId = settings.selectedPresetIds[bucket]
            const found = settings.presets[bucket].find(item => item.id === currentId)
            presetNameDraft = found?.name ?? ''
        })
    })

    let authModeSignature = $derived(settings.decisionsProfiles.vertex.authMode)
    $effect(() => {
        void authModeSignature
        testResult = null
    })

    onDestroy(() => {
        activeAbort?.abort()
    })

    async function runConnectionTest() {
        if (testing) return
        activeAbort?.abort()
        const controller = new AbortController()
        activeAbort = controller
        testing = true
        testResult = null
        try {
            const result = await testSourceRerankerConnection(
                settings,
                (url, init) => globalFetch(url, {
                    ...init,
                    ...(isLocalNetworkUrl(url) ? { networkRoute: 'local_network' as const } : {}),
                    logCategory: 'other',
                    logSource: 'memory',
                    logPurpose: 'bardwiki-source-rerank',
                }),
                controller.signal,
            )
            if (!controller.signal.aborted) {
                testResult = result
            }
        }
        finally {
            if (activeAbort === controller) {
                activeAbort = null
                testing = false
            }
        }
    }
</script>

<div data-setting-row data-setting-id="risubard.sourceReranker" class="settings-standard-row flex flex-col gap-3 border-t border-darkborderc">
    <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span class="text-sm text-textcolor">과거 원문 재순위 방식</span>
        <SelectInput
            value={selectedMode}
            onchange={(event) => handleModeChange(event.currentTarget.value)}
            ariaLabel="과거 원문 재순위 방식"
            className="w-full sm:w-64"
        >
            <OptionInput value="model">보조 모델 (작업 모델 경로)</OptionInput>
            <OptionInput value="reranker">리랭커 API</OptionInput>
            <OptionInput value="decisions:vertex">Decisions API (Vertex AI)</OptionInput>
            <OptionInput value="decisions:openrouter">Decisions API (OpenRouter)</OptionInput>
            <OptionInput value="decisions:google">Decisions API (Google AI Studio)</OptionInput>
        </SelectInput>
    </div>

    {#if DBState.db.risuBardSourceRerank !== true}
        <p data-testid="source-reranker-inactive-notice" class="rounded-md border border-darkborderc bg-darkbg/60 px-3 py-2 text-xs text-textcolor2">
            위쪽 '과거 원문 재순위' 옵션이 꺼져 있어 현재는 과거 원문 재순위가 실행되지 않습니다.
        </p>
    {/if}

    {#if selectedMode.startsWith('decisions:')}
        <p data-testid="source-reranker-shared-decisions-notice" class="rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-textcolor2">
            이 Decisions API 설정은 감정 분석, 바드페인터 장면 제안, BGM DJ에서도 함께 사용됩니다.
        </p>
    {/if}

    {#if activeBucket}
        <div class="grid items-start gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]" data-testid="source-reranker-presets">
            <span class="pt-2 text-sm text-textcolor">프리셋</span>
            <div class="flex flex-col gap-2">
                {#key presetSelectKey}
                    <SelectInput
                        value={selectedPresetId}
                        onchange={(event) => handlePresetSelect(event.currentTarget.value)}
                        ariaLabel="저장된 프리셋 선택"
                        className="w-full"
                    >
                        <OptionInput value="">{currentPresets.length > 0 ? '프리셋 선택...' : '저장된 프리셋 없음'}</OptionInput>
                        {#each currentPresets as preset (preset.id)}
                            <OptionInput value={preset.id}>{preset.name}</OptionInput>
                        {/each}
                    </SelectInput>
                {/key}
                <div class="flex flex-wrap items-center gap-1.5">
                    <TextInput
                        id={`${id}-preset-name`}
                        bind:value={presetNameDraft}
                        placeholder="프리셋 이름"
                        size="sm"
                        className="min-w-32 flex-1"
                    />
                    <Button size="sm" styled="primary" onclick={handleSaveNewPreset}>새로 저장</Button>
                    <Button size="sm" styled="outlined" disabled={!selectedPreset} onclick={handleOverwritePreset}>덮어쓰기</Button>
                    <Button size="sm" styled="danger" disabled={!selectedPreset} onclick={handleDeletePreset}>삭제</Button>
                </div>
                {#if presetNotice}
                    <p
                        role="status"
                        data-testid="source-reranker-preset-notice"
                        class="text-xs {presetNotice.ok ? 'text-success' : 'text-danger'}"
                    >{presetNotice.text}</p>
                {/if}
            </div>
        </div>
    {/if}

    {#if settings.method === 'reranker'}
        <p class="text-xs text-textcolor2">Cohere 방식의 <code>/rerank</code> 요청을 보냅니다. Cohere, Jina, Infinity 같은 로컬 서버를 쓸 수 있으며, 주소가 <code>/rerank</code>로 끝나지 않으면 자동으로 붙입니다. 각 방식의 설정과 프리셋은 서로 독립적으로 저장됩니다.</p>
        <div class="grid items-center gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <label for={`${id}-url`} class="text-sm text-textcolor">URL</label>
            <TextInput id={`${id}-url`} bind:value={settings.url} placeholder="예: https://api.cohere.com/v2" fullwidth />
            <label for={`${id}-key`} class="text-sm text-textcolor">API 키</label>
            <TextInput id={`${id}-key`} bind:value={settings.key} hideText fullwidth />
            <label for={`${id}-model`} class="text-sm text-textcolor">모델</label>
            <TextInput id={`${id}-model`} bind:value={settings.model} placeholder="예: rerank-v3.5" fullwidth />
            <label for={`${id}-score`} class="text-sm text-textcolor">최소 관련도</label>
            <input id={`${id}-score`} type="number" step="0.05" bind:value={settings.minScore}
                class="w-full rounded-md border border-darkborderc bg-transparent px-2 py-1 text-sm text-textcolor shadow-xs focus:border-borderc focus:outline-hidden focus:ring-2 focus:ring-borderc sm:w-32" />
        </div>
        <p class="text-xs text-textcolor2">점수가 최소 관련도보다 낮은 원문은 버리고, 남은 원문 중 상위 4개를 위키 문서보다 먼저 넣습니다. 점수 범위는 모델마다 다르므로 엉뚱한 원문이 들어오면 값을 올리고, 맞는 원문이 빠지면 내리세요.</p>
    {:else if settings.method === 'decisions'}
        {#if settings.decisionsProvider === 'vertex'}
            {@const vertex = settings.decisionsProfiles.vertex}
            <p class="text-xs text-textcolor2">Vertex AI의 <code>/v1beta1/.../decisions</code> 엔드포인트로 요청을 보냅니다. 서비스 계정 JSON을 넣으면 <code>project_id</code>를 자동으로 읽어 OAuth 토큰을 발급합니다. 모델을 비워두면 <code>gemini-decision-2</code>를 쓰며, 각 방식의 설정과 프리셋은 독립 저장됩니다.</p>
            <div class="grid items-center gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <span class="text-sm text-textcolor">인증 방식</span>
                <SelectInput bind:value={vertex.authMode} ariaLabel="Vertex AI 인증 방식" className="w-full">
                    <OptionInput value="service_account">서비스 계정 JSON</OptionInput>
                    <OptionInput value="access_token">Access Token</OptionInput>
                    <OptionInput value="api_key">API 키</OptionInput>
                </SelectInput>
                {#if vertex.authMode === 'service_account'}
                    <label for={`${id}-vertex-sa`} class="self-start pt-2 text-sm text-textcolor">서비스 계정 JSON</label>
                    <textarea id={`${id}-vertex-sa`} rows="3" spellcheck="false" autocomplete="off"
                        bind:value={vertex.serviceAccountJson}
                        placeholder={'{"type":"service_account","project_id":"...","client_email":"...","private_key":"..."}'}
                        class="w-full rounded-md border border-darkborderc bg-transparent px-3 py-2 font-mono text-xs text-textcolor shadow-xs focus:border-borderc focus:outline-hidden focus:ring-2 focus:ring-borderc"
                    ></textarea>
                {:else if vertex.authMode === 'access_token'}
                    <label for={`${id}-vertex-token`} class="text-sm text-textcolor">Access Token</label>
                    <TextInput id={`${id}-vertex-token`} bind:value={vertex.key} hideText placeholder="OAuth Access Token" fullwidth />
                {:else}
                    <label for={`${id}-vertex-key`} class="text-sm text-textcolor">API 키</label>
                    <TextInput id={`${id}-vertex-key`} bind:value={vertex.key} hideText placeholder="Vertex AI API 키" fullwidth />
                {/if}
                <label for={`${id}-vertex-project`} class="text-sm text-textcolor">Project ID</label>
                <TextInput id={`${id}-vertex-project`} bind:value={vertex.projectId}
                    placeholder={vertex.authMode === 'service_account'
                        ? '비워두면 서비스 계정 JSON의 project_id 사용'
                        : vertex.authMode === 'access_token'
                            ? 'GCP 프로젝트 ID (필수)'
                            : '비워두면 Express 모드 기본 경로 사용'}
                    fullwidth />
                <label for={`${id}-vertex-location`} class="text-sm text-textcolor">Location</label>
                <TextInput id={`${id}-vertex-location`} bind:value={vertex.location} placeholder="global" fullwidth />
                <label for={`${id}-vertex-model`} class="text-sm text-textcolor">모델</label>
                <TextInput id={`${id}-vertex-model`} bind:value={vertex.model} placeholder="비워두면 gemini-decision-2" fullwidth />
                <label for={`${id}-vertex-score`} class="text-sm text-textcolor">최소 관련도</label>
                <input id={`${id}-vertex-score`} type="number" step="0.05" min="0" max="1" bind:value={vertex.minScore}
                    class="w-full rounded-md border border-darkborderc bg-transparent px-2 py-1 text-sm text-textcolor shadow-xs focus:border-borderc focus:outline-hidden focus:ring-2 focus:ring-borderc sm:w-32" />
            </div>
        {:else if settings.decisionsProvider === 'google'}
            {@const google = settings.decisionsProfiles.google}
            <p class="text-xs text-textcolor2">Google AI Studio의 <code>/v1beta/decisions</code> 엔드포인트로 요청을 보냅니다. URL과 모델을 비워두면 기본 주소와 <code>gemini-decision-2</code>를 쓰며, 각 방식의 설정과 프리셋은 독립 저장됩니다.</p>
            <div class="grid items-center gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <label for={`${id}-google-url`} class="text-sm text-textcolor">URL</label>
                <TextInput id={`${id}-google-url`} bind:value={google.url} placeholder="비워두면 https://generativelanguage.googleapis.com/v1beta" fullwidth />
                <label for={`${id}-google-key`} class="text-sm text-textcolor">API 키</label>
                <TextInput id={`${id}-google-key`} bind:value={google.key} hideText fullwidth />
                <label for={`${id}-google-model`} class="text-sm text-textcolor">모델</label>
                <TextInput id={`${id}-google-model`} bind:value={google.model} placeholder="비워두면 gemini-decision-2" fullwidth />
                <label for={`${id}-google-score`} class="text-sm text-textcolor">최소 관련도</label>
                <input id={`${id}-google-score`} type="number" step="0.05" min="0" max="1" bind:value={google.minScore}
                    class="w-full rounded-md border border-darkborderc bg-transparent px-2 py-1 text-sm text-textcolor shadow-xs focus:border-borderc focus:outline-hidden focus:ring-2 focus:ring-borderc sm:w-32" />
            </div>
        {:else}
            {@const openrouter = settings.decisionsProfiles.openrouter}
            <p class="text-xs text-textcolor2">OpenRouter 호환 <code>/decisions</code> 및 Jev(<code>/systemone</code>) 요청을 보냅니다. 주소가 <code>/decisions</code>나 <code>/systemone</code>으로 끝나지 않으면 <code>/decisions</code>를 자동으로 붙이며, 각 방식의 설정과 프리셋은 독립 저장됩니다.</p>
            <div class="grid items-center gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <label for={`${id}-or-url`} class="text-sm text-textcolor">URL</label>
                <TextInput id={`${id}-or-url`} bind:value={openrouter.url} placeholder="예: https://openrouter.ai/api/v1" fullwidth />
                <label for={`${id}-or-key`} class="text-sm text-textcolor">API 키</label>
                <TextInput id={`${id}-or-key`} bind:value={openrouter.key} hideText fullwidth />
                <label for={`${id}-or-model`} class="text-sm text-textcolor">모델</label>
                <TextInput id={`${id}-or-model`} bind:value={openrouter.model} placeholder="예: google/gemini-decision-2" fullwidth />
                <label for={`${id}-or-score`} class="text-sm text-textcolor">최소 관련도</label>
                <input id={`${id}-or-score`} type="number" step="0.05" min="0" max="1" bind:value={openrouter.minScore}
                    class="w-full rounded-md border border-darkborderc bg-transparent px-2 py-1 text-sm text-textcolor shadow-xs focus:border-borderc focus:outline-hidden focus:ring-2 focus:ring-borderc sm:w-32" />
            </div>
        {/if}
        <p class="text-xs text-textcolor2">최근 대화 맥락과 함께 후보 최대 24개 원문에 핵심 사실이 담겼는지 0~1 확률(<code>noul</code>)로 평가하고, 절대 어기면 안 되는 핵심 원문과 빠진 키워드도 같은 호출에서 함께 판정합니다. 빠진 키워드나 연쇄 근거가 필요할 때만 2차 호출을 최대 1회 추가하며, 최소 관련도 이상 원문을 위키 문서보다 먼저 넣습니다. 엄격하게 걸러내려면 0.3~0.5를 권장합니다.</p>
        <div class="flex flex-col gap-1.5 pt-1 text-xs text-textcolor">
            <label class="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" bind:checked={settings.rerankWikiDocuments} class="rounded border-darkborderc" />
                <span>위키 정본/사건 문서 후보도 같은 호출에서 함께 재순위 (추가 호출 0회)</span>
            </label>
            <label class="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" bind:checked={settings.suggestOpenThreads} class="rounded border-darkborderc" />
                <span>아크 플롯 미해결 줄기(Open Threads) 중 지금 장면에 어울리는 떡밥 1개 힌트 주입</span>
            </label>
            <div class="grid items-center gap-2 pt-1 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <span class="text-xs text-textcolor">위키 쓰기 사전 판정</span>
                <SelectInput
                    value={DBState.db.risuBardDecisionWriteGate ?? 'off'}
                    onchange={(event) => {
                        const v = event.currentTarget.value
                        DBState.db.risuBardDecisionWriteGate = v === 'event-only' || v === 'skip-trivial' ? v : 'off'
                    }}
                    ariaLabel="위키 쓰기 사전 판정"
                    className="w-full"
                >
                    <OptionInput value="off">꺼짐 (항상 전체 분석)</OptionInput>
                    <OptionInput value="event-only">정본 변화 없으면 사건만 기록 (권장)</OptionInput>
                    <OptionInput value="skip-trivial">순수 잡담 턴 완전 생략 + 대상 정본 우선 선별</OptionInput>
                </SelectInput>
            </div>
        </div>
    {/if}

    {#if settings.method === 'reranker' || settings.method === 'decisions'}
        <div class="flex flex-col gap-2 pt-1">
            <div class="flex flex-wrap items-center gap-2">
                <Button size="sm" styled="outlined" disabled={testing} onclick={runConnectionTest}>
                    {testing ? '테스트 중...' : '연결 테스트'}
                </Button>
                <span class="text-xs text-textcolor2">최소 토큰(ping 1건)만 보내 연결과 인증을 확인합니다.</span>
            </div>
            {#if testResult}
                <div
                    role="status"
                    data-testid="source-reranker-test-result"
                    class="flex flex-col gap-1 rounded-md border px-3 py-2 text-xs {testResult.ok ? 'bg-success/15 border-success/40' : 'bg-danger/15 border-danger-border'}"
                >
                    <span class="font-medium {testResult.ok ? 'text-success' : 'text-danger'}">
                        {testResult.ok ? '연결 성공' : '연결 실패'}
                        <span class="ml-1 font-normal text-textcolor2">({testResult.latencyMs}ms{testResult.model ? `, ${testResult.model}` : ''})</span>
                    </span>
                    <span class="whitespace-pre-wrap break-words text-textcolor">{testResult.message}</span>
                </div>
            {/if}
        </div>
    {/if}
</div>
