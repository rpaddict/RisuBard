import type {
    Database,
    PersonaBuilderPromptPreset,
    character,
    loreBook,
} from './storage/database.svelte'
import type { RequestInjectionSource } from './status/requestStatus'
import { resolveSystemPrompt as resolvePresetSystemPrompt } from './loreBuilder'

export type PersonaBuilderPromptKind = PersonaBuilderPromptPreset['kind']

export const DEFAULT_PERSONA_BUILDER_TASK_PROMPT = `이것은 롤플레잉이나 스토리 생성 요청이 아니라 페르소나 설정을 작성하고 수정하기 위한 out-of-character 작업이다. 절대로 롤플레잉, 장면, 대사 또는 서사를 이어 쓰지 마라. 사용자의 입력을 모두 OOC 편집 지시로 해석하고, 제공된 자료는 사실과 세계관 용어를 참고하기 위한 컨텍스트로만 사용하라.

핵심 개성(<concept>)이 함께 주어지면 이를 캐릭터의 최우선 정체성 앵커로 삼아 이름, 소속과 신분, 역할, 고유 설정이 모든 항목에 일관되게 녹아들게 하라.

초안(<draft>)이 있을 때는 사용자 지시의 의도에 맞춰 다음 기준을 따른다.
- 원문 유지 보완: 사용자가 변경을 요청한 항목만 수정하거나 빈틈을 보완하고, 언급하지 않은 기존 핵심 사실과 설정(이름, 나이, 직업과 소속, 성격, 말투, 일상, 배경, 대사 등)은 임의로 바꾸거나 삭제하지 말고 그대로 유지하라.
- 원문 기반 변조: 기존 초안의 세계관, 소속, 신분, 배경 같은 핵심 뼈대는 유지하되, 새로 제시된 핵심 개성과 키워드에 맞춰 지정 항목과 그에 연동되는 인상, 행동 습관, 대사까지 일관되게 재구성하라.
- 초안이 비어 있거나 전면 재작성을 명시한 경우: 핵심 개성, 키워드, 참고 컨텍스트를 유기적으로 결합해 완성된 새 페르소나를 작성하라.

사용자가 주지 않은 비극적 과거, 트라우마, 숨은 혈통, 비밀 조직, 고정된 사건 전개는 임의로 덧붙이지 마라. 설명, 서문, 후기, 사고 과정, 코드 펜스 없이 즉시 사용할 수 있는 페르소나 본문만 출력하라.`

const BASIC_STYLE_PROMPT_KO = `페르소나 설정 작성 및 수정 기준 (한국어):

1. 키워드 카드 밀도 유지
페르소나는 읽는 소설이 아니라 AI가 장면마다 참고하는 시트다. 한 항목은 라벨과 짧은 구나 1~2문장으로 간결하게 정리하고, 장황한 산문이나 감상적 해설을 피한다.

2. 성격은 핵심 키워드 + 반대 무게추로 구성
성격은 먼저 선명한 핵심 키워드 3~5개(예: 활기참, 직설적, 털털함)로 기본 인상을 잡되, 단일 성향으로 납작해지지 않도록 시나리오 중립적인 반대 무게추나 빈틈을 1줄 함께 둔다. 핵심 개성(직업, 역할, 특기 등)과 성격 키워드가 따로 놀지 않고 한 인물로 맞물리게 정리한다. 사실 충돌이나 중복은 정리하되, 성격 안의 자연스러운 양면성과 대비는 삭제하지 말고 나란히 보존한다.

3. 이유 해석 대신 관찰 가능한 행동과 일상 재료
"~한 상처 때문에", "자기방어적으로" 같은 외부 심리 해설 대신, 평소 대인 태도와 긴장하거나 당황할 때 겉으로 드러나는 행동을 적는다. 좋아하는 것, 취향, 소소한 습관처럼 어느 장면에 넣어도 바로 굴릴 수 있는 일상 재료를 2~3개 담는다.

4. 외형과 감정은 비유 없이 직접 명명
외형은 시적 비유나 장식적 수식어 대신 명칭 그대로 쓴다("긴 흑발, 둥근 안경, 흰 셔츠"). 감정과 성향도 "무언가", "어떤 느낌"처럼 얼버무리지 말고 구체적으로 명명하며, 부정문("성실하지 않다")보다 긍정 표현("게으르다", "대충 넘긴다")으로 쓴다. 기계적 표현(데이터, 프로토콜, 알고리즘 등)과 해부학적 반사 묘사 대신 일상 언어를 사용한다.

5. 말투, 호칭, 서로 다른 국면의 대사 샘플
존대 여부, 말 속도, 문장 길이를 짧게 적고, 서로 다른 상황(예: 편안한 일상과 긴장되거나 돌발적인 순간)에서 할 법한 짧은 대사 2개를 넣는다. 대사끼리 같은 주제나 입버릇을 반복하지 않는다.

6. 자유 롤플레잉(샌드박스) 호환과 사실 보존
특정 일회성 사건, 고정 전개, 사용자가 정하지 않은 비극이나 비밀을 억지로 붙이지 않는다. "항상", "절대" 같은 빈도 과장과 장식용 별표, 줄표, 괄호 남용을 피한다. 기존 초안을 수정할 때는 캐릭터를 구별하는 고유명사와 핵심 세부사항을 생략하지 말고, 이 결과물만으로 완결되게 작성한다.`

