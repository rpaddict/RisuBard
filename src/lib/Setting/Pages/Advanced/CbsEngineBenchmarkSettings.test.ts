import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import {
    beginCbsBenchmarkTurn,
    endCbsBenchmarkTurn,
    ensureRapidCbsReady,
    recordCbsCall,
    resetCbsBenchmark,
    setCbsCompatMode,
    setCbsEngineMode,
} from 'src/ts/parser/rapidCbs'
import CbsEngineBenchmarkSettings from './CbsEngineBenchmarkSettings.svelte'

const wasmPath = resolve(process.cwd(), 'node_modules/@panpka/rapidcbs/dist/rcbs.wasm')

let component: ReturnType<typeof mount> | null = null

describe('CbsEngineBenchmarkSettings UI flow', () => {
    beforeAll(async () => {
        const ok = await ensureRapidCbsReady(readFileSync(wasmPath))
        expect(ok).toBe(true)
    })

    beforeEach(() => {
        localStorage.clear()
        setCbsEngineMode('js')
        setCbsCompatMode('compat')
        resetCbsBenchmark()
    })

    afterEach(async () => {
        if (component) {
            await unmount(component)
            component = null
        }
        document.body.replaceChildren()
        setCbsEngineMode('js')
        resetCbsBenchmark()
    })

    it('switches engines, persists settings, displays A/B speedup verdict, and resets cleanly', async () => {
        component = mount(CbsEngineBenchmarkSettings, { target: document.body })
        await tick()

        const jsRadio = document.querySelector<HTMLButtonElement>('[data-testid="cbs-engine-js"]')
        const rapidRadio = document.querySelector<HTMLButtonElement>('[data-testid="cbs-engine-rapidcbs"]')
        expect(jsRadio?.getAttribute('aria-checked')).toBe('true')
        expect(document.querySelector('[data-testid="cbs-compat-compat"]')).toBeNull()

        // Switch to RapidCBS and verify compat options + localStorage persistence
        rapidRadio?.click()
        await tick()
        expect(rapidRadio?.getAttribute('aria-checked')).toBe('true')
        expect(localStorage.getItem('risubard.cbsEngine')).toBe('rapidcbs')

        const panpkaBtn = document.querySelector<HTMLButtonElement>('[data-testid="cbs-compat-panpka"]')
        expect(panpkaBtn).not.toBeNull()
        panpkaBtn?.click()
        await tick()
        expect(panpkaBtn?.getAttribute('aria-checked')).toBe('true')
        expect(localStorage.getItem('risubard.cbsCompat')).toBe('panpka')

        // Record 1 JS turn and 1 RapidCBS turn
        setCbsEngineMode('js')
        const t1 = beginCbsBenchmarkTurn()
        recordCbsCall('js', 12.0, 2000, false)
        endCbsBenchmarkTurn(t1, 0)

        setCbsEngineMode('rapidcbs')
        const t2 = beginCbsBenchmarkTurn()
        recordCbsCall('rapidcbs', 1.5, 2000, false)
        endCbsBenchmarkTurn(t2, 0)
        await tick()

        const verdict = document.querySelector('[data-testid="cbs-speedup-verdict"]')
        expect(verdict).not.toBeNull()
        expect(verdict?.textContent).toContain('8.00x')

        // Remount and verify persisted state remains intact
        await unmount(component)
        component = mount(CbsEngineBenchmarkSettings, { target: document.body })
        await tick()
        expect(document.querySelector('[data-testid="cbs-engine-rapidcbs"]')?.getAttribute('aria-checked')).toBe('true')
        expect(document.querySelector('[data-testid="cbs-speedup-verdict"]')?.textContent).toContain('8.00x')

        // Toggle per-turn history table open
        const buttons = [...document.querySelectorAll<HTMLButtonElement>('.cbs-actions button')]
        const historyBtn = buttons[2]
        historyBtn?.click()
        await tick()
        expect(document.querySelectorAll('.cbs-table tbody tr')).toHaveLength(2)

        // Reset benchmark data
        const resetBtn = buttons[1]
        resetBtn?.click()
        await tick()
        expect(document.querySelector('[data-testid="cbs-speedup-verdict"]')).toBeNull()
        expect(document.querySelector('.cbs-table')).toBeNull()
    })
})
