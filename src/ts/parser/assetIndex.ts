import type { AssetPath, AssetPaths } from './closestAsset'

export type AssetTuple = readonly string[]

export interface SingleArrayAssetEntry {
    defaultExt: string | undefined
    defaultPaths: string[]
    extraByExt?: Map<string | undefined, string[]>
    lastPath: string
}

export interface CachedAssetArrayIndex {
    len: number
    version: number
    entries: Map<string, SingleArrayAssetEntry>
}

interface RawAssetRegistration {
    raw: readonly AssetTuple[]
    len: number
    boundProxy: readonly AssetTuple[] | null
}

const arrayIndexCache = new WeakMap<readonly AssetTuple[], CachedAssetArrayIndex>()
const rawAssetsByOwner = new Map<string, RawAssetRegistration>()
let globalIndexVersion = 1

/**
 * Registers unproxied asset arrays right before `DBState.db = data` so the
 * initial index build can scan plain JS arrays instead of instantiating
 * tens of thousands of Svelte 5 deep `$state` proxies and signals.
 */
export function registerRawDatabaseAssets(data: {
    characters?: readonly { chaId?: string; additionalAssets?: readonly AssetTuple[] }[]
    modules?: readonly { id?: string; assets?: readonly AssetTuple[] }[]
    personas?: readonly { id?: string; embeddedModule?: { id?: string; assets?: readonly AssetTuple[] } }[]
} | null | undefined): void {
    rawAssetsByOwner.clear()
    if (!data) return
    const chars = data.characters
    if (Array.isArray(chars)) {
        for (let i = 0; i < chars.length; i++) {
            const c = chars[i]
            if (c?.chaId && Array.isArray(c.additionalAssets) && c.additionalAssets.length > 0) {
                rawAssetsByOwner.set(`char:${c.chaId}`, {
                    raw: c.additionalAssets,
                    len: c.additionalAssets.length,
                    boundProxy: null,
                })
            }
        }
    }
    const mods = data.modules
    if (Array.isArray(mods)) {
        for (let i = 0; i < mods.length; i++) {
            const m = mods[i]
            if (m?.id && Array.isArray(m.assets) && m.assets.length > 0) {
                rawAssetsByOwner.set(`module:${m.id}`, {
                    raw: m.assets,
                    len: m.assets.length,
                    boundProxy: null,
                })
            }
        }
    }
    const personas = data.personas
    if (Array.isArray(personas)) {
        for (let i = 0; i < personas.length; i++) {
            const embedded = personas[i]?.embeddedModule
            if (embedded?.id && Array.isArray(embedded.assets) && embedded.assets.length > 0) {
                rawAssetsByOwner.set(`module:${embedded.id}`, {
                    raw: embedded.assets,
                    len: embedded.assets.length,
                    boundProxy: null,
                })
            }
        }
    }
}

export function invalidateAssetArrayIndex(
    arr?: readonly AssetTuple[] | null,
    ownerKey?: string
): void {
    if (arr) {
        arrayIndexCache.delete(arr)
    }
    if (ownerKey) {
        const reg = rawAssetsByOwner.get(ownerKey)
        if (reg) {
            arrayIndexCache.delete(reg.raw)
            if (reg.boundProxy) arrayIndexCache.delete(reg.boundProxy)
            rawAssetsByOwner.delete(ownerKey)
        }
    }
    if (!arr && !ownerKey) {
        rawAssetsByOwner.clear()
        globalIndexVersion += 1
    }
}

function buildArrayIndex(source: readonly AssetTuple[], version: number): CachedAssetArrayIndex {
    const entries = new Map<string, SingleArrayAssetEntry>()
    const len = source.length
    for (let i = 0; i < len; i++) {
        const asset = source[i]
        if (!asset || typeof asset[0] !== 'string') continue
        const key = asset[0].toLowerCase()
        const path = asset[1]
        const ext = asset[2]
        let existing = entries.get(key)
        if (!existing) {
            entries.set(key, {
                defaultExt: ext,
                defaultPaths: [path],
                lastPath: path,
            })
        } else {
            existing.lastPath = path
            if (existing.defaultExt === ext) {
                existing.defaultPaths.push(path)
            } else {
                let extra = existing.extraByExt
                if (!extra) {
                    extra = new Map<string | undefined, string[]>()
                    existing.extraByExt = extra
                }
                let list = extra.get(ext)
                if (!list) {
                    list = [path]
                    extra.set(ext, list)
                } else {
                    list.push(path)
                }
            }
        }
    }
    return { len, version, entries }
}

export function getOrBuildArrayIndex(
    arr: readonly AssetTuple[],
    ownerKey?: string
): CachedAssetArrayIndex {
    const len = arr.length
    const cached = arrayIndexCache.get(arr)
    if (cached && cached.len === len && cached.version === globalIndexVersion) {
        return cached
    }

    let source: readonly AssetTuple[] = arr
    let matchedReg: RawAssetRegistration | null = null
    if (ownerKey) {
        const reg = rawAssetsByOwner.get(ownerKey)
        if (reg) {
            if (reg.len === len && (reg.boundProxy === null || reg.boundProxy === arr || reg.raw === arr)) {
                if (reg.boundProxy === null && arr !== reg.raw) {
                    reg.boundProxy = arr
                }
                source = reg.raw
                matchedReg = reg
            } else {
                // Array was replaced or resized after initial load; stop using stale raw reference.
                rawAssetsByOwner.delete(ownerKey)
            }
        }
    }

    const built = buildArrayIndex(source, globalIndexVersion)
    arrayIndexCache.set(arr, built)
    if (matchedReg && matchedReg.raw !== arr) {
        arrayIndexCache.set(matchedReg.raw, built)
    }
    return built
}

