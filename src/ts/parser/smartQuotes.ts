import type MarkdownIt from 'markdown-it'

const QUOTE_TEST_RE = /['"]/
const QUOTE_RE = /['"]/g
const APOSTROPHE = '\u2019' /* ’ */

const RAW_HTML_TAGS = new Set(['style', 'script', 'textarea', 'pre', 'code', 'svg'])
const BLOCK_HTML_TAGS = new Set([
    'address', 'article', 'aside', 'blockquote', 'dd', 'details', 'dialog', 'div',
    'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2',
    'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li', 'main', 'nav', 'ol',
    'p', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
])

const MD_ASCII_PUNCT = new Set([
    0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2A, 0x2B, 0x2C, 0x2D, 0x2E, 0x2F,
    0x3A, 0x3B, 0x3C, 0x3D, 0x3E, 0x3F, 0x40,
    0x5B, 0x5C, 0x5D, 0x5E, 0x5F, 0x60,
    0x7B, 0x7C, 0x7D, 0x7E,
])
const UNICODE_PUNCT_RE = /\p{P}/u

function isWhiteSpace(code: number): boolean {
    if (code >= 0x2000 && code <= 0x200A) return true
    switch (code) {
        case 0x09:
        case 0x0A:
        case 0x0B:
        case 0x0C:
        case 0x0D:
        case 0x20:
        case 0xA0:
        case 0x1680:
        case 0x202F:
        case 0x205F:
        case 0x3000:
            return true
        default:
            return false
    }
}

function isPunctChar(code: number): boolean {
    return MD_ASCII_PUNCT.has(code) || UNICODE_PUNCT_RE.test(String.fromCharCode(code))
}

function isCjkChar(code: number): boolean {
    return (
        (code >= 0xAC00 && code <= 0xD7A3) || // Hangul Syllables
        (code >= 0x1100 && code <= 0x11FF) || // Hangul Jamo
        (code >= 0x3130 && code <= 0x318F) || // Hangul Compatibility Jamo
        (code >= 0x3040 && code <= 0x30FF) || // Hiragana & Katakana
        (code >= 0x4E00 && code <= 0x9FFF) || // CJK Unified Ideographs
        (code >= 0x3400 && code <= 0x4DBF)    // CJK Unified Ideographs Extension A
    )
}

function replaceAt(str: string, index: number, ch: string): string {
    return str.slice(0, index) + ch + str.slice(index + 1)
}

interface QuoteToken {
    type: string
    content: string
    level: number
    resetStack?: boolean
}

interface OpenQuote {
    token: number
    pos: number
    single: boolean
    level: number
}

function hasMatchingOpen(stack: OpenQuote[], isSingle: boolean, level: number): boolean {
    for (let j = stack.length - 1; j >= 0; j--) {
        if (stack[j].level < level) break
        if (stack[j].single === isSingle && stack[j].level === level) return true
    }
    return false
}

function processQuoteTokens(tokens: QuoteToken[], quotes: string | string[]): void {
    const stack: OpenQuote[] = []

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]

        if (token.resetStack) {
            stack.length = 0
            continue
        }

        const thisLevel = token.level
        let j = stack.length - 1
        for (; j >= 0; j--) {
            if (stack[j].level <= thisLevel) break
        }
        stack.length = j + 1

        if (token.type !== 'text') continue

        let text = token.content
        let pos = 0
        let max = text.length

        OUTER:
        while (pos < max) {
            QUOTE_RE.lastIndex = pos
            const t = QUOTE_RE.exec(text)
            if (!t) break

            let canOpen = true
            let canClose = true
            pos = t.index + 1
            const isSingle = t[0] === "'"

            // Previous character (default to space at line/HTML-tag boundary)
            let lastChar = 0x20
            if (t.index - 1 >= 0) {
                lastChar = text.charCodeAt(t.index - 1)
            } else {
                for (j = i - 1; j >= 0; j--) {
                    const prev = tokens[j]
                    if (prev.type === 'softbreak' || prev.type === 'hardbreak' || prev.type === 'html_inline' || prev.resetStack) {
                        break
                    }
                    if (!prev.content) continue
                    lastChar = prev.content.charCodeAt(prev.content.length - 1)
                    break
                }
            }

            // Next character (default to space at line/HTML-tag boundary)
            let nextChar = 0x20
            if (pos < max) {
                nextChar = text.charCodeAt(pos)
            } else {
                for (j = i + 1; j < tokens.length; j++) {
                    const next = tokens[j]
                    if (next.type === 'softbreak' || next.type === 'hardbreak' || next.type === 'html_inline' || next.resetStack) {
                        break
                    }
                    if (!next.content) continue
                    nextChar = next.content.charCodeAt(0)
                    break
                }
            }

            const isLastPunctChar = isPunctChar(lastChar)
            const isNextPunctChar = isPunctChar(nextChar)
            const isLastWhiteSpace = isWhiteSpace(lastChar)
            const isNextWhiteSpace = isWhiteSpace(nextChar)
            const openMatch = hasMatchingOpen(stack, isSingle, thisLevel)
            const nextIsCjk = isCjkChar(nextChar)

            if (isNextWhiteSpace) {
                canOpen = false
            } else if (isNextPunctChar) {
                if (!(isLastWhiteSpace || isLastPunctChar)) {
                    canOpen = false
                }
            }

            if (isLastWhiteSpace) {
                canClose = false
            } else if (isLastPunctChar) {
                // Allow closing quote followed immediately by a CJK particle (e.g. "정말?"이라고)
                if (!(isNextWhiteSpace || isNextPunctChar || (openMatch && nextIsCjk))) {
                    canClose = false
                }
            }

            if (nextChar === 0x22 /* " */ && t[0] === '"') {
                if (lastChar >= 0x30 /* 0 */ && lastChar <= 0x39 /* 9 */) {
                    canClose = false
                    canOpen = false
                }
            }

            if (canOpen && canClose) {
                if (openMatch && nextIsCjk) {
                    // Closing quote immediately followed by a CJK particle (e.g. '니시즈미'라는, '204'라는, "안녕"이라고)
                    canOpen = false
                    canClose = true
                } else {
                    canOpen = isLastPunctChar
                    canClose = isNextPunctChar
                }
            }

            if (!canOpen && !canClose) {
                if (isSingle) {
                    token.content = replaceAt(token.content, t.index, APOSTROPHE)
                    text = token.content
                }
                continue
            }

            if (canClose) {
                for (j = stack.length - 1; j >= 0; j--) {
                    const item = stack[j]
                    if (item.level < thisLevel) break
                    if (item.single === isSingle && item.level === thisLevel) {
                        const openQuote = isSingle ? quotes[2] : quotes[0]
                        const closeQuote = isSingle ? quotes[3] : quotes[1]

                        token.content = replaceAt(token.content, t.index, closeQuote)
                        tokens[item.token].content = replaceAt(
                            tokens[item.token].content,
                            item.pos,
                            openQuote,
                        )

                        pos += closeQuote.length - 1
                        if (item.token === i) {
                            pos += openQuote.length - 1
                        }

                        text = token.content
                        max = text.length

                        stack.length = j
                        continue OUTER
                    }
                }
            }

            if (canOpen) {
                stack.push({
                    token: i,
                    pos: t.index,
                    single: isSingle,
                    level: thisLevel,
                })
            } else if (canClose && isSingle) {
                token.content = replaceAt(token.content, t.index, APOSTROPHE)
                text = token.content
            }
        }
    }
}

