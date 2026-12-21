export type PersonaToggleType = 'switch' | 'select' | 'text' | 'textarea'

export interface PersonaToggleDefinition {
    key: string
    rawKey: string
    label: string
    type: PersonaToggleType
    options: string[]
    group?: string
}

export type PersonaToggleTreeItem =
    | { type: 'group'; label: string; children: PersonaToggleTreeItem[] }
    | { type: 'caption' | 'divider'; label: string }
    | { type: 'toggle'; definition: PersonaToggleDefinition }

export interface PersonaToggleTree {
    items: PersonaToggleTreeItem[]
    definitions: PersonaToggleDefinition[]
}

export type PersonaToggleItemKind =
    | 'switch'
    | 'select'
    | 'text'
    | 'textarea'
    | 'group'
    | 'groupEnd'
    | 'divider'
    | 'caption'

export interface PersonaToggleDesignerItem {
    id: string
    kind: PersonaToggleItemKind
    key: string
    label: string
    options: string[]
}

export interface PersonaToggleEditorMeta {
    definitions: PersonaToggleDefinition[]
    variableLabels: Record<string, string>
    switchVariables: string[]
    selectOptionLabels: Record<string, string[]>
}

export function parsePersonaToggleTree(template: string): PersonaToggleTree {
    const items: PersonaToggleTreeItem[] = []
    const definitions: PersonaToggleDefinition[] = []
    let currentGroup: Extract<PersonaToggleTreeItem, { type: 'group' }> | null = null

    for (const item of parsePersonaToggleItems(template)) {
        if (item.kind === 'group') {
            currentGroup = { type: 'group', label: item.label, children: [] }
            items.push(currentGroup)
            continue
        }
        if (item.kind === 'groupEnd') {
            currentGroup = null
            continue
        }
        const target = currentGroup ? currentGroup.children : items
        if (item.kind === 'caption' || item.kind === 'divider') {
            target.push({ type: item.kind, label: item.label })
            continue
        }
        const definition: PersonaToggleDefinition = {
            key: `toggle_${item.key}`,
            rawKey: item.key,
            label: item.label,
            type: item.kind,
            options: item.options,
            group: currentGroup?.label,
        }
        definitions.push(definition)
        target.push({ type: 'toggle', definition })
    }

    return { items, definitions }
}

export function createPersonaTogglePreviewValues(definitions: readonly PersonaToggleDefinition[]): Record<string, string> {
    const values: Record<string, string> = {}
    for (const definition of definitions) {
        values[definition.key] = definition.type === 'switch' || definition.type === 'select' ? '0' : ''
    }
    return values
}

let nextDesignerItemId = 1

export function createDesignerItemId(): string {
    return `ptoggle-${nextDesignerItemId++}`
}

export function sanitizeToggleKey(raw: string): string {
    return raw
        .trim()
        .replace(/[\r\n={}:]/g, '')
        .replace(/\s+/g, '_')
        .replace(/^toggle_/i, '')
}

function sanitizeToggleText(raw: string): string {
    return raw.replace(/[\r\n=]/g, ' ').trim()
}

function sanitizeToggleOption(raw: string): string {
    return raw.replace(/[\r\n=,]/g, ' ').trim()
}

export function isValueToggleKind(kind: PersonaToggleItemKind): boolean {
    return kind === 'switch' || kind === 'select' || kind === 'text' || kind === 'textarea'
}

export function suggestPersonaToggleKey(existingKeys: readonly string[], base = 'option'): string {
    const normalizedBase = sanitizeToggleKey(base) || 'option'
    const taken = new Set(existingKeys.map((key) => sanitizeToggleKey(key)).filter(Boolean))
    if (!taken.has(normalizedBase)) return normalizedBase
    let index = 2
    while (taken.has(`${normalizedBase}_${index}`)) {
        index++
    }
    return `${normalizedBase}_${index}`
}

export function createPersonaToggleItem(
    kind: PersonaToggleItemKind,
    existingKeys: readonly string[],
    defaults?: { label?: string; options?: string[]; baseKey?: string },
): PersonaToggleDesignerItem {
    const id = createDesignerItemId()
    if (kind === 'group') {
        return { id, kind, key: '', label: defaults?.label ?? '', options: [] }
    }
    if (kind === 'groupEnd') {
        return { id, kind, key: '', label: '', options: [] }
    }
    if (kind === 'divider') {
        return { id, kind, key: '', label: defaults?.label ?? '', options: [] }
    }
    if (kind === 'caption') {
        return { id, kind, key: '', label: defaults?.label ?? '', options: [] }
    }
    const key = suggestPersonaToggleKey(existingKeys, defaults?.baseKey ?? (kind === 'select' ? 'mode' : 'flag'))
    return {
        id,
        kind,
        key,
        label: defaults?.label ?? '',
        options: kind === 'select' ? [...(defaults?.options ?? [])] : [],
    }
}

