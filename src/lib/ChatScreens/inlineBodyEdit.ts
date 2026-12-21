// Lets the reader type straight into a rendered paragraph. The paragraph turns
// editable on click; leaving it writes the change back to the message source.
import { applyInlineEdit, findInlineAlignments, LOCKED_CHAR, type InlineAlignment } from 'src/ts/parser/inlineEdit'
import { isEditableBlockCandidate } from 'src/ts/parser/partialEdit'

const BLOCK_SELECTOR = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, dt, dd'
const INLINE_TAGS = new Set([
    'EM', 'STRONG', 'B', 'I', 'U', 'S', 'DEL', 'INS', 'MARK', 'SMALL', 'SUB', 'SUP',
    'SPAN', 'Q', 'FONT', 'CODE', 'ABBR', 'CITE', 'DFN', 'KBD', 'SAMP', 'VAR', 'TIME',
])
// Anything inside these is bot UI or script output, never plain prose.
const LOCKED_SELECTOR = [
    'table', 'details', 'summary', 'button', 'label', 'a', 'form', 'svg', 'pre', 'select',
    'textarea', 'input', 'img', 'video', 'audio', 'iframe', 'canvas', 'ruby',
    '[contenteditable="false"]', '[risu-btn]', '[risu-trigger]', '[risu-ctrl]',
    '[data-inlay-image-id]', '[data-inlay-id]', '.inlay-image-control',
].join(', ')

export interface InlineBodyEditOptions {
    root: HTMLElement
    /** Current message source. */
    getSource: () => string | null
    onCommit: (newSource: string) => void
    /** The edit touched something protected and was rolled back. */
    onRejected: () => void
}

interface Session {
    block: HTMLElement
    source: string
    alignment: InlineAlignment
    oldPlain: string
    originalHtml: string
    locked: Set<Element>
    lockAttrs: Map<Element, string | null>
    cleanup: () => void
    /** Undoes a temporary wrapper once the edit is saved or cancelled. */
    release?: () => void
}

function isLockedElement(el: Element): boolean {
    if (!INLINE_TAGS.has(el.tagName) && el.tagName !== 'BR' && el.tagName !== 'WBR') return true
    if (el.matches(LOCKED_SELECTOR)) return true
    // risu-mark only colors dialogue; other risu-* attributes make bot controls.
    if (Array.from(el.attributes).some(attr => attr.name.startsWith('risu-') && attr.name !== 'risu-mark')) return true
    const display = getComputedStyle(el).display
    if (display === 'none') return true
    if (el.tagName !== 'BR' && el.tagName !== 'WBR' && !el.hasAttribute('risu-mark')
        && display && display !== 'inline' && display !== 'contents') return true
    return false
}

/** `transparent` elements are paragraphs (and their containers) inside a multi-paragraph session. */
function collectLocked(block: HTMLElement, transparent?: Set<Element>): Set<Element> {
    const locked = new Set<Element>()
    const visit = (node: Element) => {
        for (const child of Array.from(node.children)) {
            if (!transparent?.has(child) && isLockedElement(child)) locked.add(child)
            else visit(child)
        }
    }
    visit(block)
    return locked
}

/** Fallback for inline-styled widget spans (`<span class="...">`) inside a paragraph when plain alignment fails. */
function collectExtraWidgetSpans(block: HTMLElement, baseLocked: Set<Element>, transparent?: Set<Element>): Set<Element> | null {
    const extra = new Set(baseLocked)
    let added = false
    const visit = (node: Element) => {
        for (const child of Array.from(node.children)) {
            if (extra.has(child)) continue
            if (!transparent?.has(child) && child.tagName === 'SPAN'
                && !child.hasAttribute('risu-mark') && !child.hasAttribute(WRAP_ATTR)
                && (child.classList.length > 0 || child.hasAttribute('style'))) {
                extra.add(child)
                added = true
            } else {
                visit(child)
            }
        }
    }
    visit(block)
    return added ? extra : null
}

const LINE_BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'DT', 'DD'])