function findTagEnd(html: string, start: number): number {
    let quote: string | null = null
    for (let i = start + 1; i < html.length; i++) {
        const ch = html[i]
        if (quote) {
            if (ch === quote) quote = null
        } else if (ch === '"' || ch === "'") {
            quote = ch
        } else if (ch === '>') {
            return i
        }
    }
    return -1
}

function processHtmlBlock(content: string, quotes: string | string[]): string {
    const segments: QuoteToken[] = []
    let pos = 0
    const len = content.length

    const pushText = (chunk: string) => {
        if (!chunk) return
        const parts = chunk.split('\n')
        for (let k = 0; k < parts.length; k++) {
            if (parts[k]) {
                segments.push({ type: 'text', content: parts[k], level: 0 })
            }
            if (k < parts.length - 1) {
                segments.push({ type: 'softbreak', content: '\n', level: 0, resetStack: true })
            }
        }
    }

    while (pos < len) {
        const lt = content.indexOf('<', pos)
        if (lt === -1) {
            pushText(content.slice(pos))
            break
        }
        if (lt > pos) {
            pushText(content.slice(pos, lt))
        }

        // HTML comment
        if (content.startsWith('<!--', lt)) {
            const commentEnd = content.indexOf('-->', lt + 4)
            const end = commentEnd === -1 ? len : commentEnd + 3
            segments.push({ type: 'html_inline', content: content.slice(lt, end), level: 0 })
            pos = end
            continue
        }

        // Tag start check
        const tagMatch = /^<\/?([a-zA-Z][a-zA-Z0-9-]*)/.exec(content.slice(lt))
        if (!tagMatch) {
            // Standalone '<' in text
            pushText('<')
            pos = lt + 1
            continue
        }

        const tagEnd = findTagEnd(content, lt)
        if (tagEnd === -1) {
            pushText(content.slice(lt))
            break
        }

        const tagName = tagMatch[1].toLowerCase()
        const isClosing = content[lt + 1] === '/'
        const isSelfClosing = content[tagEnd - 1] === '/'

        // Skip raw content elements completely so CSS/JS/code quotes are never touched
        if (!isClosing && !isSelfClosing && RAW_HTML_TAGS.has(tagName)) {
            const closeRe = new RegExp(`</${tagName}\\s*>`, 'i')
            const rest = content.slice(tagEnd + 1)
            const closeMatch = closeRe.exec(rest)
            const end = closeMatch ? tagEnd + 1 + closeMatch.index + closeMatch[0].length : len
            segments.push({ type: 'html_inline', content: content.slice(lt, end), level: 0, resetStack: true })
            pos = end
            continue
        }

        segments.push({
            type: 'html_inline',
            content: content.slice(lt, tagEnd + 1),
            level: 0,
            resetStack: BLOCK_HTML_TAGS.has(tagName),
        })
        pos = tagEnd + 1
    }

    processQuoteTokens(segments, quotes)
    return segments.map((s) => s.content).join('')
}

export function applyRisuSmartQuotes(md: MarkdownIt): void {
    md.core.ruler.at('smartquotes', (state) => {
        if (!state.md.options.typographer) return
        const quotes = state.md.options.quotes
        if (!quotes) return

        for (let blkIdx = state.tokens.length - 1; blkIdx >= 0; blkIdx--) {
            const token = state.tokens[blkIdx]
            if (token.type === 'inline' && token.children && QUOTE_TEST_RE.test(token.content)) {
                processQuoteTokens(token.children as QuoteToken[], quotes)
            } else if (token.type === 'html_block' && QUOTE_TEST_RE.test(token.content)) {
                token.content = processHtmlBlock(token.content, quotes)
            }
        }
    })
}
