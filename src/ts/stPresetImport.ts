import type { PromptItem, PromptRole } from './process/prompt'
import type { botPreset, customscript } from './storage/database.svelte'
import { safeStructuredClone } from './polyfill'

export interface SillyTavernPromptEntry {
    identifier?: string
    name?: string
    system_prompt?: boolean
    enabled?: boolean
    marker?: boolean
    role?: string
    content?: string
    injection_position?: number
    injection_depth?: number
    injection_order?: number
    injection_trigger?: string[]
    forbid_overrides?: boolean
}

export interface SillyTavernPromptOrderItem {
    identifier?: string
    enabled?: boolean
}

export interface SillyTavernPromptOrderGroup {
    character_id?: number | string
    order?: SillyTavernPromptOrderItem[]
}

export interface SillyTavernRegexScript {
    id?: string
    scriptName?: string
    findRegex?: string
    replaceString?: string
    trimStrings?: string[]
    placement?: number[]
    disabled?: boolean
    markdownOnly?: boolean
    promptOnly?: boolean
    runOnEdit?: boolean
    substituteRegex?: number
    minDepth?: number | null
    maxDepth?: number | null
}

export interface SillyTavernPresetData {
    name?: string
    temperature?: number
    frequency_penalty?: number
    presence_penalty?: number
    top_p?: number
    top_k?: number
    top_a?: number
    min_p?: number
    repetition_penalty?: number
    openai_max_context?: number | string
    openai_max_tokens?: number | string
    assistant_prefill?: string
    prompts?: SillyTavernPromptEntry[]
    prompt_order?: SillyTavernPromptOrderGroup[]
    extensions?: {
        regex_scripts?: SillyTavernRegexScript[]
        [key: string]: unknown
    }
    [key: string]: unknown
}

export interface ConvertSillyTavernPresetOptions {
    baseTemplate: botPreset
    fileName?: string
    id?: string
    toggleGroupLabel?: string
}

export interface ConvertSillyTavernPresetResult {
    preset: botPreset
    initialToggleValues: Record<string, string>
    stats: {
        promptBlocks: number
        toggleCount: number
        regexCount: number
        skippedDisabledRegexCount: number
        descriptionDocsCount: number
    }
}

const ST_MARKER_IDS = new Set([
    'personaDescription',
    'charDescription',
    'charPersonality',
    'scenario',
    'dialogueExamples',
    'worldInfoBefore',
    'worldInfoAfter',
    'chatHistory',
])

export function isSillyTavernPreset(raw: unknown): raw is SillyTavernPresetData {
    if (!raw || typeof raw !== 'object') return false
    const candidate = raw as Record<string, unknown>
    if (!Array.isArray(candidate.prompts) || !Array.isArray(candidate.prompt_order)) return false
    return candidate.prompt_order.some(
        (group) => group && typeof group === 'object' && Array.isArray((group as SillyTavernPromptOrderGroup).order),
    )
}

function normalizeStRole(role: unknown): PromptRole {
    if (role === 'user' || role === 'bot' || role === 'system') return role
    if (role === 'assistant' || role === 'char') return 'bot'
    return 'system'
}

export function selectSillyTavernPromptOrder(groups: SillyTavernPromptOrderGroup[] | undefined): SillyTavernPromptOrderItem[] {
    if (!Array.isArray(groups) || groups.length === 0) return []
    const valid = groups.filter((group) => group && Array.isArray(group.order))
    if (valid.length === 0) return []

    // SillyTavern stores the active preset order under character_id 100001;
    // character_id 100000 is usually the built-in minimal default order.
    const defaultActive = valid.find((group) => Number(group.character_id) === 100001)
    if (defaultActive?.order?.length) return defaultActive.order

    let best = valid[0]
    for (const group of valid) {
        if ((group.order?.length ?? 0) >= (best.order?.length ?? 0)) {
            best = group
        }
    }
    return best.order ?? []
}

