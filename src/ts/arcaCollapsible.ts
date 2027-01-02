import {
    normalizeArcaChatFontSizePx,
    normalizeArcaChatParagraphSpacingPercent,
} from './arcaChatSaverSettings'

export interface ArcaCollapsibleBodySplit {
    collapsible: boolean
    previewHtml: string
    remainderHtml: string
    hasDecoratedWrapper: boolean
}

interface UnwrappedLayer {
    tagName: string
    styleAttr: string
    isDecorated: boolean
}

const UNWRAPPABLE_CONTAINER_TAGS = new Set(['DIV', 'SECTION', 'ARTICLE', 'MAIN', 'ASIDE'])
const PREVIEW_TARGET_CHARS = 180
const PREVIEW_MAX_BLOCKS = 2
const PREVIEW_MAX_HARD_BLOCKS = 3
const MIN_SEAM_GAP_PX = 12
const MIN_BR_SPLIT_CHARS = 120

export function resolveArcaCollapsibleSeamGapPx(
    fontSizePx?: number,
    paragraphSpacingPercent?: number,
): number {
    const fontSize = normalizeArcaChatFontSizePx(fontSizePx)
    const spacingPercent = normalizeArcaChatParagraphSpacingPercent(paragraphSpacingPercent)
    return Math.max(MIN_SEAM_GAP_PX, Math.round((fontSize * spacingPercent) / 100))
}

function getMeaningfulChildren(parent: HTMLElement): ChildNode[] {
    return Array.from(parent.childNodes).filter((node) => {
        if (node.nodeType === Node.COMMENT_NODE) return false
        if (node.nodeType === Node.TEXT_NODE) return Boolean(node.textContent?.trim())
        return true
    })
}

function isNonZeroCssLength(value: string): boolean {
    const trimmed = value.trim()
    return Boolean(trimmed && !/^0(?:\.0+)?(?:px|em|rem|%)?(?:\s+0(?:\.0+)?(?:px|em|rem|%)?)*$/i.test(trimmed))
}

function hasBoxDecoration(element: HTMLElement): boolean {
    const { style } = element
    return Boolean(
        style.background
        || style.backgroundColor
        || style.backgroundImage
        || style.border
        || style.borderTop
        || style.borderRight
        || style.borderBottom
        || style.borderLeft
        || style.boxShadow
        || isNonZeroCssLength(style.padding)
        || isNonZeroCssLength(style.paddingTop)
        || isNonZeroCssLength(style.paddingBottom)
        || isNonZeroCssLength(style.paddingLeft)
        || isNonZeroCssLength(style.paddingRight),
    )
}

function canUnwrapSingleChild(node: ChildNode): node is HTMLElement {
    if (!(node instanceof HTMLElement)) return false
    if (!UNWRAPPABLE_CONTAINER_TAGS.has(node.tagName)) return false
    const display = node.style.display.trim().toLowerCase()
    if (display.startsWith('table') || display.startsWith('inline')) return false
    return getMeaningfulChildren(node).length > 0
}

function visibleCharCount(node: Node): number {
    return Array.from(
        (node.textContent ?? '')
            .replace(/[\u180E\u200B-\u200D\u2060\uFEFF]/g, '')
            .replace(/\s+/g, ' ')
            .trim(),
    ).length
}

function hasImage(node: Node): boolean {
    return node instanceof HTMLElement
        && (node.tagName === 'IMG' || Boolean(node.querySelector('img, picture')))
}

function hasDetails(node: Node): boolean {
    return node instanceof HTMLElement
        && (node.tagName === 'DETAILS' || Boolean(node.querySelector('details')))
}

function splitSingleBrBlock(
    block: HTMLElement,
    ownerDocument: Document,
): [HTMLElement, HTMLElement] | null {
    if (block.tagName !== 'P' && block.tagName !== 'DIV') return null
    if (block.querySelector('details, table, img, picture')) return null
    if (visibleCharCount(block) < MIN_BR_SPLIT_CHARS) return null

    const lines: ChildNode[][] = [[]]
    for (const child of Array.from(block.childNodes)) {
        if (child instanceof HTMLBRElement) {
            lines.push([])
            continue
        }
        lines[lines.length - 1].push(child)
    }

    const nonEmptyLines = lines.filter((line) =>
        line.some((node) => node.nodeType !== Node.TEXT_NODE || Boolean(node.textContent?.trim())),
    )
    if (nonEmptyLines.length < 3) return null

    let previewLineCount = 0
    let previewChars = 0
    for (let index = 0; index < nonEmptyLines.length - 1; index++) {
        const lineChars = nonEmptyLines[index].reduce((sum, node) => sum + visibleCharCount(node), 0)
        if (previewLineCount > 0 && (previewChars >= PREVIEW_TARGET_CHARS || previewLineCount >= PREVIEW_MAX_BLOCKS)) {
            break
        }
        previewLineCount = index + 1
        previewChars += lineChars
    }

    if (previewLineCount === 0 || previewLineCount >= nonEmptyLines.length) return null

    const createPart = (segments: ChildNode[][]): HTMLElement => {
        const clone = ownerDocument.createElement(block.tagName.toLowerCase())
        const styleAttr = block.getAttribute('style')
        if (styleAttr) clone.setAttribute('style', styleAttr)
        segments.forEach((segment, index) => {
            if (index > 0) clone.appendChild(ownerDocument.createElement('br'))
            segment.forEach((node) => clone.appendChild(node.cloneNode(true)))
        })
        return clone
    }

    return [
        createPart(nonEmptyLines.slice(0, previewLineCount)),
        createPart(nonEmptyLines.slice(previewLineCount)),
    ]
}

