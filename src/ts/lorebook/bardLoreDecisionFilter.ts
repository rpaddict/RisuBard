import type { BardLoreActivation, BardLoreEntry, BardLoreInjection, BardLoreKind } from './bardLore'
import type { BardLoreDecisionCandidate } from './bardLoreRetrieval'
import {
    executeDecisionsApi,
    isDecisionsApiConfigured,
    readChoiceProbabilities,
    readDecisionScore,
    type SourceDecisionQuestion,
    type SourceDecisionsOptions,
    type SourceRerankerFetch,
} from '../risubard/decisionsClient'

const LORE_KIND_CRITERIA: Record<BardLoreKind, string> = {
    system: 'System rules, output format, status window, prompt instructions, or meta contract',
    character: 'A specific person, NPC, or character profile',
    location: 'A place, building, city, region, or geographical setting',
    faction: 'An organization, guild, nation, family, or group',
    item: 'A specific object, weapon, artifact, tool, or currency',
    event: 'A historical or plot event, incident, war, or timeline',
    concept: 'A magic system, law, lore concept, species, or abstract world rule',
    other: 'Miscellaneous note or entry not fitting the categories above',
}

const LORE_ACTIVATION_CRITERIA: Record<Exclude<BardLoreActivation, 'never'>, string> = {
    required: 'Must be injected on every single turn (system rules, formatting, status window)',
    keyed: 'Only activate when its explicit name/keyword appears in the conversation',
    retrieve: 'Contextual world/character lore retrieved when relevant to the current scene',
}

const LORE_INJECTION_CRITERIA: Record<BardLoreInjection, string> = {
    full: 'Normal single-topic lore entry whose text should be injected directly',
    'index-only': 'Large directory, multi-character roster, or master timeline used only as a routing index',
}

export function buildBardLoreDecisionRequest(input: {
    query: string
    priorityQuery?: string
    candidates: readonly BardLoreDecisionCandidate[]
}): { context: string; questions: Record<string, SourceDecisionQuestion> } {
    const clippedRecent = input.query.trim().slice(-1_800)
    const clippedLatest = input.priorityQuery?.trim().slice(0, 1_000) ?? ''
    const listing = input.candidates.map((candidate, index) => {
        const tagText = candidate.tags.length > 0 ? ` [${candidate.tags.join(', ')}]` : ''
        return `[L${index}] (${candidate.kind}) ${candidate.name}${tagText}: ${candidate.summary}`
    }).join('\n')
    const sections = [
        clippedRecent ? `Recent scene context:\n${clippedRecent}` : '',
        clippedLatest ? `Latest user message:\n${clippedLatest}` : '',
        `Lorebook candidates:\n${listing}`,
    ].filter(Boolean)

    const questions: Record<string, SourceDecisionQuestion> = {}
    for (let index = 0; index < input.candidates.length; index += 1) {
        questions[`l${index}`] = {
            type: 'noul',
            instructions: `Is lorebook entry [L${index}] directly relevant and helpful background context for writing the next reply to this scene? Answer false if it only shares an incidental word.`,
        }
    }
    return { context: sections.join('\n\n'), questions }
}

export async function scoreBardLoreCandidatesWithDecisions(input: {
    query: string
    priorityQuery?: string
    candidates: readonly BardLoreDecisionCandidate[]
    settings: unknown
    fetcher?: SourceRerankerFetch
    abortSignal?: AbortSignal
    options?: SourceDecisionsOptions
}): Promise<Map<string, number>> {
    const scores = new Map<string, number>()
    if (input.candidates.length === 0) return scores
    if (!input.fetcher && !isDecisionsApiConfigured(input.settings)) return scores

    const req = buildBardLoreDecisionRequest({
        query: input.query,
        priorityQuery: input.priorityQuery,
        candidates: input.candidates,
    })
    const { answers } = await executeDecisionsApi({
        context: req.context,
        questions: req.questions,
        settings: input.settings,
        logPurpose: 'bard-lore-decision',
        logSource: 'other',
        fetcher: input.fetcher,
        abortSignal: input.abortSignal,
        options: input.options,
    })
    for (let index = 0; index < input.candidates.length; index += 1) {
        const value = readDecisionScore(answers[`l${index}`])
        if (typeof value === 'number' && Number.isFinite(value)) {
            scores.set(input.candidates[index].id, value)
        }
    }
    return scores
}

