import { SOURCE_RERANK_PICK_LIMIT } from './historicalSourceRerank'
import type { HistoricalSourceMatch } from './historicalSourceRecall'
import { getDefaultServiceAccountTokenCache } from '../preset/adapter/googleServiceAccount/cache'
import { parseServiceAccountJson, type ParsedServiceAccount } from '../preset/adapter/googleServiceAccount/serviceAccount'
import { resolveVertexProject } from '../preset/adapter/vertexEndpoint'

export type RisuBardSourceRerankMethod = 'model' | 'reranker' | 'decisions'
export type RisuBardDecisionsProvider = 'openrouter' | 'google' | 'vertex'
export type RisuBardVertexAuthMode = 'service_account' | 'access_token' | 'api_key'
export type RisuBardSourceRerankPresetBucket = 'reranker' | 'openrouter' | 'google' | 'vertex'

export interface RisuBardDecisionsOpenRouterProfile {
    url: string
    key: string
    model: string
    minScore: number
}

export interface RisuBardDecisionsGoogleProfile {
    url: string
    key: string
    model: string
    minScore: number
}

export interface RisuBardDecisionsVertexProfile {
    authMode: RisuBardVertexAuthMode
    key: string
    serviceAccountJson: string
    projectId: string
    location: string
    model: string
    minScore: number
}

export interface RisuBardDecisionsProfiles {
    openrouter: RisuBardDecisionsOpenRouterProfile
    google: RisuBardDecisionsGoogleProfile
    vertex: RisuBardDecisionsVertexProfile
}

export interface RisuBardRerankerPresetItem {
    id: string
    name: string
    url: string
    key: string
    model: string
    minScore: number
}

export interface RisuBardDecisionsOpenRouterPresetItem extends RisuBardDecisionsOpenRouterProfile {
    id: string
    name: string
}

export interface RisuBardDecisionsGooglePresetItem extends RisuBardDecisionsGoogleProfile {
    id: string
    name: string
}

export interface RisuBardDecisionsVertexPresetItem extends RisuBardDecisionsVertexProfile {
    id: string
    name: string
}

export interface RisuBardSourceRerankerPresetMap {
    reranker: RisuBardRerankerPresetItem[]
    openrouter: RisuBardDecisionsOpenRouterPresetItem[]
    google: RisuBardDecisionsGooglePresetItem[]
    vertex: RisuBardDecisionsVertexPresetItem[]
}

export type RisuBardSourceRerankerPresetItem =
    | RisuBardRerankerPresetItem
    | RisuBardDecisionsOpenRouterPresetItem
    | RisuBardDecisionsGooglePresetItem
    | RisuBardDecisionsVertexPresetItem

export interface RisuBardSourceRerankerSelectedPresets {
    reranker: string
    openrouter: string
    google: string
    vertex: string
}

/** A Cohere-style `/rerank` endpoint or Decisions API connection (OpenRouter, Google AI Studio, Vertex AI). */
export interface RisuBardSourceRerankerSettings {
    method: RisuBardSourceRerankMethod
    /** Reranker API (/rerank) fields; kept separate from Decisions API provider profiles. */
    url: string
    key: string
    model: string
    /** Originals scoring below this are dropped; none left keeps the scored search result. */
    minScore: number
    decisionsProvider: RisuBardDecisionsProvider
    decisionsProfiles: RisuBardDecisionsProfiles
    presets: RisuBardSourceRerankerPresetMap
    selectedPresetIds: RisuBardSourceRerankerSelectedPresets
}

export const RISUBARD_SOURCE_RERANKER_MIN_SCORE_DEFAULT = 0.1
export const RISUBARD_DECISIONS_MIN_SCORE_DEFAULT = 0.3
export const RISUBARD_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'
export const RISUBARD_OPENROUTER_DECISIONS_DEFAULT_MODEL = 'google/gemini-decision-2'
export const RISUBARD_GOOGLE_DECISIONS_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
export const RISUBARD_GOOGLE_DECISIONS_DEFAULT_MODEL = 'gemini-decision-2'
export const RISUBARD_VERTEX_DECISIONS_DEFAULT_LOCATION = 'global'

const VERTEX_SEGMENT_PATTERN = /^[a-z0-9][a-z0-9-]*$/iu

