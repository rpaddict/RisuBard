import { buildChatTurnNavigation } from './chatTurnNavigation'
import type { Database, LoreBuilderPromptPreset, character, loreBook } from './storage/database.svelte'
import type { RequestInjectionSource } from './status/requestStatus'

export type LoreBuilderPromptKind = LoreBuilderPromptPreset['kind']

export const DEFAULT_LORE_BUILDER_TASK_PROMPT = `이것은 롤플레잉이나 스토리 생성 요청이 아니라 로어북 항목을 작성하고 수정하기 위한 out-of-character 편집 작업이다. 절대로 장면, 대사, 서사를 이어 쓰지 마라. 사용자의 최신 지시를 최우선으로 따르고, 선택된 컨텍스트는 사실과 용어를 확인하기 위한 참고 자료로만 사용하라. 현재 초안에 없는 사실을 임의로 확정하거나 사용자가 요구하지 않은 비극, 비밀, 고정 전개를 덧붙이지 말고, 사용자가 창작이나 확장을 명시했을 때만 새 설정을 제안하라.

결과는 즉시 저장할 수 있는 구조화된 Markdown 로어북 본문이어야 한다. 제목과 필요한 절만 사용하고, 사실은 짧고 구체적인 구나 목록으로 정리하라. 공개 정보와 비공개 정보, 지식 경계, 공개 조건이 관련된 경우 서로 구분하라. 일회성 장면이나 특정 전개에 묶이지 않도록 어느 상황에서도 활용할 수 있는 서사의 재료 형태로 작성하고, 설명, 서문, 후기, 사고 과정, 코드 펜스 없이 완성된 로어북 본문만 출력하라.`

const LORE_STYLE_PROMPT_KO = `한국어 로어북 작성 규칙 (범용):
1. 첫 줄은 "# 항목명"으로 시작하고 필요한 내용만 "##" 절로 나눈다.
2. 사실, 역할, 장소, 세력, 규칙은 짧고 구체적인 구나 목록으로 쓴다. 소설식 장면 묘사, 비유, 과장된 빈도 표현("항상", "절대")을 피한다.
3. 공개 정보와 [비공개] 정보를 분리한다. 비밀이 실제로 있을 때만 누가 알고 있는지, 관찰 가능한 단서, 드러나는 구체적 조건을 적고, 없는 비밀을 새로 만들지 않는다.
4. 인용문(>)은 비공개 정보 노출 제한처럼 꼭 필요한 경계 규칙에만 최소한으로 사용한다. 일반 성격이나 분위기를 강제 지시문으로 쓰지 않는다.
5. 참고 메시지나 배경의 일회성 사건을 영구 규칙처럼 굳히지 말고, 자유로운 롤플레잉에서 재활용할 수 있는 설정 재료로 정리한다.
6. 고유명사와 정체성을 결정하는 세부사항은 보존하고, 같은 사실을 여러 절에서 반복하지 않는다.
7. 현재 항목만 읽어도 주어가 명확하고 완결되게 작성하되, 다른 로어 내용을 불필요하게 복제하지 않는다.`

const LORE_STYLE_PROMPT_EN = `English lorebook writing rules (General):
1. Start with "# Entry name" and divide only necessary material into "##" sections.
2. State facts, roles, places, factions, and rules in short concrete phrases or lists. Avoid scene-writing, metaphors, and frequency absolutes ("always", "never").
3. Separate public and [Private] information. Only when a real secret exists, record who knows, observable clues, and concrete disclosure conditions; do not invent secrets.
4. Reserve blockquotes (>) strictly for essential disclosure boundaries or knowledge limits. Do not turn ordinary traits or tone into rigid acting orders.
5. Keep entries reusable as sandbox ingredients rather than locking one-off events or fixed plot rails into permanent rules.
6. Preserve proper nouns and identity-defining details without repeating the same fact across sections.
7. Keep the entry standalone with explicit subjects, without duplicating unrelated lore.`

