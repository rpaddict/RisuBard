export type AssetPath = {
    srcPaths: string[]
    ext?: string
}
export type AssetPaths = {[key: string]: AssetPath}

// Reusable 1D rows for Levenshtein calculation to avoid per-call Int16Array(h*w) allocations.
let rowA = new Int32Array(256)
let rowB = new Int32Array(256)

function ensureRowCapacity(size: number) {
    if (rowA.length < size) {
        const next = Math.max(size, rowA.length * 2)
        rowA = new Int32Array(next)
        rowB = new Int32Array(next)
    }
}

// Levenshtein distance with O(min(len(a), len(b))) space
export function getDistance(a:string, b:string) {
    if (a === b) return 0
    if (a.length < b.length) {
        const tmp = a
        a = b
        b = tmp
    }
    const m = a.length
    const n = b.length
    if (n === 0) return m

    ensureRowCapacity(n + 1)
    let prev = rowA
    let curr = rowB
    for (let j = 0; j <= n; j++) {
        prev[j] = j
    }
    for (let i = 1; i <= m; i++) {
        const ca = a.charCodeAt(i - 1)
        curr[0] = i
        for (let j = 1; j <= n; j++) {
            const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
            const del = prev[j] + 1
            const ins = curr[j - 1] + 1
            const sub = prev[j - 1] + cost
            let best = del < ins ? del : ins
            if (sub < best) best = sub
            curr[j] = best
        }
        const swap = prev
        prev = curr
        curr = swap
    }
    return prev[n]
}

/**
 * Bounded Levenshtein distance that aborts as soon as the minimum possible
 * distance in the current row exceeds `maxLimit`. Returns `maxLimit + 1`
 * whenever the true distance is strictly greater than `maxLimit`.
 */
export function getBoundedDistance(a: string, b: string, maxLimit: number): number {
    if (a === b) return 0
    if (maxLimit <= 0) return 1
    if (a.length < b.length) {
        const tmp = a
        a = b
        b = tmp
    }
    const m = a.length
    const n = b.length
    if (m - n > maxLimit) return maxLimit + 1
    if (n === 0) return m

    ensureRowCapacity(n + 1)
    let prev = rowA
    let curr = rowB
    const inf = maxLimit + 1
    const initEnd = Math.min(n, maxLimit)
    for (let j = 0; j <= initEnd; j++) {
        prev[j] = j
    }
    for (let j = initEnd + 1; j <= n; j++) {
        prev[j] = inf
    }

    for (let i = 1; i <= m; i++) {
        const ca = a.charCodeAt(i - 1)
        const jStart = Math.max(1, i - maxLimit)
        const jEnd = Math.min(n, i + maxLimit)

        curr[0] = i
        if (jStart > 1) {
            curr[jStart - 1] = inf
        }

        let rowMin = inf
        for (let j = jStart; j <= jEnd; j++) {
            const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
            const del = prev[j] + 1
            const ins = curr[j - 1] + 1
            const sub = prev[j - 1] + cost
            let best = del < ins ? del : ins
            if (sub < best) best = sub
            curr[j] = best
            if (best < rowMin) rowMin = best
        }
        if (jEnd < n) {
            curr[jEnd + 1] = inf
        }
        if (rowMin > maxLimit) {
            return inf
        }

        const swap = prev
        prev = curr
        curr = swap
    }
    return prev[n]
}

const TRIM_EXTS = ['webp', 'png', 'jpg', 'jpeg', 'gif', 'mp4', 'webm', 'avi', 'm4p', 'm4v', 'mp3', 'wav', 'ogg']

export function trimmer(str:string){
    for(let i = 0; i < TRIM_EXTS.length; i++){
        const e = TRIM_EXTS[i]
        if(str.length > e.length + 1 && str.endsWith(e) && str.charCodeAt(str.length - e.length - 1) === 46){
            str = str.substring(0, str.length - e.length - 1)
        }
    }

    return str.trim().replace(/[_ -.]/g, '')
}

interface IndexedBucketItem {
    trimmed: string
    entry: AssetPath
    order: number
}

export interface ClosestAssetIndex {
    exactByTrimmed: Map<string, IndexedBucketItem[]>
    bucketsByLen: Map<number, IndexedBucketItem[]>
}

