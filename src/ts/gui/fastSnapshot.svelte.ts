import { untrack } from 'svelte'

export const NO_TRANSFERABLES_SYMBOL = Symbol.for('risubard.noTransferables')

function isPlainObject(value: object): boolean {
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

function cloneFast(
    value: any,
    seen: Map<object, any> | null,
    state: { hasNonPlain: boolean }
): any {
    if (value === null || typeof value !== 'object') {
        return value
    }

    if (seen) {
        const cached = seen.get(value)
        if (cached !== undefined) {
            return cached
        }
    }

    if (Array.isArray(value)) {
        const len = value.length
        const out = new Array(len)
        let activeSeen = seen
        for (let i = 0; i < len; i++) {
            const item = value[i]
            if (item === null || typeof item !== 'object') {
                out[i] = item
            } else {
                if (!activeSeen) {
                    activeSeen = new Map()
                    activeSeen.set(value, out)
                } else if (!activeSeen.has(value)) {
                    activeSeen.set(value, out)
                }
                out[i] = cloneFast(item, activeSeen, state)
            }
        }
        return out
    }

    if (isPlainObject(value)) {
        const out: Record<string, any> = {}
        const keys = Object.keys(value)
        let activeSeen = seen
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i]
            const entry = value[key]
            if (entry === null || typeof entry !== 'object') {
                out[key] = entry
            } else {
                if (!activeSeen) {
                    activeSeen = new Map()
                    activeSeen.set(value, out)
                } else if (!activeSeen.has(value)) {
                    activeSeen.set(value, out)
                }
                out[key] = cloneFast(entry, activeSeen, state)
            }
        }
        return out
    }

    state.hasNonPlain = true
    return $state.snapshot(value)
}

/**
 * Plain-data snapshot equivalent to `$state.snapshot`, avoiding Svelte 5's
 * per-primitive `structuredClone()` fallback and `i in value` proxy `has` traps.
 * Falls back to `$state.snapshot` for non-plain objects (Date, Map, Set, class instances, etc.).
 */
export function fastSnapshot<T>(value: T): T {
    if (value === null || typeof value !== 'object') {
        return value
    }
    return untrack(() => {
        const state = { hasNonPlain: false }
        const cloned = cloneFast(value, null, state)
        if (!state.hasNonPlain && cloned !== null && typeof cloned === 'object') {
            markNoTransferables(cloned)
        }
        return cloned
    })
}

export function markNoTransferables<T extends object>(value: T): T {
    if (Object.isExtensible(value) && !(NO_TRANSFERABLES_SYMBOL in value)) {
        Object.defineProperty(value, NO_TRANSFERABLES_SYMBOL, {
            value: true,
            enumerable: false,
            configurable: true,
        })
    }
    return value
}
