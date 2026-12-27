import type { WikiPromptPlacement } from './narrativeContext'
import type { RequestInjectionKind, RequestInjectionManifest } from '../status/requestStatus'

export interface PromptMessageForCache {
    role: string
    content?: unknown
    requestStatusKind?: RequestInjectionKind
    requestStatusSources?: ReadonlyArray<{ kind?: RequestInjectionKind }>
    cachePoint?: unknown
    cache_control?: unknown
    isCache?: unknown
}

export interface PromptCacheSegmentFingerprint {
    role: string
    label: string
    hash: string
    chars: number
}

export interface PromptCacheSnapshot {
    timestampMs: number
    model: string
    wikiPlacement?: WikiPromptPlacement
    cachePrefixRisk?: boolean
    totalChars: number
    segments: PromptCacheSegmentFingerprint[]
}

export interface PromptCachePrefixDiagnosis {
    status: 'first' | 'preserved' | 'model-changed' | 'ttl-risk' | 'prefix-broken'
    prefixMatchPct?: number
    firstChangedIndex?: number
    firstChangedLabel?: string
    summary: string
}

const CACHE_TTL_EXPIRY_MS = 5 * 60 * 1000
const MAX_TRACKED_CHATS = 32
const lastSnapshotByChat = new Map<string, PromptCacheSnapshot>()

const KIND_LABELS: Partial<Record<RequestInjectionKind, string>> = {
    systemPrompt: '시스템 프롬프트',
    jailbreak: '탈옥 프롬프트',
    globalNote: '전역 메모',
    authorNote: '작가 노트',
    character: '캐릭터 설정',
    persona: '페르소나',
    lorebook: '로어북',
    grimoire: '그리모어',
    grimoireRequired: '필수 그리모어',
    wiki: 'BardWiki',
    memory: '장기 기억',
    exampleDialogue: '예시 대화',
    chatHistory: '대화 기록',
    instruction: '추가 지침',
    tool: '도구',
}

function fastHash(text: string): string {
    let h1 = 0x811c9dc5
    let h2 = 0x9e3779b9
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i)
        h1 ^= code
        h1 = Math.imul(h1, 0x01000193)
        h2 ^= code + i
        h2 = Math.imul(h2, 0x85ebca6b)
    }
    return `${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`
}