function wrapNodes(
    nodes: readonly ChildNode[],
    layers: readonly UnwrappedLayer[],
    half: 'top' | 'bottom',
    seamGapPx: number,
    ownerDocument: Document,
): string {
    let currentNodes: ChildNode[] = nodes.map((node) => node.cloneNode(true) as ChildNode)
    for (let index = layers.length - 1; index >= 0; index--) {
        const layer = layers[index]
        const wrapper = ownerDocument.createElement(layer.tagName.toLowerCase())
        if (layer.styleAttr) {
            wrapper.setAttribute('style', layer.styleAttr)
        }
        if (layer.isDecorated) {
            if (half === 'top') {
                wrapper.style.borderBottom = '0'
                wrapper.style.borderBottomLeftRadius = '0'
                wrapper.style.borderBottomRightRadius = '0'
                wrapper.style.paddingBottom = `${seamGapPx}px`
            }
            else {
                wrapper.style.borderTop = '0'
                wrapper.style.borderTopLeftRadius = '0'
                wrapper.style.borderTopRightRadius = '0'
                wrapper.style.paddingTop = '0'
            }
        }
        currentNodes.forEach((node) => wrapper.appendChild(node))
        currentNodes = [wrapper]
    }
    const container = ownerDocument.createElement('div')
    currentNodes.forEach((node) => container.appendChild(node))
    return container.innerHTML
}

export function splitArcaResponsePreview(
    bodyHtml: string,
    seamGapPx = MIN_SEAM_GAP_PX,
): ArcaCollapsibleBodySplit {
    const trimmed = bodyHtml.trim()
    if (!trimmed || typeof document === 'undefined') {
        return { collapsible: false, previewHtml: bodyHtml, remainderHtml: '', hasDecoratedWrapper: false }
    }

    const root = document.createElement('div')
    root.innerHTML = trimmed

    const layers: UnwrappedLayer[] = []
    let current: HTMLElement = root
    let children = getMeaningfulChildren(current)

    while (children.length === 1 && canUnwrapSingleChild(children[0])) {
        const single = children[0]
        layers.push({
            tagName: single.tagName,
            styleAttr: single.getAttribute('style') ?? '',
            isDecorated: hasBoxDecoration(single),
        })
        current = single
        children = getMeaningfulChildren(current)
    }

    let previewNodes: ChildNode[]
    let remainderNodes: ChildNode[]

    if (children.length < 2) {
        const singleBlock = children[0]
        const brSplit = singleBlock instanceof HTMLElement
            ? splitSingleBrBlock(singleBlock, document)
            : null
        if (!brSplit) {
            return { collapsible: false, previewHtml: bodyHtml, remainderHtml: '', hasDecoratedWrapper: false }
        }
        previewNodes = [brSplit[0]]
        remainderNodes = [brSplit[1]]
    }
    else {
        let splitCount = 0
        let previewChars = 0
        let previewImages = 0

        for (let index = 0; index < children.length - 1; index++) {
            const block = children[index]
            if (hasDetails(block)) {
                break
            }
            const blockHasImage = hasImage(block)
            const chars = visibleCharCount(block)
            if (blockHasImage) {
                if (previewImages >= 1 || previewChars >= 60) {
                    break
                }
                splitCount = index + 1
                previewImages += 1
                previewChars += chars
                break
            }
            if (splitCount > 0) {
                if (previewChars >= PREVIEW_TARGET_CHARS) {
                    break
                }
                if (splitCount >= PREVIEW_MAX_BLOCKS && previewChars >= 80) {
                    break
                }
                if (splitCount >= PREVIEW_MAX_HARD_BLOCKS) {
                    break
                }
            }
            splitCount = index + 1
            previewChars += chars
        }

        if (splitCount === 0) {
            // Leading block contains a nested <details>, so keep only the card header in <summary>.
            return {
                collapsible: true,
                previewHtml: '',
                remainderHtml: bodyHtml,
                hasDecoratedWrapper: false,
            }
        }

        previewNodes = children.slice(0, splitCount)
        remainderNodes = children.slice(splitCount)
    }

    const previewClones = previewNodes.map((node) => node.cloneNode(true) as ChildNode)
    const lastPreviewNode = previewClones[previewClones.length - 1]
    if (lastPreviewNode instanceof HTMLElement) {
        lastPreviewNode.style.marginBottom = '0'
    }

    const remainderClones = remainderNodes.map((node) => node.cloneNode(true) as ChildNode)
    const firstRemainderNode = remainderClones[0]
    if (firstRemainderNode instanceof HTMLElement && !firstRemainderNode.style.marginTop) {
        firstRemainderNode.style.marginTop = '0'
    }

    const hasDecoratedWrapper = layers.some((layer) => layer.isDecorated)
    return {
        collapsible: true,
        previewHtml: wrapNodes(previewClones, layers, 'top', seamGapPx, document),
        remainderHtml: wrapNodes(remainderClones, layers, 'bottom', seamGapPx, document),
        hasDecoratedWrapper,
    }
}