const BASIC_STYLE_PROMPT_EN = `Persona Writing and Revision Criteria (English):

1. Keep keyword-card density
Write the persona as a compact reference sheet for scene-by-scene roleplay, not prose fiction. Use clean labels with short phrases or 1-2 crisp sentences per item, avoiding long narrative paragraphs and decorative commentary.

2. Build personality with core keywords plus a counterweight
Anchor the character's baseline with 3-5 vivid core keywords (e.g., lively, tomboyish, straightforward), then add one scenario-neutral counterweight or soft flaw so the character does not flatten into a single note. Tie the core concept (role, occupation, specialty) directly into personality traits rather than listing disconnected tags. Resolve factual contradictions and redundancy, but keep intentional contrasts and two-sided traits intact.

3. Favor observable behavior and everyday ingredients over analysis
Skip external psychological explanations ("because of past trauma", "as a defense mechanism"). State how the character acts in daily company and reacts under pressure or surprise. Include 2-3 portable everyday ingredients—tastes, small habits, or pastimes—that work in any scene.

4. Name appearance and emotions plainly
Describe appearance with concrete labels rather than poetic metaphors ("long dark hair, round glasses, white shirt"). Name emotions directly instead of vague phrasing ("something stirred"), use positive framing over negatives ("lazy" rather than "not diligent"), and stick to natural human language rather than clinical or mechanical jargon or anatomical reflex descriptions.

5. Define voice and two contrasting sample lines
Briefly state speech register, pacing, and key terms of address, followed by two short sample lines from different moods (for example, relaxed daily banter and a tense or unexpected moment). Do not repeat the same topic or catchphrase across lines.

6. Keep it sandbox-ready and self-contained
Do not invent unrequested tragedies, secrets, or fixed plot rails. Avoid frequency absolutes ("always", "never") and decorative emphasis punctuation, em dashes, or stacked parentheses. When revising an existing draft, preserve proper nouns and identity-defining details so the output stands on its own.`

export const PERSONA_BUILDER_BUILTIN_PRESETS: readonly PersonaBuilderPromptPreset[] = [
    {
        id: 'builtin:task-default',
        kind: 'task',
        name: '기본 작업 프리셋',
        content: DEFAULT_PERSONA_BUILDER_TASK_PROMPT,
    },
    {
        id: 'builtin:style-ko',
        kind: 'style',
        name: '기본 프리셋 (한국어)',
        content: BASIC_STYLE_PROMPT_KO,
    },
    {
        id: 'builtin:style-en',
        kind: 'style',
        name: 'Basic Preset (Eng)',
        content: BASIC_STYLE_PROMPT_EN,
    },
]

export function resolvePersonaBuilderPromptPreset(
    presets: PersonaBuilderPromptPreset[],
    kind: PersonaBuilderPromptKind,
    id: string | undefined,
): PersonaBuilderPromptPreset | undefined {
    if (!id) return undefined
    return [...PERSONA_BUILDER_BUILTIN_PRESETS, ...presets]
        .find((preset) => preset.kind === kind && preset.id === id)
}

