import { writable } from 'svelte/store'
import {
    executeDecisionsApi,
    isDecisionsApiConfigured,
    readChoiceProbabilities,
    readDecisionScore,
    type SourceDecisionQuestion,
    type SourceDecisionsOptions,
    type SourceRerankerFetch,
} from '../risubard/decisionsClient'

export type PainterShotHint = 'closeup' | 'medium' | 'wide_scene' | 'action' | 'intimate' | 'none'

export interface PainterSceneSuggestion {
    characterId: string
    chatId: string
    messageId: string
    score: number
    shotHint: PainterShotHint
    shotLabel: string
    excerpt: string
    fullText: string
    createdAt: number
}

const SHOT_CRITERIA: Record<PainterShotHint, string> = {
    closeup: 'Close-up portrait focusing on facial expression, gaze, or a small held object',
    medium: 'Medium shot showing upper bodies and direct interaction between characters',
    wide_scene: 'Wide establishing shot emphasizing a new location, scenery, or dramatic atmosphere',
    action: 'Dynamic action pose, combat, movement, or dramatic confrontation',
    intimate: 'Close emotional or tender physical moment between characters',
    none: 'No strong visual framing stands out',
}

const SHOT_LABELS_KO: Record<PainterShotHint, string> = {
    closeup: '클로즈업',
    medium: '미디엄 샷',
    wide_scene: '와이드 배경',
    action: '액션 구도',
    intimate: '친밀한 구도',
    none: '자유 구도',
}

export const PAINTER_SUGGEST_MIN_SCORE = 0.7

export const painterSceneSuggestion = writable<PainterSceneSuggestion | null>(null)

export function clearPainterSceneSuggestion(): void {
    painterSceneSuggestion.set(null)
}

export function buildPainterSuggestRequest(input: {
    replyText: string
    previousText?: string
}): { context: string; questions: Record<string, SourceDecisionQuestion> } {
    const sections = [
        input.previousText?.trim()
            ? `Previous context:\n${input.previousText.trim().slice(-800)}`
            : '',
        `Latest reply:\n${input.replyText.trim().slice(0, 2_400)}`,
    ].filter(Boolean)

    return {
        context: sections.join('\n\n'),
        questions: {
            worth_illustrating: {
                type: 'noul',
                instructions: 'Does the latest reply depict a vivid, visually memorable moment, distinct new setting, expressive emotional peak, or dramatic action that would make a great story illustration? Answer false for plain dialogue or routine transitions.',
            },
            shot_hint: {
                type: 'choice',
                instructions: 'Which framing best fits this scene if illustrated?',
                criteria: SHOT_CRITERIA,
            },
        },
    }
}

export async function evaluatePainterSceneSuggestion(input: {
    characterId: string
    chatId: string
    messageId: string
    replyText: string
    previousText?: string
    settings: unknown
    minScore?: number
    fetcher?: SourceRerankerFetch
    abortSignal?: AbortSignal
    options?: SourceDecisionsOptions
}): Promise<PainterSceneSuggestion | null> {
    const trimmed = input.replyText.trim()
    if (trimmed.length < 40) return null
    if (!input.fetcher && !isDecisionsApiConfigured(input.settings)) return null
    const req = buildPainterSuggestRequest({
        replyText: trimmed,
        previousText: input.previousText,
    })
    const { answers } = await executeDecisionsApi({
        context: req.context,
        questions: req.questions,
        settings: input.settings,
        logPurpose: 'bard-painter-suggest',
        logSource: 'other',
        fetcher: input.fetcher,
        abortSignal: input.abortSignal,
        options: input.options,
    })
    const score = readDecisionScore(answers.worth_illustrating) ?? 0
    const threshold = input.minScore ?? PAINTER_SUGGEST_MIN_SCORE
    if (score < threshold) return null

    const topShot = readChoiceProbabilities(answers.shot_hint)[0]?.[0] as PainterShotHint | undefined
    const shotHint: PainterShotHint = topShot && topShot in SHOT_CRITERIA ? topShot : 'none'
    const normalizedText = trimmed.replace(/\s+/gu, ' ')
    return {
        characterId: input.characterId,
        chatId: input.chatId,
        messageId: input.messageId,
        score,
        shotHint,
        shotLabel: SHOT_LABELS_KO[shotHint],
        excerpt: normalizedText.length <= 120 ? normalizedText : `${normalizedText.slice(0, 119)}…`,
        fullText: trimmed,
        createdAt: Date.now(),
    }
}

export async function triggerPainterSceneSuggestion(input: {
    characterId: string
    chatId: string
    messageId: string
    replyText: string
    previousText?: string
    settings: unknown
}): Promise<void> {
    try {
        const suggestion = await evaluatePainterSceneSuggestion(input)
        if (suggestion) {
            painterSceneSuggestion.set(suggestion)
        }
    }
    catch (error) {
        console.warn('[BardPainter Suggest]', error)
    }
}