export const defaultRisuBardDecisionsProfiles = (): RisuBardDecisionsProfiles => ({
    openrouter: {
        url: RISUBARD_OPENROUTER_BASE_URL,
        key: '',
        model: RISUBARD_OPENROUTER_DECISIONS_DEFAULT_MODEL,
        minScore: RISUBARD_DECISIONS_MIN_SCORE_DEFAULT,
    },
    google: {
        url: '',
        key: '',
        model: RISUBARD_GOOGLE_DECISIONS_DEFAULT_MODEL,
        minScore: RISUBARD_DECISIONS_MIN_SCORE_DEFAULT,
    },
    vertex: {
        authMode: 'service_account',
        key: '',
        serviceAccountJson: '',
        projectId: '',
        location: RISUBARD_VERTEX_DECISIONS_DEFAULT_LOCATION,
        model: RISUBARD_GOOGLE_DECISIONS_DEFAULT_MODEL,
        minScore: RISUBARD_DECISIONS_MIN_SCORE_DEFAULT,
    },
})

export const defaultRisuBardSourceRerankerPresets = (): RisuBardSourceRerankerPresetMap => ({
    reranker: [],
    openrouter: [],
    google: [],
    vertex: [],
})

export const defaultRisuBardSourceRerankerSelectedPresets = (): RisuBardSourceRerankerSelectedPresets => ({
    reranker: '',
    openrouter: '',
    google: '',
    vertex: '',
})

export const defaultRisuBardSourceRerankerSettings = (): RisuBardSourceRerankerSettings => ({
    method: 'model',
    url: '',
    key: '',
    model: '',
    minScore: RISUBARD_SOURCE_RERANKER_MIN_SCORE_DEFAULT,
    decisionsProvider: 'vertex',
    decisionsProfiles: defaultRisuBardDecisionsProfiles(),
    presets: defaultRisuBardSourceRerankerPresets(),
    selectedPresetIds: defaultRisuBardSourceRerankerSelectedPresets(),
})

type LegacyRerankerSettings = Partial<RisuBardSourceRerankerSettings> & {
    vertexAuthMode?: unknown
    vertexServiceAccountJson?: unknown
    vertexProjectId?: unknown
    vertexLocation?: unknown
    decisionsProfiles?: Partial<{
        openrouter: Partial<RisuBardDecisionsOpenRouterProfile>
        google: Partial<RisuBardDecisionsGoogleProfile>
        vertex: Partial<RisuBardDecisionsVertexProfile>
    }>
    presets?: Partial<Record<RisuBardSourceRerankPresetBucket, unknown>>
    selectedPresetIds?: Partial<Record<RisuBardSourceRerankPresetBucket, unknown>>
}

function normalizePresetList<T extends { id: string; name: string }>(
    rawList: unknown,
    parseItem: (item: Record<string, unknown>, id: string, name: string) => T,
): T[] {
    if (!Array.isArray(rawList)) return []
    const seen = new Set<string>()
    const result: T[] = []
    for (const entry of rawList) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
        const record = entry as Record<string, unknown>
        const id = typeof record.id === 'string' ? record.id.trim() : ''
        const name = typeof record.name === 'string' ? record.name.trim() : ''
        if (!id || !name || seen.has(id)) continue
        seen.add(id)
        result.push(parseItem(record, id, name))
    }
    return result
}