function findMatchingMacroEnd(text: string, openIndex: number): number {
    let depth = 0
    for (let i = openIndex; i < text.length - 1; i++) {
        if (text[i] === '{' && text[i + 1] === '{') {
            depth += 1
            i += 1
        } else if (text[i] === '}' && text[i + 1] === '}') {
            depth -= 1
            i += 1
            if (depth === 0) return i + 1
        }
    }
    return -1
}

function truthyVarCondition(varName: string, negated: boolean): string {
    const clean = varName.trim()
    if (negated) {
        return `{{or::{{equal::{{getvar::${clean}}}::}}::{{equal::{{getvar::${clean}}}::null}}}}`
    }
    return `{{and::{{notequal::{{getvar::${clean}}}::}}::{{notequal::{{getvar::${clean}}}::null}}}}`
}

/**
 * Converts SillyTavern prompt macros (including Macro Engine 2.0 `.var` syntax,
 * `{{#if .var}}` / `{{else}}` / `{{/if}}`, single-colon `{{roll:1d20}}`, and
 * zero-arg `{{trim}}`) into RisuBard CBS syntax while preserving `{{// ...}}` comments.
 */
export function convertStMacrosToCbs(input: string): string {
    if (!input) return ''

    type IfFrame = {
        convertedToWhen: boolean
        openOutPos: number
        elseOutPos: number | null
    }
    const ifStack: IfFrame[] = []
    let out = ''
    let cursor = 0

    while (cursor < input.length) {
        const open = input.indexOf('{{', cursor)
        if (open === -1) {
            out += input.slice(cursor)
            break
        }

        out += input.slice(cursor, open)
        const close = findMatchingMacroEnd(input, open)
        if (close === -1) {
            out += input.slice(open)
            break
        }

        const inner = input.slice(open + 2, close - 2)
        const trimmed = inner.trim()

        // 1. Preserve comments verbatim
        if (inner.startsWith('//')) {
            out += input.slice(open, close)
            cursor = close
            continue
        }

        // 2. Zero-argument {{trim}} directive eats directly adjacent line breaks/spaces
        if (trimmed === 'trim') {
            out = out.replace(/[ \t]*\r?\n?[ \t]*$/, '')
            let next = close
            if (input[next] === '\r' && input[next + 1] === '\n') next += 2
            else if (input[next] === '\n') next += 1
            cursor = next
            continue
        }

        // 3. ST Macro Engine 2.0 variable assignment: {{.varName = value}}
        const assignMatch = inner.match(/^\s*\.([A-Za-z0-9_-]+)\s*=\s*([\s\S]*)$/)
        if (assignMatch) {
            const varName = assignMatch[1]
            const rawValue = assignMatch[2].trim()
            const convertedValue = rawValue ? convertStMacrosToCbs(rawValue) : ''
            out += `{{setvar::${varName}::${convertedValue}}}`
            cursor = close
            continue
        }

        // 4. ST Macro Engine 2.0 conditionals: {{#if .var}} / {{#if !.var}}
        const ifVarMatch = trimmed.match(/^#if\s+(!?)\.([A-Za-z0-9_-]+)$/)
        if (ifVarMatch) {
            const negated = ifVarMatch[1] === '!'
            const varName = ifVarMatch[2]
            const opener = `{{#when::keep::${truthyVarCondition(varName, negated)}}}`
            out += opener
            ifStack.push({ convertedToWhen: true, openOutPos: out.length, elseOutPos: null })
            cursor = close
            continue
        }

        // Track any other {{#if ...}} so nested {{else}} / {{/if}} stay balanced
        if (/^#if(\s|$)/.test(trimmed)) {
            out += `{{${convertStMacrosToCbs(inner)}}}`
            ifStack.push({ convertedToWhen: false, openOutPos: out.length, elseOutPos: null })
            cursor = close
            continue
        }

        if (trimmed === 'else') {
            const top = ifStack.at(-1)
            if (top?.convertedToWhen) {
                top.elseOutPos = out.length
                out += '{{:else}}'
            } else {
                out += '{{else}}'
            }
            cursor = close
            continue
        }

        if (trimmed === '/if') {
            const top = ifStack.pop()
            if (top?.convertedToWhen) {
                // RisuBard's multiline #when parser requires {{:else}} on its own line.
                if (top.elseOutPos !== null && out.slice(top.openOutPos).includes('\n')) {
                    const beforeElse = out.slice(0, top.elseOutPos)
                    const afterElse = out.slice(top.elseOutPos + '{{:else}}'.length)
                    const prefix = beforeElse.endsWith('\n') ? '' : '\n'
                    const suffix = afterElse.startsWith('\n') ? '' : '\n'
                    out = `${beforeElse}${prefix}{{:else}}${suffix}${afterElse}`
                }
                out += '{{/when}}'
            } else {
                out += '{{/if}}'
            }
            cursor = close
            continue
        }

        // 5. ST Macro Engine 2.0 variable read shorthand: {{.varName}}
        const readVarMatch = trimmed.match(/^\.([A-Za-z0-9_-]+)$/)
        if (readVarMatch) {
            out += `{{getvar::${readVarMatch[1]}}}`
            cursor = close
            continue
        }

        // 6. Single-colon {{roll:1d20}} -> {{roll::1d20}}
        const singleRollMatch = trimmed.match(/^roll:([^:][\s\S]*)$/)
        if (singleRollMatch) {
            out += `{{roll::${singleRollMatch[1].trim()}}}`
            cursor = close
            continue
        }

        // 7. Recursively convert any nested macros inside other macro calls (e.g. {{setvar::x::{{.y}}}})
        if (inner.includes('{{')) {
            out += `{{${convertStMacrosToCbs(inner)}}}`
            cursor = close
            continue
        }

        out += input.slice(open, close)
        cursor = close
    }

    return out.replace(/^\r?\n+/, '')
}

function stripCommentsAndTrim(content: string): string {
    let out = ''
    let cursor = 0
    while (cursor < content.length) {
        const open = content.indexOf('{{', cursor)
        if (open === -1) {
            out += content.slice(cursor)
            break
        }
        out += content.slice(cursor, open)
        const close = findMatchingMacroEnd(content, open)
        if (close === -1) {
            out += content.slice(open)
            break
        }
        const inner = content.slice(open + 2, close - 2)
        if (!inner.startsWith('//') && inner.trim() !== 'trim') {
            out += content.slice(open, close)
        }
        cursor = close
    }
    return out.trim()
}

function extractCommentText(content: string): string {
    const chunks: string[] = []
    let cursor = 0
    while (cursor < content.length) {
        const open = content.indexOf('{{//', cursor)
        if (open === -1) break
        const close = findMatchingMacroEnd(content, open)
        if (close === -1) break
        const body = content.slice(open + 4, close - 2).trim()
        if (body) chunks.push(body)
        cursor = close
    }
    return chunks.join('\n\n')
}

function sanitizeToggleLabel(name: string): string {
    return name.replace(/[\r\n]+/g, ' ').replace(/=/g, '-').trim() || 'Prompt'
}

function createUniqueToggleKey(name: string, identifier: string, usedKeys: Set<string>, index: number): string {
    const asciiSlug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 28)
    const idSlug = identifier
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 16)
    const base = `st_${asciiSlug || idSlug || `block_${index + 1}`}`
    let candidate = base
    let suffix = 2
    while (usedKeys.has(candidate)) {
        candidate = `${base}_${suffix}`
        suffix += 1
    }
    usedKeys.add(candidate)
    return candidate
}