function readNodesText(nodes: Node[], locked: Set<Element>): string {
    let out = ''
    const visit = (children: Node[]) => {
        for (const child of children) {
            if (child.nodeType === Node.TEXT_NODE) {
                out += (child as Text).data
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                const el = child as Element
                if (el.tagName === 'BR') out += '\n'
                else if (locked.has(el)) out += LOCKED_CHAR
                else {
                    // Paragraph breaks, and the line blocks some browsers wrap typed lines in.
                    if (LINE_BLOCK_TAGS.has(el.tagName) && out && !out.endsWith('\n')) out += '\n'
                    visit(Array.from(el.childNodes))
                }
            }
        }
    }
    visit(nodes)
    return out
}

/** Rendered text of a block, with each locked element as one placeholder. */
export function readBlockText(block: HTMLElement, locked: Set<Element>): string {
    return readNodesText(Array.from(block.childNodes), locked)
}

// A temporary wrapper that makes bare text, or several paragraphs, one editable element.
const WRAP_ATTR = 'data-inline-run'

/** One editable piece: a paragraph element, or a run of bare text (e.g. the line after an HTML image block). */
interface Unit {
    block: HTMLElement | null
    nodes: Node[]
}

function isInlineContent(el: Element): boolean {
    if (el.tagName === 'BR' || el.tagName === 'WBR') return true
    if (el.matches(BLOCK_SELECTOR)) return false
    if (getComputedStyle(el).display === 'contents') return false
    if (isLockedElement(el)) return false
    return Array.from(el.children).every(isInlineContent)
}

function textRuns(root: HTMLElement): Unit[] {
    const runs: Unit[] = []
    const visit = (container: Element) => {
        let current: Node[] = []
        const flush = () => {
            if (current.some(node => node.nodeType === Node.TEXT_NODE && (node as Text).data.trim()
                || node instanceof Element && (node.textContent ?? '').trim())) {
                runs.push({ block: null, nodes: current })
            }
            current = []
        }
        for (const child of Array.from(container.childNodes)) {
            if (child.nodeType === Node.TEXT_NODE) {
                current.push(child)
            } else if (child instanceof Element) {
                if (isInlineContent(child)) {
                    current.push(child)
                    continue
                }
                flush()
                if (child.matches(LOCKED_SELECTOR) || getComputedStyle(child).display === 'none') continue
                if (Array.from(child.attributes).some(attr => attr.name.startsWith('risu-') && attr.name !== 'risu-mark')) continue
                if (child.matches(BLOCK_SELECTOR) && isEditableBlockCandidate(child, root)) continue
                visit(child)
            }
        }
        flush()
    }
    visit(root)
    return runs
}