function messageText(content: unknown): string {
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
        return content
            .map((part) => (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') ? part.text : '')
            .join('\n')
    }
    return ''
}

function segmentLabel(message: PromptMessageForCache, index: number, total: number): string {
    const kind = message.requestStatusKind ?? message.requestStatusSources?.[0]?.kind
    if (kind && KIND_LABELS[kind]) return KIND_LABELS[kind]!
    if (message.role === 'user' && index >= total - 2) return '최신 사용자 입력'
    if (message.role === 'system') return index === 0 ? '시스템 프롬프트' : '시스템 블록'
    if (message.role === 'assistant') return '대화 기록'
    return '대화 입력'
}

export function fingerprintPromptForCache(input: {
    messages: readonly PromptMessageForCache[]
    model: string
    timestampMs?: number
    wikiPlacement?: WikiPromptPlacement
    cachePrefixRisk?: boolean
}): PromptCacheSnapshot {
    const total = input.messages.length
    let totalChars = 0
    const segments: PromptCacheSegmentFingerprint[] = input.messages.map((message, index) => {
        const text = messageText(message.content)
        totalChars += text.length
        return {
            role: message.role,
            label: segmentLabel(message, index, total),
            hash: fastHash(`${message.role}\u0000${text}`),
            chars: text.length,
        }
    })
    return {
        timestampMs: input.timestampMs ?? Date.now(),
        model: input.model,
        ...(input.wikiPlacement ? { wikiPlacement: input.wikiPlacement } : {}),
        ...(input.cachePrefixRisk !== undefined ? { cachePrefixRisk: input.cachePrefixRisk } : {}),
        totalChars,
        segments,
    }
}

export function diagnosePromptCachePrefix(
    previous: PromptCacheSnapshot | undefined,
    current: PromptCacheSnapshot,
): PromptCachePrefixDiagnosis {
    if (!previous) {
        return {
            status: 'first',
            summary: current.cachePrefixRisk
                ? '첫 요청 (주의: 대화 앞쪽 동적 기억 배치로 시스템 프롬프트 병합 위험)'
                : '첫 요청 (캐시 기준선 생성)',
        }
    }
    if (previous.model !== current.model) {
        return {
            status: 'model-changed',
            prefixMatchPct: 0,
            summary: `모델 변경(${previous.model} -> ${current.model})으로 새 캐시 시작`,
        }
    }
    const elapsedMs = Math.max(0, current.timestampMs - previous.timestampMs)
    const minLen = Math.min(previous.segments.length, current.segments.length)
    let matchedChars = 0
    let firstChangedIndex = minLen
    for (let i = 0; i < minLen; i += 1) {
        if (previous.segments[i].hash !== current.segments[i].hash) {
            firstChangedIndex = i
            break
        }
        matchedChars += current.segments[i].chars
    }
    const denominator = Math.max(1, previous.totalChars)
    const prefixMatchPct = Math.min(100, Math.round((matchedChars / denominator) * 100))
    const changedSeg = current.segments[firstChangedIndex] ?? previous.segments[firstChangedIndex]
    const changedLabel = changedSeg?.label ?? '프롬프트 구간'

    if (elapsedMs > CACHE_TTL_EXPIRY_MS) {
        const minutes = Math.round(elapsedMs / 60_000)
        return {
            status: 'ttl-risk',
            prefixMatchPct,
            firstChangedIndex,
            firstChangedLabel: changedLabel,
            summary: `앞 요청 후 약 ${minutes}분 경과로 자동 캐시 만료 가능 (프리픽스 ${prefixMatchPct}% 일치)`,
        }
    }
    if (current.cachePrefixRisk && current.wikiPlacement === 'static-prefix') {
        return {
            status: 'prefix-broken',
            prefixMatchPct,
            firstChangedIndex,
            firstChangedLabel: changedLabel,
            summary: `앞쪽 정적 구간(${changedLabel})에서 변경 감지 (프리픽스 ${prefixMatchPct}%, 캐시 친화 모드 켜기 권장)`,
        }
    }
    if (prefixMatchPct < 55) {
        if (changedLabel === '대화 기록') {
            return {
                status: 'prefix-broken',
                prefixMatchPct,
                firstChangedIndex,
                firstChangedLabel: changedLabel,
                summary: `오래된 대화 창 갱신으로 새 캐시 구간 시작 (프리픽스 ${prefixMatchPct}%, 몇 턴마다 정상 발생)`,
            }
        }
        return {
            status: 'prefix-broken',
            prefixMatchPct,
            firstChangedIndex,
            firstChangedLabel: changedLabel,
            summary: `${firstChangedIndex + 1}번째 블록(${changedLabel}) 변경으로 앞쪽 캐시 분기 (프리픽스 ${prefixMatchPct}%)`,
        }
    }
    return {
        status: 'preserved',
        prefixMatchPct,
        firstChangedIndex,
        firstChangedLabel: changedLabel,
        summary: `프리픽스 ${prefixMatchPct}% 유지 (${changedLabel} 직전까지 캐시 안정)`,
    }
}

export function observeAndDiagnosePromptCache(
    chatId: string,
    input: Parameters<typeof fingerprintPromptForCache>[0],
): PromptCachePrefixDiagnosis {
    const snapshot = fingerprintPromptForCache(input)
    const previous = lastSnapshotByChat.get(chatId)
    const diagnosis = diagnosePromptCachePrefix(previous, snapshot)
    lastSnapshotByChat.delete(chatId)
    lastSnapshotByChat.set(chatId, snapshot)
    if (lastSnapshotByChat.size > MAX_TRACKED_CHATS) {
        const oldestKey = lastSnapshotByChat.keys().next().value
        if (oldestKey !== undefined) lastSnapshotByChat.delete(oldestKey)
    }
    return diagnosis
}

export function resetPromptCacheSnapshots(): void {
    lastSnapshotByChat.clear()
}

export interface MeasuredCacheEntry {
    timestamp: string
    model?: string
    inputTokens?: number
    cachedTokens?: number
    injectionManifest?: RequestInjectionManifest
    wikiCacheDiagnostic?: string
}

const PREFIX_KINDS: readonly RequestInjectionKind[] = [
    'systemPrompt',
    'character',
    'persona',
    'lorebook',
    'grimoireRequired',
]

function kindTokenSum(manifest: RequestInjectionManifest | undefined, kind: RequestInjectionKind): number {
    if (!manifest) return 0
    return manifest.items
        .filter((item) => item.kind === kind)
        .reduce((sum, item) => sum + item.tokens, 0)
}

/**
 * Explains actual provider-reported cache hit/miss in plain Korean by comparing
 * consecutive main requests' measured usage, elapsed gap, and prefix manifest.
 */
export function diagnoseMeasuredCacheOutcome(
    previous: MeasuredCacheEntry | undefined,
    current: MeasuredCacheEntry,
): string {
    const inputTokens = current.inputTokens ?? 0
    const cachedTokens = current.cachedTokens
    if (cachedTokens === undefined) {
        return current.wikiCacheDiagnostic
            ? `${current.wikiCacheDiagnostic} / 공급자 응답에 캐시 토큰 정보 없음`
            : '공급자 응답에 캐시 토큰 정보 없음 (프록시 또는 미지원 모델)'
    }
    if (inputTokens > 0 && cachedTokens > 0) {
        const pct = Math.min(100, Math.round((cachedTokens / inputTokens) * 100))
        if (pct >= 60) return `캐시 양호 (실측 ${pct}%, ${cachedTokens.toLocaleString()} 토큰 적중)`
        if (current.wikiCacheDiagnostic) {
            return `부분 캐시 적중 (실측 ${pct}%, ${cachedTokens.toLocaleString()} 토큰) / ${current.wikiCacheDiagnostic}`
        }
        return `부분 캐시 적중 (실측 ${pct}%, ${cachedTokens.toLocaleString()} 토큰)`
    }
    if (!previous) {
        return '첫 요청이라 캐시 적중 없음 (다음 턴부터 적용)'
    }
    if (previous.model && current.model && previous.model !== current.model) {
        return `모델 변경(${previous.model} -> ${current.model})으로 캐시 새로 시작`
    }
    const prevMs = Date.parse(previous.timestamp)
    const currMs = Date.parse(current.timestamp)
    if (Number.isFinite(prevMs) && Number.isFinite(currMs) && currMs - prevMs > CACHE_TTL_EXPIRY_MS) {
        const minutes = Math.round((currMs - prevMs) / 60_000)
        return `앞 요청 후 약 ${minutes}분 경과로 자동 캐시 만료 추정`
    }
    if (previous.injectionManifest && current.injectionManifest) {
        const changedPrefix = PREFIX_KINDS.filter((kind) =>
            kindTokenSum(previous.injectionManifest, kind) !== kindTokenSum(current.injectionManifest, kind))
        if (changedPrefix.length > 0) {
            const labels = changedPrefix.map((kind) => KIND_LABELS[kind] ?? kind).join(', ')
            return `앞쪽 구성(${labels}) 변경으로 캐시 재생성`
        }
    }
    if (current.wikiCacheDiagnostic) {
        return `캐시 미적중 / ${current.wikiCacheDiagnostic}`
    }
    return '프롬프트 앞부분은 유지됐으나 공급자 측 캐시 미적용 (최소 토큰 미달, 키 순환 또는 캐시 설정 확인)'
}