export function normalizeRisuBardSourceRerankerSettings(value: unknown): RisuBardSourceRerankerSettings {
    const fallback = defaultRisuBardSourceRerankerSettings()
    if (!value || typeof value !== 'object') return fallback
    const candidate = value as LegacyRerankerSettings
    const text = (field: unknown, defaultValue = '') => typeof field === 'string' ? field : defaultValue
    const score = (field: unknown, defaultValue: number) =>
        typeof field === 'number' && Number.isFinite(field) ? field : defaultValue
    const authMode = (field: unknown): RisuBardVertexAuthMode =>
        field === 'access_token' || field === 'api_key' ? field : 'service_account'

    const method: RisuBardSourceRerankMethod = candidate.method === 'reranker' || candidate.method === 'decisions'
        ? candidate.method
        : 'model'
    const decisionsProvider: RisuBardDecisionsProvider =
        candidate.decisionsProvider === 'openrouter'
            || candidate.decisionsProvider === 'google'
            || candidate.decisionsProvider === 'vertex'
            ? candidate.decisionsProvider
            : fallback.decisionsProvider

    const rawProfiles = candidate.decisionsProfiles && typeof candidate.decisionsProfiles === 'object'
        ? candidate.decisionsProfiles
        : undefined
    const hasProfiles = rawProfiles !== undefined

    const baseProfiles = defaultRisuBardDecisionsProfiles()
    const rawOr = rawProfiles?.openrouter
    const rawGoogle = rawProfiles?.google
    const rawVertex = rawProfiles?.vertex

    const legacyDecisions = !hasProfiles && method === 'decisions'

    const openrouter: RisuBardDecisionsOpenRouterProfile = {
        url: text(rawOr?.url, legacyDecisions && decisionsProvider === 'openrouter' && typeof candidate.url === 'string' && candidate.url
            ? candidate.url
            : baseProfiles.openrouter.url),
        key: text(rawOr?.key, legacyDecisions && decisionsProvider === 'openrouter' ? text(candidate.key) : ''),
        model: text(rawOr?.model, legacyDecisions && decisionsProvider === 'openrouter' && typeof candidate.model === 'string' && candidate.model
            ? candidate.model
            : baseProfiles.openrouter.model),
        minScore: score(rawOr?.minScore, legacyDecisions && decisionsProvider === 'openrouter'
            ? score(candidate.minScore, baseProfiles.openrouter.minScore)
            : baseProfiles.openrouter.minScore),
    }

    const google: RisuBardDecisionsGoogleProfile = {
        url: text(rawGoogle?.url, legacyDecisions && decisionsProvider === 'google' ? text(candidate.url) : baseProfiles.google.url),
        key: text(rawGoogle?.key, legacyDecisions && decisionsProvider === 'google' ? text(candidate.key) : ''),
        model: text(rawGoogle?.model, legacyDecisions && decisionsProvider === 'google' && typeof candidate.model === 'string' && candidate.model
            ? candidate.model
            : baseProfiles.google.model),
        minScore: score(rawGoogle?.minScore, legacyDecisions && decisionsProvider === 'google'
            ? score(candidate.minScore, baseProfiles.google.minScore)
            : baseProfiles.google.minScore),
    }

    const vertexLocationRaw = text(rawVertex?.location, text(candidate.vertexLocation, baseProfiles.vertex.location))
    const vertex: RisuBardDecisionsVertexProfile = {
        authMode: authMode(rawVertex?.authMode ?? candidate.vertexAuthMode),
        key: text(rawVertex?.key, legacyDecisions && decisionsProvider === 'vertex' ? text(candidate.key) : ''),
        serviceAccountJson: text(rawVertex?.serviceAccountJson, text(candidate.vertexServiceAccountJson)),
        projectId: text(rawVertex?.projectId, text(candidate.vertexProjectId)),
        location: vertexLocationRaw || baseProfiles.vertex.location,
        model: text(rawVertex?.model, legacyDecisions && decisionsProvider === 'vertex' && typeof candidate.model === 'string' && candidate.model
            ? candidate.model
            : baseProfiles.vertex.model),
        minScore: score(rawVertex?.minScore, legacyDecisions && decisionsProvider === 'vertex'
            ? score(candidate.minScore, baseProfiles.vertex.minScore)
            : baseProfiles.vertex.minScore),
    }

    const rawPresets = candidate.presets && typeof candidate.presets === 'object' ? candidate.presets : undefined
    const presets: RisuBardSourceRerankerPresetMap = {
        reranker: normalizePresetList(rawPresets?.reranker, (item, id, name) => ({
            id,
            name,
            url: text(item.url),
            key: text(item.key),
            model: text(item.model),
            minScore: score(item.minScore, RISUBARD_SOURCE_RERANKER_MIN_SCORE_DEFAULT),
        })),
        openrouter: normalizePresetList(rawPresets?.openrouter, (item, id, name) => ({
            id,
            name,
            url: text(item.url, baseProfiles.openrouter.url),
            key: text(item.key),
            model: text(item.model, baseProfiles.openrouter.model),
            minScore: score(item.minScore, RISUBARD_DECISIONS_MIN_SCORE_DEFAULT),
        })),
        google: normalizePresetList(rawPresets?.google, (item, id, name) => ({
            id,
            name,
            url: text(item.url),
            key: text(item.key),
            model: text(item.model, baseProfiles.google.model),
            minScore: score(item.minScore, RISUBARD_DECISIONS_MIN_SCORE_DEFAULT),
        })),
        vertex: normalizePresetList(rawPresets?.vertex, (item, id, name) => ({
            id,
            name,
            authMode: authMode(item.authMode),
            key: text(item.key),
            serviceAccountJson: text(item.serviceAccountJson),
            projectId: text(item.projectId),
            location: text(item.location) || baseProfiles.vertex.location,
            model: text(item.model, baseProfiles.vertex.model),
            minScore: score(item.minScore, RISUBARD_DECISIONS_MIN_SCORE_DEFAULT),
        })),
    }

    const rawSelected = candidate.selectedPresetIds && typeof candidate.selectedPresetIds === 'object'
        ? candidate.selectedPresetIds
        : undefined
    const validSelected = (bucket: RisuBardSourceRerankPresetBucket): string => {
        const selectedId = text(rawSelected?.[bucket]).trim()
        return selectedId && presets[bucket].some(item => item.id === selectedId) ? selectedId : ''
    }

    return {
        method,
        url: text(candidate.url),
        key: text(candidate.key),
        model: text(candidate.model),
        minScore: score(candidate.minScore, fallback.minScore),
        decisionsProvider,
        decisionsProfiles: { openrouter, google, vertex },
        presets,
        selectedPresetIds: {
            reranker: validSelected('reranker'),
            openrouter: validSelected('openrouter'),
            google: validSelected('google'),
            vertex: validSelected('vertex'),
        },
    }
}

