import { describe, expect, it, vi } from 'vitest'
import type { HistoricalSourceMatch } from './historicalSourceRecall'
import {
    buildSourceDecisionsContext,
    buildSourceDecisionsQuestions,
    defaultRisuBardDecisionsProfiles,
    defaultRisuBardSourceRerankerPresets,
    defaultRisuBardSourceRerankerSelectedPresets,
    deleteSourceRerankerPreset,
    loadSourceRerankerPreset,
    normalizeGoogleDecisionModel,
    normalizeRisuBardSourceRerankerSettings,
    overwriteSourceRerankerPreset,
    parseSourceDecisionsDetails,
    parseSourceDecisionsResponse,
    parseSourceRerankerResponse,
    rerankSourcesWithApi,
    rerankSourcesWithDecisionsApi,
    rerankSourcesWithDecisionsRich,
    saveSourceRerankerPreset,
    sourceDecisionsEndpoint,
    sourceRerankerEndpoint,
    testSourceRerankerConnection,
    vertexDecisionsEndpoint,
    type SourceRerankerFetch,
} from './sourceRerankerApi'

const pool: HistoricalSourceMatch[] = Array.from({ length: 6 }, (_, index) => ({
    messageId: `m${index}`, role: 'assistant', content: `excerpt ${index}`, score: 1, occurredAt: index,
}))
const settings = { ...normalizeRisuBardSourceRerankerSettings(undefined), method: 'reranker' as const,
    url: 'https://api.example.com/v2/', key: ' secret ', model: 'rerank-model', minScore: 0.2 }

const VALID_SA_JSON = JSON.stringify({
    type: 'service_account',
    project_id: 'sa-project-1',
    client_email: 'bot@sa-project-1.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC\n-----END PRIVATE KEY-----\n',
    token_uri: 'https://oauth2.googleapis.com/token',
})