function parseStRegexLiteral(findRegex: string): { pattern: string; flags: string } {
    const trimmed = findRegex.trim()
    const match = trimmed.match(/^\/([\s\S]*)\/([dgimsuvy]*)$/)
    if (match) {
        return {
            pattern: match[1],
            flags: match[2] || 'g',
        }
    }
    return {
        pattern: findRegex,
        flags: 'g',
    }
}

export function convertStRegexScripts(scripts: SillyTavernRegexScript[] | undefined): {
    regex: customscript[]
    skippedDisabled: number
} {
    if (!Array.isArray(scripts) || scripts.length === 0) {
        return { regex: [], skippedDisabled: 0 }
    }

    const regex: customscript[] = []
    let skippedDisabled = 0

    for (const script of scripts) {
        if (!script || typeof script !== 'object') continue
        if (script.disabled) {
            skippedDisabled += 1
            continue
        }
        if (typeof script.findRegex !== 'string' || script.findRegex.trim() === '') continue

        const { pattern, flags } = parseStRegexLiteral(script.findRegex)
        if (!pattern) continue

        const out = (script.replaceString ?? '').replace(/\{\{match\}\}/gi, '$$&')
        const placement = Array.isArray(script.placement) ? script.placement : [2]
        const includesAiOutput = placement.includes(2)
        const includesUserInput = placement.includes(1)

        let type = 'editoutput'
        if (script.markdownOnly) {
            type = 'editdisplay'
        } else if (script.promptOnly) {
            type = 'editprocess'
        } else if (includesAiOutput) {
            type = 'editoutput'
        } else if (includesUserInput) {
            type = 'editinput'
        }

        regex.push({
            comment: (script.scriptName ?? '').trim() || 'ST Regex',
            in: pattern,
            out,
            type,
            flag: flags,
            ableFlag: true,
        })
    }

    return { regex, skippedDisabled }
}