export interface BardLoreFastClassification {
    id: string
    kind: BardLoreKind
    activation: Exclude<BardLoreActivation, 'never'>
    injection: BardLoreInjection
}

const VALID_KINDS = new Set<string>(Object.keys(LORE_KIND_CRITERIA))
const VALID_ACTIVATIONS = new Set<string>(Object.keys(LORE_ACTIVATION_CRITERIA))
const VALID_INJECTIONS = new Set<string>(Object.keys(LORE_INJECTION_CRITERIA))

/**
 * Classifies lorebook entries' `kind`, `activation`, and `injection` in batches using
 * Decisions `choice` questions (no generative LLM required).
 */
export async function classifyBardLoreEntriesWithDecisions(input: {
    entries: readonly BardLoreEntry[]
    settings: unknown
    batchSize?: number
    fetcher?: SourceRerankerFetch
    abortSignal?: AbortSignal
    options?: SourceDecisionsOptions
    onProgress?: (completed: number, total: number) => void
}): Promise<BardLoreFastClassification[]> {
    const batchSize = Math.max(1, Math.min(16, input.batchSize ?? 10))
    const results: BardLoreFastClassification[] = []
    const total = input.entries.length
    for (let offset = 0; offset < total; offset += batchSize) {
        if (input.abortSignal?.aborted) break
        const batch = input.entries.slice(offset, offset + batchSize)
        const context = batch.map((entry, index) => {
            const name = entry.comment || entry.key || entry.id
            const keys = [entry.key, entry.secondkey].filter(Boolean).join(', ')
            const snippet = entry.content.replace(/\s+/gu, ' ').trim().slice(0, 600)
            return `[E${index}] title: ${name}${keys ? ` | keys: ${keys}` : ''} | length: ${entry.content.length} chars\n${snippet}`
        }).join('\n\n')

        const questions: Record<string, SourceDecisionQuestion> = {}
        batch.forEach((_, index) => {
            questions[`k${index}`] = {
                type: 'choice',
                instructions: `What category best describes lore entry [E${index}]?`,
                criteria: LORE_KIND_CRITERIA,
            }
            questions[`a${index}`] = {
                type: 'choice',
                instructions: `What activation policy should lore entry [E${index}] use?`,
                criteria: LORE_ACTIVATION_CRITERIA,
            }
            questions[`i${index}`] = {
                type: 'choice',
                instructions: `Should lore entry [E${index}] be injected directly (full) or treated as a routing directory/roster (index-only)?`,
                criteria: LORE_INJECTION_CRITERIA,
            }
        })

        const { answers } = await executeDecisionsApi({
            context,
            questions,
            settings: input.settings,
            logPurpose: 'bard-lore-analysis',
            logSource: 'other',
            fetcher: input.fetcher,
            abortSignal: input.abortSignal,
            options: input.options,
        })

        batch.forEach((entry, index) => {
            const topKind = readChoiceProbabilities(answers[`k${index}`])[0]?.[0]
            const topAct = readChoiceProbabilities(answers[`a${index}`])[0]?.[0]
            const topInj = readChoiceProbabilities(answers[`i${index}`])[0]?.[0]
            const kind = (topKind && VALID_KINDS.has(topKind) ? topKind : entry.bard.kind) as BardLoreKind
            const activation = (topAct && VALID_ACTIVATIONS.has(topAct)
                ? topAct
                : (entry.bard.activation === 'never' ? 'retrieve' : entry.bard.activation)) as Exclude<BardLoreActivation, 'never'>
            const injection = (topInj && VALID_INJECTIONS.has(topInj) ? topInj : entry.bard.injection) as BardLoreInjection
            results.push({ id: entry.id, kind, activation, injection })
        })
        input.onProgress?.(Math.min(offset + batch.length, total), total)
    }
    return results
}