export interface PersonaBuilderSelections {
    systemPrompt: boolean
    characterDescription: boolean
    characterLorebook: boolean
    moduleLorebook: boolean
}

export interface PersonaBuilderSourceSnapshot {
    systemPrompt: string
    characterDescription: string
    characterLorebook: string
    moduleLorebook: string
    characterLorebookSources?: RequestInjectionSource[]
    moduleLorebookSources?: RequestInjectionSource[]
}

export interface PersonaBuilderOriginalHistory {
    entries: string[]
    index: number
}

export function recordPersonaBuilderOriginalHistory(
    entries: string[],
    index: number,
    value: string,
): PersonaBuilderOriginalHistory {
    if (!entries.length) return { entries: [value], index: 0 }
    const currentIndex = Math.min(Math.max(index, 0), entries.length - 1)
    if (entries[currentIndex] === value) return { entries, index: currentIndex }
    return {
        entries: [...entries.slice(0, currentIndex + 1), value],
        index: currentIndex + 1,
    }
}

export function movePersonaBuilderOriginalHistory(
    entries: string[],
    index: number,
    offset: -1 | 1,
): (PersonaBuilderOriginalHistory & { value: string }) | undefined {
    if (!entries.length) return undefined
    const currentIndex = Math.min(Math.max(index, 0), entries.length - 1)
    const nextIndex = Math.min(Math.max(currentIndex + offset, 0), entries.length - 1)
    if (nextIndex === currentIndex) return undefined
    return { entries, index: nextIndex, value: entries[nextIndex] }
}

interface PersonaBuilderLorebookSnapshot {
    content: string
    sources: RequestInjectionSource[]
}

function formatLorebooks(entries: Array<{ scopeId?: string; entry: loreBook }>): PersonaBuilderLorebookSnapshot {
    const sources: RequestInjectionSource[] = entries
        .filter(({ entry }) => entry.enabled !== false
            && entry.mode !== 'folder'
            && entry.content.trim().length > 0)
        .map(({ scopeId, entry }) => {
            const title = entry.comment.trim() || entry.key.trim() || 'Untitled'
            const keys = [entry.key, entry.secondkey].filter((value) => value?.trim()).join(', ')
            const content = [
                `## ${title}${scopeId ? ` [${scopeId}]` : ''}`,
                keys ? `Keys: ${keys}` : '',
                entry.content.trim(),
            ].filter(Boolean).join('\n')
            return { kind: 'lorebook', name: title, role: 'user', content }
        })
    return { content: sources.map((source) => source.content).join('\n\n'), sources }
}

function resolveSystemPrompt(
    database: Database,
    currentCharacter?: character | null,
    parsePrompt?: (text: string, role?: string) => string,
): string {
    if (!currentCharacter) return ''
    return resolvePresetSystemPrompt(database, currentCharacter, parsePrompt, 'preset')
}

function resolveCharacterDescription(currentCharacter?: character | null): string {
    if (!currentCharacter) return ''
    return [
        currentCharacter.name?.trim() ? `# ${currentCharacter.name.trim()}` : '',
        currentCharacter.desc?.trim() ? `## Description\n${currentCharacter.desc.trim()}` : '',
        currentCharacter.personality?.trim() ? `## Personality\n${currentCharacter.personality.trim()}` : '',
        currentCharacter.scenario?.trim() ? `## Scenario\n${currentCharacter.scenario.trim()}` : '',
    ].filter(Boolean).join('\n\n')
}

export function collectPersonaBuilderSources(input: {
    database: Database
    character?: character | null
    moduleLorebooks: Array<{ scopeId: string; entry: loreBook }>
    parsePrompt?: (text: string, role?: string) => string
}): PersonaBuilderSourceSnapshot {
    const characterLorebook = formatLorebooks((input.character?.globalLore ?? []).map((entry) => ({ entry })))
    const moduleLorebook = formatLorebooks(input.moduleLorebooks)
    return {
        systemPrompt: resolveSystemPrompt(input.database, input.character, input.parsePrompt),
        characterDescription: resolveCharacterDescription(input.character),
        characterLorebook: characterLorebook.content,
        moduleLorebook: moduleLorebook.content,
        characterLorebookSources: characterLorebook.sources,
        moduleLorebookSources: moduleLorebook.sources,
    }
}