function derivePresetName(raw: SillyTavernPresetData, fileName?: string): string {
    if (typeof raw.name === 'string' && raw.name.trim()) return raw.name.trim()
    if (typeof fileName === 'string' && fileName.trim()) {
        const stripped = fileName
            .replace(/^.*[\\/]/, '')
            .replace(/\.json$/i, '')
            .trim()
        if (stripped) return stripped
    }
    return 'Imported ST Preset'
}

function parsePositiveNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value)
        if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
    return null
}

function parseFiniteNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) return parsed
    }
    return null
}

export function convertSillyTavernPreset(
    raw: SillyTavernPresetData,
    options: ConvertSillyTavernPresetOptions,
): ConvertSillyTavernPresetResult {
    const preset = safeStructuredClone(options.baseTemplate)
    const prompts = Array.isArray(raw.prompts) ? raw.prompts : []
    const byId = new Map<string, SillyTavernPromptEntry>()
    for (const entry of prompts) {
        if (entry && typeof entry.identifier === 'string') {
            byId.set(entry.identifier, entry)
        }
    }

    const activeOrder = selectSillyTavernPromptOrder(raw.prompt_order)
    const usedToggleKeys = new Set<string>()
    const toggleLines: string[] = []
    const initialToggleValues: Record<string, string> = {}
    const descriptionParts: string[] = []

    const relativeItems: PromptItem[] = []
    const inChatByDepth = new Map<number, Array<{ item: PromptItem; injectionOrder: number; seq: number }>>()

    const hasEnabledWorldInfoBefore = activeOrder.some(
        (entry) => entry?.enabled && entry.identifier === 'worldInfoBefore',
    )
    let lorebookEmitted = false
    let chatHistorySeen = false
    let seq = 0

    for (let i = 0; i < activeOrder.length; i++) {
        const orderEntry = activeOrder[i]
        if (!orderEntry || typeof orderEntry.identifier !== 'string') continue
        const prompt = byId.get(orderEntry.identifier)
        if (!prompt) continue

        const isEnabled = Boolean(orderEntry.enabled)
        const identifier = prompt.identifier ?? orderEntry.identifier
        const isMarker = Boolean(prompt.marker) || ST_MARKER_IDS.has(identifier)

        if (isMarker) {
            if (!isEnabled) continue
            switch (identifier) {
                case 'personaDescription':
                    relativeItems.push({ type: 'persona', name: prompt.name?.trim() || 'Persona Description' })
                    break
                case 'charDescription':
                    relativeItems.push({ type: 'description', name: prompt.name?.trim() || 'Char Description' })
                    break
                case 'worldInfoBefore':
                    if (!lorebookEmitted) {
                        relativeItems.push({ type: 'lorebook', name: prompt.name?.trim() || 'World Info' })
                        lorebookEmitted = true
                    }
                    break
                case 'worldInfoAfter':
                    if (!lorebookEmitted && !hasEnabledWorldInfoBefore) {
                        relativeItems.push({ type: 'lorebook', name: prompt.name?.trim() || 'World Info' })
                        lorebookEmitted = true
                    }
                    break
                case 'chatHistory':
                    relativeItems.push({
                        type: 'chat',
                        rangeStart: 0,
                        rangeEnd: 'end',
                        name: prompt.name?.trim() || 'Chat History',
                    })
                    chatHistorySeen = true
                    break
                case 'charPersonality':
                case 'scenario':
                case 'dialogueExamples':
                    // RisuBard includes card details via description/lorebook rather than separate marker slots.
                    break
            }
            continue
        }

        const rawContent = typeof prompt.content === 'string' ? prompt.content : ''
        const functionalContent = stripCommentsAndTrim(rawContent)

        if (!functionalContent) {
            const commentText = extractCommentText(rawContent)
            if (commentText) {
                const heading = prompt.name?.trim()
                descriptionParts.push(heading ? `[${heading}]\n${commentText}` : commentText)
            }
            continue
        }

        const displayName = prompt.name?.trim() || identifier || `Prompt ${i + 1}`
        const convertedBody = convertStMacrosToCbs(rawContent)
        const rawKey = createUniqueToggleKey(displayName, identifier, usedToggleKeys, i)
        const fullKey = `toggle_${rawKey}`
        toggleLines.push(`${rawKey}=${sanitizeToggleLabel(displayName)}`)
        initialToggleValues[fullKey] = isEnabled ? '1' : '0'

        const wrappedText = `{{#when::keep::{{equal::{{getglobalvar::${fullKey}}}::1}}}}\n${convertedBody}\n{{/when}}`

        const item: PromptItem = {
            type: 'plain',
            type2: identifier === 'main' ? 'main' : 'normal',
            role: normalizeStRole(prompt.role),
            name: displayName,
            text: wrappedText,
        }

        if (prompt.injection_position === 1) {
            const depth = Math.max(0, Math.floor(parseFiniteNumber(prompt.injection_depth) ?? 0))
            const injectionOrder = parseFiniteNumber(prompt.injection_order) ?? 100
            const bucket = inChatByDepth.get(depth) ?? []
            bucket.push({ item, injectionOrder, seq: seq++ })
            inChatByDepth.set(depth, bucket)
        } else {
            relativeItems.push(item)
        }
    }

    // Build final promptTemplate, splicing in-chat depth injections around chatHistory
    const promptTemplate: PromptItem[] = []
    const sortBucket = (depth: number) => (inChatByDepth.get(depth) ?? [])
        .slice()
        .sort((a, b) => a.injectionOrder - b.injectionOrder || a.seq - b.seq)
        .map((entry) => entry.item)

    const positiveDepths = Array.from(inChatByDepth.keys())
        .filter((depth) => depth > 0)
        .sort((a, b) => b - a)
    const depthZeroItems = sortBucket(0)

    const emitChatWithInjections = (chatName?: string) => {
        if (positiveDepths.length === 0) {
            promptTemplate.push({
                type: 'chat',
                rangeStart: 0,
                rangeEnd: 'end',
                name: chatName || 'Chat History',
            })
        } else {
            let previousStart = 0
            for (const depth of positiveDepths) {
                promptTemplate.push({
                    type: 'chat',
                    rangeStart: previousStart,
                    rangeEnd: -depth,
                    name: chatName ? `${chatName} (~ -${depth})` : `Chat (~ -${depth})`,
                })
                promptTemplate.push(...sortBucket(depth))
                previousStart = -depth
            }
            promptTemplate.push({
                type: 'chat',
                rangeStart: previousStart,
                rangeEnd: 'end',
                name: chatName ? `${chatName} (-${positiveDepths.at(-1)} ~ end)` : 'Chat (Recent)',
            })
        }
        promptTemplate.push(...depthZeroItems)
    }

    for (const item of relativeItems) {
        if (item.type === 'chat') {
            emitChatWithInjections(item.name)
        } else {
            promptTemplate.push(item)
        }
    }

    if (!chatHistorySeen && (positiveDepths.length > 0 || depthZeroItems.length > 0)) {
        emitChatWithInjections('Chat History')
    }

    if (typeof raw.assistant_prefill === 'string' && raw.assistant_prefill.length > 0) {
        promptTemplate.push({ type: 'postEverything' })
        promptTemplate.push({
            type: 'plain',
            type2: 'normal',
            role: 'bot',
            name: 'Assistant Prefill',
            text: `{{#if {{prefill_supported}}}}${convertStMacrosToCbs(raw.assistant_prefill)}{{/if}}`,
        })
    }

    // Sampling & context parameters
    const temperature = parseFiniteNumber(raw.temperature)
    if (temperature !== null) preset.temperature = Math.round(temperature * 100)

    const frequencyPenalty = parseFiniteNumber(raw.frequency_penalty)
    if (frequencyPenalty !== null) preset.frequencyPenalty = Math.round(frequencyPenalty * 100)

    const presencePenalty = parseFiniteNumber(raw.presence_penalty)
    if (presencePenalty !== null) preset.PresensePenalty = Math.round(presencePenalty * 100)

    const topP = parseFiniteNumber(raw.top_p)
    if (topP !== null) preset.top_p = topP

    const topK = parseFiniteNumber(raw.top_k)
    if (topK !== null) preset.top_k = topK

    const minP = parseFiniteNumber(raw.min_p)
    if (minP !== null) preset.min_p = minP

    const topA = parseFiniteNumber(raw.top_a)
    if (topA !== null) preset.top_a = topA

    const repetitionPenalty = parseFiniteNumber(raw.repetition_penalty)
    if (repetitionPenalty !== null) preset.repetition_penalty = repetitionPenalty

    const maxContext = parsePositiveNumber(raw.openai_max_context)
    if (maxContext !== null) preset.maxContext = Math.round(maxContext)

    const maxTokens = parsePositiveNumber(raw.openai_max_tokens)
    if (maxTokens !== null) preset.maxResponse = Math.round(maxTokens)

    // Sidebar toggle definitions
    if (toggleLines.length > 0) {
        const groupLabel = sanitizeToggleLabel(options.toggleGroupLabel || 'ST 프롬프트')
        preset.customPromptTemplateToggle = [
            `=${groupLabel}=group`,
            ...toggleLines,
            '==groupEnd',
        ].join('\n')
    } else {
        preset.customPromptTemplateToggle = ''
    }

    // Preset description from doc-only comment blocks
    if (descriptionParts.length > 0) {
        preset.description = descriptionParts.join('\n\n---\n\n')
    }

    // Preset regex scripts
    const { regex, skippedDisabled } = convertStRegexScripts(raw.extensions?.regex_scripts)
    if (regex.length > 0) {
        preset.regex = regex
    }

    preset.promptTemplate = promptTemplate
    preset.name = derivePresetName(raw, options.fileName)
    if (options.id) preset.id = options.id

    return {
        preset,
        initialToggleValues,
        stats: {
            promptBlocks: promptTemplate.length,
            toggleCount: toggleLines.length,
            regexCount: regex.length,
            skippedDisabledRegexCount: skippedDisabled,
            descriptionDocsCount: descriptionParts.length,
        },
    }
}