let presetIdCounter = 0

function createPresetId(bucket: RisuBardSourceRerankPresetBucket): string {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
        return `${bucket}-${globalThis.crypto.randomUUID()}`
    }
    presetIdCounter += 1
    return `${bucket}-${Date.now()}-${presetIdCounter}`
}

export function getSourceRerankPresetBucket(
    settings: Pick<RisuBardSourceRerankerSettings, 'method' | 'decisionsProvider'>,
): RisuBardSourceRerankPresetBucket | null {
    if (settings.method === 'reranker') return 'reranker'
    if (settings.method === 'decisions') return settings.decisionsProvider
    return null
}

function snapshotBucket(
    settings: RisuBardSourceRerankerSettings,
    bucket: RisuBardSourceRerankPresetBucket,
    id: string,
    name: string,
): RisuBardSourceRerankerPresetItem {
    if (bucket === 'reranker') {
        return { id, name, url: settings.url, key: settings.key, model: settings.model, minScore: settings.minScore }
    }
    if (bucket === 'openrouter') {
        const p = settings.decisionsProfiles.openrouter
        return { id, name, url: p.url, key: p.key, model: p.model, minScore: p.minScore }
    }
    if (bucket === 'google') {
        const p = settings.decisionsProfiles.google
        return { id, name, url: p.url, key: p.key, model: p.model, minScore: p.minScore }
    }
    const p = settings.decisionsProfiles.vertex
    return {
        id,
        name,
        authMode: p.authMode,
        key: p.key,
        serviceAccountJson: p.serviceAccountJson,
        projectId: p.projectId,
        location: p.location,
        model: p.model,
        minScore: p.minScore,
    }
}

export function saveSourceRerankerPreset(
    settings: RisuBardSourceRerankerSettings,
    bucket: RisuBardSourceRerankPresetBucket,
    rawName: string,
): RisuBardSourceRerankerPresetItem {
    const name = rawName.trim()
    if (!name) throw new Error('프리셋 이름을 입력해 주세요.')
    const id = createPresetId(bucket)
    const item = snapshotBucket(settings, bucket, id, name)
    settings.presets[bucket] = [...settings.presets[bucket], item] as never
    settings.selectedPresetIds[bucket] = id
    return item
}

export function loadSourceRerankerPreset(
    settings: RisuBardSourceRerankerSettings,
    bucket: RisuBardSourceRerankPresetBucket,
    presetId: string,
): RisuBardSourceRerankerPresetItem | null {
    const found = settings.presets[bucket].find(item => item.id === presetId)
    if (!found) return null
    if (bucket === 'reranker') {
        const item = found as RisuBardRerankerPresetItem
        settings.url = item.url
        settings.key = item.key
        settings.model = item.model
        settings.minScore = item.minScore
    }
    else if (bucket === 'openrouter') {
        const item = found as RisuBardDecisionsOpenRouterPresetItem
        const target = settings.decisionsProfiles.openrouter
        target.url = item.url
        target.key = item.key
        target.model = item.model
        target.minScore = item.minScore
    }
    else if (bucket === 'google') {
        const item = found as RisuBardDecisionsGooglePresetItem
        const target = settings.decisionsProfiles.google
        target.url = item.url
        target.key = item.key
        target.model = item.model
        target.minScore = item.minScore
    }
    else {
        const item = found as RisuBardDecisionsVertexPresetItem
        const target = settings.decisionsProfiles.vertex
        target.authMode = item.authMode
        target.key = item.key
        target.serviceAccountJson = item.serviceAccountJson
        target.projectId = item.projectId
        target.location = item.location
        target.model = item.model
        target.minScore = item.minScore
    }
    settings.selectedPresetIds[bucket] = found.id
    return found
}