const LORE_STYLE_CHARACTER_PROMPT_KO = `한국어 인물 로어북 작성 규칙:
1. 첫 줄은 "# 인물명"으로 시작하고, 핵심 정보, 성격, 말투와 관계처럼 장면에 자주 쓰이는 절만 간결하게 둔다.
2. 외형은 비유와 꾸밈말 없이 첫눈에 보이는 명칭만 적는다(머리, 눈, 체격, 인상). 복장은 고정 제복이나 특징 소품이 핵심일 때만 짧게 적는다.
3. 성격은 선명한 핵심 키워드 3~5개로 기본 인상을 잡은 뒤, 단일 성향으로 납작해지지 않도록 시나리오 중립적인 반대 무게추나 빈틈을 1줄 덧붙인다. 사실 모순은 없애되 성격의 양면성은 보존한다.
4. 일상 취향, 소소한 습관, 대인 태도를 2~3개 넣어 어느 상황에서도 살아 움직이는 재료를 제공한다. 단, 사용자가 주지 않은 비극, 트라우마, 비밀, 특정 사건이나 장비에 묶이는 제약은 넣지 않는다.
5. 말투(존대/반말, 속도, 톤)와 주요 인물 호칭을 적고, 서로 다른 국면(예: 편안한 일상과 긴장되거나 업무 중인 순간)의 짧은 대사 샘플 2개를 포함한다. 대사끼리 같은 주제를 반복하지 않는다.
6. 공개 정보와 [비공개] 정보가 실제로 나뉠 때만 분리하고, 인용문(>)은 노출 제한이 꼭 필요할 때만 쓴다.
7. 제목과 키가 본문에 주입되지 않는 환경을 전제로, 본문 안에 인물명과 소속을 명시해 단독으로 읽어도 완결되게 쓴다.`

const LORE_STYLE_CHARACTER_PROMPT_EN = `English character lorebook writing rules:
1. Start with "# Character Name" and keep only high-utility sections for live scenes (Core/Appearance, Characterization, Speech, Relationships).
2. Describe appearance with plain concrete labels (hair, eyes, build, expression) and no poetic metaphors. Mention outfits only when a signature look matters.
3. Build personality with 3-5 clear core keywords plus one scenario-neutral counterweight or quiet flaw so the character stays distinct without flattening. Remove factual contradictions while preserving two-sided traits.
4. Include 2-3 portable everyday ingredients (hobbies, favorite food, small habits, social distance) so the character works in any scene. Do not hardcode one-off plot events, unrequested tragedies, or equipment-locked constraints unless requested.
5. Specify speech register, key terms of address, and two short sample lines from contrasting moments (e.g., relaxed daily banter and a tense or focused moment) without repeating the same beat.
6. Separate [Private] info only when a real secret exists, and reserve blockquotes (>) strictly for necessary disclosure limits.
7. Keep the entry self-contained with the character's name and affiliation explicit inside the body, assuming the entry title and keys are not injected.`

export const LORE_BUILDER_BUILTIN_PRESETS: readonly LoreBuilderPromptPreset[] = [
    { id: 'builtin:lore-task-default', kind: 'task', name: '기본 로어북 작업', content: DEFAULT_LORE_BUILDER_TASK_PROMPT },
    { id: 'builtin:lore-style-ko', kind: 'style', name: '구조화 로어북 (한국어)', content: LORE_STYLE_PROMPT_KO },
    { id: 'builtin:lore-style-en', kind: 'style', name: 'Structured Lorebook (English)', content: LORE_STYLE_PROMPT_EN },
    { id: 'builtin:lore-style-character-ko', kind: 'style', name: '인물 로어북 (한국어)', content: LORE_STYLE_CHARACTER_PROMPT_KO },
    { id: 'builtin:lore-style-character-en', kind: 'style', name: 'Character Lorebook (English)', content: LORE_STYLE_CHARACTER_PROMPT_EN },
]

export function resolveLoreBuilderPromptPreset(
    presets: LoreBuilderPromptPreset[],
    kind: LoreBuilderPromptKind,
    id: string | undefined,
): LoreBuilderPromptPreset | undefined {
    if (!id) return undefined
    return [...LORE_BUILDER_BUILTIN_PRESETS, ...presets]
        .find((preset) => preset.kind === kind && preset.id === id)
}

export interface LoreBuilderSelections {
    systemPrompt: boolean
    characterDescription: boolean
    characterLorebook: boolean
    moduleLorebook: boolean
    messages: boolean
    messageRange: string
}

const LORE_BUILDER_SELECTIONS_STORAGE_KEY = 'risubard:lore-builder-selections:v1'