export function parsePersonaToggleItems(template: string): PersonaToggleDesignerItem[] {
    if (!template) return []
    const items: PersonaToggleDesignerItem[] = []
    for (const rawLine of template.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line) continue
        const [rawKey = '', rawLabel = '', rawType = '', ...rest] = rawLine.split('=')
        const rawOption = rest.join('=')
        const type = rawType.trim()
        if (type === 'group' || type === 'groupEnd' || type === 'divider') {
            items.push({
                id: createDesignerItemId(),
                kind: type,
                key: rawKey.trim(),
                label: rawLabel.trim(),
                options: [],
            })
        } else if (type === 'caption' && rawLabel.trim()) {
            items.push({
                id: createDesignerItemId(),
                kind: 'caption',
                key: rawKey.trim(),
                label: rawLabel.trim(),
                options: [],
            })
        } else if (rawKey.trim() && rawLabel.trim()) {
            const kind: PersonaToggleItemKind =
                type === 'select' || type === 'text' || type === 'textarea' ? type : 'switch'
            items.push({
                id: createDesignerItemId(),
                kind,
                key: rawKey.trim(),
                label: rawLabel.trim(),
                options: kind === 'select'
                    ? rawOption.split(',').map((item) => item.trim()).filter((item) => item.length > 0)
                    : [],
            })
        }
    }
    return items
}

export function serializePersonaToggleItems(items: readonly PersonaToggleDesignerItem[]): string {
    const lines: string[] = []
    for (const item of items) {
        if (item.kind === 'group') {
            lines.push(`=${sanitizeToggleText(item.label)}=group`)
            continue
        }
        if (item.kind === 'groupEnd') {
            lines.push(`==groupEnd`)
            continue
        }
        if (item.kind === 'divider') {
            lines.push(`=${sanitizeToggleText(item.label)}=divider`)
            continue
        }
        if (item.kind === 'caption') {
            const label = sanitizeToggleText(item.label)
            if (label) lines.push(`=${label}=caption`)
            continue
        }
        const key = sanitizeToggleKey(item.key)
        const label = sanitizeToggleText(item.label)
        if (!key || !label) continue
        if (item.kind === 'switch') {
            lines.push(`${key}=${label}`)
        } else if (item.kind === 'select') {
            const options = item.options.map(sanitizeToggleOption).filter(Boolean)
            lines.push(`${key}=${label}=select=${options.join(',')}`)
        } else {
            lines.push(`${key}=${label}=${item.kind}`)
        }
    }
    return lines.join('\n')
}

export function findDuplicatePersonaToggleKeys(items: readonly PersonaToggleDesignerItem[]): Set<string> {
    const seen = new Set<string>()
    const duplicates = new Set<string>()
    for (const item of items) {
        if (!isValueToggleKind(item.kind)) continue
        const key = sanitizeToggleKey(item.key)
        if (!key) continue
        if (seen.has(key)) duplicates.add(key)
        else seen.add(key)
    }
    return duplicates
}

export function buildPersonaToggleBranchesSnippet(item: PersonaToggleDesignerItem): string {
    const key = sanitizeToggleKey(item.key)
    if (!key) return ''
    const globalKey = `toggle_${key}`
    if (item.kind === 'select') {
        const options = item.options.map(sanitizeToggleOption).filter(Boolean)
        if (options.length === 0) {
            return `{{#if {{equal::{{getglobalvar::${globalKey}}}::0}}}}\n\n{{/if}}`
        }
        return options
            .map((option, index) => `{{#if {{equal::{{getglobalvar::${globalKey}}}::${index}}}}}\n${option}\n{{/if}}`)
            .join('\n')
    }
    if (item.kind === 'switch') {
        return `{{#if {{equal::{{getglobalvar::${globalKey}}}::1}}}}\n\n{{/if}}`
    }
    if (item.kind === 'text' || item.kind === 'textarea') {
        return `{{getglobalvar::${globalKey}}}`
    }
    return ''
}

export function buildPersonaToggleEditorMeta(template: string): PersonaToggleEditorMeta {
    const definitions = parsePersonaToggleTree(template).definitions
    const variableLabels: Record<string, string> = {}
    const switchVariables: string[] = []
    const selectOptionLabels: Record<string, string[]> = {}

    for (const definition of definitions) {
        variableLabels[definition.key] = definition.group
            ? `${definition.group} / ${definition.label}`
            : definition.label
        if (definition.type === 'switch') {
            switchVariables.push(definition.key)
        } else if (definition.type === 'select' && definition.options.length > 0) {
            selectOptionLabels[definition.key] = definition.options
        }
    }

    return {
        definitions,
        variableLabels,
        switchVariables,
        selectOptionLabels,
    }
}