function mergeTies(ties: IndexedBucketItem[]): AssetPath {
    if (ties.length === 1) {
        const only = ties[0].entry
        return { srcPaths: [...new Set(only.srcPaths)], ext: only.ext }
    }
    ties.sort((a, b) => a.order - b.order)
    const ext = ties[0].entry.ext
    const seen = new Set<string>()
    const srcPaths: string[] = []
    for (let i = 0; i < ties.length; i++) {
        const asset = ties[i].entry
        if (asset.ext !== ext) continue
        for (let j = 0; j < asset.srcPaths.length; j++) {
            const p = asset.srcPaths[j]
            if (!seen.has(p)) {
                seen.add(p)
                srcPaths.push(p)
            }
        }
    }
    return { srcPaths, ext }
}

/**
 * Builds a length-bucketed + exact-trimmed index over `assetPaths`.
 * Callers should construct this lazily only on the first cache miss.
 */
export function createClosestAssetIndex(assetPaths: AssetPaths): ClosestAssetIndex {
    const exactByTrimmed = new Map<string, IndexedBucketItem[]>()
    const bucketsByLen = new Map<number, IndexedBucketItem[]>()
    let order = 0
    for (const key in assetPaths) {
        if (!Object.hasOwn(assetPaths, key)) continue
        const trimmed = trimmer(key)
        const item: IndexedBucketItem = {
            trimmed,
            entry: assetPaths[key],
            order: order++,
        }
        let exact = exactByTrimmed.get(trimmed)
        if (!exact) {
            exact = [item]
            exactByTrimmed.set(trimmed, exact)
        } else {
            exact.push(item)
        }
        const len = trimmed.length
        let bucket = bucketsByLen.get(len)
        if (!bucket) {
            bucket = [item]
            bucketsByLen.set(len, bucket)
        } else {
            bucket.push(item)
        }
    }
    return { exactByTrimmed, bucketsByLen }
}

export function findClosestAssetIndexed(
    name: string,
    index: ClosestAssetIndex,
    maxDifference: number
): AssetPath | null {
    if (!Number.isFinite(maxDifference) || maxDifference < 0) {
        return null
    }
    const trimmedName = trimmer(name)
    const exact = index.exactByTrimmed.get(trimmedName)
    if (exact && exact.length > 0) {
        return mergeTies(exact.slice())
    }
    if (maxDifference === 0) {
        return null
    }

    const nameLen = trimmedName.length
    let closestDist = Infinity
    let ties: IndexedBucketItem[] = []

    const scanBucket = (bucket: IndexedBucketItem[] | undefined) => {
        if (!bucket) return
        for (let i = 0; i < bucket.length; i++) {
            const item = bucket[i]
            const limit = closestDist < maxDifference ? closestDist : maxDifference
            const dist = getBoundedDistance(trimmedName, item.trimmed, limit)
            if (dist > limit) continue
            if (dist < closestDist) {
                closestDist = dist
                ties = [item]
            } else if (dist === closestDist) {
                ties.push(item)
            }
        }
    }

    for (let delta = 0; delta <= (closestDist < maxDifference ? closestDist : maxDifference); delta++) {
        scanBucket(index.bucketsByLen.get(nameLen + delta))
        if (delta > 0 && nameLen >= delta) {
            scanBucket(index.bucketsByLen.get(nameLen - delta))
        }
    }

    if (ties.length === 0) {
        return null
    }
    return mergeTies(ties)
}

/**
 * Nearest asset name for a missing one, searched over every loaded asset (character and module).
 * Names tied at the nearest distance (variants such as neutral_1 and neutral_2) are merged,
 * so the caller's per-message pick chooses among them. Returns null past maxDifference.
 */
export function findClosestAsset(name:string, assetPaths:AssetPaths, maxDifference:number): AssetPath | null {
    if (!Number.isFinite(maxDifference) || maxDifference < 0) {
        return null
    }
    const trimmedName = trimmer(name)
    const nameLen = trimmedName.length
    let closestDist = Infinity
    let ties: AssetPath[] = []
    for(const key in assetPaths){
        if(!Object.hasOwn(assetPaths, key)) continue
        const trimmedKey = trimmer(key)
        const limit = closestDist < maxDifference ? closestDist : maxDifference
        if(Math.abs(nameLen - trimmedKey.length) > limit){
            continue
        }
        const dist = getBoundedDistance(trimmedName, trimmedKey, limit)
        if(dist > maxDifference || dist > limit){
            continue
        }
        if(dist < closestDist){
            closestDist = dist
            ties = [assetPaths[key]]
        }
        else if(dist === closestDist){
            ties.push(assetPaths[key])
        }
    }
    if(ties.length === 0){
        return null
    }
    // Same rule as exact-name groups: only files of the first match's extension share one entry.
    const ext = ties[0].ext
    const srcPaths = [...new Set(ties.filter((asset) => asset.ext === ext).flatMap((asset) => asset.srcPaths))]
    return { srcPaths, ext }
}