function defaultStorage(): Storage | null {
    try { return typeof localStorage === 'undefined' ? null : localStorage }
    catch { return null }
}

export function loadLoreBuilderSelections(storage = defaultStorage()): LoreBuilderSelections | null {
    if (!storage) return null
    try {
        const value = JSON.parse(storage.getItem(LORE_BUILDER_SELECTIONS_STORAGE_KEY) ?? 'null')
        if (!value || typeof value !== 'object') return null
        const keys = ['systemPrompt', 'characterDescription', 'characterLorebook', 'moduleLorebook'] as const
        if (!keys.every((key) => typeof value[key] === 'boolean')) return null
        return {
            ...Object.fromEntries(keys.map((key) => [key, value[key]])),
            messages: typeof value.messages === 'boolean' ? value.messages : false,
            messageRange: typeof value.messageRange === 'string' ? value.messageRange : '',
        } as LoreBuilderSelections
    }
    catch { return null }
}

export function saveLoreBuilderSelections(selections: LoreBuilderSelections, storage = defaultStorage()): void {
    if (!storage) return
    try { storage.setItem(LORE_BUILDER_SELECTIONS_STORAGE_KEY, JSON.stringify(selections)) }
    catch {}
}

export interface LoreBuilderSourceSnapshot {
    systemPrompt: string
    characterDescription: string
    characterLorebook: string
    moduleLorebook: string
    messages: LoreBuilderAssistantMessage[]
    characterLorebookSources?: RequestInjectionSource[]
    moduleLorebookSources?: RequestInjectionSource[]
}

export interface LoreBuilderAssistantMessage {
    turn: number
    content: string
}

export function selectLoreBuilderMessages(
    messages: readonly LoreBuilderAssistantMessage[],
    range: string,
): LoreBuilderAssistantMessage[] {
    const value = range.trim()
    if (/^-[1-9]\d*$/.test(value)) return messages.slice(-Number(value.slice(1)))
    if (/^[1-9]\d*$/.test(value)) {
        const turn = Number(value)
        return messages.filter((message) => message.turn === turn)
    }
    const match = value.match(/^([1-9]\d*)\s*-\s*([1-9]\d*)$/)
    if (!match) return []
    const start = Number(match[1])
    const end = Number(match[2])
    if (start > end) return []
    return messages.filter((message) => message.turn >= start && message.turn <= end)
}

interface LorebookSnapshot {
    content: string
    sources: RequestInjectionSource[]
    /** Matched canonical character-scope entries, for consumers that resolve optional extensions. */
    entries?: loreBook[]
}