export function overwriteSourceRerankerPreset(
    settings: RisuBardSourceRerankerSettings,
    bucket: RisuBardSourceRerankPresetBucket,
    presetId: string,
    nextName?: string,
): RisuBardSourceRerankerPresetItem | null {
    const list = settings.presets[bucket]
    const index = list.findIndex(item => item.id === presetId)
    if (index < 0) return null
    const existing = list[index]
    const resolvedName = nextName !== undefined && nextName.trim() ? nextName.trim() : existing.name
    const updated = snapshotBucket(settings, bucket, existing.id, resolvedName)
    settings.presets[bucket] = list.map((item, idx) => idx === index ? updated : item) as never
    settings.selectedPresetIds[bucket] = existing.id
    return updated
}

export function deleteSourceRerankerPreset(
    settings: RisuBardSourceRerankerSettings,
    bucket: RisuBardSourceRerankPresetBucket,
    presetId: string,
): RisuBardSourceRerankerPresetItem | null {
    const list = settings.presets[bucket]
    const found = list.find(item => item.id === presetId)
    if (!found) return null
    settings.presets[bucket] = list.filter(item => item.id !== presetId) as never
    if (settings.selectedPresetIds[bucket] === presetId) {
        settings.selectedPresetIds[bucket] = ''
    }
    return found
}

export function sourceRerankerEndpoint(url: string): string {
    const trimmed = url.trim().replace(/\/+$/u, '')
    return trimmed.endsWith('/rerank') ? trimmed : `${trimmed}/rerank`
}

export function sourceDecisionsEndpoint(url: string): string {
    const trimmed = url.trim().replace(/\/+$/u, '')
    if (trimmed.endsWith('/decisions')) return trimmed
    try {
        const parsed = new URL(trimmed)
        if (parsed.hostname === 'generativelanguage.googleapis.com' && (parsed.pathname === '' || parsed.pathname === '/')) {
            return `${trimmed}/v1beta/decisions`
        }
    }
    catch {
        // Fall through to standard suffixing for non-URL or relative inputs.
    }
    return `${trimmed}/decisions`
}

function sanitizeVertexSegment(value: string, label: string): string {
    const trimmed = value.trim()
    if (!trimmed) throw new Error(`Vertex ${label} is required`)
    if (!VERTEX_SEGMENT_PATTERN.test(trimmed)) {
        throw new Error(`Vertex ${label} '${trimmed}' contains invalid characters`)
    }
    return trimmed
}

export function vertexDecisionsEndpoint(input: { projectId?: string; location?: string }): string {
    const location = sanitizeVertexSegment(input.location?.trim() || RISUBARD_VERTEX_DECISIONS_DEFAULT_LOCATION, 'location')
    const rawProject = input.projectId?.trim() ?? ''
    if (!rawProject) {
        return 'https://aiplatform.googleapis.com/v1beta1/decisions'
    }
    const project = sanitizeVertexSegment(rawProject, 'project')
    const host = location === 'global'
        ? 'aiplatform.googleapis.com'
        : `${location}-aiplatform.googleapis.com`
    return `https://${host}/v1beta1/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(location)}/decisions`
}

