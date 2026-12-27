/**
 * AgentMemRec-inspired budgeted slate ordering (MMR + uncovered query-term
 * coverage). Runs deterministically with zero LLM calls over the bounded
 * candidate pool so redundant near-duplicate pages yield budget room to
 * complementary facets of a multi-part query.
 */

export interface SlateCandidate {
    id: string
    type: string
    score: number
    updated: string
    pinned?: boolean
    featureTokens: ReadonlySet<string>
    coveredQueryTerms: ReadonlySet<string>
}

const MAX_SLATE_RERANK_WINDOW = 24
const REDUNDANCY_PENALTY_WEIGHT = 0.35
const MIN_REDUNDANCY_THRESHOLD = 0.35
const NOVEL_TERM_COVERAGE_BONUS = 2.5

export function jaccardSimilarity(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
    if (left.size === 0 || right.size === 0) return 0
    let intersection = 0
    const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left]
    for (const token of smaller) {
        if (larger.has(token)) intersection += 1
    }
    if (intersection === 0) return 0
    return intersection / (left.size + right.size - intersection)
}

/**
 * Extracts a compact token set representing a document's topical footprint
 * (title, aliases, keywords, and wikilinks) for fast O(1) redundancy scoring.
 */
export function buildTopicalFeatureTokens(input: {
    title: string
    aliases: readonly string[]
    keywords: readonly string[]
    links: string
}): Set<string> {
    const raw = [input.title, ...input.aliases, ...input.keywords, input.links].join(' ')
    const tokens = new Set<string>()
    for (const part of raw.split(/[^\p{L}\p{N}_]+/u)) {
        if (part.length >= 2) tokens.add(part)
        if (tokens.size >= 48) break
    }
    return tokens
}

/**
 * Reorders flexible candidates into a diverse, query-covering slate while
 * preserving pinned entries (e.g., Decisions-ranked docs, character lore
 * entity hints, or explicit event anchors) in their exact leading order.
 */
export function buildDiverseSlate<T extends SlateCandidate>(
    candidates: readonly T[],
): T[] {
    if (candidates.length <= 2) return [...candidates]
    const pinned: T[] = []
    const flexible: T[] = []
    for (const candidate of candidates) {
        if (candidate.pinned) pinned.push(candidate)
        else flexible.push(candidate)
    }
    if (flexible.length <= 2) return [...pinned, ...flexible]

    const window = flexible.slice(0, MAX_SLATE_RERANK_WINDOW)
    const tail = flexible.slice(MAX_SLATE_RERANK_WINDOW)
    const selected: T[] = []
    const remaining = [...window]
    const coveredTerms = new Set<string>()

    for (const item of pinned) {
        for (const term of item.coveredQueryTerms) coveredTerms.add(term)
    }

    while (remaining.length > 0) {
        if (selected.length === 0) {
            const first = remaining.shift()!
            selected.push(first)
            for (const term of first.coveredQueryTerms) coveredTerms.add(term)
            continue
        }
        let bestIndex = 0
        let bestMarginal = -Infinity
        for (let index = 0; index < remaining.length; index += 1) {
            const candidate = remaining[index]
            let maxSimilarity = 0
            for (const chosen of selected) {
                if (chosen.type !== candidate.type) continue
                const sim = jaccardSimilarity(candidate.featureTokens, chosen.featureTokens)
                if (sim > maxSimilarity) maxSimilarity = sim
            }
            const effectiveRedundancy = maxSimilarity >= MIN_REDUNDANCY_THRESHOLD ? maxSimilarity : 0
            let novelTerms = 0
            for (const term of candidate.coveredQueryTerms) {
                if (!coveredTerms.has(term)) novelTerms += 1
            }
            const marginal = candidate.score * (1 - REDUNDANCY_PENALTY_WEIGHT * effectiveRedundancy)
                + novelTerms * NOVEL_TERM_COVERAGE_BONUS
            const best = remaining[bestIndex]
            const better = marginal > bestMarginal + 1e-9
                || (Math.abs(marginal - bestMarginal) <= 1e-9
                    && (candidate.score > best.score
                        || (candidate.score === best.score
                            && (candidate.updated.localeCompare(best.updated) > 0
                                || (candidate.updated === best.updated && candidate.id.localeCompare(best.id) < 0)))))
            if (better) {
                bestIndex = index
                bestMarginal = marginal
            }
        }
        const [picked] = remaining.splice(bestIndex, 1)
        selected.push(picked)
        for (const term of picked.coveredQueryTerms) coveredTerms.add(term)
    }

    return [...pinned, ...selected, ...tail]
}