function editableUnits(root: HTMLElement): Unit[] {
    const units: Unit[] = [
        ...editableBlocks(root).map(block => ({ block, nodes: [block] as Node[] })),
        ...textRuns(root),
    ]
    return units.sort((a, b) =>
        a.nodes[0].compareDocumentPosition(b.nodes[0]) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
}

function unitContains(unit: Unit, node: Node): boolean {
    return unit.nodes.some(part => part === node || part.contains(node))
}

function unitText(unit: Unit): string {
    if (unit.block) return readBlockText(unit.block, collectLocked(unit.block))
    const locked = new Set<Element>()
    for (const node of unit.nodes) {
        if (!(node instanceof Element)) continue
        if (isLockedElement(node)) locked.add(node)
        else for (const el of collectLocked(node as HTMLElement)) locked.add(el)
    }
    return readNodesText(unit.nodes, locked)
}

function canAlignUnit(source: string, unit: Unit): boolean {
    const plain = unitText(unit)
    if (plain.trim() && findInlineAlignments(source, plain).length > 0) return true
    if (unit.block) {
        const extra = collectExtraWidgetSpans(unit.block, collectLocked(unit.block))
        if (extra) {
            const extraPlain = readBlockText(unit.block, extra)
            if (extraPlain.trim() && findInlineAlignments(source, extraPlain).length > 0) return true
        }
    }
    return false
}

function unitRange(unit: Unit): Range {
    const r = document.createRange()
    r.setStartBefore(unit.nodes[0])
    r.setEndAfter(unit.nodes[unit.nodes.length - 1])
    return r
}

function clippedRangeText(bounds: Range, selectionRange: Range): string {
    // DOM spec: START_TO_END compares this.end vs source.start; END_TO_START compares this.start vs source.end.
    if (selectionRange.compareBoundaryPoints(Range.START_TO_END, bounds) <= 0) return ''
    if (selectionRange.compareBoundaryPoints(Range.END_TO_START, bounds) >= 0) return ''
    const clipped = document.createRange()
    if (selectionRange.compareBoundaryPoints(Range.START_TO_START, bounds) > 0) {
        clipped.setStart(selectionRange.startContainer, selectionRange.startOffset)
    } else {
        clipped.setStart(bounds.startContainer, bounds.startOffset)
    }
    if (selectionRange.compareBoundaryPoints(Range.END_TO_END, bounds) < 0) {
        clipped.setEnd(selectionRange.endContainer, selectionRange.endOffset)
    } else {
        clipped.setEnd(bounds.endContainer, bounds.endOffset)
    }
    return clipped.toString()
}

function selectionTextInNode(node: Node, selectionRange: Range): string {
    const bounds = document.createRange()
    bounds.selectNodeContents(node)
    return clippedRangeText(bounds, selectionRange)
}

function unitHasSelectedText(unit: Unit, selectionRange: Range): boolean {
    return clippedRangeText(unitRange(unit), selectionRange).trim().length > 0
}

function isBackwardSelection(selection: Selection): boolean {
    if (!selection.anchorNode || !selection.focusNode) return false
    if (selection.anchorNode === selection.focusNode) return selection.anchorOffset > selection.focusOffset
    return Boolean(selection.anchorNode.compareDocumentPosition(selection.focusNode) & Node.DOCUMENT_POSITION_PRECEDING)
}

function isInsideLocked(node: Node, block: HTMLElement, locked: Set<Element>): boolean {
    for (let cur: Node | null = node; cur && cur !== block; cur = cur.parentNode) {
        if (cur instanceof Element && locked.has(cur)) return true
    }
    return false
}

function collectEditableTextNodes(block: HTMLElement, locked: Set<Element>): Text[] {
    const texts: Text[] = []
    const visit = (node: Node) => {
        for (const child of Array.from(node.childNodes)) {
            if (child.nodeType === Node.TEXT_NODE) {
                if ((child as Text).data.length > 0) texts.push(child as Text)
            } else if (child instanceof Element && !locked.has(child)) {
                visit(child)
            }
        }
    }
    visit(block)
    return texts
}

function edgeEditablePoint(block: HTMLElement, locked: Set<Element>, fromStart: boolean): readonly [Node, number] {
    const texts = collectEditableTextNodes(block, locked)
    const picked = fromStart
        ? texts.find(t => t.data.trim().length > 0) ?? texts[0]
        : [...texts].reverse().find(t => t.data.trim().length > 0) ?? texts[texts.length - 1]
    if (!picked) return [block, fromStart ? 0 : block.childNodes.length]
    return [picked, fromStart ? 0 : picked.data.length]
}

function clampBoundaryPoint(
    point: readonly [Node, number] | null,
    block: HTMLElement,
    locked: Set<Element>,
    fromStart: boolean,
): readonly [Node, number] {
    if (point && block.contains(point[0]) && !isInsideLocked(point[0], block, locked)) {
        if (point[0].nodeType === Node.TEXT_NODE) return point
        const texts = collectEditableTextNodes(block, locked)
        const probe = document.createRange()
        probe.setStart(point[0], point[1])
        probe.collapse(true)
        if (fromStart) {
            for (const text of texts) {
                const tr = document.createRange()
                tr.selectNodeContents(text)
                if (probe.compareBoundaryPoints(Range.END_TO_END, tr) < 0) return [text, 0]
            }
        } else {
            for (let k = texts.length - 1; k >= 0; k--) {
                const text = texts[k]
                const tr = document.createRange()
                tr.selectNodeContents(text)
                if (probe.compareBoundaryPoints(Range.START_TO_START, tr) > 0) return [text, text.data.length]
            }
        }
    }
    return edgeEditablePoint(block, locked, fromStart)
}

/** Moves the wrapper's children back out and rejoins text split around it. */
function unwrap(wrapper: HTMLElement) {
    const parent = wrapper.parentNode
    if (!parent) return
    const before = wrapper.previousSibling
    const after = wrapper.nextSibling
    wrapper.replaceWith(...Array.from(wrapper.childNodes))
    let node: Node | null = before ?? parent.firstChild
    while (node && node !== after) {
        const next: Node | null = node.nextSibling
        if (node.nodeType === Node.TEXT_NODE && next?.nodeType === Node.TEXT_NODE) {
            (node as Text).appendData((next as Text).data)
            next.parentNode?.removeChild(next)
            if (next === after) break
            continue
        }
        node = next
    }
}

function insideLockedAncestor(block: HTMLElement, root: HTMLElement): boolean {
    for (let el = block.parentElement; el && el !== root; el = el.parentElement) {
        if (el.matches(LOCKED_SELECTOR)) return true
    }
    return block.matches(LOCKED_SELECTOR)
}

function editableBlocks(root: HTMLElement): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR))
        .filter(block => isEditableBlockCandidate(block, root) && !insideLockedAncestor(block, root))
}

