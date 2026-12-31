import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createComposerAutoSizeState, updateComposerAutoSize } from './composerAutoSize'

function createFakeTextarea(computeContentHeight: (value: string, width: string) => number) {
    let value = ''
    let styleHeight = ''
    let styleWidth = ''
    const heightWrites: string[] = []
    const widthWrites: string[] = []
    let scrollHeightReads = 0

    const style = {
        get height() { return styleHeight },
        set height(next: string) {
            styleHeight = next
            heightWrites.push(next)
        },
        get width() { return styleWidth },
        set width(next: string) {
            styleWidth = next
            widthWrites.push(next)
        },
    }

    const el = {
        get value() { return value },
        set value(next: string) { value = next },
        style,
        get scrollHeight() {
            scrollHeightReads += 1
            const contentH = computeContentHeight(value, styleWidth)
            const explicitH = parseFloat(styleHeight) || 0
            // Real textareas return max(contentHeight, explicitClientHeight).
            return Math.max(contentH, explicitH)
        },
    } as unknown as HTMLTextAreaElement

    return {
        el,
        get heightWrites() { return heightWrites },
        get widthWrites() { return widthWrites },
        get scrollHeightReads() { return scrollHeightReads },
        resetCounters() {
            heightWrites.length = 0
            widthWrites.length = 0
            scrollHeightReads = 0
        },
    }
}

describe('composerAutoSize', () => {
    it('performs zero style mutations and a single scrollHeight read during normal single-line typing', () => {
        const fake = createFakeTextarea(() => 36)
        const state = createComposerAutoSizeState()

        // Initial mount with empty value caches single-line height once.
        updateComposerAutoSize(fake.el, state, { value: '', maxHeightPx: 500 })
        expect(state.inputHeight).toBe('36px')
        expect(state.multiline).toBe(false)
        fake.resetCounters()

        for (const text of ['a', 'ab', 'abc', 'abcd', 'abcde']) {
            fake.el.value = text
            updateComposerAutoSize(fake.el, state, { value: text, maxHeightPx: 500, inputType: 'insertText' })
        }

        expect(fake.heightWrites).toEqual([])
        expect(fake.widthWrites).toEqual([])
        expect(fake.scrollHeightReads).toBe(5)
        expect(state.multiline).toBe(false)
        expect(state.inputHeight).toBe('36px')
    })

    it('latches into multiline when exceeding 50px, measures once at 100% width, and skips height=0 during multiline growth', () => {
        const state = createComposerAutoSizeState()
        const fake = createFakeTextarea((text, width) => {
            if (text.length === 0) return 36
            if (text.length <= 10) return 36
            if (state.multiline || width === '100%') {
                return text.length > 40 ? 84 : 60
            }
            return text.length > 40 ? 96 : 60
        })
        updateComposerAutoSize(fake.el, state, { value: '', maxHeightPx: 500 })
        fake.resetCounters()

        // Cross the 50px threshold -> latches multiline and measures once at 100% width.
        fake.el.value = '12345678901'
        updateComposerAutoSize(fake.el, state, { value: fake.el.value, maxHeightPx: 500, inputType: 'insertText' })
        expect(state.multiline).toBe(true)
        expect(state.inputHeight).toBe('60px')
        expect(fake.widthWrites).toEqual(['100%', ''])
        fake.resetCounters()

        // Continuing to type on the same multiline row does zero style writes.
        fake.el.value = '123456789012345'
        updateComposerAutoSize(fake.el, state, { value: fake.el.value, maxHeightPx: 500, inputType: 'insertText' })
        expect(fake.heightWrites).toEqual([])
        expect(fake.widthWrites).toEqual([])
        expect(fake.scrollHeightReads).toBe(1)

        // Growing onto a taller line updates height directly without height='0'.
        fake.el.value = 'x'.repeat(45)
        updateComposerAutoSize(fake.el, state, { value: fake.el.value, maxHeightPx: 500, inputType: 'insertText' })
        expect(state.inputHeight).toBe('84px')
        expect(fake.heightWrites).toEqual(['84px'])
        expect(fake.widthWrites).toEqual([])
    })

    it('shrinks on deletion in multiline mode and resets to cached single-line height on clear without reflow', () => {
        const fake = createFakeTextarea((text) => {
            if (text.length === 0) return 36
            if (text.length > 20) return 108
            return 60
        })
        const state = createComposerAutoSizeState()
        updateComposerAutoSize(fake.el, state, { value: '', maxHeightPx: 500 })

        fake.el.value = 'x'.repeat(30)
        updateComposerAutoSize(fake.el, state, { value: fake.el.value, maxHeightPx: 500, inputType: 'insertText' })
        expect(state.multiline).toBe(true)
        expect(state.inputHeight).toBe('108px')
        fake.resetCounters()

        // Deleting shrinks height cleanly via a single height='0' measure.
        fake.el.value = 'x'.repeat(10)
        updateComposerAutoSize(fake.el, state, { value: fake.el.value, maxHeightPx: 500, inputType: 'deleteContentBackward' })
        expect(state.multiline).toBe(true)
        expect(state.inputHeight).toBe('60px')
        expect(fake.heightWrites).toEqual(['0', '60px'])
        expect(fake.widthWrites).toEqual([])
        fake.resetCounters()

        // Clearing resets multiline latch and restores cached 36px with zero reflows.
        fake.el.value = ''
        updateComposerAutoSize(fake.el, state, { value: '', maxHeightPx: 500, inputType: 'deleteContentBackward' })
        expect(state.multiline).toBe(false)
        expect(state.inputHeight).toBe('36px')
        expect(fake.scrollHeightReads).toBe(0)
        expect(fake.heightWrites).toEqual(['36px'])
    })

    it('clamps height to maxHeightPx and sets inputOverflow', () => {
        const fake = createFakeTextarea((text) => (text.length === 0 ? 36 : 420))
        const state = createComposerAutoSizeState()
        updateComposerAutoSize(fake.el, state, { value: '', maxHeightPx: 300 })

        fake.el.value = 'long text'
        updateComposerAutoSize(fake.el, state, { value: fake.el.value, maxHeightPx: 300, inputType: 'insertText' })
        expect(state.multiline).toBe(true)
        expect(state.inputHeight).toBe('300px')
        expect(state.inputOverflow).toBe(true)
    })

    it('keeps DefaultChatScreen mount sizing untracked from messageInput and isolates textarea containment', () => {
        const source = readFileSync(resolve(process.cwd(), 'src/lib/ChatScreens/DefaultChatScreen.svelte'), 'utf8')
        expect(source).toContain('untrack(() => updateInputSizeAll(true))')
        expect(source).toContain('[contain:layout_style]')
        expect(source).toContain('oninput={(e)=>{updateInputSize(e);updateInputTransateMessage(false)}}')
    })
})
