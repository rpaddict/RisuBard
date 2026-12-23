import { describe, expect, it, vi } from 'vitest'
import { selectEmotionWithDecisions } from './emotionDecision'
import { normalizeRisuBardSourceRerankerSettings, type SourceRerankerFetch } from '../risubard/sourceRerankerApi'

const googleSettings = (() => {
    const base = normalizeRisuBardSourceRerankerSettings(undefined)
    return {
        ...base,
        method: 'decisions' as const,
        decisionsProvider: 'google' as const,
        decisionsProfiles: {
            ...base.decisionsProfiles,
            google: { url: '', key: 'test-key', model: 'gemini-decision-2', minScore: 0.3 },
        },
    }
})()

describe('selectEmotionWithDecisions', () => {
    it('selects the best matching emotion and gently penalizes repeating the exact last emotion', async () => {
        const emotions = ['happy', 'sad', 'angry', 'surprised']
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: {
                answers: {
                    emotion: {
                        type: 'choice',
                        probabilities: { e0: 0.52, e3: 0.48 },
                    },
                },
            },
        }))

        const fresh = await selectEmotionWithDecisions({
            replyText: '정말 믿을 수 없어! 눈이 휘둥그레졌다.',
            emotionList: emotions,
            recentEmotions: ['sad'],
            settings: googleSettings,
            fetcher,
        })
        expect(fresh).toBe('happy')

        // Repeating 'happy' gets penalized (0.52 * 0.85 = 0.442 < 0.48), letting 'surprised' win.
        const varied = await selectEmotionWithDecisions({
            replyText: '정말 믿을 수 없어! 눈이 휘둥그레졌다.',
            emotionList: emotions,
            recentEmotions: ['happy'],
            settings: googleSettings,
            fetcher,
        })
        expect(varied).toBe('surprised')
    })
})
