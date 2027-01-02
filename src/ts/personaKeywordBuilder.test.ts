import { describe, expect, test } from 'vitest'
import {
    PERSONA_APPEARANCE_GROUPS,
    PERSONA_DRIVE_GROUPS,
    PERSONA_KEYWORD_ARCHETYPES,
    PERSONA_KEYWORD_CONFLICT_AXES,
    PERSONA_NUANCE_OPTIONS,
    PERSONA_SPECTRUM_AXES,
    PERSONA_SPEECH_REGISTER_OPTIONS,
    PERSONA_SPEECH_STYLE_OPTIONS,
    applyPersonaKeywordArchetype,
    buildPersonaKeywordRefinementInstruction,
    buildPersonaKeywordSheet,
    buildSelectedConflictSummaryMap,
    collectPersonaKeywordImportCandidates,
    createEmptyPersonaKeywordState,
    createPersonaBuilderMetadata,
    getConflictingOptionKinds,
    getOptionConflictsAgainstSelected,
    getPersonaKeywordCounts,
    getSelectedKeywordCategories,
    getSelectedKeywordChips,
    getSelectedKeywordConflicts,
    mergePersonaKeywordSheet,
    parsePersonaKeywordPayload,
    randomizePersonaKeywords,
    removePersonaKeywordChip,
    resolveNextPersonaBuilderMetadata,
    sanitizePersonaBuilderMetadata,
    sanitizePersonaKeywordState,
    serializePersonaKeywordPayload,
    toggleAppearanceOption,
    toggleDriveOption,
    toggleNuanceOption,
    toggleSpectrumLevel,
    toggleSpeechRegister,
    toggleSpeechStyle,
    updateKeywordRefinementInstruction,
} from './personaKeywordBuilder'

