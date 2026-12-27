import { afterEach, describe, expect, test } from 'vitest'
import { performance } from 'node:perf_hooks'
import {
    createCompositeAssetIndex,
    invalidateAssetArrayIndex,
    registerRawDatabaseAssets,
} from '../assetIndex'
import {
    createClosestAssetIndex,
    findClosestAsset,
    findClosestAssetIndexed,
    getBoundedDistance,
    getDistance,
    type AssetPaths,
} from '../closestAsset'

function buildRealisticAssets(prefix: string, count: number): [string, string, string][] {
    const out: [string, string, string][] = new Array(count)
    for (let i = 0; i < count; i++) {
        out[i] = [
            `${prefix}_char_${String(Math.floor(i / 40)).padStart(3, '0')}.outfit_${i % 8}.expr_${i % 5}_${i}`,
            `assets/${prefix}_${i}.webp`,
            'webp',
        ]
    }
    return out
}

describe('P0-1: CompositeAssetIndex multi-variant, extension rules, proxy avoidance & cache invalidation', () => {
    afterEach(() => {
        invalidateAssetArrayIndex()
    })

    test('preserves exact multi-variant and first-extension-wins rules across character and multiple modules', () => {
        const charAssets: [string, string, string][] = [
            ['Hero', 'char/hero_1.webp', 'webp'],
            ['hero', 'char/hero_wrong.png', 'png'],
            ['Shared', 'char/shared_c.png', 'png'],
        ]
        const modA: [string, string, string][] = [
            ['HERO', 'modA/hero_png.png', 'png'],
            ['hero', 'modA/hero_2.webp', 'webp'],
            ['ModOnly', 'modA/only_1.png', 'png'],
            ['ModOnly', 'modA/only_2.webp', 'webp'],
        ]
        const modB: [string, string, string][] = [
            ['hero', 'modB/hero_3.webp', 'webp'],
            ['ModOnly', 'modB/only_3.png', 'png'],
            ['ModOnly', 'modB/only_4.webp', 'webp'],
            ['Shared', 'modB/shared_b.png', 'png'],
        ]

        const index = createCompositeAssetIndex([
            { ownerKey: 'char:c1', assets: charAssets },
            { ownerKey: 'module:mA', assets: modA },
            { ownerKey: 'module:mB', assets: modB },
        ])

        // Character set ext='webp'; modA's png is ignored while modA's webp and modB's webp append in order!
        expect(index.get('hero')).toEqual({
            ext: 'webp',
            srcPaths: ['char/hero_1.webp', 'modA/hero_2.webp', 'modB/hero_3.webp'],
        })
        // ModA set ext='png' first; modA webp ignored, modB png appended.
        expect(index.get('modonly')).toEqual({
            ext: 'png',
            srcPaths: ['modA/only_1.png', 'modB/only_3.png'],
        })
        expect(index.get('shared')).toEqual({
            ext: 'png',
            srcPaths: ['char/shared_c.png', 'modB/shared_b.png'],
        })
    })

    test('matches checkImg precedence (character overrides modules, last duplicate wins)', () => {
        const charAssets: [string, string, string][] = [
            ['portrait', 'char/first.png', 'png'],
            ['PORTRAIT', 'char/second.png', 'png'],
        ]
        const modA: [string, string, string][] = [
            ['portrait', 'modA/p.png', 'png'],
            ['bg', 'modA/bg.webp', 'webp'],
        ]
        const modB: [string, string, string][] = [
            ['bg', 'modB/bg_override.webp', 'webp'],
        ]
        const index = createCompositeAssetIndex([
            { ownerKey: 'char:c1', assets: charAssets },
            { ownerKey: 'module:mA', assets: modA },
            { ownerKey: 'module:mB', assets: modB },
        ])
        expect(index.getLastWinningPath('portrait')).toBe('char/second.png')
        expect(index.getLastWinningPath('bg')).toBe('modB/bg_override.webp')
    })

    test('scans raw unproxied arrays on initial load without triggering element Proxy get traps', () => {
        const rawModAssets = buildRealisticAssets('official', 2000)
        registerRawDatabaseAssets({
            modules: [{ id: 'mod-big', assets: rawModAssets }],
        })

        let elementGets = 0
        const proxiedModAssets = new Proxy(rawModAssets, {
            get(target, prop, receiver) {
                if (typeof prop === 'string' && /^\d+$/.test(prop)) {
                    elementGets += 1
                }
                return Reflect.get(target, prop, receiver)
            },
        })

        const index = createCompositeAssetIndex([
            { ownerKey: 'char:c1', assets: [] },
            { ownerKey: 'module:mod-big', assets: proxiedModAssets },
        ])

        expect(elementGets).toBe(0)
        expect(index.get(rawModAssets[1999][0].toLowerCase())?.srcPaths).toEqual([rawModAssets[1999][1]])
    })

    test('immediately reflects asset add, rename, delete, folder reload, and module toggle changes', () => {
        const charAssets: [string, string, string][] = [
            ['hero_idle', 'assets/idle.webp', 'webp'],
        ]
        const modAssets: [string, string, string][] = [
            ['mod_bg', 'assets/mod_bg.webp', 'webp'],
        ]
        registerRawDatabaseAssets({
            characters: [{ chaId: 'c1', additionalAssets: charAssets }],
            modules: [{ id: 'm1', assets: modAssets }],
        })

        // Initial lookup
        let index = createCompositeAssetIndex([
            { ownerKey: 'char:c1', assets: charAssets },
            { ownerKey: 'module:m1', assets: modAssets },
        ])
        expect(index.get('hero_idle')?.srcPaths).toEqual(['assets/idle.webp'])
        expect(index.get('mod_bg')?.srcPaths).toEqual(['assets/mod_bg.webp'])

        // 1. In-place rename (bind:value in CharConfig) + invalidate
        charAssets[0][0] = 'hero_battle'
        invalidateAssetArrayIndex(charAssets, 'char:c1')
        index = createCompositeAssetIndex([
            { ownerKey: 'char:c1', assets: charAssets },
            { ownerKey: 'module:m1', assets: modAssets },
        ])
        expect(index.get('hero_idle')).toBeUndefined()
        expect(index.get('hero_battle')?.srcPaths).toEqual(['assets/idle.webp'])

        // 2. Add asset (push + slice)
        const afterAdd = [...charAssets, ['hero_win', 'assets/win.webp', 'webp'] as [string, string, string]]
        invalidateAssetArrayIndex(afterAdd, 'char:c1')
        index = createCompositeAssetIndex([
            { ownerKey: 'char:c1', assets: afterAdd },
            { ownerKey: 'module:m1', assets: modAssets },
        ])
        expect(index.get('hero_win')?.srcPaths).toEqual(['assets/win.webp'])

        // 3. Delete asset (splice + slice)
        const afterDelete = afterAdd.slice(1)
        invalidateAssetArrayIndex(afterDelete, 'char:c1')
        index = createCompositeAssetIndex([
            { ownerKey: 'char:c1', assets: afterDelete },
            { ownerKey: 'module:m1', assets: modAssets },
        ])
        expect(index.get('hero_battle')).toBeUndefined()
        expect(index.get('hero_win')?.srcPaths).toEqual(['assets/win.webp'])

        // 4. Module toggle off
        index = createCompositeAssetIndex([
            { ownerKey: 'char:c1', assets: afterDelete },
        ])
        expect(index.get('mod_bg')).toBeUndefined()

        // 5. Asset folder reload (new DB registration with replaced array)
        const reloadedAssets: [string, string, string][] = [
            ['reloaded_cg', 'assets/reloaded.png', 'png'],
        ]
        registerRawDatabaseAssets({
            characters: [{ chaId: 'c1', additionalAssets: reloadedAssets }],
        })
        index = createCompositeAssetIndex([
            { ownerKey: 'char:c1', assets: reloadedAssets },
        ])
        expect(index.get('reloaded_cg')?.srcPaths).toEqual(['assets/reloaded.png'])
        expect(index.get('hero_win')).toBeUndefined()
    })

    test('20,554-asset scale benchmark: warm bot switch reuses cached module index in < 2ms', () => {
        const charA = buildRealisticAssets('botA', 1674)
        const charB = buildRealisticAssets('botB', 1674)
        const modOfficial = buildRealisticAssets('official', 18880)

        registerRawDatabaseAssets({
            characters: [
                { chaId: 'botA', additionalAssets: charA },
                { chaId: 'botB', additionalAssets: charB },
            ],
            modules: [{ id: 'official', assets: modOfficial }],
        })

        const t0 = performance.now()
        const idxA = createCompositeAssetIndex([
            { ownerKey: 'char:botA', assets: charA },
            { ownerKey: 'module:official', assets: modOfficial },
        ])
        const coldMs = performance.now() - t0

        // Warm switch to Bot B sharing the same 18,880-asset module
        const t1 = performance.now()
        const idxB = createCompositeAssetIndex([
            { ownerKey: 'char:botB', assets: charB },
            { ownerKey: 'module:official', assets: modOfficial },
        ])
        const switchToBMs = performance.now() - t1

        // Warm switch back to Bot A (both charA and modOfficial cached)
        const t2 = performance.now()
        const idxABack = createCompositeAssetIndex([
            { ownerKey: 'char:botA', assets: charA },
            { ownerKey: 'module:official', assets: modOfficial },
        ])
        const warmReturnMs = performance.now() - t2

        expect(idxA.get(modOfficial[18879][0].toLowerCase())?.srcPaths).toEqual([modOfficial[18879][1]])
        expect(idxB.get(charB[500][0].toLowerCase())?.srcPaths).toEqual([charB[500][1]])
        expect(idxABack.get(charA[500][0].toLowerCase())?.srcPaths).toEqual([charA[500][1]])
        // Warm switch back must be sub-millisecond (O(1) WeakMap hits)
        expect(warmReturnMs).toBeLessThan(2)
        // Cold build for 20,554 assets should stay fast
        expect(coldMs).toBeLessThan(250)
        expect(switchToBMs).toBeLessThan(50)
    })
})

