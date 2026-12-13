import { describe, expect, it } from 'vitest'
import {
    cloneGenerationInfo,
    getSwipeGenerationInfos,
    restoreSelectedSwipeGenerationInfo,
    syncSelectedSwipeGenerationInfo,
    type ChatSwipeGenerationInfoMessage,
} from './chatSwipeGenerationInfo'

describe('chatSwipeGenerationInfo', () => {
    it('extracts a single-message generationInfo as swipe 0 metadata', () => {
        const gemini = { model: 'gemini-2.5-pro', generationId: 'gen-1', inputTokens: 100, outputTokens: 50 }
        const message: ChatSwipeGenerationInfoMessage = { generationInfo: gemini }

        const infos = getSwipeGenerationInfos(message, 1)

        expect(infos).toEqual([gemini])
        expect(infos[0]).not.toBe(gemini)
    })

    it('marks prior swipes as null when a legacy multi-swipe message has no swipeGenerationInfos', () => {
        const message: ChatSwipeGenerationInfoMessage = {
            swipes: ['first', 'second'],
            swipeId: 1,
            generationInfo: { model: 'glm-5.4', generationId: 'gen-2' },
        }

        expect(getSwipeGenerationInfos(message, 2)).toEqual([null, null])
    })

    it('restores the selected swipe generationInfo and isolates clones', () => {
        const gemini = { model: 'gemini-2.5-pro', generationId: 'gen-1', stageTiming: { stage1: 10, stage2: 20, stage3: 30, stage4: 5 } }
        const glm = { model: '[PM] OR-glm-5.4 (OpenRouter 2)', generationId: 'gen-2' }
        const message: ChatSwipeGenerationInfoMessage = {
            swipes: ['gemini reply', 'glm reply'],
            swipeId: 0,
            generationInfo: cloneGenerationInfo(glm) ?? undefined,
            swipeGenerationInfos: [gemini, glm],
        }

        expect(restoreSelectedSwipeGenerationInfo(message)).toBe(true)
        expect(message.generationInfo).toEqual(gemini)
        expect(message.generationInfo).not.toBe(gemini)

        message.generationInfo!.outputTokens = 999
        expect(message.swipeGenerationInfos![0]!.outputTokens).toBeUndefined()

        message.swipeId = 1
        expect(restoreSelectedSwipeGenerationInfo(message)).toBe(true)
        expect(message.generationInfo).toEqual(glm)
    })

    it('clears active generationInfo when switching to a legacy null swipe entry', () => {
        const message: ChatSwipeGenerationInfoMessage = {
            swipes: ['legacy-1', 'legacy-2', 'claude'],
            swipeId: 0,
            generationInfo: { model: 'claude-sonnet' },
            swipeGenerationInfos: [null, null, { model: 'claude-sonnet' }],
        }

        expect(restoreSelectedSwipeGenerationInfo(message)).toBe(false)
        expect(message.generationInfo).toBeUndefined()
    })

    it('leaves legacy messages without swipeGenerationInfos untouched on restore', () => {
        const legacyInfo = { model: 'glm-5.4' }
        const message: ChatSwipeGenerationInfoMessage = {
            swipes: ['a', 'b'],
            swipeId: 0,
            generationInfo: legacyInfo,
        }

        expect(restoreSelectedSwipeGenerationInfo(message)).toBe(false)
        expect(message.generationInfo).toBe(legacyInfo)
    })

    it('syncs in-place generationInfo updates into the active swipe slot', () => {
        const message: ChatSwipeGenerationInfoMessage = {
            swipes: ['a', 'b'],
            swipeId: 0,
            generationInfo: { model: 'claude-opus', generationId: 'gen-continued' },
            swipeGenerationInfos: [{ model: 'gemini-2.5-pro' }, { model: 'glm-5.4' }],
        }

        expect(syncSelectedSwipeGenerationInfo(message)).toBe(true)
        expect(message.swipeGenerationInfos).toEqual([
            { model: 'claude-opus', generationId: 'gen-continued' },
            { model: 'glm-5.4' },
        ])
    })
})
