const MULTILINE_THRESHOLD_PX = 50
const DEFAULT_SINGLE_LINE_HEIGHT_PX = 44

const MONOTONIC_INSERT_TYPES = new Set([
    'insertText',
    'insertCompositionText',
    'insertLineBreak',
    'insertParagraph',
])

export interface ComposerAutoSizeState {
    multiline: boolean
    inputHeight: string
    inputOverflow: boolean
    singleLineHeight: number | null
    currentHeightPx: number | null
    lastValue: string
    lastElement: HTMLTextAreaElement | null
}

export interface ComposerAutoSizeOptions {
    value: string
    maxHeightPx: number
    inputType?: string
    forceMeasure?: boolean
}

export function createComposerAutoSizeState(): ComposerAutoSizeState {
    return {
        multiline: false,
        inputHeight: `${DEFAULT_SINGLE_LINE_HEIGHT_PX}px`,
        inputOverflow: false,
        singleLineHeight: null,
        currentHeightPx: null,
        lastValue: '',
        lastElement: null,
    }
}

function applyHeight(el: HTMLTextAreaElement, state: ComposerAutoSizeState, heightPx: number, overflow: boolean) {
    const nextHeight = `${heightPx}px`
    state.inputOverflow = overflow
    if (state.currentHeightPx !== heightPx || el.style.height !== nextHeight) {
        el.style.height = nextHeight
        state.currentHeightPx = heightPx
    }
    if (state.inputHeight !== nextHeight) {
        state.inputHeight = nextHeight
    }
}

function measureScrollHeightFromZero(el: HTMLTextAreaElement, cssWidth?: string): number {
    const prevWidth = el.style.width
    el.style.height = '0'
    if (cssWidth) {
        el.style.width = cssWidth
    }
    const measured = el.scrollHeight
    if (cssWidth) {
        el.style.width = prevWidth
    }
    return measured
}

/**
 * Updates the chat composer textarea's height and Gemini-style multiline latch
 * with minimal synchronous layout work:
 * - Single-line typing at baseline height does 0 style writes and 1 scrollHeight read.
 * - Multiline monotonic typing avoids resetting `height = '0'` on every keystroke.
 * - Clearing back to empty reuses the cached single-line height with 0 reflows.
 */
export function updateComposerAutoSize(
    el: HTMLTextAreaElement,
    state: ComposerAutoSizeState,
    options: ComposerAutoSizeOptions,
): ComposerAutoSizeState {
    const { value, maxHeightPx, inputType } = options
    const elementChanged = state.lastElement !== el
    const forceMeasure = Boolean(options.forceMeasure || elementChanged)

    if (elementChanged) {
        state.lastElement = el
        state.singleLineHeight = null
        state.currentHeightPx = null
    }

    if (value === '') {
        state.multiline = false
        if (state.singleLineHeight === null) {
            const measured = measureScrollHeightFromZero(el)
            if (measured > 0) {
                state.singleLineHeight = measured
            }
        }
        const targetPx = Math.min(state.singleLineHeight ?? DEFAULT_SINGLE_LINE_HEIGHT_PX, maxHeightPx)
        applyHeight(el, state, targetPx, false)
        state.lastValue = ''
        return state
    }

    if (!state.multiline) {
        const atBaselineSingleLine = !forceMeasure
            && state.currentHeightPx !== null
            && state.singleLineHeight !== null
            && state.currentHeightPx <= state.singleLineHeight

        const sh = atBaselineSingleLine
            ? el.scrollHeight
            : measureScrollHeightFromZero(el)

        if (sh <= 0) {
            state.lastValue = value
            return state
        }

        if (sh > MULTILINE_THRESHOLD_PX) {
            state.multiline = true
            // Measure once at 100% width so the height matches the upcoming `basis-full` layout.
            const multiSh = measureScrollHeightFromZero(el, '100%')
            const effectiveSh = multiSh > 0 ? multiSh : sh
            const targetPx = Math.min(effectiveSh, maxHeightPx)
            applyHeight(el, state, targetPx, effectiveSh > maxHeightPx)
            state.lastValue = value
            return state
        }

        if (atBaselineSingleLine && sh <= state.currentHeightPx!) {
            // Text still fits inside the single-line height: zero style writes needed.
            state.inputOverflow = false
            state.lastValue = value
            return state
        }

        const targetPx = Math.min(sh, maxHeightPx)
        applyHeight(el, state, targetPx, sh > maxHeightPx)
        state.lastValue = value
        return state
    }

    // Multiline mode: textarea already spans `basis-full` (100% width).
    const isMonotonicInsert = !forceMeasure
        && state.currentHeightPx !== null
        && value.length >= state.lastValue.length
        && (
            (inputType !== undefined && MONOTONIC_INSERT_TYPES.has(inputType))
            || (inputType === undefined && state.lastValue !== '' && value.startsWith(state.lastValue))
        )

    if (isMonotonicInsert) {
        const sh = el.scrollHeight
        if (sh > state.currentHeightPx!) {
            const targetPx = Math.min(sh, maxHeightPx)
            applyHeight(el, state, targetPx, sh > maxHeightPx)
        }
        state.lastValue = value
        return state
    }

    const sh = measureScrollHeightFromZero(el)
    if (sh > 0) {
        const targetPx = Math.min(sh, maxHeightPx)
        applyHeight(el, state, targetPx, sh > maxHeightPx)
    }
    state.lastValue = value
    return state
}
