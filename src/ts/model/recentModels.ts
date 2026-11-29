export type RecentModelSlot = 'main' | 'sub'

export const RECENT_MODELS_STORAGE_KEY = 'risubard.recentModels.v1'
export const DEFAULT_MAX_RECENT_MODELS = 5
export const MIN_RECENT_MODELS = 1
export const MAX_RECENT_MODELS = 20

interface RecentModelsState {
    main: string[]
    sub: string[]
}

function emptyState(): RecentModelsState {
    return { main: [], sub: [] }
}

export function normalizeRecentModelLimit(value: unknown): number {
    const parsed = typeof value === 'number' ? value : Number(value)
    if (!Number.isFinite(parsed)) return DEFAULT_MAX_RECENT_MODELS
    return Math.min(MAX_RECENT_MODELS, Math.max(MIN_RECENT_MODELS, Math.trunc(parsed)))
}

function normalizeList(value: unknown, limit: number): string[] {
    if (!Array.isArray(value)) return []
    const seen = new Set<string>()
    const result: string[] = []
    for (const item of value) {
        if (typeof item !== 'string') continue
        const trimmed = item.trim()
        if (!trimmed || seen.has(trimmed)) continue
        seen.add(trimmed)
        result.push(trimmed)
        if (result.length >= limit) break
    }
    return result
}

function readState(limit: number): RecentModelsState {
    try {
        const raw = localStorage.getItem(RECENT_MODELS_STORAGE_KEY)
        if (!raw) return emptyState()
        const parsed = JSON.parse(raw) as Partial<RecentModelsState> | null
        if (!parsed || typeof parsed !== 'object') return emptyState()
        return {
            main: normalizeList(parsed.main, limit),
            sub: normalizeList(parsed.sub, limit),
        }
    } catch {
        return emptyState()
    }
}

function writeState(state: RecentModelsState): void {
    try {
        localStorage.setItem(RECENT_MODELS_STORAGE_KEY, JSON.stringify(state))
    } catch {
        // Ignore storage quota / private mode failures.
    }
}

export function readRecentModels(
    slot: RecentModelSlot,
    limit: number = DEFAULT_MAX_RECENT_MODELS,
): string[] {
    return readState(MAX_RECENT_MODELS)[slot].slice(0, normalizeRecentModelLimit(limit))
}

export function recordRecentModel(
    slot: RecentModelSlot,
    modelId: string,
    limit: number = DEFAULT_MAX_RECENT_MODELS,
): string[] {
    const safeLimit = normalizeRecentModelLimit(limit)
    const trimmed = modelId.trim()
    const state = readState(MAX_RECENT_MODELS)
    if (!trimmed) return state[slot].slice(0, safeLimit)
    const current = state[slot]
    if (current[0] === trimmed && current.length <= MAX_RECENT_MODELS) {
        return current.slice(0, safeLimit)
    }
    const next = [trimmed, ...current.filter((id) => id !== trimmed)].slice(0, MAX_RECENT_MODELS)
    state[slot] = next
    writeState(state)
    return next.slice(0, safeLimit)
}