function escapeBlockClosers(value: string): string {
    return value.replace(/<\/(instruction|context|concept|draft)>/gi, '<\\/$1>')
}

export async function matchPersonaBuilderCharacterLorebook(input: {
    character?: character | null
    userInstruction: string
    coreConcept?: string
    draft: string
}): Promise<PersonaBuilderLorebookSnapshot> {
    if (!input.character) return { content: '', sources: [] }
    const { loadLoreBookV3Prompt } = await import('./process/lorebook.svelte')
    const result = await loadLoreBookV3Prompt({
        character: input.character,
        text: [input.coreConcept, input.userInstruction, input.draft].filter(Boolean).join('\n\n'),
    })
    return formatLorebooks(result.actives.map((active) => ({
        entry: { ...active.sourceIdentity.entry, content: active.prompt },
    })))
}

function block(tag: 'instruction' | 'context' | 'concept' | 'draft', name: string, title: string, content: string): string {
    return `<${tag} name="${name}" title="${title}">\n${escapeBlockClosers(content.trim())}\n</${tag}>`
}

export function buildPersonaBuilderMessages(input: {
    taskInstruction: string
    styleInstruction: string
    userInstruction: string
    coreConcept?: string
    draft: string
    selections: PersonaBuilderSelections
    sources: PersonaBuilderSourceSnapshot
}): Array<{ role: 'system' | 'user'; content: string; requestStatusSources: RequestInjectionSource[] }> {
    if (!input.taskInstruction.trim()) throw new Error('persona-builder-task-required')
    if (!input.userInstruction.trim()) throw new Error('persona-builder-user-required')

    const systemSources: RequestInjectionSource[] = [{
        kind: 'instruction', name: '작업 지시 프롬프트', role: 'system',
        content: block('instruction', 'task_instruction', '작업 지시 프롬프트', input.taskInstruction),
    }]
    if (input.styleInstruction.trim()) systemSources.push({
        kind: 'instruction', name: '스타일 지시 프롬프트', role: 'system',
        content: block('instruction', 'style_instruction', '스타일 지시 프롬프트', input.styleInstruction),
    })
    const system = systemSources.map((source) => source.content).join('\n\n')

    const contextSpecs = [
        ['systemPrompt', 'system_prompt', '시스템 프롬프트', 'systemPrompt'],
        ['characterDescription', 'character_description', '캐릭터 설명', 'character'],
        ['characterLorebook', 'character_lorebook', '캐릭터 로어북', 'lorebook'],
        ['moduleLorebook', 'module_lorebook', '모듈 로어북', 'lorebook'],
    ] as const
    const userSources: RequestInjectionSource[] = []
    const contexts = contextSpecs
        .filter(([key]) => input.selections[key] && input.sources[key].trim())
        .map(([key, name, title, kind]) => {
            const content = block('context', name, title, input.sources[key])
            const loreSources = key === 'characterLorebook' ? input.sources.characterLorebookSources
                : key === 'moduleLorebook' ? input.sources.moduleLorebookSources : undefined
            userSources.push(...(loreSources?.length
                ? loreSources.map((source) => ({ ...source, content: escapeBlockClosers(source.content) }))
                : [{ kind, name: title, role: 'user' as const, content }]))
            return content
        })

    const coreConcept = input.coreConcept?.trim()
        ? block('concept', 'core_concept', '핵심 개성 및 설정', input.coreConcept)
        : ''
    if (coreConcept) userSources.push({ kind: 'persona', name: '핵심 개성', role: 'user', content: coreConcept })
    const draft = input.draft.trim() ? block('draft', 'draft', '초안', input.draft) : ''
    if (draft) userSources.push({ kind: 'persona', name: '초안', role: 'user', content: draft })
    const instruction = `# 사용자 OOC 지시\n${escapeBlockClosers(input.userInstruction.trim())}`
    userSources.push({ kind: 'instruction', name: '사용자 OOC 지시', role: 'user', content: instruction })

    const user = [
        contexts.length ? `# 참고 컨텍스트\n${contexts.join('\n\n')}` : '',
        coreConcept,
        draft,
        instruction,
    ].filter(Boolean).join('\n\n')

    return [
        { role: 'system', content: system, requestStatusSources: systemSources },
        { role: 'user', content: user, requestStatusSources: userSources },
    ]
}

