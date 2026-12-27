/**
 * SYNAPSE-inspired spreading activation, hub fan-out attenuation, lateral
 * inhibition, and continuous temporal decay for bounded Markdown wikilink
 * traversal. Operates purely on the ephemeral in-memory adjacency graph.
 */

export interface ActivationNode {
    id: string
    directScore: number
    hop: number
    linkScore: number
    activationPaths: number
}

const HOP_BASE_WEIGHT = [8, 4] as const
const MAX_LINK_ACTIVATION = 14
const CONVERGENCE_MULTIPLIER = 0.5
const HUB_DECAY_EXPONENT = 0.35
const INHIBITION_THRESHOLD_RATIO = 0.45
const INHIBITION_FACTOR = 0.75
const TEMPORAL_DECAY_MAX_BONUS = 1.5
const TEMPORAL_DECAY_LAMBDA = 3.0

/**
 * Computes the spreading activation impulse transferred from `source` across
 * one wikilink edge to a neighbor, attenuated by source fan-out degree so
 * high-degree hub pages do not flood unrelated neighbors.
 */
export function computeSpreadingImpulse(input: {
    hop: number
    sourceDirectScore: number
    sourceLinkScore: number
    sourceDegree: number
}): number {
    const base = HOP_BASE_WEIGHT[input.hop] ?? 4
    const energy = input.hop === 0
        ? Math.min(1, 0.45 + 0.55 * Math.tanh(Math.max(0, input.sourceDirectScore) / 20))
        : Math.min(1, Math.max(0.35, input.sourceLinkScore / 12))
    const hubAttenuation = 1 / Math.pow(Math.max(1, input.sourceDegree), HUB_DECAY_EXPONENT)
    const floor = base * 0.45
    return Math.min(base, Math.max(floor, base * energy * hubAttenuation))
}

/**
 * Accumulates spreading activation when multiple distinct paths converge on
 * the same neighbor, rewarding multi-hop bridge documents without exceeding
 * the bounded ceiling.
 */
export function accumulateLinkActivation(currentLinkScore: number, impulse: number): number {
    if (currentLinkScore <= 0) return Math.min(MAX_LINK_ACTIVATION, impulse)
    const stronger = Math.max(currentLinkScore, impulse)
    const weaker = Math.min(currentLinkScore, impulse)
    return Math.min(MAX_LINK_ACTIVATION, stronger + weaker * CONVERGENCE_MULTIPLIER)
}

/**
 * Soft lateral inhibition: among link-only expanded candidates (`hop > 0` and
 * `directScore <= 0`), attenuates weak peripheral activations when much
 * stronger link-activated candidates exist in the same candidate pool.
 */
export function applyLateralInhibition<T extends { hop: number; directScore: number; linkScore: number }>(
    candidates: Iterable<T>,
): void {
    const linkOnly: T[] = []
    let peak = 0
    for (const candidate of candidates) {
        if (candidate.hop > 0 && candidate.directScore <= 0 && candidate.linkScore > 0) {
            linkOnly.push(candidate)
            if (candidate.linkScore > peak) peak = candidate.linkScore
        }
    }
    if (linkOnly.length < 2 || peak <= 0) return
    const threshold = peak * INHIBITION_THRESHOLD_RATIO
    for (const candidate of linkOnly) {
        if (candidate.linkScore < threshold) {
            candidate.linkScore *= INHIBITION_FACTOR
        }
    }
}

/**
 * Continuous exponential temporal decay bonus for matched events when the
 * user is not explicitly asking about the past or chronology. Newer events
 * receive a gentle preference (up to +1.5) while past/chronology queries
 * disable decay so older events compete purely on relevance.
 */
export function continuousTemporalDecayBonus(input: {
    sequence: number | undefined
    latestSequence: number
    pastIntent: boolean
    chronologyIntent: boolean
}): number {
    if (input.pastIntent || input.chronologyIntent) return 0
    if (input.sequence === undefined || input.latestSequence <= 1) return 0
    const ageRatio = Math.max(0, Math.min(1, (input.latestSequence - input.sequence) / input.latestSequence))
    return TEMPORAL_DECAY_MAX_BONUS * Math.exp(-TEMPORAL_DECAY_LAMBDA * ageRatio)
}
