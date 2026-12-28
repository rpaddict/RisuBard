import { describe, expect, test } from 'vitest'
import {
    applyGPT56ChatCachePoints,
    getGPT56PromptCacheKey,
    isGPT56Model,
} from './promptCache'

describe('GPT-5.6 explicit prompt cache points', () => {
    test('detects gpt-5.6 and variants only', () => {
        expect(isGPT56Model('gpt-5.6')).toBe(true)
        expect(isGPT56Model('gpt-5.6-luna')).toBe(true)
        expect(isGPT56Model('gpt-5.5')).toBe(false)
    })

    test('converts cachePoint string messages to explicit cache breakpoint blocks for GPT-5.6', () => {
        const result = applyGPT56ChatCachePoints([
            { role: 'system', content: 'sys', cachePoint: true },
            { role: 'user', content: 'hi' },
        ], 'gpt-5.6')

        expect(result).toEqual([
            {
                role: 'system',
                content: [{ type: 'text', text: 'sys', prompt_cache_breakpoint: { mode: 'explicit' } }],
            },
            { role: 'user', content: 'hi' },
        ])
        expect(getGPT56PromptCacheKey('gpt-5.6', result, 'chat-123')).toBe('chat-123')
    })

    test('strips cachePoint without mutating content for non-GPT-5.6 models', () => {
        const result = applyGPT56ChatCachePoints([
            { role: 'system', content: 'sys', cachePoint: true },
        ], 'gpt-5.4')

        expect(result).toEqual([{ role: 'system', content: 'sys' }])
        expect(getGPT56PromptCacheKey('gpt-5.4', result, 'chat-123')).toBeUndefined()
    })
})
