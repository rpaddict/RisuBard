import { describe, expect, test } from 'vitest'
import { CHAT_THUMBNAIL_EMOJIS, normalizeThumbnailEmoji, resolveChatInitial } from './chatThumbnail'

describe('chatThumbnail', () => {
    test('provides a non-empty unique emoji palette', () => {
        expect(CHAT_THUMBNAIL_EMOJIS.length).toBeGreaterThanOrEqual(40)
        expect(new Set(CHAT_THUMBNAIL_EMOJIS).size).toBe(CHAT_THUMBNAIL_EMOJIS.length)
    })

    test('extracts up to two display characters for monogram fallbacks', () => {
        expect(resolveChatInitial('리쿠의 모험')).toBe('리쿠')
        expect(resolveChatInitial('  A  ')).toBe('A')
        expect(resolveChatInitial('')).toBe('?')
    })

    test('normalizes custom emoji input to a single grapheme', () => {
        expect(normalizeThumbnailEmoji('  🔥✨  ')).toBe('🔥')
        expect(normalizeThumbnailEmoji('   ')).toBe('')
        expect(normalizeThumbnailEmoji('⚔️')).toBe('⚔️')
    })
})
