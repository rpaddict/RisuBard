import { describe, expect, it, vi } from 'vitest'
import { createPainterChatData, createPainterSettings, painterGenerationSettings, resolvePainterGenerationSettings } from './types'
import { evaluatePainterSceneSuggestion } from './decisionSuggest'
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

describe('scene suggestion settings at reply time', () => {
    const on = painterGenerationSettings({ ...createPainterSettings(), decisionSuggestEnabled: true })
    const off = { ...on, decisionSuggestEnabled: false }

    it('uses global defaults before Painter opens and ignores stale chat flags in global mode', () => {
        expect(resolvePainterGenerationSettings(undefined, undefined, on)?.decisionSuggestEnabled).toBe(true)
        const chat = createPainterChatData()
        chat.settings.decisionSuggestEnabled = true
        expect(resolvePainterGenerationSettings(chat, undefined, off)?.decisionSuggestEnabled).toBe(false)
    })

    it('respects bot pins and does not fall through to global when a local flag is absent', () => {
        const chat = createPainterChatData()
        chat.settingsScope = 'chat'
        chat.settings.decisionSuggestEnabled = true
        expect(resolvePainterGenerationSettings(chat, off, on)?.decisionSuggestEnabled).toBe(false)
        delete chat.settings.decisionSuggestEnabled
        expect(resolvePainterGenerationSettings(chat, undefined, on)?.decisionSuggestEnabled).toBeFalsy()
        delete chat.settingsScope
        expect(resolvePainterGenerationSettings(chat, undefined, on)?.decisionSuggestEnabled).toBeFalsy()
    })
})

describe('evaluatePainterSceneSuggestion', () => {
    it('returns a suggestion with shot hint when worth_illustrating meets threshold', async () => {
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: {
                answers: {
                    worth_illustrating: { type: 'noul', noul: 0.86 },
                    shot_hint: { type: 'choice', probabilities: { wide_scene: 0.72, medium: 0.2 } },
                },
            },
        }))
        const result = await evaluatePainterSceneSuggestion({
            characterId: 'char-1',
            chatId: 'chat-1',
            messageId: 'msg-10',
            replyText: '거대한 성당의 스테인드글라스가 붉은 노을빛을 받아 바닥 전체를 핏빛으로 물들이며 두 사람의 그림자가 길게 늘어졌다.',
            settings: googleSettings,
            fetcher,
        })

        expect(result).not.toBeNull()
        expect(result?.shotHint).toBe('wide_scene')
        expect(result?.shotLabel).toBe('와이드 배경')
        expect(result?.score).toBe(0.86)
    })

    it('returns null for routine dialogue below threshold', async () => {
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: {
                answers: {
                    worth_illustrating: { type: 'noul', noul: 0.22 },
                    shot_hint: { type: 'choice', probabilities: { none: 0.9 } },
                },
            },
        }))
        const result = await evaluatePainterSceneSuggestion({
            characterId: 'char-1',
            chatId: 'chat-1',
            messageId: 'msg-11',
            replyText: '그냥 알겠다고 대답하고 내일 아침에 다시 이야기하기로 하며 각자 방으로 돌아갔다.',
            settings: googleSettings,
            fetcher,
        })
        expect(result).toBeNull()
    })
})
