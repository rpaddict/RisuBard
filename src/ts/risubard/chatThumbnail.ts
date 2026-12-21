/** Curated emoji palette for sidebar chat list thumbnail tiles. */
export const CHAT_THUMBNAIL_EMOJIS: readonly string[] = [
    '💬', '✨', '❤️', '🔥', '⭐', '🌙', '☀️', '🌸',
    '🌹', '🍀', '🦋', '🐾', '🎭', '👑', '⚔️', '🛡️',
    '🔮', '📜', '📖', '🎵', '🎬', '🎮', '☕', '🍷',
    '🍰', '🕯️', '💌', '🗝️', '💎', '🧭', '🚀', '🛸',
    '🏰', '🌊', '❄️', '⚡', '🌈', '🩸', '🖤', '💜',
    '💙', '💚', '💛', '🧡', '🩷', '🤍', '😊', '😢',
    '😡', '😱', '🥰', '😏', '😈', '👻', '🤖', '🦊',
]

/** Extracts a short display monogram when a chat has neither emoji nor avatar image. */
export function resolveChatInitial(name: string | undefined): string {
    const trimmed = (name ?? '').trim()
    if (!trimmed) return '?'
    const chars = Array.from(trimmed)
    return chars.slice(0, 2).join('')
}

function splitGraphemes(text: string): string[] {
    if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
        const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        return Array.from(segmenter.segment(text), ({ segment }) => segment)
    }
    return Array.from(text)
}

/** Normalizes a custom emoji input to a single grapheme (or empty string). */
export function normalizeThumbnailEmoji(raw: string | undefined): string {
    const trimmed = (raw ?? '').trim()
    if (!trimmed) return ''
    for (const segment of splitGraphemes(trimmed)) {
        if (segment.trim()) return segment
    }
    return ''
}
