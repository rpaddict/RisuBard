import { describe, expect, test } from 'vitest'
import { buildNAICharacterPrompts, isNAICharacterList, naiEmphasis } from './naiCharacterPrompts'

describe('naiCharacterPrompts', () => {
    test('converts SD emphasis while preserving escaped parentheses', () => {
        expect(naiEmphasis('1girl, (smile), \\(escaped\\)')).toBe('1girl, {smile}, (escaped)')
    })

    test('validates Lua character lists and rejects named-key objects', () => {
        expect(isNAICharacterList(undefined)).toBe(true)
        expect(isNAICharacterList([])).toBe(true)
        expect(isNAICharacterList({})).toBe(true)
        expect(isNAICharacterList({ bad: true })).toBe(false)
    })

    test('builds clamped character captions and auto-detects use_coords', () => {
        const res = buildNAICharacterPrompts({
            characters: [
                { prompt: '(hero)', negative: 'blurry', x: 0.3, y: 1.5 },
            ],
        })
        expect(res.useCoords).toBe(true)
        expect(res.posCharCaptions).toEqual([
            { char_caption: '{hero}', centers: [{ x: 0.3, y: 0.9 }] },
        ])
        expect(res.negCharCaptions).toEqual([
            { char_caption: 'blurry', centers: [{ x: 0.3, y: 0.9 }] },
        ])
        expect(res.characterPrompts?.[0]).toEqual({
            prompt: '{hero}',
            uc: 'blurry',
            center: { x: 0.3, y: 0.9 },
            enabled: true,
        })
    })
})