export function normalizeGoogleDecisionModel(model: string): string {
    const trimmed = model.trim()
    if (!trimmed) return RISUBARD_GOOGLE_DECISIONS_DEFAULT_MODEL
    const stripped = trimmed.replace(/^google\//iu, '')
    return stripped || RISUBARD_GOOGLE_DECISIONS_DEFAULT_MODEL
}

export function buildSourceDecisionsContext(question: string, pool: readonly HistoricalSourceMatch[]): string {
    const listing = pool.map((match, index) =>
        `[${index}] (order ${match.occurredAt}, ${match.role})\n${match.content}`).join('\n\n')
    return `Current input / question about a roleplay's past:\n${question}\n\nPast chat excerpts:\n\n${listing}`
}

export function buildSourceDecisionsQuestions(pool: readonly HistoricalSourceMatch[]): Record<string, { type: 'noul'; instructions: string }> {
    const questions: Record<string, { type: 'noul'; instructions: string }> = {}
    for (let index = 0; index < pool.length; index++) {
        questions[`s${index}`] = {
            type: 'noul',
            instructions: `Does excerpt [${index}] explicitly state a concrete fact (such as a number, name, object, quote, reason, or event order) needed to answer or stay consistent with the current input? Answer false if it is only on a similar topic without stating a needed fact.`,
        }
    }
    return questions
}

export interface SourceRerankerFetchResult { ok: boolean; status: number; data: unknown }
export type SourceRerankerFetch = (url: string, init: {
    headers: Record<string, string>
    body: Record<string, unknown>
    abortSignal?: AbortSignal
}) => Promise<SourceRerankerFetchResult>

export interface SourceDecisionsOptions {
    getVertexAccessToken?: (serviceAccount: ParsedServiceAccount, abortSignal?: AbortSignal) => Promise<string>
}

export interface SourceRerankerConnectionTestResult {
    ok: boolean
    endpoint?: string
    model?: string
    latencyMs: number
    score?: number
    message: string
}

/** Message ids the reranker scored at or above the threshold, best first. */
export function parseSourceRerankerResponse(
    data: unknown,
    pool: readonly HistoricalSourceMatch[],
    minScore: number,
): string[] {
    const results = Array.isArray(data) ? data : (data as { results?: unknown } | null)?.results
    if (!Array.isArray(results)) throw new Error('Reranker response has no results')
    const scored: { messageId: string; score: number }[] = []
    for (const result of results) {
        const { index, relevance_score: relevance, score } = (result ?? {}) as Record<string, unknown>
        const value = typeof relevance === 'number' ? relevance : score
        const match = typeof index === 'number' && Number.isSafeInteger(index) ? pool[index] : undefined
        if (!match || typeof value !== 'number' || !Number.isFinite(value) || value < minScore) continue
        if (!scored.some(entry => entry.messageId === match.messageId)) scored.push({ messageId: match.messageId, score: value })
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, SOURCE_RERANK_PICK_LIMIT).map(entry => entry.messageId)
}

function readDecisionScore(entry: unknown): number | undefined {
    if (typeof entry === 'number') return entry
    if (!entry || typeof entry !== 'object') return undefined
    const record = entry as Record<string, unknown>
    if (typeof record.noul === 'number') return record.noul
    if (typeof record.probability === 'number') return record.probability
    if (record.probabilities && typeof record.probabilities === 'object') {
        const trueProb = (record.probabilities as Record<string, unknown>).true
        if (typeof trueProb === 'number') return trueProb
    }
    if (typeof record.score === 'number') return record.score
    return undefined
}

/** Message ids the Decisions API scored at or above the threshold, best first. */
export function parseSourceDecisionsResponse(
    data: unknown,
    pool: readonly HistoricalSourceMatch[],
    minScore: number,
): string[] {
    const root = data && typeof data === 'object' && !Array.isArray(data)
        ? data as Record<string, unknown>
        : null
    const answers = root?.answers && typeof root.answers === 'object' && !Array.isArray(root.answers)
        ? root.answers as Record<string, unknown>
        : null
    if (!answers) throw new Error('Decisions API response has no answers')
    const scored: { messageId: string; score: number }[] = []
    for (let index = 0; index < pool.length; index++) {
        const match = pool[index]
        const value = readDecisionScore(answers[`s${index}`])
        if (typeof value !== 'number' || !Number.isFinite(value) || value < minScore) continue
        if (!scored.some(entry => entry.messageId === match.messageId)) {
            scored.push({ messageId: match.messageId, score: value })
        }
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, SOURCE_RERANK_PICK_LIMIT).map(entry => entry.messageId)
}

export async function rerankSourcesWithApi(
    question: string,
    pool: readonly HistoricalSourceMatch[],
    settings: RisuBardSourceRerankerSettings,
    fetcher: SourceRerankerFetch,
    abortSignal?: AbortSignal,
): Promise<string[]> {
    if (pool.length === 0) return []
    if (!settings.url.trim()) throw new Error('Reranker URL is empty')
    const key = settings.key.trim()
    const model = settings.model.trim()
    const response = await fetcher(sourceRerankerEndpoint(settings.url), {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        body: {
            ...(model ? { model } : {}),
            query: question,
            documents: pool.map(match => match.content),
            top_n: Math.min(pool.length, SOURCE_RERANK_PICK_LIMIT),
        },
        abortSignal,
    })
    if (!response.ok) {
        const detail = typeof response.data === 'string' ? response.data : JSON.stringify(response.data)
        throw new Error(`Reranker request failed (${response.status}): ${String(detail).slice(0, 300)}`)
    }
    return parseSourceRerankerResponse(response.data, pool, settings.minScore)
}

async function defaultGetVertexAccessToken(
    serviceAccount: ParsedServiceAccount,
    abortSignal?: AbortSignal,
): Promise<string> {
    const resolved = await getDefaultServiceAccountTokenCache().getAccessToken({
        serviceAccount,
        abortSignal,
    })
    return resolved.accessToken
}

interface ResolvedDecisionsRequest {
    endpoint: string
    model: string
    minScore: number
    headers: Record<string, string>
    body: Record<string, unknown>
}

async function resolveDecisionsRequest(
    context: string,
    questions: Record<string, { type: 'noul'; instructions: string }>,
    rawSettings: RisuBardSourceRerankerSettings,
    abortSignal?: AbortSignal,
    options: SourceDecisionsOptions = {},
): Promise<ResolvedDecisionsRequest> {
    const settings = normalizeRisuBardSourceRerankerSettings(rawSettings)
    const provider = settings.decisionsProvider

    if (provider === 'vertex') {
        const profile = settings.decisionsProfiles.vertex
        const model = normalizeGoogleDecisionModel(profile.model)
        const location = profile.location.trim() || RISUBARD_VERTEX_DECISIONS_DEFAULT_LOCATION
        if (profile.authMode === 'service_account') {
            const serviceAccount = parseServiceAccountJson(profile.serviceAccountJson)
            const projectId = resolveVertexProject(profile.projectId, profile.serviceAccountJson)
            const getToken = options.getVertexAccessToken ?? defaultGetVertexAccessToken
            const accessToken = await getToken(serviceAccount, abortSignal)
            return {
                endpoint: vertexDecisionsEndpoint({ projectId, location }),
                model,
                minScore: profile.minScore,
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'X-Goog-User-Project': projectId,
                },
                body: { model, input: context, questions },
            }
        }
        if (profile.authMode === 'access_token') {
            const token = profile.key.trim()
            const projectId = profile.projectId.trim()
            if (!token) throw new Error('Vertex AI access token is empty')
            if (!projectId) throw new Error('Vertex AI Project ID is empty')
            return {
                endpoint: vertexDecisionsEndpoint({ projectId, location }),
                model,
                minScore: profile.minScore,
                headers: {
                    Authorization: `Bearer ${token}`,
                    'X-Goog-User-Project': projectId,
                },
                body: { model, input: context, questions },
            }
        }
        const apiKey = profile.key.trim()
        if (!apiKey) throw new Error('Vertex AI API key is empty')
        return {
            endpoint: vertexDecisionsEndpoint({ projectId: profile.projectId.trim() || undefined, location }),
            model,
            minScore: profile.minScore,
            headers: { 'x-goog-api-key': apiKey },
            body: { model, input: context, questions },
        }
    }

    if (provider === 'google') {
        const profile = settings.decisionsProfiles.google
        const baseUrl = profile.url.trim() || RISUBARD_GOOGLE_DECISIONS_BASE_URL
        const key = profile.key.trim()
        if (!key) throw new Error('Google AI Studio API key is empty')
        const model = normalizeGoogleDecisionModel(profile.model)
        return {
            endpoint: sourceDecisionsEndpoint(baseUrl),
            model,
            minScore: profile.minScore,
            headers: { 'x-goog-api-key': key },
            body: { model, input: context, questions },
        }
    }

    const profile = settings.decisionsProfiles.openrouter
    if (!profile.url.trim()) throw new Error('Decisions API URL is empty')
    const key = profile.key.trim()
    const model = profile.model.trim()
    return {
        endpoint: sourceDecisionsEndpoint(profile.url),
        model,
        minScore: profile.minScore,
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        body: {
            ...(model ? { model } : {}),
            state: context,
            questions,
        },
    }
}