describe('P1-7: ClosestAssetIndex + bounded Levenshtein accuracy and 20k performance', () => {
    test('getBoundedDistance matches exact getDistance within limit and aborts above limit', () => {
        const pairs: [string, string][] = [
            ['kitten', 'sitting'],
            ['yaoyorozumomo', 'yaoyorozumomo1'],
            ['abc', 'abcdefghi'],
            ['same', 'same'],
            ['', 'hello'],
        ]
        for (const [a, b] of pairs) {
            const exact = getDistance(a, b)
            expect(getBoundedDistance(a, b, exact)).toBe(exact)
            expect(getBoundedDistance(a, b, exact + 2)).toBe(exact)
            if (exact > 0) {
                expect(getBoundedDistance(a, b, exact - 1)).toBeGreaterThan(exact - 1)
            }
        }
    })

    test('findClosestAssetIndexed preserves tie-breaking extension order identically to findClosestAsset', () => {
        const paths: AssetPaths = {
            'hero_smile_a': { srcPaths: ['a.png'], ext: 'png' },
            'hero_smile_b': { srcPaths: ['b.png'], ext: 'png' },
            'hero_smile_c': { srcPaths: ['c.webp'], ext: 'webp' },
            'hero_smile': { srcPaths: ['exact_trimmed.png'], ext: 'png' },
        }
        const index = createClosestAssetIndex(paths)
        expect(findClosestAssetIndexed('hero.smile.webp', index, 4)).toEqual(
            findClosestAsset('hero.smile.webp', paths, 4)
        )
        // Different length tie (dist 1): 'hero_smile_a' vs 'hero_smil'
        const mixedLen: AssetPaths = {
            'alpha_1': { srcPaths: ['first.webp'], ext: 'webp' },
            'alpha': { srcPaths: ['second.png'], ext: 'png' },
            'alpha_2': { srcPaths: ['third.webp'], ext: 'webp' },
        }
        const mixedIdx = createClosestAssetIndex(mixedLen)
        expect(findClosestAssetIndexed('alpha_', mixedIdx, 4)).toEqual(
            findClosestAsset('alpha_', mixedLen, 4)
        )
    })

    test('indexed missing-asset search across 20,554 assets stays fast', () => {
        const all = [
            ...buildRealisticAssets('mha', 1674),
            ...buildRealisticAssets('official', 18880),
        ]
        const paths: AssetPaths = {}
        for (const [name, p, ext] of all) {
            paths[name.toLowerCase()] = { srcPaths: [p], ext }
        }
        const index = createClosestAssetIndex(paths)

        const queries = [
            'official_char_050.outfit_3.expr_2_99999',
            'completely_missing_tag_xyz_12345',
            'mha_char_010.outfit_1.expr_1_400',
            'another_missing_sprite_name_v2',
        ]
        const t0 = performance.now()
        for (const q of queries) {
            const indexedRes = findClosestAssetIndexed(q, index, 4)
            const linearRes = findClosestAsset(q, paths, 4)
            expect(indexedRes).toEqual(linearRes)
        }
        const elapsed = performance.now() - t0
        expect(elapsed).toBeLessThan(1500)
    })
})