function normalizedName(value: string): string {
    return value.trim().toLocaleLowerCase()
}

export function createPersonaBuilderUserPreset(input: {
    presets: PersonaBuilderPromptPreset[]
    kind: PersonaBuilderPromptKind
    name: string
    content: string
    createId: () => string
}): PersonaBuilderPromptPreset[] {
    const name = input.name.trim()
    if (!name || !input.content.trim()) throw new Error('persona-builder-preset-invalid')
    const allNames = [
        ...PERSONA_BUILDER_BUILTIN_PRESETS.filter((preset) => preset.kind === input.kind),
        ...input.presets.filter((preset) => preset.kind === input.kind),
    ]
    if (allNames.some((preset) => normalizedName(preset.name) === normalizedName(name))) {
        throw new Error('persona-builder-preset-name-exists')
    }
    return [...input.presets, {
        id: input.createId(),
        kind: input.kind,
        name,
        content: input.content,
    }]
}

export function overwritePersonaBuilderUserPreset(
    presets: PersonaBuilderPromptPreset[],
    id: string,
    content: string,
): PersonaBuilderPromptPreset[] {
    if (id.startsWith('builtin:')) throw new Error('persona-builder-preset-readonly')
    const index = presets.findIndex((preset) => preset.id === id)
    if (index < 0) throw new Error('persona-builder-preset-not-found')
    if (!content.trim()) throw new Error('persona-builder-preset-invalid')
    return presets.map((preset, presetIndex) => presetIndex === index ? { ...preset, content } : preset)
}

export function deletePersonaBuilderUserPreset(
    presets: PersonaBuilderPromptPreset[],
    id: string,
): PersonaBuilderPromptPreset[] {
    if (id.startsWith('builtin:')) throw new Error('persona-builder-preset-readonly')
    if (!presets.some((preset) => preset.id === id)) throw new Error('persona-builder-preset-not-found')
    return presets.filter((preset) => preset.id !== id)
}

const PERSONA_BUILDER_DRAFT_PREFIX = 'risubard:persona-builder-draft:v1:'
const MAX_SAVED_PERSONA_BUILDER_DRAFTS = 20

export interface PersonaBuilderSessionDraft {
    version: 1
    savedAt: number
    baseDescription: string
    taskInstruction: string
    styleInstruction: string
    taskPresetId: string
    stylePresetId: string
    coreConcept?: string
    excludeExistingDraft?: boolean
    userInstruction: string
    lastAutoKeywordInstruction?: string
    originalDraft: string
    originalHistory: string[]
    originalHistoryIndex: number
    draft: string
    selections: PersonaBuilderSelections
    keywordUi?: unknown
}

export function personaBuilderDraftStorageKey(personaId?: string | null, personaName?: string | null): string {
    const cleanId = typeof personaId === 'string' ? personaId.trim() : ''
    if (cleanId) return `${PERSONA_BUILDER_DRAFT_PREFIX}id:${cleanId}`
    const cleanName = typeof personaName === 'string' ? personaName.trim().toLowerCase() : ''
    return `${PERSONA_BUILDER_DRAFT_PREFIX}name:${cleanName || 'unnamed'}`
}

function resolveStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'> | null) {
    if (storage !== undefined) return storage
    try {
        return globalThis.localStorage ?? null
    }
    catch {
        return null
    }
}

