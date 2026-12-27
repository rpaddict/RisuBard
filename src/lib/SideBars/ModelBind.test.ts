import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('sidebar model mode persistence', () => {
    test('uses the last selected mode when creating a new chat', () => {
        const modelBind = read('src/lib/SideBars/ModelBind.svelte')
        const chatList = read('src/lib/SideBars/SideChatList.svelte')

        expect(modelBind).toMatch(
            /if \(!bindingTarget\) \{\s*DBState\.db\.useModelPresetByDefault = main;[\s\S]*DBState\.db\.subUseModelPresetByDefault = target\.subUseModelPreset;/
        )
        expect(chatList).toMatch(
            /const modelDefaults = newChatModelDefaults\(chara, activeChat\)[\s\S]*\.\.\.modelDefaults,/
        )
    })

    test('saving a preset binding as default also saves the main and sub modes as new-chat defaults', () => {
        const modelBind = read('src/lib/SideBars/ModelBind.svelte')

        expect(modelBind).toMatch(
            /async function confirmSetAsDefault[\s\S]*DBState\.db\.useModelPresetByDefault = mainPreset;[\s\S]*DBState\.db\.subUseModelPresetByDefault = subPreset;[\s\S]*DBState\.db\.defaultModelBinding/
        )
    })

    test('tracks recent models separately for main and sub slots in the sidebar', () => {
        const modelBind = read('src/lib/SideBars/ModelBind.svelte')

        expect(modelBind).toContain('recentSlot="main"')
        expect(modelBind).toContain('recentSlot="sub"')
    })
})