describe('personaKeywordBuilder', () => {
    test('returns an empty sheet when nothing is selected', () => {
        const state = createEmptyPersonaKeywordState('ko')
        expect(buildPersonaKeywordSheet(state)).toBe('')
        expect(getPersonaKeywordCounts(state)).toEqual({
            spectrum: 0,
            drive: 0,
            tone: 0,
            appearance: 0,
            personalityTotal: 0,
            total: 0,
            density: 'empty',
        })
    })

    test('toggles spectrum levels cleanly and resets to neutral when clicking the active level', () => {
        let state = createEmptyPersonaKeywordState('ko')
        state = toggleSpectrumLevel(state, 'energy', -2)
        expect(state.spectrum.energy).toBe(-2)

        state = toggleSpectrumLevel(state, 'energy', 1)
        expect(state.spectrum.energy).toBe(1)

        state = toggleSpectrumLevel(state, 'energy', 1)
        expect(state.spectrum.energy).toBe(0)
    })

    test('builds concise Korean and English sheets from the same selection without empty sections', () => {
        let state = createEmptyPersonaKeywordState('ko')
        state = toggleAppearanceOption(state, 'gender', 'male')
        state = toggleAppearanceOption(state, 'age', 'mid-late-20s')
        state = toggleAppearanceOption(state, 'hairLength', 'short-hair')
        state = toggleAppearanceOption(state, 'hairColor', 'black-hair')
        state = toggleAppearanceOption(state, 'accent', 'glasses')
        state = toggleSpectrumLevel(state, 'energy', 1)
        state = toggleSpectrumLevel(state, 'judgment', -2)
        state = toggleSpectrumLevel(state, 'transparency', -2)
        state = toggleNuanceOption(state, 'teasing')
        state = toggleDriveOption(state, 'motivation', 'practical-gain')
        state = toggleDriveOption(state, 'conflict', 'humor-deflect')
        state = toggleDriveOption(state, 'social', 'clear-boundaries')
        state = toggleDriveOption(state, 'counterweight', 'weak-to-praise')
        state = toggleSpeechRegister(state, 'polite')
        state = toggleSpeechStyle(state, 'witty')
        state = { ...state, customAppearance: '검은 장갑', customTrait: '커피 애호가' }

        const koSheet = buildPersonaKeywordSheet(state)
        expect(koSheet).toContain('- 외형: 남성, 20대 중후반, 짧은 흑발, 안경, 검은 장갑')
        expect(koSheet).toContain('- 성격: 친화적이고 편함, 철저한 계산과 논리, 철저한 가면과 포커페이스, 능글맞음, 커피 애호가')
        expect(koSheet).toContain('- 행동 원리:\n  - 핵심 동기: 실리와 이득 추구\n  - 갈등 대응: 농담과 여유로운 회유\n  - 대인 방식: 선을 분명히 그음')
        expect(koSheet).toContain('- 빈틈과 양면성: 진심 어린 칭찬과 호의에 약함')
        expect(koSheet).toContain('- 말투: 기본 존댓말, 유머와 가벼운 비꼬기 섞임')

        const enSheet = buildPersonaKeywordSheet({ ...state, outputLang: 'en' })
        expect(enSheet).toContain('- Appearance: male, mid-to-late 20s, short black hair, glasses, 검은 장갑')
        expect(enSheet).toContain('- Personality: approachable, sociable, strictly analytical, calculating, guarded, unreadable mask, teasing, sly, 커피 애호가')
        expect(enSheet).toContain('- Core Drive:\n  - Motivation: driven by practical gain and efficiency\n  - Under Conflict: deflects tension with humor and smooth talk\n  - Social Stance: maintains clear personal boundaries')
        expect(enSheet).toContain('- Counterweight: flustered by genuine praise or kindness')
        expect(enSheet).toContain('- Speech: polite speech, dry wit and banter')
    })

    test('applies quick archetypes while preserving appearance and output language', () => {
        let state = createEmptyPersonaKeywordState('en')
        state = toggleAppearanceOption(state, 'gender', 'female')
        state = toggleAppearanceOption(state, 'hairColor', 'silver-hair')

        const applied = applyPersonaKeywordArchetype(state, 'sly-strategist')
        expect(applied.outputLang).toBe('en')
        expect(applied.activeArchetypeId).toBe('sly-strategist')
        expect(applied.appearanceSingle.gender).toBe('female')
        expect(applied.appearanceSingle.hairColor).toBe('silver-hair')
        expect(applied.spectrum.judgment).toBe(-2)
        expect(applied.spectrum.transparency).toBe(-2)
        expect(applied.drives.motivation).toEqual(['practical-gain', 'curiosity'])
        expect(applied.speechRegister).toBe('polite')
    })

    test('lists selected chips and removes any chip cleanly', () => {
        let state = applyPersonaKeywordArchetype(createEmptyPersonaKeywordState('ko'), 'cool-pro')
        state = toggleAppearanceOption(state, 'gender', 'male')
        state = toggleAppearanceOption(state, 'accent', 'glasses')

        const chips = getSelectedKeywordChips(state, 'ko')
        expect(chips.length).toBeGreaterThan(5)

        let cleared = state
        for (const chip of chips) {
            cleared = removePersonaKeywordChip(cleared, chip)
        }
        expect(getSelectedKeywordChips(cleared, 'ko')).toEqual([])
        expect(buildPersonaKeywordSheet(cleared)).toBe('')
    })

    test('randomizes balanced non-dense character traits deterministically', () => {
        let seed = 0.13
        const rng = () => {
            seed = (seed * 9301 + 49297) % 233280 / 233280
            return seed
        }
        const randomized = randomizePersonaKeywords(createEmptyPersonaKeywordState('ko'), 'all', rng)
        const counts = getPersonaKeywordCounts(randomized)
        expect(counts.spectrum).toBe(4)
        expect(counts.drive).toBe(5)
        expect(counts.density).toBe('good')
        expect(buildPersonaKeywordSheet(randomized).length).toBeGreaterThan(30)
    })

    test('merges generated sheets for replace and append modes', () => {
        const sheet = '- 성격: 과묵하고 차분함'
        expect(mergePersonaKeywordSheet('이름: 서진', sheet, 'replace')).toBe(sheet)
        expect(mergePersonaKeywordSheet('이름: 서진', sheet, 'append')).toBe('이름: 서진\n\n- 성격: 과묵하고 차분함')
        expect(mergePersonaKeywordSheet('   ', sheet, 'append')).toBe(sheet)
    })

    test('flags dense selections when too many personality traits are stacked', () => {
        let state = createEmptyPersonaKeywordState('ko')
        for (const axis of PERSONA_SPECTRUM_AXES) {
            state = toggleSpectrumLevel(state, axis.id, 1)
        }
        state = toggleNuanceOption(state, 'teasing')
        state = toggleNuanceOption(state, 'playful')
        state = toggleNuanceOption(state, 'perceptive')
        expect(getPersonaKeywordCounts(state).density).toBe('dense')
    })

    test('covers all catalog invariants, unique ids, archetype references, and refinement instructions', () => {
        expect(PERSONA_SPECTRUM_AXES).toHaveLength(10)
        expect(PERSONA_DRIVE_GROUPS).toHaveLength(4)
        expect(PERSONA_KEYWORD_ARCHETYPES).toHaveLength(14)

        const axisIds = new Set(PERSONA_SPECTRUM_AXES.map((a) => a.id))
        expect(axisIds.size).toBe(PERSONA_SPECTRUM_AXES.length)
        const nuanceIds = new Set(PERSONA_NUANCE_OPTIONS.map((o) => o.id))
        expect(nuanceIds.size).toBe(PERSONA_NUANCE_OPTIONS.length)
        const registerIds = new Set(PERSONA_SPEECH_REGISTER_OPTIONS.map((o) => o.id))
        expect(registerIds.size).toBe(PERSONA_SPEECH_REGISTER_OPTIONS.length)
        const styleIds = new Set(PERSONA_SPEECH_STYLE_OPTIONS.map((o) => o.id))
        expect(styleIds.size).toBe(PERSONA_SPEECH_STYLE_OPTIONS.length)
        for (const group of PERSONA_DRIVE_GROUPS) {
            expect(new Set(group.options.map((o) => o.id)).size).toBe(group.options.length)
        }
        for (const group of PERSONA_APPEARANCE_GROUPS) {
            expect(new Set(group.options.map((o) => o.id)).size).toBe(group.options.length)
        }
        const archetypeIds = new Set(PERSONA_KEYWORD_ARCHETYPES.map((a) => a.id))
        expect(archetypeIds.size).toBe(PERSONA_KEYWORD_ARCHETYPES.length)

        for (const archetype of PERSONA_KEYWORD_ARCHETYPES) {
            for (const axisId of Object.keys(archetype.spectrum)) {
                expect(axisIds.has(axisId as any)).toBe(true)
            }
            for (const group of PERSONA_DRIVE_GROUPS) {
                const valid = new Set(group.options.map((o) => o.id))
                for (const id of archetype.drives[group.id] ?? []) {
                    expect(valid.has(id)).toBe(true)
                }
            }
            for (const id of archetype.nuances) expect(nuanceIds.has(id)).toBe(true)
            if (archetype.speechRegister) expect(registerIds.has(archetype.speechRegister)).toBe(true)
            for (const id of archetype.speechStyles ?? []) expect(styleIds.has(id)).toBe(true)
        }

        const villain = applyPersonaKeywordArchetype(createEmptyPersonaKeywordState('ko'), 'cruel-tyrant')
        const villainSheet = buildPersonaKeywordSheet(villain)
        expect(villainSheet).toContain('잔혹하고 무자비하며 수단을 가리지 않음')
        expect(villainSheet).toContain('고통과 역경에도 꺾이지 않는 불굴의 강인함')
        expect(villainSheet).toContain('서늘한 살기와 압도적인 위협감')
        expect(villainSheet).toContain('상대를 내려다보는 거만한 하대')

        expect(buildPersonaKeywordRefinementInstruction('ko')).toContain('키워드')
        expect(buildPersonaKeywordRefinementInstruction('en')).toContain('keyword')
    })

    test('generates surgical preserve-mode refinement instructions listing only selected categories', () => {
        let state = createEmptyPersonaKeywordState('ko')
        state = toggleAppearanceOption(state, 'gender', 'male')
        state = toggleAppearanceOption(state, 'build', 'tall')
        state = toggleAppearanceOption(state, 'hairColor', 'brown-hair')
        const categories = getSelectedKeywordCategories(state)
        expect(categories).toEqual(['appearance'])

        const sheet = buildPersonaKeywordSheet(state)
        const koInstruction = buildPersonaKeywordRefinementInstruction('ko', {
            mode: 'preserve',
            sheet,
            selectedCategories: categories,
        })
        expect(koInstruction).toContain('선택한 항목(외형)만')
        expect(koInstruction).toContain('성격, 행동 원리, 빈틈과 양면성, 말투')
        expect(koInstruction).toContain('[반영할 키워드]')
        expect(koInstruction).toContain(sheet)

        const enInstruction = buildPersonaKeywordRefinementInstruction('en', {
            mode: 'preserve',
            sheet: '- Appearance: male, tall, brown hair',
            selectedCategories: categories,
        })
        expect(enInstruction).toContain('only the selected sections (Appearance)')
        expect(enInstruction).toContain('[Keywords to Apply]')
    })

    test('generates transform (remodel) and overwrite (write fresh) instructions with optional core concept', () => {
        const sheet = '- 성격: 친화적이고 편함\n- 말투: 기본 존댓말'
        const koTransform = buildPersonaKeywordRefinementInstruction('ko', {
            mode: 'transform',
            sheet,
            selectedCategories: ['personality', 'speech'],
            hasCoreConcept: true,
        })
        expect(koTransform).toContain('핵심 뼈대는 유지하면서')
        expect(koTransform).toContain('선택한 항목(성격, 말투)')
        expect(koTransform).toContain('입력한 핵심 개성과 아래 키워드')
        expect(koTransform).toContain('[변조 기준 키워드]')
        expect(koTransform).toContain(sheet)

        const enTransform = buildPersonaKeywordRefinementInstruction('en', {
            mode: 'transform',
            sheet: '- Personality: warm\n- Speech: polite speech',
            selectedCategories: ['personality', 'speech'],
            hasCoreConcept: false,
        })
        expect(enTransform).toContain('actively remodeling the character around the selected sections (Personality, Speech)')
        expect(enTransform).toContain('[Remodel Keywords]')

        const koOverwrite = buildPersonaKeywordRefinementInstruction('ko', {
            mode: 'overwrite',
            sheet,
            selectedCategories: ['personality', 'speech'],
            hasCoreConcept: true,
        })
        expect(koOverwrite).toContain('입력한 핵심 개성을 중심 뼈대로 삼아')
        expect(koOverwrite).toContain('[반영할 키워드]')
        expect(koOverwrite).toContain(sheet)

        const conceptOnlyKo = buildPersonaKeywordRefinementInstruction('ko', {
            mode: 'overwrite',
            hasCoreConcept: true,
        })
        expect(conceptOnlyKo).toContain('입력한 핵심 개성을 중심으로')
        expect(conceptOnlyKo).not.toContain('[반영할 키워드]')
    })

    test('updates auto-generated keyword instructions without losing custom user notes', () => {
        const auto1 = '[반영할 키워드]\n- 외형: 흑발'
        const auto2 = '[반영할 키워드]\n- 외형: 갈발'
        expect(updateKeywordRefinementInstruction('', auto1, '')).toBe(auto1)
        expect(updateKeywordRefinementInstruction(auto1, auto2, auto1)).toBe(auto2)
        expect(updateKeywordRefinementInstruction(`키는 182cm로 맞춰 줘\n\n${auto1}`, auto2, auto1))
            .toBe(`키는 182cm로 맞춰 줘\n\n${auto2}`)
    })

    test('sanitizes persisted keyword builder state safely against invalid or unknown ids', () => {
        const sanitized = sanitizePersonaKeywordState({
            outputLang: 'en',
            activeArchetypeId: 'not-real',
            spectrum: { energy: 2, judgment: 99 },
            drives: { motivation: ['loyalty', 'bogus'] },
            nuances: ['gentle', 'unknown'],
            speechRegister: 'polite',
            speechStyles: ['soft', 'bad'],
            appearanceSingle: { gender: 'male', hairColor: 'rainbow' },
            appearanceMulti: { build: ['tall', 'giant'] },
            customAppearance: 'scar',
            customTrait: 'coffee lover',
        }, 'ko')
        expect(sanitized.outputLang).toBe('en')
        expect(sanitized.activeArchetypeId).toBe('')
        expect(sanitized.spectrum.energy).toBe(2)
        expect(sanitized.spectrum.judgment).toBe(0)
        expect(sanitized.drives.motivation).toEqual(['loyalty'])
        expect(sanitized.nuances).toEqual(['gentle'])
        expect(sanitized.speechRegister).toBe('polite')
        expect(sanitized.speechStyles).toEqual(['soft'])
        expect(sanitized.appearanceSingle.gender).toBe('male')
        expect(sanitized.appearanceSingle.hairColor).toBe('')
        expect(sanitized.appearanceMulti.build).toEqual(['tall'])
        expect(sanitized.customAppearance).toBe('scar')
        expect(sanitized.customTrait).toBe('coffee lover')
    })

    test('creates, overwrites, and protects persona builder metadata across revision rounds', () => {
        const round1State = toggleSpectrumLevel(createEmptyPersonaKeywordState('ko'), 'judgment', -1)
        const round1 = createPersonaBuilderMetadata({
            keywordState: round1State,
            coreConcept: '오래된 서점 주인',
            updatedAt: 1000,
        })
        expect(round1).toMatchObject({
            version: 1,
            coreConcept: '오래된 서점 주인',
            updatedAt: 1000,
        })

        // Final revision overwrites previous metadata when new keywords/concept are active
        const round2State = toggleSpectrumLevel(round1State, 'planning', -1)
        const round2 = resolveNextPersonaBuilderMetadata(round1, {
            keywordState: round2State,
            coreConcept: '고서 복원가',
            updatedAt: 2000,
        })
        expect(round2?.coreConcept).toBe('고서 복원가')
        expect(round2?.keywordState.spectrum.planning).toBe(-1)
        expect(round2?.updatedAt).toBe(2000)

        // Empty builder state preserves existing saved metadata instead of wiping it
        const kept = resolveNextPersonaBuilderMetadata(round2, {
            keywordState: createEmptyPersonaKeywordState('ko'),
            coreConcept: '   ',
            updatedAt: 3000,
        })
        expect(kept).toEqual(round2)
        expect(sanitizePersonaBuilderMetadata({ version: 1, keywordState: createEmptyPersonaKeywordState('ko') })).toBeUndefined()
    })

    test('serializes and parses clipboard keyword payloads while rejecting invalid input', () => {
        let state = createEmptyPersonaKeywordState('ko')
        state = toggleSpectrumLevel(state, 'energy', -1)
        state = toggleDriveOption(state, 'motivation', 'loyalty')
        state = toggleAppearanceOption(state, 'gender', 'male')
        state = { ...state, customTrait: '커피 애호가' }

        const serialized = serializePersonaKeywordPayload(state, '도서관 사서')
        expect(serialized).toContain('"format":"risubard-persona-keywords"')
        expect(serialized).not.toContain('"planning":0')

        const parsed = parsePersonaKeywordPayload(serialized, 'en')
        expect(parsed).not.toBeNull()
        expect(parsed?.coreConcept).toBe('도서관 사서')
        expect(parsed?.keywordState.outputLang).toBe('ko')
        expect(parsed?.keywordState.spectrum.energy).toBe(-1)
        expect(parsed?.keywordState.drives.motivation).toEqual(['loyalty'])
        expect(parsed?.keywordState.appearanceSingle.gender).toBe('male')
        expect(parsed?.keywordState.customTrait).toBe('커피 애호가')

        expect(parsePersonaKeywordPayload('')).toBeNull()
        expect(parsePersonaKeywordPayload('not json')).toBeNull()
        expect(parsePersonaKeywordPayload('{"foo":"bar"}')).toBeNull()
        expect(parsePersonaKeywordPayload('{"format":"risubard-persona-keywords","version":1,"keywordState":{}}')).toBeNull()
    })

    test('collects import candidates from global and character personas sorted by recency', () => {
        const metaOld = createPersonaBuilderMetadata({
            keywordState: toggleSpectrumLevel(createEmptyPersonaKeywordState('ko'), 'energy', 1),
            coreConcept: '카페 바리스타',
            updatedAt: 1000,
        })
        const metaNew = createPersonaBuilderMetadata({
            keywordState: {
                ...toggleAppearanceOption(createEmptyPersonaKeywordState('ko'), 'gender', 'female'),
                customTrait: '야행성',
            },
            updatedAt: 2000,
        })
        const metaSelf = createPersonaBuilderMetadata({
            keywordState: toggleSpectrumLevel(createEmptyPersonaKeywordState('ko'), 'outlook', -1),
            updatedAt: 3000,
        })

        const candidates = collectPersonaKeywordImportCandidates({
            globalPersonas: [
                { id: 'p-self', name: '현재 페르소나', icon: 'self.png', builderMetadata: metaSelf },
                { id: 'p-old', name: '민수', icon: 'minsu.png', builderMetadata: metaOld },
                { id: 'p-none', name: '메타없음', icon: '' },
            ],
            characterPersonas: [
                { id: 'p-local', name: '서연', icon: 'seoyeon.png', builderMetadata: metaNew },
            ],
            characterName: '세라',
            excludePersonaId: 'p-self',
            uiLang: 'ko',
        })

        expect(candidates.map((c) => c.personaId)).toEqual(['p-local', 'p-old'])
        expect(candidates[0]).toMatchObject({
            name: '서연',
            scope: 'character',
            scopeLabel: '세라',
            totalCount: 2,
        })
        expect(candidates[0].previewLabels).toContain('여성')
        expect(candidates[0].previewLabels).toContain('야행성')
        expect(candidates[1]).toMatchObject({
            name: '민수',
            scope: 'global',
            totalCount: 1,
        })
    })

    test('validates all conflict axis keys exist and built-in archetypes stay conflict-free', () => {
        const validKeys = new Set<string>()
        for (const axis of PERSONA_SPECTRUM_AXES) {
            for (const opt of axis.options) validKeys.add(`spectrum:${axis.id}:${opt.level}`)
        }
        for (const group of PERSONA_DRIVE_GROUPS) {
            for (const opt of group.options) validKeys.add(`drive:${group.id}:${opt.id}`)
        }
        for (const opt of PERSONA_NUANCE_OPTIONS) validKeys.add(`nuance:${opt.id}`)
        for (const opt of PERSONA_SPEECH_REGISTER_OPTIONS) validKeys.add(`speechRegister:${opt.id}`)
        for (const opt of PERSONA_SPEECH_STYLE_OPTIONS) validKeys.add(`speechStyle:${opt.id}`)
        for (const group of PERSONA_APPEARANCE_GROUPS) {
            const prefix = group.mode === 'single' ? 'appearanceSingle' : 'appearanceMulti'
            for (const opt of group.options) validKeys.add(`${prefix}:${group.id}:${opt.id}`)
        }

        for (const axis of PERSONA_KEYWORD_CONFLICT_AXES) {
            for (const group of axis.groups) {
                for (const key of group) {
                    expect(validKeys.has(key), `Unknown conflict key: ${key}`).toBe(true)
                    expect(key.startsWith('drive:counterweight:')).toBe(false)
                }
            }
        }

        for (const archetype of PERSONA_KEYWORD_ARCHETYPES) {
            const state = applyPersonaKeywordArchetype(createEmptyPersonaKeywordState('ko'), archetype.id)
            expect(getSelectedKeywordConflicts(state, 'ko'), `Archetype ${archetype.id} should not self-conflict`).toEqual([])
        }
    })

    test('classifies contradictions vs contrasts, skips single-select peers and counterweights', () => {
        // Hard contradiction: appearance height/age
        expect(getConflictingOptionKinds('appearanceMulti:build:petite').get('appearanceMulti:build:tall')).toBe('contradiction')
        expect(getConflictingOptionKinds('appearanceMulti:age:early-20s').get('appearanceMulti:age:40s-plus')).toBe('contradiction')

        // Soft contrast: personality nuances and cross-tab spectrum <-> nuance
        expect(getConflictingOptionKinds('nuance:ruthless').get('nuance:gentle')).toBe('contrast')
        expect(getConflictingOptionKinds('spectrum:morality:2').get('nuance:ruthless')).toBe('contrast')

        // Single-select peers auto-replace on click, so they must not report as conflicts
        expect(getConflictingOptionKinds('spectrum:morality:2').has('spectrum:morality:-2')).toBe(false)
        expect(getConflictingOptionKinds('speechRegister:polite').has('speechRegister:rough-slang')).toBe(false)

        // Counterweight and deliberate "cold except inner circle" combo stay conflict-free
        let deliberate = createEmptyPersonaKeywordState('ko')
        deliberate = toggleNuanceOption(deliberate, 'ruthless')
        deliberate = toggleDriveOption(deliberate, 'social', 'inner-circle')
        deliberate = toggleDriveOption(deliberate, 'counterweight', 'awkward-care')
        expect(getSelectedKeywordConflicts(deliberate, 'ko')).toEqual([])

        // Combined contradiction + contrast sorts contradictions first and builds summary maps
        let mixed = createEmptyPersonaKeywordState('ko')
        mixed = toggleNuanceOption(mixed, 'ruthless')
        mixed = toggleNuanceOption(mixed, 'gentle')
        mixed = toggleAppearanceOption(mixed, 'build', 'petite')
        mixed = toggleAppearanceOption(mixed, 'build', 'tall')

        const pairs = getSelectedKeywordConflicts(mixed, 'ko')
        expect(pairs).toHaveLength(2)
        expect(pairs[0]).toMatchObject({ kind: 'contradiction', aLabel: '아담함', bLabel: '장신' })
        expect(pairs[1]).toMatchObject({ kind: 'contrast', aLabel: '냉혹함', bLabel: '다정함' })

        const summaryMap = buildSelectedConflictSummaryMap(pairs)
        expect(summaryMap.get('nuance:ruthless')?.kind).toBe('contrast')
        expect(summaryMap.get('nuance:ruthless')?.peers.map((p) => p.label)).toEqual(['다정함'])

        // Preview against selected chips works before the opposing option is clicked
        const chips = getSelectedKeywordChips(toggleNuanceOption(createEmptyPersonaKeywordState('ko'), 'gentle'), 'ko')
        const preview = getOptionConflictsAgainstSelected('nuance:ruthless', chips)
        expect(preview).toMatchObject({
            kind: 'contrast',
            peers: [{ key: 'nuance:gentle', label: '다정함', kind: 'contrast' }],
        })
    })
})
