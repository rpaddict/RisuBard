import {
    executeDecisionsApi,
    isDecisionsApiConfigured,
    readDecisionScore,
    type SourceDecisionQuestion,
    type SourceDecisionsOptions,
    type SourceRerankerFetch,
} from '../decisionsClient'

export type WikiWriteGatePolicy = 'off' | 'event-only' | 'skip-trivial'

export function normalizeWikiWriteGatePolicy(value: unknown): WikiWriteGatePolicy {
    if (value === 'event-only' || value === 'skip-trivial') return value
    return 'off'
}

export interface WikiWriteGateDocumentRef {
    id: string
    type: string
    title: string
}

export interface WikiWriteGateDecision {
    action: 'full' | 'event-only' | 'skip-all'
    hasNotableEventScore: number
    hasLastingChangeScore: number
    priorityDocumentIds: string[]
}

const DEFAULT_MIN_EVENT_SCORE = 0.25
const DEFAULT_MIN_CANON_SCORE = 0.35
const DEFAULT_DOC_TOUCH_SCORE = 0.45
const MAX_GATE_DOCS = 24

export function buildWikiWriteGateRequest(input: {
    confirmedTurnText: string
    recentContext?: string
    canonicalDocuments: readonly WikiWriteGateDocumentRef[]
}): { context: string; questions: Record<string, SourceDecisionQuestion>; docs: WikiWriteGateDocumentRef[] } {
    const docs = input.canonicalDocuments.slice(0, MAX_GATE_DOCS)
    const sections = [
        input.recentContext?.trim()
            ? `Recent conversation context:\n${input.recentContext.trim().slice(-1_200)}`
            : '',
        `Confirmed turn to analyze:\n${input.confirmedTurnText.trim().slice(0, 3_600)}`,
        docs.length > 0
            ? `Existing canonical wiki pages:\n${docs.map((doc, index) => `[D${index}] (${doc.type}) ${doc.title}`).join('\n')}`
            : '',
    ].filter(Boolean)

    const questions: Record<string, SourceDecisionQuestion> = {
        has_notable_event: {
            type: 'noul',
            instructions: 'Does this confirmed turn contain any meaningful plot event, decision, action, or concrete new fact worth recording in the story timeline (not pure greeting, small talk, or repetitive filler)?',
        },
        has_lasting_change: {
            type: 'noul',
            instructions: 'Does this confirmed turn introduce a new important character/location/item/concept or establish a lasting change in state, relationship, knowledge, secret, promise, inventory, or goal that requires updating a canonical wiki page?',
        },
    }
    docs.forEach((doc, index) => {
        questions[`d${index}`] = {
            type: 'noul',
            instructions: `Does this confirmed turn add or change durable facts, state, relationships, knowledge, or items belonging to wiki page [D${index}] (${doc.title})?`,
        }
    })
    return { context: sections.join('\n\n'), questions, docs }
}

export async function evaluateWikiWriteGate(input: {
    policy: WikiWriteGatePolicy
    confirmedTurnText: string
    recentContext?: string
    canonicalDocuments: readonly WikiWriteGateDocumentRef[]
    settings: unknown
    minEventScore?: number
    minCanonScore?: number
    minDocTouchScore?: number
    fetcher?: SourceRerankerFetch
    abortSignal?: AbortSignal
    options?: SourceDecisionsOptions
}): Promise<WikiWriteGateDecision> {
    if (input.policy === 'off' || (!input.fetcher && !isDecisionsApiConfigured(input.settings))) {
        return {
            action: 'full',
            hasNotableEventScore: 1,
            hasLastingChangeScore: 1,
            priorityDocumentIds: [],
        }
    }
    const req = buildWikiWriteGateRequest({
        confirmedTurnText: input.confirmedTurnText,
        recentContext: input.recentContext,
        canonicalDocuments: input.canonicalDocuments,
    })
    const { answers } = await executeDecisionsApi({
        context: req.context,
        questions: req.questions,
        settings: input.settings,
        logPurpose: 'bardwiki-write-gate',
        logSource: 'memory',
        fetcher: input.fetcher,
        abortSignal: input.abortSignal,
        options: input.options,
    })

    const hasNotableEventScore = readDecisionScore(answers.has_notable_event) ?? 1
    const hasLastingChangeScore = readDecisionScore(answers.has_lasting_change) ?? 1
    const minEventScore = input.minEventScore ?? DEFAULT_MIN_EVENT_SCORE
    const minCanonScore = input.minCanonScore ?? DEFAULT_MIN_CANON_SCORE
    const minDocTouchScore = input.minDocTouchScore ?? DEFAULT_DOC_TOUCH_SCORE

    const docHits: Array<{ id: string; score: number }> = []
    req.docs.forEach((doc, index) => {
        const score = readDecisionScore(answers[`d${index}`])
        if (typeof score === 'number' && Number.isFinite(score) && score >= minDocTouchScore) {
            docHits.push({ id: doc.id, score })
        }
    })
    const priorityDocumentIds = docHits
        .sort((left, right) => right.score - left.score)
        .slice(0, 12)
        .map((entry) => entry.id)

    if (priorityDocumentIds.length > 0 || hasLastingChangeScore >= minCanonScore) {
        return {
            action: 'full',
            hasNotableEventScore,
            hasLastingChangeScore,
            priorityDocumentIds,
        }
    }
    if (input.policy === 'skip-trivial' && hasNotableEventScore < minEventScore) {
        return {
            action: 'skip-all',
            hasNotableEventScore,
            hasLastingChangeScore,
            priorityDocumentIds: [],
        }
    }
    return {
        action: 'event-only',
        hasNotableEventScore,
        hasLastingChangeScore,
        priorityDocumentIds: [],
    }
}
