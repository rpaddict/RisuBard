import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

const chatSource = readFileSync(resolve(process.cwd(), 'src/lib/ChatScreens/Chat.svelte'), 'utf8')
const chatsSource = readFileSync(resolve(process.cwd(), 'src/lib/ChatScreens/Chats.svelte'), 'utf8')

describe('last-message display sync across message additions', () => {
    test('Chats.svelte updates totalLength on existing mounted Chat instances', () => {
        expect(chatsSource).toContain('updateTotalLength?: (totalLength: number) => void')
        expect(chatsSource).toContain('mountInstances.get(currentHash)?.updateTotalLength?.(messages.length)')
    })

    test('Chat.svelte refreshes tail-window messages when totalLength changes', () => {
        const fnStart = chatSource.indexOf('export function updateTotalLength(')
        expect(fnStart).toBeGreaterThan(-1)
        const fnSlice = chatSource.slice(fnStart, fnStart + 420)
        expect(fnSlice).toContain('if (totalLength === nextTotalLength) return')
        expect(fnSlice).toContain('totalLength = nextTotalLength')
        expect(fnSlice).toContain('idx > prevTotalLength - 6 || idx > nextTotalLength - 6')
        expect(fnSlice).toContain('updateDisplayedMessage()')
        expect(chatSource).toContain('reloadKey={`${totalLengthPointer}|${chatReloadPointer}`}')
    })
})