describe('source reranker API', () => {
    it('normalizes stored settings and migrates legacy flat vertex fields into isolated profiles', () => {
        expect(normalizeRisuBardSourceRerankerSettings({ method: 'x', url: 3, minScore: Number.NaN }))
            .toEqual({
                method: 'model',
                url: '',
                key: '',
                model: '',
                minScore: 0.1,
                decisionsProvider: 'vertex',
                decisionsProfiles: defaultRisuBardDecisionsProfiles(),
                presets: defaultRisuBardSourceRerankerPresets(),
                selectedPresetIds: defaultRisuBardSourceRerankerSelectedPresets(),
                rerankWikiDocuments: true,
                suggestOpenThreads: false,
            })
        expect(normalizeRisuBardSourceRerankerSettings({ method: 'reranker', minScore: 0 }).minScore).toBe(0)
        expect(normalizeRisuBardSourceRerankerSettings({
            method: 'decisions',
            decisionsProvider: 'vertex',
            vertexAuthMode: 'access_token',
            key: 'legacy-token',
            model: 'gemini-decision-2',
            minScore: 0.4,
            vertexProjectId: 'p1',
            vertexLocation: 'us-central1',
        })).toMatchObject({
            method: 'decisions',
            decisionsProvider: 'vertex',
            decisionsProfiles: {
                vertex: {
                    authMode: 'access_token',
                    key: 'legacy-token',
                    projectId: 'p1',
                    location: 'us-central1',
                    model: 'gemini-decision-2',
                    minScore: 0.4,
                },
            },
        })
    })

    it('appends /rerank once', () => {
        expect(sourceRerankerEndpoint('https://api.jina.ai/v1')).toBe('https://api.jina.ai/v1/rerank')
        expect(sourceRerankerEndpoint('http://localhost:7997/rerank/')).toBe('http://localhost:7997/rerank')
    })

    it('builds Decisions API endpoints for OpenRouter, Google, and Vertex AI', () => {
        expect(sourceDecisionsEndpoint('https://openrouter.ai/api/v1')).toBe('https://openrouter.ai/api/v1/decisions')
        expect(sourceDecisionsEndpoint('https://openrouter.ai/api/v1/decisions/')).toBe('https://openrouter.ai/api/v1/decisions')
        expect(sourceDecisionsEndpoint('https://openrouter.ai/api/v1/systemone')).toBe('https://openrouter.ai/api/v1/systemone')
        expect(sourceDecisionsEndpoint('https://api.typesafe.ai/v1/systemone/')).toBe('https://api.typesafe.ai/v1/systemone')
        expect(sourceDecisionsEndpoint('https://generativelanguage.googleapis.com')).toBe('https://generativelanguage.googleapis.com/v1beta/decisions')
        expect(sourceDecisionsEndpoint('https://generativelanguage.googleapis.com/v1beta')).toBe('https://generativelanguage.googleapis.com/v1beta/decisions')

        expect(vertexDecisionsEndpoint({ projectId: 'my-proj', location: 'global' }))
            .toBe('https://aiplatform.googleapis.com/v1beta1/projects/my-proj/locations/global/decisions')
        expect(vertexDecisionsEndpoint({ projectId: 'my-proj', location: 'us-central1' }))
            .toBe('https://us-central1-aiplatform.googleapis.com/v1beta1/projects/my-proj/locations/us-central1/decisions')
        expect(vertexDecisionsEndpoint({ location: 'global' }))
            .toBe('https://aiplatform.googleapis.com/v1beta1/decisions')
        expect(() => vertexDecisionsEndpoint({ projectId: 'bad/proj', location: 'global' })).toThrow()
        expect(() => vertexDecisionsEndpoint({ projectId: 'ok-proj', location: 'bad loc' })).toThrow()
    })

    it('normalizes Google/Vertex decision model names', () => {
        expect(normalizeGoogleDecisionModel('')).toBe('gemini-decision-2')
        expect(normalizeGoogleDecisionModel('google/gemini-decision-2')).toBe('gemini-decision-2')
        expect(normalizeGoogleDecisionModel('gemini-decision-1')).toBe('gemini-decision-1')
    })

    it('keeps the best ids above the threshold', () => {
        const data = { results: [
            { index: 2, relevance_score: 0.4 }, { index: 5, relevance_score: 0.9 },
            { index: 1, relevance_score: 0.1 }, { index: 9, relevance_score: 1 },
        ] }
        expect(parseSourceRerankerResponse(data, pool, 0.2)).toEqual(['m5', 'm2'])
        // Servers that answer with a bare array and `score` (e.g. TEI) are read the same way.
        expect(parseSourceRerankerResponse([{ index: 0, score: 3 }, { index: 3, score: 5 }], pool, 0)).toEqual(['m3', 'm0'])
        expect(parseSourceRerankerResponse({ results: [{ index: 1, relevance_score: 0.05 }] }, pool, 0.2)).toEqual([])
        expect(() => parseSourceRerankerResponse({ error: 'x' }, pool, 0)).toThrow()
    })

    it('parses Decisions API noul/probability/score answers and enforces top-4 and minScore', () => {
        const data = {
            answers: {
                s0: { type: 'noul', noul: 0.15 },
                s1: { type: 'noul', noul: 0.95 },
                s2: { type: 'noul', probability: 0.62 },
                s3: { type: 'noul', probabilities: { true: 0.81, false: 0.19 } },
                s4: { type: 'score', score: 0.74 },
                s5: { type: 'noul', noul: 0.55 },
            },
        }
        expect(parseSourceDecisionsResponse(data, pool, 0.5)).toEqual(['m1', 'm3', 'm4', 'm2'])
        expect(parseSourceDecisionsResponse({ answers: { s0: { type: 'noul', noul: 0.05 } } }, pool, 0.2)).toEqual([])
        expect(() => parseSourceDecisionsResponse({ error: 'bad' }, pool, 0.1)).toThrow()
    })

    it('sends a Cohere-style request and throws on failure', async () => {
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({ ok: true, status: 200,
            data: { results: [{ index: 4, relevance_score: 0.8 }] } }))
        await expect(rerankSourcesWithApi('question?', pool, settings, fetcher)).resolves.toEqual(['m4'])
        expect(fetcher).toHaveBeenCalledWith('https://api.example.com/v2/rerank', {
            headers: { Authorization: 'Bearer secret' },
            body: { model: 'rerank-model', query: 'question?', documents: pool.map(match => match.content), top_n: 4 },
            abortSignal: undefined,
        })
        const failing = vi.fn<SourceRerankerFetch>(async () => ({ ok: false, status: 401, data: { message: 'bad key' } }))
        await expect(rerankSourcesWithApi('q', pool, settings, failing)).rejects.toThrow('401')
        await expect(rerankSourcesWithApi('q', pool, { ...settings, url: ' ' }, failing)).rejects.toThrow('URL')
    })

    it('sends an OpenRouter Decisions API request from its isolated profile', async () => {
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: { answers: { s4: { type: 'noul', noul: 0.88 }, s1: { type: 'noul', noul: 0.12 } } },
        }))
        const base = normalizeRisuBardSourceRerankerSettings(undefined)
        const openRouterSettings = {
            ...base,
            method: 'decisions' as const,
            decisionsProvider: 'openrouter' as const,
            model: 'mongodb/rerank-2.5',
            decisionsProfiles: {
                ...base.decisionsProfiles,
                openrouter: {
                    url: 'https://openrouter.ai/api/v1',
                    key: ' or-key ',
                    model: 'google/gemini-decision-2',
                    minScore: 0.3,
                },
            },
        }
        await expect(rerankSourcesWithDecisionsApi('who had the key?', pool, openRouterSettings, fetcher)).resolves.toEqual(['m4'])
        expect(fetcher).toHaveBeenCalledWith('https://openrouter.ai/api/v1/decisions', {
            headers: { Authorization: 'Bearer or-key' },
            body: {
                model: 'google/gemini-decision-2',
                state: buildSourceDecisionsContext('who had the key?', pool),
                questions: buildSourceDecisionsQuestions(pool),
            },
            abortSignal: undefined,
        })
    })

    it('sends a Google AI Studio Decisions API request with x-goog-api-key and input', async () => {
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: { answers: { s2: { type: 'noul', noul: 0.91 } } },
        }))
        const base = normalizeRisuBardSourceRerankerSettings(undefined)
        const googleSettings = {
            ...base,
            method: 'decisions' as const,
            decisionsProvider: 'google' as const,
            decisionsProfiles: {
                ...base.decisionsProfiles,
                google: {
                    url: '',
                    key: 'goog-key',
                    model: 'google/gemini-decision-2',
                    minScore: 0.3,
                },
            },
        }
        await expect(rerankSourcesWithDecisionsApi('what happened?', pool, googleSettings, fetcher)).resolves.toEqual(['m2'])
        expect(fetcher).toHaveBeenCalledWith('https://generativelanguage.googleapis.com/v1beta/decisions', {
            headers: { 'x-goog-api-key': 'goog-key' },
            body: {
                model: 'gemini-decision-2',
                input: buildSourceDecisionsContext('what happened?', pool),
                questions: buildSourceDecisionsQuestions(pool),
            },
            abortSignal: undefined,
        })
    })

    it('sends a Vertex AI Decisions API request with Service Account JSON OAuth token', async () => {
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: { answers: { s0: { type: 'noul', noul: 0.77 }, s5: { type: 'noul', noul: 0.92 } } },
        }))
        const getVertexAccessToken = vi.fn(async () => 'oauth-token-123')
        const base = normalizeRisuBardSourceRerankerSettings(undefined)
        const vertexSettings = {
            ...base,
            method: 'decisions' as const,
            decisionsProvider: 'vertex' as const,
            decisionsProfiles: {
                ...base.decisionsProfiles,
                vertex: {
                    authMode: 'service_account' as const,
                    key: '',
                    serviceAccountJson: VALID_SA_JSON,
                    projectId: '',
                    location: 'us-central1',
                    model: '',
                    minScore: 0.4,
                },
            },
        }
        await expect(
            rerankSourcesWithDecisionsApi('order of events?', pool, vertexSettings, fetcher, undefined, { getVertexAccessToken }),
        ).resolves.toEqual(['m5', 'm0'])
        expect(getVertexAccessToken).toHaveBeenCalledOnce()
        expect(fetcher).toHaveBeenCalledWith(
            'https://us-central1-aiplatform.googleapis.com/v1beta1/projects/sa-project-1/locations/us-central1/decisions',
            {
                headers: {
                    Authorization: 'Bearer oauth-token-123',
                    'X-Goog-User-Project': 'sa-project-1',
                },
                body: {
                    model: 'gemini-decision-2',
                    input: buildSourceDecisionsContext('order of events?', pool),
                    questions: buildSourceDecisionsQuestions(pool),
                },
                abortSignal: undefined,
            },
        )
    })

    it('supports Vertex AI access_token and api_key (standard & Express) auth modes', async () => {
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: { answers: { s3: { type: 'noul', noul: 0.85 } } },
        }))
        const base = normalizeRisuBardSourceRerankerSettings(undefined)
        const accessTokenSettings = {
            ...base,
            method: 'decisions' as const,
            decisionsProvider: 'vertex' as const,
            decisionsProfiles: {
                ...base.decisionsProfiles,
                vertex: {
                    authMode: 'access_token' as const,
                    key: 'ya29.token',
                    serviceAccountJson: '',
                    projectId: 'manual-proj',
                    location: 'global',
                    model: 'google/gemini-decision-2',
                    minScore: 0.3,
                },
            },
        }
        await expect(rerankSourcesWithDecisionsApi('q', pool, accessTokenSettings, fetcher)).resolves.toEqual(['m3'])
        expect(fetcher).toHaveBeenLastCalledWith(
            'https://aiplatform.googleapis.com/v1beta1/projects/manual-proj/locations/global/decisions',
            expect.objectContaining({
                headers: { Authorization: 'Bearer ya29.token', 'X-Goog-User-Project': 'manual-proj' },
            }),
        )

        const apiKeyExpressSettings = {
            ...accessTokenSettings,
            decisionsProfiles: {
                ...accessTokenSettings.decisionsProfiles,
                vertex: {
                    ...accessTokenSettings.decisionsProfiles.vertex,
                    authMode: 'api_key' as const,
                    key: 'AQ.vertex-key',
                    projectId: '',
                },
            },
        }
        await expect(rerankSourcesWithDecisionsApi('q', pool, apiKeyExpressSettings, fetcher)).resolves.toEqual(['m3'])
        expect(fetcher).toHaveBeenLastCalledWith(
            'https://aiplatform.googleapis.com/v1beta1/decisions',
            expect.objectContaining({
                headers: { 'x-goog-api-key': 'AQ.vertex-key' },
            }),
        )

        await expect(
            rerankSourcesWithDecisionsApi('q', pool, {
                ...accessTokenSettings,
                decisionsProfiles: {
                    ...accessTokenSettings.decisionsProfiles,
                    vertex: { ...accessTokenSettings.decisionsProfiles.vertex, projectId: '' },
                },
            }, fetcher),
        ).rejects.toThrow('Project ID')
        const failing = vi.fn<SourceRerankerFetch>(async () => ({ ok: false, status: 403, data: { error: 'denied' } }))
        await expect(rerankSourcesWithDecisionsApi('q', pool, apiKeyExpressSettings, failing)).rejects.toThrow('403')
    })

    it('tests reranker and Decisions API connections with minimal ping payloads', async () => {
        const rerankFetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: { results: [{ index: 0, relevance_score: 0.99 }] },
        }))
        const rerankResult = await testSourceRerankerConnection(settings, rerankFetcher)
        expect(rerankResult.ok).toBe(true)
        expect(rerankResult.score).toBe(0.99)
        expect(rerankFetcher).toHaveBeenCalledWith('https://api.example.com/v2/rerank', {
            headers: { Authorization: 'Bearer secret' },
            body: { model: 'rerank-model', query: 'ping', documents: ['ping'], top_n: 1 },
            abortSignal: undefined,
        })

        const decisionFetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: { answers: { ping: { type: 'noul', noul: 0.98 } } },
        }))
        const getVertexAccessToken = vi.fn(async () => 'oauth-ping-token')
        const base = normalizeRisuBardSourceRerankerSettings(undefined)
        const vertexResult = await testSourceRerankerConnection({
            ...base,
            method: 'decisions',
            decisionsProvider: 'vertex',
            decisionsProfiles: {
                ...base.decisionsProfiles,
                vertex: {
                    authMode: 'service_account',
                    key: '',
                    serviceAccountJson: VALID_SA_JSON,
                    projectId: '',
                    location: 'global',
                    model: '',
                    minScore: 0.3,
                },
            },
        }, decisionFetcher, undefined, { getVertexAccessToken })
        expect(vertexResult.ok).toBe(true)
        expect(vertexResult.model).toBe('gemini-decision-2')
        expect(vertexResult.score).toBe(0.98)
        expect(decisionFetcher).toHaveBeenCalledWith(
            'https://aiplatform.googleapis.com/v1beta1/projects/sa-project-1/locations/global/decisions',
            {
                headers: { Authorization: 'Bearer oauth-ping-token', 'X-Goog-User-Project': 'sa-project-1' },
                body: {
                    model: 'gemini-decision-2',
                    input: 'ping',
                    questions: { ping: { type: 'noul', instructions: 'Is the input "ping"?' } },
                },
                abortSignal: undefined,
            },
        )

        const failedResult = await testSourceRerankerConnection(
            { ...base, method: 'decisions', decisionsProvider: 'google' },
            decisionFetcher,
        )
        expect(failedResult.ok).toBe(false)
        expect(failedResult.message).toContain('API key')
    })

    it('saves, loads, overwrites, and deletes user presets independently per mode bucket', () => {
        const state = normalizeRisuBardSourceRerankerSettings(undefined)
        state.method = 'reranker'
        state.url = 'https://openrouter.ai/api/v1'
        state.key = 'or-key'
        state.model = 'mongodb/rerank-2.5'
        state.minScore = 0.15

        const savedRerank = saveSourceRerankerPreset(state, 'reranker', 'OR 2.5')
        expect(state.presets.reranker).toHaveLength(1)
        expect(state.selectedPresetIds.reranker).toBe(savedRerank.id)
        expect(state.presets.vertex).toHaveLength(0)

        // Mutate live reranker fields and save a second preset
        state.model = 'rerank-v3.5'
        state.url = 'https://api.cohere.com/v2'
        const savedCohere = saveSourceRerankerPreset(state, 'reranker', 'Cohere')
        expect(state.presets.reranker).toHaveLength(2)

        // Load first preset back
        expect(loadSourceRerankerPreset(state, 'reranker', savedRerank.id)?.name).toBe('OR 2.5')
        expect(state.model).toBe('mongodb/rerank-2.5')
        expect(state.url).toBe('https://openrouter.ai/api/v1')
        expect(state.minScore).toBe(0.15)

        // Overwrite first preset with modified values and renamed label
        state.minScore = 0.25
        const overwritten = overwriteSourceRerankerPreset(state, 'reranker', savedRerank.id, 'OR 2.5 strict')
        expect(overwritten?.name).toBe('OR 2.5 strict')
        expect(state.presets.reranker[0].minScore).toBe(0.25)

        // Vertex bucket is completely separate
        state.decisionsProfiles.vertex.projectId = 'gcp-proj'
        state.decisionsProfiles.vertex.location = 'us-central1'
        state.decisionsProfiles.vertex.model = 'gemini-decision-2'
        const savedVertex = saveSourceRerankerPreset(state, 'vertex', 'Vertex Main')
        expect(state.presets.vertex).toHaveLength(1)
        expect(state.presets.reranker).toHaveLength(2)

        // Delete preset clears selection for that bucket without affecting others
        expect(deleteSourceRerankerPreset(state, 'reranker', savedRerank.id)?.id).toBe(savedRerank.id)
        expect(state.selectedPresetIds.reranker).toBe('')
        expect(state.presets.reranker.map(p => p.id)).toEqual([savedCohere.id])
        expect(state.selectedPresetIds.vertex).toBe(savedVertex.id)

        // Normalization drops dangling selectedPresetIds
        const normalized = normalizeRisuBardSourceRerankerSettings({
            ...state,
            selectedPresetIds: { ...state.selectedPresetIds, reranker: 'missing-id' },
        })
        expect(normalized.selectedPresetIds.reranker).toBe('')
        expect(normalized.selectedPresetIds.vertex).toBe(savedVertex.id)
    })

    it('includes recent context, keep, and need questions and stays at 1 call when no second hop is needed', async () => {
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: {
                answers: {
                    s0: { type: 'noul', noul: 0.71 },
                    s1: { type: 'noul', noul: 0.82 },
                    s2: { type: 'noul', noul: 0.91 },
                    s3: { type: 'noul', noul: 0.65 },
                    keep: { type: 'choice', probabilities: { s0: 0.68, none: 0.2 } },
                    need: { type: 'choice', probabilities: { none: 0.9, k0: 0.1 } },
                },
            },
        }))
        const base = normalizeRisuBardSourceRerankerSettings(undefined)
        const jevSettings = {
            ...base,
            method: 'decisions' as const,
            decisionsProvider: 'openrouter' as const,
            decisionsProfiles: {
                ...base.decisionsProfiles,
                openrouter: {
                    url: 'https://openrouter.ai/api/v1/systemone',
                    key: 'jev-key',
                    model: 'typesafe/jev-1.14',
                    minScore: 0.3,
                },
            },
        }
        const findSecondHopCandidates = vi.fn(() => [])
        const result = await rerankSourcesWithDecisionsRich(
            '그거 아까 말한 대로 해줘',
            pool,
            jevSettings,
            fetcher,
            undefined,
            {
                recentContext: '직전 대화: 루시아는 절대 지하실 문을 열지 말라고 경고했다.',
                needKeywords: ['지하실', '열쇠'],
                findSecondHopCandidates,
            },
        )

        expect(fetcher).toHaveBeenCalledTimes(1)
        expect(findSecondHopCandidates).not.toHaveBeenCalled()
        expect(fetcher.mock.calls[0]?.[0]).toBe('https://openrouter.ai/api/v1/systemone')
        const sentBody = fetcher.mock.calls[0]?.[1].body as { state: string; questions: Record<string, { type: string }> }
        expect(sentBody.state).toContain('Recent conversation context:')
        expect(sentBody.state).toContain('루시아는 절대 지하실 문을 열지 말라고 경고했다.')
        expect(sentBody.questions.keep?.type).toBe('choice')
        expect(sentBody.questions.need?.type).toBe('choice')
        // Must-keep excerpt s0 is promoted to the very front.
        expect(result.keepIds).toEqual(['m0'])
        expect(result.rankedIds[0]).toBe('m0')
        expect(result.hopCount).toBe(0)
    })

    it('runs at most one conditional second hop when need keyword is chosen and merges linked evidence', async () => {
        const extraCandidate: HistoricalSourceMatch = {
            messageId: 'm-hop-1',
            role: 'assistant',
            content: '은제 상자는 루시아의 유품이었다.',
            score: 4,
            occurredAt: 20,
        }
        const fetcher = vi.fn<SourceRerankerFetch>()
            .mockResolvedValueOnce({
                ok: true,
                status: 200,
                data: {
                    answers: {
                        s2: { type: 'noul', noul: 0.85 },
                        keep: { type: 'choice', probabilities: { s2: 0.52, none: 0.3 } },
                        need: { type: 'choice', probabilities: { k0: 0.78, none: 0.15 } },
                    },
                },
            })
            .mockResolvedValueOnce({
                ok: true,
                status: 200,
                data: {
                    answers: {
                        s0: { type: 'noul', noul: 0.93 },
                    },
                },
            })
        const base = normalizeRisuBardSourceRerankerSettings(undefined)
        const googleSettings = {
            ...base,
            method: 'decisions' as const,
            decisionsProvider: 'google' as const,
            decisionsProfiles: {
                ...base.decisionsProfiles,
                google: {
                    url: '',
                    key: 'goog-key',
                    model: 'gemini-decision-2',
                    minScore: 0.3,
                },
            },
        }

        const result = await rerankSourcesWithDecisionsRich(
            '검은 열쇠가 든 상자의 주인은?',
            pool,
            googleSettings,
            fetcher,
            undefined,
            {
                recentContext: '현재 두 사람은 시계탑 지하에 있다.',
                needKeywords: ['상자', '시계탑'],
                findSecondHopCandidates: ({ needKeyword }) => needKeyword === '상자' ? [extraCandidate] : [],
            },
        )

        expect(fetcher).toHaveBeenCalledTimes(2)
        expect(result.hopCount).toBe(1)
        expect(result.needKeyword).toBe('상자')
        expect(result.rankedIds).toEqual(['m2', 'm-hop-1'])
        const secondBody = fetcher.mock.calls[1]?.[1].body as { input: string }
        expect(secondBody.input).toContain('Already found earlier records')
        expect(secondBody.input).toContain('상자')
    })

    it('falls back to noul-only questions if a custom endpoint rejects choice questions with 422', async () => {
        const fetcher = vi.fn<SourceRerankerFetch>()
            .mockResolvedValueOnce({ ok: false, status: 422, data: { error: 'choice unsupported' } })
            .mockResolvedValueOnce({ ok: true, status: 200, data: { answers: { s3: { type: 'noul', noul: 0.88 } } } })
        const base = normalizeRisuBardSourceRerankerSettings(undefined)
        const openRouterSettings = {
            ...base,
            method: 'decisions' as const,
            decisionsProvider: 'openrouter' as const,
            decisionsProfiles: {
                ...base.decisionsProfiles,
                openrouter: { url: 'https://openrouter.ai/api/v1', key: 'k', model: 'google/gemini-decision-2', minScore: 0.3 },
            },
        }

        const parsed = parseSourceDecisionsDetails({ answers: { s1: { noul: 0.6 }, keep: { choice: 's1', confidence: 0.6 } } }, pool, 0.3)
        expect(parsed.keepIds).toEqual(['m1'])

        const result = await rerankSourcesWithDecisionsRich('question', pool, openRouterSettings, fetcher)
        expect(fetcher).toHaveBeenCalledTimes(2)
        const retryQuestions = (fetcher.mock.calls[1]?.[1].body as { questions: Record<string, unknown> }).questions
        expect(retryQuestions.keep).toBeUndefined()
        expect(result.rankedIds).toEqual(['m3'])
    })

    it('piggybacks wiki document candidate reranking and open thread selection onto the first Decisions call', async () => {
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: {
                answers: {
                    s1: { type: 'noul', noul: 0.75 },
                    w0: { type: 'noul', noul: 0.2 },
                    w1: { type: 'noul', noul: 0.92 },
                    w2: { type: 'noul', noul: 0.64 },
                    keep: { type: 'choice', probabilities: { none: 0.8 } },
                    thread: { type: 'choice', probabilities: { t1: 0.72, none: 0.2 } },
                },
            },
        }))
        const base = normalizeRisuBardSourceRerankerSettings(undefined)
        const googleSettings = {
            ...base,
            method: 'decisions' as const,
            decisionsProvider: 'google' as const,
            decisionsProfiles: {
                ...base.decisionsProfiles,
                google: { url: '', key: 'k', model: 'gemini-decision-2', minScore: 0.3 },
            },
        }
        const docs = [
            { id: 'doc-noise', type: 'location', title: '시장', snippet: '평범한 시장이다.' },
            { id: 'doc-hero', type: 'character', title: '루시아', snippet: '열쇠를 숨긴 인물.' },
            { id: 'doc-ev', type: 'event', title: '지하실 사건', snippet: '지하실 봉인을 발견했다.' },
        ]
        const threads = ['북문 야간 경비 교대 시간 확인', '루시아가 숨긴 백작가 파산 통지서']

        const result = await rerankSourcesWithDecisionsRich(
            '루시아가 무슨 비밀을 숨기고 있지?',
            pool,
            googleSettings,
            fetcher,
            undefined,
            { documentCandidates: docs, openThreads: threads },
        )

        expect(fetcher).toHaveBeenCalledTimes(1)
        expect(result.rankedDocumentIds).toEqual(['doc-hero', 'doc-ev'])
        expect(result.selectedOpenThread).toBe('루시아가 숨긴 백작가 파산 통지서')
    })
})
