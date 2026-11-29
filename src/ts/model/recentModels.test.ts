import { beforeEach, describe, expect, test } from 'vitest'
import {
    DEFAULT_MAX_RECENT_MODELS,
    MAX_RECENT_MODELS,
    MIN_RECENT_MODELS,
    RECENT_MODELS_STORAGE_KEY,
    normalizeRecentModelLimit,
    readRecentModels,
    recordRecentModel,
} from './recentModels'

describe('recentModels', () => {
    beforeEach(() => {
        localStorage.clear()
    })

    test('defaults limit to 5 and normalizes bounds', () => {
        expect(DEFAULT_MAX_RECENT_MODELS).toBe(5)
        expect(normalizeRecentModelLimit(undefined)).toBe(5)
        expect(normalizeRecentModelLimit(0)).toBe(MIN_RECENT_MODELS)
        expect(normalizeRecentModelLimit(99)).toBe(MAX_RECENT_MODELS)
        expect(normalizeRecentModelLimit(7.8)).toBe(7)
    })

    test('tracks main and sub model history independently', () => {
        recordRecentModel('main', 'claude-sonnet')
        recordRecentModel('main', 'gpt-5')
        recordRecentModel('sub', 'gemini-flash')

        expect(readRecentModels('main')).toEqual(['gpt-5', 'claude-sonnet'])
        expect(readRecentModels('sub')).toEqual(['gemini-flash'])
    })

    test('moves re-selected model to the front without duplicating', () => {
        recordRecentModel('main', 'model-a')
        recordRecentModel('main', 'model-b')
        recordRecentModel('main', 'model-c')
        recordRecentModel('main', 'model-a')

        expect(readRecentModels('main')).toEqual(['model-a', 'model-c', 'model-b'])
    })

    test('slices displayed list by requested limit while retaining up to max stored models', () => {
        for (let i = 1; i <= 8; i++) {
            recordRecentModel('main', `model-${i}`)
        }

        expect(readRecentModels('main')).toEqual(['model-8', 'model-7', 'model-6', 'model-5', 'model-4'])
        expect(readRecentModels('main', 7)).toHaveLength(7)
        expect(readRecentModels('main', 3)).toEqual(['model-8', 'model-7', 'model-6'])
    })

    test('ignores empty values and recovers from corrupted storage', () => {
        localStorage.setItem(RECENT_MODELS_STORAGE_KEY, '{invalid-json')
        expect(readRecentModels('main')).toEqual([])

        expect(recordRecentModel('main', '   ')).toEqual([])
        expect(recordRecentModel('sub', 'gemini-flash')).toEqual(['gemini-flash'])
    })
})
