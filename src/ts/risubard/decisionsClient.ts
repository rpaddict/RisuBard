import { isLocalNetworkUrl } from '../network/localNetwork'
import type { RequestLogSource } from '../requestLog'
import type { RequestPurpose } from '../requestPurpose'
import {
    callDecisionsApiOnce,
    normalizeGoogleDecisionModel,
    normalizeRisuBardSourceRerankerSettings,
    readChoiceProbabilities,
    readDecisionScore,
    type SourceDecisionQuestion,
    type SourceDecisionsOptions,
    type SourceRerankerFetch,
} from './sourceRerankerApi'

export {
    readChoiceProbabilities,
    readDecisionScore,
    type SourceDecisionQuestion,
    type SourceDecisionsOptions,
    type SourceRerankerFetch,
}

/**
 * Checks whether the active Decisions provider profile has enough credentials/URL
 * to accept requests, independent of whether `risuBardSourceRerank` is enabled.
 */
export function isDecisionsApiConfigured(rawSettings: unknown): boolean {
    const settings = normalizeRisuBardSourceRerankerSettings(rawSettings)
    const provider = settings.decisionsProvider
    if (provider === 'vertex') {
        const profile = settings.decisionsProfiles.vertex
        if (profile.authMode === 'service_account') {
            return profile.serviceAccountJson.trim().length > 0
        }
        if (profile.authMode === 'access_token') {
            return profile.key.trim().length > 0 && profile.projectId.trim().length > 0
        }
        return profile.key.trim().length > 0
    }
    if (provider === 'google') {
        return settings.decisionsProfiles.google.key.trim().length > 0
    }
    const profile = settings.decisionsProfiles.openrouter
    return profile.url.trim().length > 0 && (profile.key.trim().length > 0 || isLocalNetworkUrl(profile.url))
}

export function getDecisionsModelLabel(rawSettings: unknown): string {
    const settings = normalizeRisuBardSourceRerankerSettings(rawSettings)
    if (settings.decisionsProvider === 'vertex') {
        return normalizeGoogleDecisionModel(settings.decisionsProfiles.vertex.model)
    }
    if (settings.decisionsProvider === 'google') {
        return normalizeGoogleDecisionModel(settings.decisionsProfiles.google.model)
    }
    return settings.decisionsProfiles.openrouter.model.trim() || 'decisions'
}

export function createDecisionsFetcher(
    logPurpose: RequestPurpose,
    logSource: RequestLogSource = 'other',
): SourceRerankerFetch {
    return async (url, init) => {
        const { globalFetch } = await import('../globalApi.svelte')
        return globalFetch(url, {
            ...init,
            ...(isLocalNetworkUrl(url) ? { networkRoute: 'local_network' as const } : {}),
            logCategory: 'other',
            logSource,
            logPurpose,
        })
    }
}

export interface ExecuteDecisionsInput {
    context: string
    questions: Record<string, SourceDecisionQuestion>
    settings: unknown
    logPurpose: RequestPurpose
    logSource?: RequestLogSource
    fetcher?: SourceRerankerFetch
    abortSignal?: AbortSignal
    options?: SourceDecisionsOptions
}

export interface ExecuteDecisionsResult {
    answers: Record<string, unknown>
    minScore: number
    model: string
    raw: unknown
}

export async function executeDecisionsApi(input: ExecuteDecisionsInput): Promise<ExecuteDecisionsResult> {
    const settings = normalizeRisuBardSourceRerankerSettings(input.settings)
    const fetcher = input.fetcher ?? createDecisionsFetcher(input.logPurpose, input.logSource ?? 'other')
    const { data, minScore, model } = await callDecisionsApiOnce(
        input.context,
        input.questions,
        settings,
        fetcher,
        input.abortSignal,
        input.options,
    )
    const root = data && typeof data === 'object' && !Array.isArray(data)
        ? data as Record<string, unknown>
        : null
    const answers = root?.answers && typeof root.answers === 'object' && !Array.isArray(root.answers)
        ? root.answers as Record<string, unknown>
        : null
    if (!answers) throw new Error('Decisions API response has no answers')
    return { answers, minScore, model, raw: data }
}
