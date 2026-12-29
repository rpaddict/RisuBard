import { describe, expect, test } from 'vitest'
import {
    createIncrementedCopyDisplayName,
    createNewChatDisplayName,
    createNumberedDisplayName,
    createUniqueDisplayName,
    normalizeDisplayName,
    normalizeNewChatNameMode,
} from './displayName'

describe('display names', () => {
    test('detects equivalent whitespace, case, and unicode names as collisions', () => {
        expect(normalizeDisplayName('  TANYA  ')).toBe(normalizeDisplayName('Tanya'))
        expect(createUniqueDisplayName('Tanya', [' tanya ', 'Tanya (2)', 'TANYA (3)']))
            .toBe('Tanya (4)')
    })

    test('keeps a self rename unchanged while avoiding another matching name', () => {
        expect(createUniqueDisplayName('Tanya', [
            { chaId: 'self', name: 'Tanya' },
            { chaId: 'other', name: 'tanya' },
        ], 'self')).toBe('Tanya (2)')
        expect(createUniqueDisplayName('Tanya', [{ chaId: 'self', name: 'Tanya' }], 'self'))
            .toBe('Tanya')
    })

    test('does not treat entries without an ID as the excluded entry', () => {
        expect(createUniqueDisplayName('Tanya', [{ name: 'Tanya' }])).toBe('Tanya (2)')
    })

    test('preserves a non-colliding display name exactly', () => {
        expect(createUniqueDisplayName('Tanya - imported', ['Tanya'])).toBe('Tanya - imported')
    })

    test('numbers new chat names from the persona name sequentially', () => {
        expect(createNumberedDisplayName('타쿠미', [])).toBe('타쿠미 1')
        expect(createNumberedDisplayName('타쿠미', [{ name: '타쿠미 1' }])).toBe('타쿠미 2')
        expect(createNumberedDisplayName('타쿠미', ['타쿠미 1', '타쿠미 2'])).toBe('타쿠미 3')
        expect(createNumberedDisplayName('  Tanya  ', ['tanya 1'])).toBe('Tanya 2')
        expect(createNumberedDisplayName('   ', [])).toBe('New Chat 1')
    })

    test('resolves new chat display names according to naming mode', () => {
        expect(normalizeNewChatNameMode('persona')).toBe('persona')
        expect(normalizeNewChatNameMode('new-chat')).toBe('new-chat')
        expect(normalizeNewChatNameMode('custom')).toBe('custom')
        expect(normalizeNewChatNameMode('invalid')).toBe('persona')
        expect(normalizeNewChatNameMode(undefined)).toBe('persona')

        let personaCalls = 0
        const resolvePersonaName = () => {
            personaCalls++
            return '타쿠미'
        }

        expect(createNewChatDisplayName({
            mode: 'persona',
            customName: '스토리',
            resolvePersonaName,
            existing: ['타쿠미 1'],
        })).toBe('타쿠미 2')
        expect(personaCalls).toBe(1)

        expect(createNewChatDisplayName({
            mode: 'new-chat',
            customName: '스토리',
            resolvePersonaName,
            existing: ['New Chat 1'],
        })).toBe('New Chat 2')
        expect(personaCalls).toBe(1)

        expect(createNewChatDisplayName({
            mode: 'custom',
            customName: '  스토리  ',
            resolvePersonaName,
            existing: ['스토리 1'],
        })).toBe('스토리 2')
        expect(personaCalls).toBe(1)

        expect(createNewChatDisplayName({
            mode: 'custom',
            customName: '   ',
            resolvePersonaName,
            existing: [],
        })).toBe('New Chat 1')
    })

    test('increments or appends trailing numbers when copying chats without adding Copy', () => {
        expect(createIncrementedCopyDisplayName('타쿠미 1', ['타쿠미 1'])).toBe('타쿠미 2')
        expect(createIncrementedCopyDisplayName('타쿠미 1', ['타쿠미 1', '타쿠미 2'])).toBe('타쿠미 3')
        expect(createIncrementedCopyDisplayName('타쿠미 3', ['타쿠미 3'])).toBe('타쿠미 4')
        expect(createIncrementedCopyDisplayName('타쿠미', ['타쿠미'])).toBe('타쿠미 2')
        expect(createIncrementedCopyDisplayName('타쿠미', ['타쿠미', '타쿠미 2'])).toBe('타쿠미 3')
        expect(createIncrementedCopyDisplayName('타쿠미 1 (Copy)', ['타쿠미 1', '타쿠미 1 (Copy)'])).toBe('타쿠미 2')
        expect(createIncrementedCopyDisplayName('타쿠미 (Copy 2)', ['타쿠미', '타쿠미 2'])).toBe('타쿠미 3')
        expect(createIncrementedCopyDisplayName('2026', ['2026'])).toBe('2026 2')
        expect(createIncrementedCopyDisplayName('타쿠미 1 (Branch)', ['타쿠미 1 (Branch)'])).toBe('타쿠미 1 (Branch) 2')
    })
})