export async function rerankSourcesWithDecisionsApi(
    question: string,
    pool: readonly HistoricalSourceMatch[],
    settings: RisuBardSourceRerankerSettings,
    fetcher: SourceRerankerFetch,
    abortSignal?: AbortSignal,
    options: SourceDecisionsOptions = {},
): Promise<string[]> {
    if (pool.length === 0) return []
    const context = buildSourceDecisionsContext(question, pool)
    const questions = buildSourceDecisionsQuestions(pool)
    const resolved = await resolveDecisionsRequest(context, questions, settings, abortSignal, options)
    const response = await fetcher(resolved.endpoint, {
        headers: resolved.headers,
        body: resolved.body,
        abortSignal,
    })
    if (!response.ok) {
        const detail = typeof response.data === 'string' ? response.data : JSON.stringify(response.data)
        throw new Error(`Decisions API request failed (${response.status}): ${String(detail).slice(0, 300)}`)
    }
    return parseSourceDecisionsResponse(response.data, pool, resolved.minScore)
}

/** Sends a minimal-token ping request to verify endpoint, credentials, model, and response schema. */
export async function testSourceRerankerConnection(
    rawSettings: RisuBardSourceRerankerSettings,
    fetcher: SourceRerankerFetch,
    abortSignal?: AbortSignal,
    options: SourceDecisionsOptions = {},
): Promise<SourceRerankerConnectionTestResult> {
    const settings = normalizeRisuBardSourceRerankerSettings(rawSettings)
    const startedAt = Date.now()
    let endpoint: string | undefined
    let model: string | undefined

    try {
        if (settings.method === 'reranker') {
            if (!settings.url.trim()) throw new Error('Reranker URL is empty')
            endpoint = sourceRerankerEndpoint(settings.url)
            model = settings.model.trim() || undefined
            const key = settings.key.trim()
            const response = await fetcher(endpoint, {
                headers: key ? { Authorization: `Bearer ${key}` } : {},
                body: {
                    ...(model ? { model } : {}),
                    query: 'ping',
                    documents: ['ping'],
                    top_n: 1,
                },
                abortSignal,
            })
            if (!response.ok) {
                const detail = typeof response.data === 'string' ? response.data : JSON.stringify(response.data)
                throw new Error(`Reranker request failed (${response.status}): ${String(detail).slice(0, 300)}`)
            }
            const results = Array.isArray(response.data)
                ? response.data
                : (response.data as { results?: unknown } | null)?.results
            if (!Array.isArray(results)) throw new Error('Reranker response has no results')
            const first = (results[0] ?? {}) as Record<string, unknown>
            const score = typeof first.relevance_score === 'number'
                ? first.relevance_score
                : (typeof first.score === 'number' ? first.score : undefined)
            const latencyMs = Math.max(0, Date.now() - startedAt)
            return {
                ok: true,
                endpoint,
                model,
                latencyMs,
                score,
                message: score !== undefined
                    ? `응답 점수 ${score.toFixed(3)}`
                    : '응답 형식 확인 완료',
            }
        }

        if (settings.method === 'decisions') {
            const resolved = await resolveDecisionsRequest(
                'ping',
                { ping: { type: 'noul', instructions: 'Is the input "ping"?' } },
                settings,
                abortSignal,
                options,
            )
            endpoint = resolved.endpoint
            model = resolved.model || undefined
            const response = await fetcher(resolved.endpoint, {
                headers: resolved.headers,
                body: resolved.body,
                abortSignal,
            })
            if (!response.ok) {
                const detail = typeof response.data === 'string' ? response.data : JSON.stringify(response.data)
                throw new Error(`Decisions API request failed (${response.status}): ${String(detail).slice(0, 300)}`)
            }
            const root = response.data && typeof response.data === 'object' && !Array.isArray(response.data)
                ? response.data as Record<string, unknown>
                : null
            const answers = root?.answers && typeof root.answers === 'object' && !Array.isArray(root.answers)
                ? root.answers as Record<string, unknown>
                : null
            if (!answers) throw new Error('Decisions API response has no answers')
            const score = readDecisionScore(answers.ping)
            if (typeof score !== 'number' || !Number.isFinite(score)) {
                throw new Error('Decisions API response is missing the ping probability')
            }
            const latencyMs = Math.max(0, Date.now() - startedAt)
            return {
                ok: true,
                endpoint,
                model,
                latencyMs,
                score,
                message: `응답 확률 ${score.toFixed(3)}`,
            }
        }

        throw new Error('리랭커 API 또는 Decisions API를 선택한 뒤 테스트할 수 있습니다.')
    }
    catch (error) {
        const latencyMs = Math.max(0, Date.now() - startedAt)
        return {
            ok: false,
            endpoint,
            model,
            latencyMs,
            message: error instanceof Error ? error.message : String(error),
        }
    }
}
