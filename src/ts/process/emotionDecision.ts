import {
    executeDecisionsApi,
    isDecisionsApiConfigured,
    readChoiceProbabilities,
    type SourceDecisionQuestion,
    type SourceDecisionsOptions,
    type SourceRerankerFetch,
} from '../risubard/decisionsClient'

const REPEAT_PENALTY_BASE = 0.85

export function buildEmotionDecisionRequest(input: {
    replyText: string
    emotionList: readonly string[]
    recentEmotions?: readonly string[]
}): { context: string; questions: Record<string, SourceDecisionQuestion>; emotions: string[] } {
    const emotions = input.emotionList
        .map((name) => name.trim())
        .filter((name, index, list) => name.length > 0 && list.indexOf(name) === index)
        .slice(0, 255)
    const recent = (input.recentEmotions ?? []).slice(-3).filter(Boolean)
    const sections = [
        recent.length > 0 ? `Recent emotions shown (avoid repeating unless clearly fitting): ${recent.join(' -> ')}` : '',
        `Latest character reply:\n${input.replyText.trim().slice(-2_400)}`,
    ].filter(Boolean)

    const criteria: Record<string, string> = {}
    emotions.forEach((emotion, index) => {
        criteria[`e${index}`] = emotion
    })

    return {
        context: sections.join('\n\n'),
        questions: {
            emotion: {
                type: 'choice',
                instructions: 'Which single facial expression or emotion label best matches the character in the latest reply?',
                criteria,
            },
        },
        emotions,
    }
}

export function pickEmotionFromDecisionAnswers(
    answers: Record<string, unknown>,
    emotions: readonly string[],
    recentEmotions: readonly string[] = [],
): string | null {
    const pairs = readChoiceProbabilities(answers.emotion)
    if (pairs.length === 0) return null
    const latest = recentEmotions[recentEmotions.length - 1]
    const scored: Array<{ emotion: string; adjusted: number }> = []
    for (const [key, probability] of pairs) {
        const match = /^e(\d+)$/u.exec(key)
        if (!match) continue
        const emotion = emotions[Number(match[1])]
        if (!emotion) continue
        const multiplier = latest && emotion === latest ? REPEAT_PENALTY_BASE : 1
        scored.push({ emotion, adjusted: probability * multiplier })
    }
    scored.sort((left, right) => right.adjusted - left.adjusted)
    return scored[0]?.emotion ?? null
}

export async function selectEmotionWithDecisions(input: {
    replyText: string
    emotionList: readonly string[]
    recentEmotions?: readonly string[]
    settings: unknown
    fetcher?: SourceRerankerFetch
    abortSignal?: AbortSignal
    options?: SourceDecisionsOptions
}): Promise<string | null> {
    if (input.emotionList.length === 0 || !input.replyText.trim()) return null
    if (!input.fetcher && !isDecisionsApiConfigured(input.settings)) return null
    const req = buildEmotionDecisionRequest({
        replyText: input.replyText,
        emotionList: input.emotionList,
        recentEmotions: input.recentEmotions,
    })
    if (req.emotions.length === 0) return null
    const { answers } = await executeDecisionsApi({
        context: req.context,
        questions: req.questions,
        settings: input.settings,
        logPurpose: 'emotion-decision',
        logSource: 'other',
        fetcher: input.fetcher,
        abortSignal: input.abortSignal,
        options: input.options,
    })
    return pickEmotionFromDecisionAnswers(answers, req.emotions, input.recentEmotions)
}