export interface AssetIndexSource {
    ownerKey?: string
    assets: readonly AssetTuple[]
}

/**
 * Multi-source asset index resolving `[charAssets, ...activeModuleAssets]`
 * in O(activeModules.length) per lookup without merging 20k+ keys on bot switch.
 * Preserves the exact multi-variant and first-extension-wins rules of `getAssetSrc`.
 */
export class CompositeAssetIndex {
    readonly layers: readonly CachedAssetArrayIndex[]
    private readonly resolvedCache = new Map<string, AssetPath | null>()
    private materialized: AssetPaths | null = null

    constructor(layers: readonly CachedAssetArrayIndex[]) {
        this.layers = layers
    }

    get(key: string): AssetPath | undefined {
        const cached = this.resolvedCache.get(key)
        if (cached !== undefined) {
            return cached ?? undefined
        }

        const layers = this.layers
        let winningExt: string | undefined = undefined
        let firstPaths: string[] | null = null
        let mergedPaths: string[] | null = null

        for (let i = 0; i < layers.length; i++) {
            const entry = layers[i].entries.get(key)
            if (!entry) continue

            if (firstPaths === null) {
                winningExt = entry.defaultExt
                firstPaths = entry.defaultPaths
            } else {
                const matching = entry.defaultExt === winningExt
                    ? entry.defaultPaths
                    : entry.extraByExt?.get(winningExt)
                if (matching && matching.length > 0) {
                    if (mergedPaths === null) {
                        mergedPaths = firstPaths.slice()
                    }
                    for (let j = 0; j < matching.length; j++) {
                        mergedPaths.push(matching[j])
                    }
                }
            }
        }

        if (firstPaths === null) {
            return undefined
        }

        const result: AssetPath = {
            srcPaths: mergedPaths ?? firstPaths,
            ext: winningExt,
        }
        this.resolvedCache.set(key, result)
        return result
    }

    /**
     * Resolves an exact asset path with `checkImg()` precedence (character overrides
     * module, last entry of the same name within a layer wins — equivalent to
     * `new Map(moduleAssets.concat(charAssets).map(a => [name, path]))`).
     */
    getLastWinningPath(key: string): string | undefined {
        // Layer 0 is charAssets (highest priority); for module layers (1..N), later module wins.
        const layers = this.layers
        if (layers.length > 0) {
            const charHit = layers[0].entries.get(key)
            if (charHit) return charHit.lastPath
        }
        for (let i = layers.length - 1; i >= 1; i--) {
            const modHit = layers[i].entries.get(key)
            if (modHit) return modHit.lastPath
        }
        return undefined
    }

    /**
     * Iterates `(key, lastPath)` pairs matching `prefix` with the same precedence
     * as `moduleAssets.concat(charAssets)` for `checkImg()` fuzzy fallback.
     */
    *iterPrefixEntries(prefix: string): Generator<{ name: string; path: string }> {
        const layers = this.layers
        for (let i = 1; i < layers.length; i++) {
            for (const [name, entry] of layers[i].entries) {
                if (name.startsWith(prefix)) {
                    yield { name, path: entry.lastPath }
                }
            }
        }
        if (layers.length > 0) {
            for (const [name, entry] of layers[0].entries) {
                if (name.startsWith(prefix)) {
                    yield { name, path: entry.lastPath }
                }
            }
        }
    }

    setCachedClosest(key: string, match: AssetPath): void {
        this.resolvedCache.set(key, match)
    }

    /**
     * Lazily materializes a merged `AssetPaths` dictionary preserving insertion order
     * across layers (char first, then modules in order). Only invoked on a miss
     * when `findClosestAsset` needs the full keyset.
     */
    toAssetPaths(): AssetPaths {
        if (this.materialized) return this.materialized
        const out: AssetPaths = {}
        const layers = this.layers
        for (let i = 0; i < layers.length; i++) {
            for (const [key, entry] of layers[i].entries) {
                let existing = out[key]
                if (!existing) {
                    out[key] = {
                        srcPaths: entry.defaultPaths.slice(),
                        ext: entry.defaultExt,
                    }
                } else {
                    const matching = entry.defaultExt === existing.ext
                        ? entry.defaultPaths
                        : entry.extraByExt?.get(existing.ext)
                    if (matching && matching.length > 0) {
                        for (let j = 0; j < matching.length; j++) {
                            existing.srcPaths.push(matching[j])
                        }
                    }
                }
            }
        }
        this.materialized = out
        return out
    }
}

export function createCompositeAssetIndex(sources: readonly AssetIndexSource[]): CompositeAssetIndex {
    const layers: CachedAssetArrayIndex[] = []
    for (let i = 0; i < sources.length; i++) {
        const src = sources[i]
        if (!src || !Array.isArray(src.assets) || src.assets.length === 0) {
            // Preserve layer 0 slot for charAssets so getLastWinningPath precedence stays exact.
            if (i === 0) {
                layers.push({ len: 0, version: globalIndexVersion, entries: new Map() })
            }
            continue
        }
        layers.push(getOrBuildArrayIndex(src.assets, src.ownerKey))
    }
    return new CompositeAssetIndex(layers)
}
