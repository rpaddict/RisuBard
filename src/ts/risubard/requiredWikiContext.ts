import type { ContextSource } from '../../../packages/risubard-core/src/contextCompiler'
import type { OpenAIChat } from '../process/index.svelte'
import { createNarrativeSourcesPrompt } from './narrativeContext'

type WikiBudget = { target: number; events: number; perSource: number; maximum: number }

export function reserveRequiredWikiBudget(budget: WikiBudget, sources: readonly ContextSource[]): WikiBudget | null {
    const maximum = budget.maximum - sources.reduce((sum, source) => sum + source.tokens, 0)
    // Required documents may use the whole retrieval budget; optional lookup then stops.
    // Inquiry settings have a 256-token minimum; never round the remaining budget up.
    if (maximum < 256) return null
    return { target: Math.min(budget.target, maximum), events: Math.min(budget.events, maximum),
        perSource: Math.min(budget.perSource, maximum), maximum }
}

export function isVolatileRequiredWikiSource(source: Pick<ContextSource, 'id'>): boolean {
    const normalized = source.id.replace(/\\/g, '/')
    return normalized.endsWith('/current-scene.md') || normalized.endsWith(':current-scene.md')
}

export function partitionRequiredWikiSources(sources: readonly ContextSource[]): {
    staticSources: ContextSource[]
    volatileSources: ContextSource[]
} {
    const staticSources: ContextSource[] = []
    const volatileSources: ContextSource[] = []
    for (const source of sources) {
        if (isVolatileRequiredWikiSource(source)) volatileSources.push(source)
        else staticSources.push(source)
    }
    return { staticSources, volatileSources }
}

export function createRequiredWikiMessage(sources: readonly ContextSource[], responseGuide = ''): OpenAIChat | null {
    if (!sources.length) return null
    return {
        role: 'system', removable: false,
        content: createNarrativeSourcesPrompt(sources, '', undefined, responseGuide)!,
        requestStatusSources: sources.map(source => ({
            kind: 'wiki', role: 'system', content: source.content,
            name: `항상 포함 / ${source.id.replace('narrative-memory:wiki:', '')}`,
        })),
    }
}