function pickAlignment(root: HTMLElement, block: HTMLElement, source: string, plain: string): InlineAlignment | null {
    const found = findInlineAlignments(source, plain)
    if (found.length <= 1) return found[0] ?? null
    // The same paragraph appears more than once: pair them up in order.
    const target = plain.trim()
    const twins = editableUnits(root).filter(other => unitText(other).trim() === target)
    if (twins.length !== found.length) return null
    const index = twins.findIndex(unit => unit.nodes.some(node => node === block || block.contains(node)))
    return found[index] ?? null
}

function caretRangeAt(x: number, y: number): Range | null {
    const doc = document as Document & {
        caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    }
    const pos = doc.caretPositionFromPoint?.(x, y)
    if (pos) {
        const range = document.createRange()
        range.setStart(pos.offsetNode, pos.offset)
        return range
    }
    return document.caretRangeFromPoint?.(x, y) ?? null
}

function caretNodeAt(x: number, y: number): Node | null {
    return caretRangeAt(x, y)?.startContainer ?? null
}

function placeCaret(x: number, y: number, block: HTMLElement): boolean {
    const range = caretRangeAt(x, y)
    if (!range || !block.contains(range.startContainer)) return false
    range.collapse(true)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
    return true
}

function collapseCaret(block: HTMLElement, toStart: boolean) {
    const range = document.createRange()
    range.selectNodeContents(block)
    range.collapse(toStart)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
}

/** Screen box of a collapsed caret; collapsed ranges often report no box of their own. */
function caretRect(range: Range): DOMRect | null {
    const own = range.getClientRects()
    if (own.length) return own[0]
    const node = range.startContainer
    const offset = range.startOffset
    if (node.nodeType === Node.TEXT_NODE) {
        const probe = document.createRange()
        const length = (node as Text).length
        if (!length) return null
        const from = offset < length ? offset : offset - 1
        probe.setStart(node, from)
        probe.setEnd(node, from + 1)
        const rects = probe.getClientRects()
        if (rects.length) return offset < length ? rects[0] : rects[rects.length - 1]
    } else if (node instanceof Element) {
        const child = node.childNodes[offset] ?? node.childNodes[offset - 1]
        if (child instanceof Element) return child.getBoundingClientRect()
        if (child?.nodeType === Node.TEXT_NODE) {
            const probe = document.createRange()
            probe.selectNodeContents(child)
            const rects = probe.getClientRects()
            if (rects.length) return child === node.childNodes[offset] ? rects[0] : rects[rects.length - 1]
        }
    }
    return null
}

/** Box of the first or last line of the block. */
function edgeLineRect(block: HTMLElement, first: boolean): DOMRect | null {
    const range = document.createRange()
    range.selectNodeContents(block)
    const rects = Array.from(range.getClientRects()).filter(rect => rect.height > 0)
    if (!rects.length) return null
    return first ? rects[0] : rects[rects.length - 1]
}

/** Only whitespace (which renders as nothing) between the caret and the block edge. */
function caretAtEdge(block: HTMLElement, caret: Range, start: boolean): boolean {
    const range = document.createRange()
    range.selectNodeContents(block)
    if (start) range.setEnd(caret.startContainer, caret.startOffset)
    else range.setStart(caret.startContainer, caret.startOffset)
    if (range.toString().trim()) return false
    const fragment = range.cloneContents()
    return !fragment.querySelector?.('*:not(br)')
}

/** The caret sits on the block's first (or last) visual line. */
function caretOnEdgeLine(block: HTMLElement, caret: Range, first: boolean): boolean {
    if (caretAtEdge(block, caret, first)) return true
    const rect = caretRect(caret)
    const line = edgeLineRect(block, first)
    if (!rect || !line) return false
    const middle = rect.top + rect.height / 2
    return middle >= line.top && middle <= line.bottom
}