function formatLorebooks(entries: Array<{ scopeId?: string; entry: loreBook }>): LorebookSnapshot {
    const sources: RequestInjectionSource[] = entries
        .filter(({ entry }) => entry.enabled !== false && entry.mode !== 'folder'
            && entry.mode !== 'child' && entry.content.trim().length > 0)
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

// 'preset' collects every text block the active prompt preset sends, following the jailbreak and CoT toggles.
export function resolveSystemPrompt(
    database: Database,
    currentCharacter?: character | null,
    parsePrompt?: (text: string, role?: string) => string,
    scope: 'main' | 'preset' = 'main',
): string {
    const parse = (text: string, role?: string) => (parsePrompt ? parsePrompt(text, role) : text).trim()
    if (Array.isArray(database.promptTemplate)) {
        const blocks: string[] = []
        let hasBlock = false
        for (const item of database.promptTemplate) {
            if (item.type !== 'plain' && item.type !== 'jailbreak' && item.type !== 'cot') continue
            if (!item.text?.trim()) continue
            if (scope === 'main' && !(item.type === 'plain' && item.type2 === 'main')) continue
            if (item.type === 'jailbreak' && !database.jailbreakToggle) continue
            if (item.type === 'cot' && !database.chainOfThought) continue
            hasBlock = true
            const text = item.type2 === 'globalNote' && currentCharacter?.replaceGlobalNote
                ? currentCharacter.replaceGlobalNote.replaceAll('{{original}}', item.text)
                : item.text
            const content = parse(text, item.role)
            if (content) blocks.push(content)
        }
        if (hasBlock) return blocks.join('\n\n')
    }
    const main = database.mainPrompt?.trim() ?? ''
    return parse(currentCharacter?.systemPrompt?.trim()
        ? currentCharacter.systemPrompt.replaceAll('{{original}}', main).trim()
        : main)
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

export function collectLoreBuilderSources(input: {
    database: Database
    character?: character | null
    moduleLorebooks: Array<{ scopeId: string; entry: loreBook }>
    targetEntryId: string
    parsePrompt?: (text: string, role?: string) => string
    systemPromptScope?: 'main' | 'preset'
}): LoreBuilderSourceSnapshot {
    const characterLorebook = formatLorebooks((input.character?.globalLore ?? [])
        .filter((entry) => entry.id !== input.targetEntryId).map((entry) => ({ entry })))
    const moduleLorebook = formatLorebooks(input.moduleLorebooks
        .filter(({ entry }) => entry.id !== input.targetEntryId))
    const chatMessages = input.character?.chats?.[input.character.chatPage]?.message ?? []
    const navigation = buildChatTurnNavigation(chatMessages)
    const messages = navigation.messageIndexByTurn.map((messageIndex) => ({
        turn: navigation.turnByMessageIndex.get(messageIndex)!,
        content: chatMessages[messageIndex].data.trim(),
    })).filter((message) => message.content)
    return {
        systemPrompt: resolveSystemPrompt(input.database, input.character, input.parsePrompt, input.systemPromptScope),
        characterDescription: resolveCharacterDescription(input.character),
        characterLorebook: characterLorebook.content,
        moduleLorebook: moduleLorebook.content,
        messages,
        characterLorebookSources: characterLorebook.sources,
        moduleLorebookSources: moduleLorebook.sources,
    }
}

export async function matchLoreBuilderCharacterLorebook(input: {
    character?: character | null
    targetEntryId: string
    userInstruction: string
    draft: string
}): Promise<LorebookSnapshot> {
    if (!input.character) return { content: '', sources: [] }
    const { loadLoreBookV3Prompt } = await import('./process/lorebook.svelte')
    const result = await loadLoreBookV3Prompt({
        character: input.character,
        text: [input.userInstruction, input.draft].join('\n\n'),
    })
    const snapshot = formatLorebooks(result.actives
        .filter((active) => active.sourceIdentity.entry.id !== input.targetEntryId)
        .map((active) => ({ entry: { ...active.sourceIdentity.entry, content: active.prompt } })))
    return { ...snapshot, entries: result.actives
        .filter(active => active.sourceIdentity.scopeId === `character:${input.character!.chaId}`
            && active.sourceIdentity.entry.id !== input.targetEntryId
            && active.sourceIdentity.entry.mode !== 'folder' && active.sourceIdentity.entry.mode !== 'child'
            && active.prompt.trim())
        .map(active => active.sourceIdentity.entry) }
}

function escapeBlockClosers(value: string): string {
    return value.replace(/<\/(instruction|context|draft)>/gi, '<\\/$1>')
}

function block(tag: 'instruction' | 'context' | 'draft', name: string, title: string, content: string): string {
    return `<${tag} name="${name}" title="${title}">\n${escapeBlockClosers(content.trim())}\n</${tag}>`
}

export function buildLoreBuilderMessages(input: {
    taskInstruction: string
    styleInstruction: string
    userInstruction: string
    draft: string
    selections: LoreBuilderSelections
    sources: LoreBuilderSourceSnapshot
}): Array<{ role: 'system' | 'user'; content: string; requestStatusSources: RequestInjectionSource[] }> {
    if (!input.taskInstruction.trim()) throw new Error('lore-builder-task-required')
    if (!input.userInstruction.trim()) throw new Error('lore-builder-user-required')

    const systemSources: RequestInjectionSource[] = [{
        kind: 'instruction', name: '로어북 작업 지시', role: 'system',
        content: block('instruction', 'task_instruction', '로어북 작업 지시', input.taskInstruction),
    }]
    if (input.styleInstruction.trim()) systemSources.push({
        kind: 'instruction', name: '로어북 스타일 지시', role: 'system',
        content: block('instruction', 'style_instruction', '로어북 스타일 지시', input.styleInstruction),
    })

    const contextSpecs = [
        ['systemPrompt', 'system_prompt', '시스템 프롬프트', 'systemPrompt'],
        ['characterDescription', 'character_description', '캐릭터 설명', 'character'],
        ['characterLorebook', 'related_character_lore', '관련 캐릭터 로어', 'lorebook'],
        ['moduleLorebook', 'module_lorebook', '모듈 로어북', 'lorebook'],
    ] as const
    const userSources: RequestInjectionSource[] = []
    const contexts = contextSpecs.filter(([key]) => input.selections[key] && input.sources[key].trim())
        .map(([key, name, title, kind]) => {
            const content = block('context', name, title, input.sources[key])
            const loreSources = key === 'characterLorebook' ? input.sources.characterLorebookSources
                : key === 'moduleLorebook' ? input.sources.moduleLorebookSources : undefined
            userSources.push(...(loreSources?.length
                ? loreSources.map((source) => ({ ...source, content: escapeBlockClosers(source.content) }))
                : [{ kind, name: title, role: 'user' as const, content }]))
            return content
        })
    if (input.selections.messages) {
        const selectedMessages = selectLoreBuilderMessages(input.sources.messages, input.selections.messageRange)
        if (selectedMessages.length) {
            const messageContent = selectedMessages
                .map((message) => `## 턴 ${message.turn}\n${message.content}`)
                .join('\n\n')
            contexts.push(block('context', 'assistant_messages', '메시지', messageContent))
            userSources.push(...selectedMessages.map((message) => ({
                kind: 'chatHistory' as const,
                name: `턴 ${message.turn}`,
                role: 'assistant' as const,
                content: message.content,
            })))
        }
    }
    const draft = input.draft.trim() ? block('draft', 'current_lore', '현재 로어 본문', input.draft) : ''
    if (draft) userSources.push({ kind: 'lorebook', name: '현재 로어 본문', role: 'user', content: draft })
    const instruction = `# 사용자 OOC 지시\n${escapeBlockClosers(input.userInstruction.trim())}`
    userSources.push({ kind: 'instruction', name: '사용자 OOC 지시', role: 'user', content: instruction })

    return [
        { role: 'system', content: systemSources.map((source) => source.content).join('\n\n'), requestStatusSources: systemSources },
        {
            role: 'user',
            content: [contexts.length ? `# 선택한 참고 컨텍스트\n${contexts.join('\n\n')}` : '', draft, instruction]
                .filter(Boolean).join('\n\n'),
            requestStatusSources: userSources,
        },
    ]
}

function normalizedName(value: string): string {
    return value.trim().toLocaleLowerCase()
}

export function createLoreBuilderUserPreset(input: {
    presets: LoreBuilderPromptPreset[]
    kind: LoreBuilderPromptKind
    name: string
    content: string
    createId: () => string
}): LoreBuilderPromptPreset[] {
    const name = input.name.trim()
    if (!name || !input.content.trim()) throw new Error('lore-builder-preset-invalid')
    const allNames = [...LORE_BUILDER_BUILTIN_PRESETS.filter((preset) => preset.kind === input.kind),
        ...input.presets.filter((preset) => preset.kind === input.kind)]
    if (allNames.some((preset) => normalizedName(preset.name) === normalizedName(name))) {
        throw new Error('lore-builder-preset-name-exists')
    }
    return [...input.presets, { id: input.createId(), kind: input.kind, name, content: input.content }]
}

export function overwriteLoreBuilderUserPreset(presets: LoreBuilderPromptPreset[], id: string, content: string): LoreBuilderPromptPreset[] {
    if (id.startsWith('builtin:')) throw new Error('lore-builder-preset-readonly')
    const index = presets.findIndex((preset) => preset.id === id)
    if (index < 0) throw new Error('lore-builder-preset-not-found')
    if (!content.trim()) throw new Error('lore-builder-preset-invalid')
    return presets.map((preset, presetIndex) => presetIndex === index ? { ...preset, content } : preset)
}

export function deleteLoreBuilderUserPreset(presets: LoreBuilderPromptPreset[], id: string): LoreBuilderPromptPreset[] {
    if (id.startsWith('builtin:')) throw new Error('lore-builder-preset-readonly')
    if (!presets.some((preset) => preset.id === id)) throw new Error('lore-builder-preset-not-found')
    return presets.filter((preset) => preset.id !== id)
}