export function loadPersonaBuilderSessionDraft(
    key: string,
    storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'> | null,
): PersonaBuilderSessionDraft | null {
    const store = resolveStorage(storage)
    if (!store) return null
    try {
        const raw = store.getItem(key)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (!parsed || parsed.version !== 1 || typeof parsed !== 'object') return null
        if (typeof parsed.originalDraft !== 'string' || typeof parsed.draft !== 'string') return null
        const history = Array.isArray(parsed.originalHistory)
            ? parsed.originalHistory.filter((item: unknown): item is string => typeof item === 'string')
            : [parsed.originalDraft]
        const entries = history.length > 0 ? history : [parsed.originalDraft]
        const rawIndex = typeof parsed.originalHistoryIndex === 'number' && Number.isFinite(parsed.originalHistoryIndex)
            ? Math.trunc(parsed.originalHistoryIndex)
            : entries.length - 1
        const selections = parsed.selections && typeof parsed.selections === 'object'
            ? {
                systemPrompt: Boolean(parsed.selections.systemPrompt),
                characterDescription: Boolean(parsed.selections.characterDescription),
                characterLorebook: Boolean(parsed.selections.characterLorebook),
                moduleLorebook: Boolean(parsed.selections.moduleLorebook),
            }
            : { systemPrompt: true, characterDescription: true, characterLorebook: true, moduleLorebook: true }
        return {
            version: 1,
            savedAt: typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt) ? parsed.savedAt : Date.now(),
            baseDescription: typeof parsed.baseDescription === 'string' ? parsed.baseDescription : '',
            taskInstruction: typeof parsed.taskInstruction === 'string' ? parsed.taskInstruction : DEFAULT_PERSONA_BUILDER_TASK_PROMPT,
            styleInstruction: typeof parsed.styleInstruction === 'string' ? parsed.styleInstruction : '',
            taskPresetId: typeof parsed.taskPresetId === 'string' ? parsed.taskPresetId : 'builtin:task-default',
            stylePresetId: typeof parsed.stylePresetId === 'string' ? parsed.stylePresetId : '',
            coreConcept: typeof parsed.coreConcept === 'string' ? parsed.coreConcept : '',
            excludeExistingDraft: Boolean(parsed.excludeExistingDraft),
            userInstruction: typeof parsed.userInstruction === 'string' ? parsed.userInstruction : '',
            lastAutoKeywordInstruction: typeof parsed.lastAutoKeywordInstruction === 'string' ? parsed.lastAutoKeywordInstruction : '',
            originalDraft: parsed.originalDraft,
            originalHistory: entries,
            originalHistoryIndex: Math.min(Math.max(rawIndex, 0), entries.length - 1),
            draft: parsed.draft,
            selections,
            keywordUi: parsed.keywordUi,
        }
    }
    catch {
        return null
    }
}

function prunePersonaBuilderSessionDrafts(
    store: Pick<Storage, 'getItem' | 'removeItem' | 'length' | 'key'>,
    keepKey: string,
): void {
    try {
        const items: Array<{ key: string; savedAt: number }> = []
        for (let i = 0; i < store.length; i++) {
            const k = store.key(i)
            if (!k || !k.startsWith(PERSONA_BUILDER_DRAFT_PREFIX)) continue
            let savedAt = 0
            try {
                const parsed = JSON.parse(store.getItem(k) ?? '')
                if (typeof parsed?.savedAt === 'number') savedAt = parsed.savedAt
            }
            catch {}
            items.push({ key: k, savedAt })
        }
        if (items.length <= MAX_SAVED_PERSONA_BUILDER_DRAFTS) return
        items.sort((a, b) => a.savedAt - b.savedAt)
        const removeCount = items.length - MAX_SAVED_PERSONA_BUILDER_DRAFTS
        let removed = 0
        for (const item of items) {
            if (removed >= removeCount) break
            if (item.key === keepKey) continue
            store.removeItem(item.key)
            removed += 1
        }
    }
    catch {}
}

export function savePersonaBuilderSessionDraft(
    key: string,
    payload: Omit<PersonaBuilderSessionDraft, 'version' | 'savedAt'> & { savedAt?: number },
    storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'> | null,
): boolean {
    const store = resolveStorage(storage)
    if (!store) return false
    try {
        const record: PersonaBuilderSessionDraft = {
            ...payload,
            version: 1,
            savedAt: payload.savedAt ?? Date.now(),
        }
        store.setItem(key, JSON.stringify(record))
        prunePersonaBuilderSessionDrafts(store, key)
        return true
    }
    catch {
        return false
    }
}

export function clearPersonaBuilderSessionDraft(
    key: string,
    storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'> | null,
): void {
    const store = resolveStorage(storage)
    if (!store) return
    try {
        store.removeItem(key)
    }
    catch {}
}