export function createInlineBodyEditor(options: InlineBodyEditOptions) {
    let session: Session | null = null
    let clickHandledInTurn = false
    let cancelPendingDragUp: (() => void) | null = null

    function markClickHandled() {
        clickHandledInTurn = true
        queueMicrotask(() => { clickHandledInTurn = false })
    }

    function clearPendingDragUp() {
        cancelPendingDragUp?.()
        cancelPendingDragUp = null
    }

    function end(): Session | null {
        const current = session
        session = null
        current?.cleanup()
        return current
    }

    function cancel() {
        const current = end()
        if (current?.block.isConnected) current.block.innerHTML = current.originalHtml
        current?.release?.()
    }

    function commit() {
        const current = session
        if (!current) return
        const newPlain = readBlockText(current.block, current.locked)
        end()
        try {
            if (!current.block.isConnected) return
            if (newPlain === current.oldPlain) return
            const source = options.getSource()
            const next = source === current.source
                ? applyInlineEdit(source, current.alignment, current.oldPlain, newPlain)
                : null
            if (next === null) {
                current.block.innerHTML = current.originalHtml
                options.onRejected()
                return
            }
            if (next !== source) options.onCommit(next)
        } finally {
            current.release?.()
        }
    }

    function startUnit(unit: Unit, place: (block: HTMLElement, locked: Set<Element>) => void, preserveSelection = false): boolean {
        if (unit.block) return start(unit.block, place, { preserveSelection })
        return startWrapped(unit.nodes, 'span', place, undefined, preserveSelection)
    }

    /** Wraps sibling nodes in a temporary element and edits that element as one block. */
    function startWrapped(
        nodes: Node[],
        tag: 'span' | 'div',
        place: (block: HTMLElement, locked: Set<Element>) => void,
        transparent?: Set<Element>,
        preserveSelection = false,
    ): boolean {
        const wrapper = document.createElement(tag)
        wrapper.setAttribute(WRAP_ATTR, '')
        nodes[0].parentNode!.insertBefore(wrapper, nodes[0])
        wrapper.append(...nodes)
        if (start(wrapper, place, { transparent, release: () => unwrap(wrapper), preserveSelection })) return true
        unwrap(wrapper)
        return false
    }

    /**
     * Opens whatever editable prose a drag selection covers — single paragraph, bare text run
     * right next to an illustration/status widget, or multiple paragraphs — even when a drag
     * endpoint lands on an adjacent non-editable element or container gap.
     */
    function startFromSelection(selection: Selection): boolean {
        if (!selection.rangeCount || selection.isCollapsed) return false
        const range = selection.getRangeAt(0)
        const fullText = range.toString().trim()
        if (!fullText) return false
        if (selectionTextInNode(options.root, range).trim() !== fullText) return false

        const source = options.getSource()
        if (!source) return false

        const units = editableUnits(options.root)
        const touched = units.filter(unit => unitHasSelectedText(unit, range))
        while (touched.length && !canAlignUnit(source, touched[0])) touched.shift()
        while (touched.length && !canAlignUnit(source, touched[touched.length - 1])) touched.pop()
        if (!touched.length) return false

        const first = touched[0]
        const last = touched[touched.length - 1]
        const startNode = first.nodes[0]
        const endNode = last.nodes[last.nodes.length - 1]

        const scopeRange = document.createRange()
        scopeRange.setStartBefore(startNode)
        scopeRange.setEndAfter(endNode)
        const startInside = range.compareBoundaryPoints(Range.START_TO_START, scopeRange) > 0
        const endInside = range.compareBoundaryPoints(Range.END_TO_END, scopeRange) < 0
        const startPoint = startInside ? [range.startContainer, range.startOffset] as const : null
        const endPoint = endInside ? [range.endContainer, range.endOffset] as const : null
        const backward = isBackwardSelection(selection)

        const restoreSelection = (block: HTMLElement, locked: Set<Element>) => {
            let start = clampBoundaryPoint(startPoint, block, locked, true)
            let end = clampBoundaryPoint(endPoint, block, locked, false)
            const check = document.createRange()
            try {
                check.setStart(start[0], start[1])
                check.setEnd(end[0], end[1])
                if (check.collapsed) {
                    start = edgeEditablePoint(block, locked, true)
                    end = edgeEditablePoint(block, locked, false)
                }
            } catch {
                start = edgeEditablePoint(block, locked, true)
                end = edgeEditablePoint(block, locked, false)
            }
            const sel = window.getSelection()
            if (!sel) return
            if (backward) sel.setBaseAndExtent(end[0], end[1], start[0], start[1])
            else sel.setBaseAndExtent(start[0], start[1], end[0], end[1])
        }

        if (first === last) {
            return startUnit(first, restoreSelection, true)
        }

        const container = scopeRange.commonAncestorContainer
        if (!(container instanceof HTMLElement) || !options.root.contains(container)) return false
        if (insideLockedAncestor(container, options.root) && container !== options.root) return false
        const topChild = (node: Node) => {
            let current = node
            while (current.parentNode !== container) current = current.parentNode!
            return current
        }
        const nodes: Node[] = []
        for (let node: Node | null = topChild(startNode); node; node = node.nextSibling) {
            nodes.push(node)
            if (node === topChild(endNode)) break
        }
        // Editable paragraphs (and containers holding alignable bare runs) read as text;
        // non-alignable widgets between them stay locked.
        const transparent = new Set<Element>()
        for (const unit of units) {
            if (!nodes.some(node => unit.nodes.some(uNode => node === uNode || node.contains(uNode)))) continue
            if (!unit.block && !canAlignUnit(source, unit)) continue
            const base = unit.block ?? unit.nodes[0].parentElement
            for (let el: Element | null = base; el && el !== container; el = el.parentElement) transparent.add(el)
        }
        return startWrapped(nodes, 'div', restoreSelection, transparent, true)
    }

    /** Arrow keys past the first or last line continue in the neighboring paragraph. */
    function moveToNeighbor(from: HTMLElement, step: -1 | 1, x: number | null): boolean {
        const units = editableUnits(options.root).filter(unit => !unitContains(unit, from) && !from.contains(unit.nodes[0]))
        const candidates = step < 0
            ? units.filter(unit => from.compareDocumentPosition(unit.nodes[0]) & Node.DOCUMENT_POSITION_PRECEDING).reverse()
            : units.filter(unit => from.compareDocumentPosition(unit.nodes[0]) & Node.DOCUMENT_POSITION_FOLLOWING)
        if (!candidates.length) return false
        commit()
        for (const target of candidates) {
            const placed = startUnit(target, block => {
                block.scrollIntoView({ block: 'nearest' })
                const line = edgeLineRect(block, step > 0)
                if (x !== null && line && placeCaret(x, line.top + line.height / 2, block)) return
                collapseCaret(block, step > 0)
            })
            if (placed) return true
        }
        // No neighbor could be edited: stay in this paragraph.
        if (from.isConnected) start(from, block => collapseCaret(block, step < 0))
        return true
    }

    function start(
        block: HTMLElement,
        place: (block: HTMLElement, locked: Set<Element>) => void,
        extra: { transparent?: Set<Element>; release?: () => void; preserveSelection?: boolean } = {},
    ): boolean {
        const source = options.getSource()
        if (!source) return false
        let locked = collectLocked(block, extra.transparent)
        let oldPlain = readBlockText(block, locked)
        let alignment = oldPlain.trim() ? pickAlignment(options.root, block, source, oldPlain) : null
        if (!alignment) {
            const extraLocked = collectExtraWidgetSpans(block, locked, extra.transparent)
            if (extraLocked) {
                const nextPlain = readBlockText(block, extraLocked)
                const nextAlignment = nextPlain.trim() ? pickAlignment(options.root, block, source, nextPlain) : null
                if (nextAlignment) {
                    locked = extraLocked
                    oldPlain = nextPlain
                    alignment = nextAlignment
                }
            }
        }
        if (!alignment) return false

        const selection = window.getSelection()
        const kept = !extra.release && !extra.preserveSelection && selection && !selection.isCollapsed && block.contains(selection.anchorNode) && block.contains(selection.focusNode)
            ? selection.getRangeAt(0).cloneRange()
            : null
        const originalHtml = block.innerHTML
        const lockAttrs = new Map<Element, string | null>()
        for (const el of locked) {
            lockAttrs.set(el, el.getAttribute('contenteditable'))
            el.setAttribute('contenteditable', 'false')
        }
        // Not plaintext-only: Chrome forces pre-wrap there, so source line breaks the
        // page collapses would show up as blank lines and the text would jump.
        block.contentEditable = 'true'
        block.setAttribute('data-inline-editing', '')
        block.spellcheck = false

        const touchesLocked = (range: StaticRange | Range) => {
            const live = document.createRange()
            live.setStart(range.startContainer, range.startOffset)
            live.setEnd(range.endContainer, range.endOffset)
            for (const el of locked) if (el.isConnected && live.intersectsNode(el)) return true
            return false
        }
        const onBeforeInput = (e: InputEvent) => {
            // Only text is saved; bold or italic shortcuts would just vanish on save.
            if (e.inputType.startsWith('format')) {
                e.preventDefault()
                return
            }
            if (!locked.size) return
            const ranges = e.getTargetRanges?.() ?? []
            if (ranges.some(r => !r.collapsed && touchesLocked(r))) e.preventDefault()
        }
        const onInput = () => {
            // Fallback for browsers that report no target ranges.
            for (const el of locked) {
                if (!block.contains(el)) {
                    document.execCommand('undo')
                    return
                }
            }
        }
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                cancel()
            } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                e.stopPropagation()
                commit()
            } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
                && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing) {
                const sel = window.getSelection()
                if (!sel || !sel.rangeCount || !sel.isCollapsed) return
                const caret = sel.getRangeAt(0)
                if (!block.contains(caret.startContainer)) return
                const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft'
                const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown'
                const atEdge = vertical ? caretOnEdgeLine(block, caret, back) : caretAtEdge(block, caret, back)
                if (!atEdge) return
                const x = vertical ? caretRect(caret)?.left ?? null : null
                if (moveToNeighbor(block, back ? -1 : 1, x)) {
                    e.preventDefault()
                    e.stopPropagation()
                }
            }
        }
        const onFocusOut = (e: FocusEvent) => {
            if (e.relatedTarget instanceof Node && block.contains(e.relatedTarget)) return
            // Switching to another window keeps the caret here.
            if (!document.hasFocus()) return
            commit()
        }
        const onPaste = (e: ClipboardEvent) => {
            e.preventDefault()
            document.execCommand('insertText', false, e.clipboardData?.getData('text/plain') ?? '')
        }
        const onDrop = (e: DragEvent) => e.preventDefault()
        // The browser keeps a drag that starts here inside this paragraph. Once the
        // pointer leaves it, save this paragraph and extend the selection ourselves;
        // the click that ends the drag then opens everything selected.
        const onMouseDown = (e: MouseEvent) => {
            if (e.button !== 0) return
            const anchor = caretRangeAt(e.clientX, e.clientY)
            if (!anchor || !block.contains(anchor.startContainer)) return
            let anchorNode = anchor.startContainer
            let anchorOffset = anchor.startOffset
            let extending = false
            const onMove = (m: MouseEvent) => {
                if (m.type === 'mousemove' && !(m.buttons & 1)) return stop()
                const hit = caretRangeAt(m.clientX, m.clientY)
                if (!hit || !options.root.contains(hit.startContainer)) return
                if (!extending) {
                    if (block.contains(hit.startContainer)) return
                    extending = true
                    const prevSibling = block.hasAttribute(WRAP_ATTR) && anchorNode === block.firstChild
                        && anchorNode.nodeType === Node.TEXT_NODE && block.previousSibling?.nodeType === Node.TEXT_NODE
                        ? block.previousSibling as Text
                        : null
                    const prevLen = prevSibling?.data.length ?? 0
                    commit()
                    if (prevSibling && !anchorNode.isConnected && prevSibling.isConnected) {
                        anchorNode = prevSibling
                        anchorOffset += prevLen
                    }
                }
                if (!anchorNode.isConnected) return stop()
                window.getSelection()?.setBaseAndExtent(anchorNode, anchorOffset, hit.startContainer, hit.startOffset)
            }
            const stop = () => {
                document.removeEventListener('mousemove', onMove)
                document.removeEventListener('mouseup', onUp, true)
            }
            const onUp = (m: MouseEvent) => {
                onMove(m)
                stop()
                if (extending) {
                    queueMicrotask(() => {
                        if (!clickHandledInTurn && !session) handleSelectionClick()
                    })
                }
            }
            document.addEventListener('mousemove', onMove)
            document.addEventListener('mouseup', onUp, true)
        }

        block.addEventListener('beforeinput', onBeforeInput)
        block.addEventListener('input', onInput)
        block.addEventListener('keydown', onKeyDown)
        block.addEventListener('focusout', onFocusOut)
        block.addEventListener('paste', onPaste)
        block.addEventListener('drop', onDrop)
        block.addEventListener('mousedown', onMouseDown)

        session = {
            block,
            source,
            alignment,
            oldPlain,
            originalHtml,
            locked,
            lockAttrs,
            release: extra.release,
            cleanup: () => {
                block.removeEventListener('beforeinput', onBeforeInput)
                block.removeEventListener('input', onInput)
                block.removeEventListener('keydown', onKeyDown)
                block.removeEventListener('focusout', onFocusOut)
                block.removeEventListener('paste', onPaste)
                block.removeEventListener('drop', onDrop)
                block.removeEventListener('mousedown', onMouseDown)
                block.removeAttribute('contenteditable')
                block.removeAttribute('data-inline-editing')
                block.removeAttribute('spellcheck')
                for (const [el, value] of lockAttrs) {
                    if (value === null) el.removeAttribute('contenteditable')
                    else el.setAttribute('contenteditable', value)
                }
            },
        }

        block.focus({ preventScroll: true })
        if (kept) {
            window.getSelection()?.removeAllRanges()
            window.getSelection()?.addRange(kept)
        } else {
            place(block, locked)
        }
        return true
    }

    function handleSelectionClick(event?: MouseEvent): boolean {
        if (session && !session.block.isConnected) end()
        const target = event?.target instanceof Element ? event.target : null
        if (target?.closest('button, a, input, select, textarea, label, summary, [risu-trigger], [risu-btn]')) return false
        const selection = window.getSelection()
        if (!selection || selection.isCollapsed || !selection.rangeCount) return false
        if (session && session.block.contains(selection.anchorNode) && session.block.contains(selection.focusNode)) return true
        const range = selection.getRangeAt(0)
        const fullText = range.toString().trim()
        if (!fullText || selectionTextInNode(options.root, range).trim() !== fullText) return false
        if (session) commit()
        return startFromSelection(selection)
    }

    return {
        /** Tracks drags that start inside the message body and end outside it (e.g. card padding or footer). */
        handleMouseDown(event: MouseEvent) {
            if (event.button !== 0 || session) return
            clearPendingDragUp()
            const onUp = () => {
                clearPendingDragUp()
                queueMicrotask(() => {
                    if (!clickHandledInTurn && !session) handleSelectionClick()
                })
            }
            document.addEventListener('mouseup', onUp, true)
            cancelPendingDragUp = () => document.removeEventListener('mouseup', onUp, true)
        },
        handleSelectionClick,
        /** Returns true when the click belongs to inline editing and nothing else should handle it. */
        handleClick(event: MouseEvent): boolean {
            markClickHandled()
            if (session && !session.block.isConnected) end()
            const target = event.target instanceof Element ? event.target : null
            if (!target || !options.root.contains(target)) return false
            if (session?.block.contains(target)) return true
            const selection = window.getSelection()
            if (selection && !selection.isCollapsed && selection.rangeCount) {
                if (handleSelectionClick()) return true
            }
            if (target.closest(LOCKED_SELECTOR) && options.root.contains(target.closest(LOCKED_SELECTOR))) return false
            const place = (block: HTMLElement) => placeCaret(event.clientX, event.clientY, block)
            const block = target.closest<HTMLElement>(BLOCK_SELECTOR)
            if (block && options.root.contains(block)) {
                if (!isEditableBlockCandidate(block, options.root) || insideLockedAncestor(block, options.root)) return false
                if (session) commit()
                return start(block, place)
            }
            // Bare text, such as the line right after an HTML image block, has no paragraph element.
            const hit = caretNodeAt(event.clientX, event.clientY)
            if (!hit || !options.root.contains(hit)) return false
            if (session) commit()
            const run = textRuns(options.root).find(unit => unitContains(unit, hit))
            return run ? startUnit(run, place) : false
        },
        isEditing: () => session !== null,
        destroy() {
            clearPendingDragUp()
            commit()
        },
    }
}
