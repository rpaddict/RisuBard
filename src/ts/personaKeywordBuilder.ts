export type PersonaKeywordOutputLang = 'ko' | 'en'
export type SpectrumLevel = -2 | -1 | 0 | 1 | 2
export type ActiveSpectrumLevel = Exclude<SpectrumLevel, 0>
export type PersonaKeywordTabId = 'spectrum' | 'drive' | 'tone' | 'appearance'
export type PersonaKeywordCategoryId = 'appearance' | 'personality' | 'coreDrive' | 'counterweight' | 'speech'
export type PersonaKeywordRefineMode = 'preserve' | 'transform' | 'overwrite'
export type KeywordConflictKind = 'contradiction' | 'contrast'

export interface PersonaKeywordConflictAxis {
    id: string
    kind: KeywordConflictKind
    groups: readonly (readonly string[])[]
}

export interface KeywordConflictPeer {
    key: string
    label: string
    kind: KeywordConflictKind
}

export interface KeywordConflictSummary {
    kind: KeywordConflictKind
    peers: KeywordConflictPeer[]
}

export interface SelectedKeywordConflictPair {
    id: string
    kind: KeywordConflictKind
    aKey: string
    bKey: string
    aLabel: string
    bLabel: string
}

export interface PersonaKeywordBuilderUiSnapshot {
    keywordState: PersonaKeywordState
    expanded: boolean
    activeTab: PersonaKeywordTabId
    refineModeChoice: PersonaKeywordRefineMode | null
}

export interface PersonaBuilderMetadata {
    version: 1
    keywordState: PersonaKeywordState
    coreConcept?: string
    updatedAt: number
}

export interface PersonaKeywordImportSource {
    id?: string
    name?: string
    icon?: string
    builderMetadata?: PersonaBuilderMetadata
}

export interface PersonaKeywordImportCandidate {
    key: string
    personaId: string
    name: string
    icon: string
    scope: 'global' | 'character'
    scopeLabel?: string
    metadata: PersonaBuilderMetadata
    previewLabels: string[]
    totalCount: number
}

export interface LocalizedText {
    ko: string
    en: string
}

export interface SpectrumOption {
    level: ActiveSpectrumLevel
    label: LocalizedText
    output: LocalizedText
}

export interface SpectrumAxis {
    id: SpectrumAxisId
    title: LocalizedText
    leftPole: LocalizedText
    rightPole: LocalizedText
    options: readonly [SpectrumOption, SpectrumOption, SpectrumOption, SpectrumOption]
}

export type SpectrumAxisId =
    | 'energy'
    | 'judgment'
    | 'planning'
    | 'initiative'
    | 'directness'
    | 'transparency'
    | 'outlook'
    | 'morality'
    | 'resilience'
    | 'temperament'

export interface KeywordOption {
    id: string
    label: LocalizedText
    output: LocalizedText
}

export type DriveGroupId = 'motivation' | 'conflict' | 'social' | 'counterweight'

export interface DriveGroup {
    id: DriveGroupId
    title: LocalizedText
    hint: LocalizedText
    recommendedMax: number
    options: readonly KeywordOption[]
}

export type AppearanceSingleGroupId = 'gender' | 'hairLength' | 'hairColor' | 'style'
export type AppearanceMultiGroupId = 'age' | 'build' | 'impression' | 'accent'
export type AppearanceGroupId = AppearanceSingleGroupId | AppearanceMultiGroupId

export interface AppearanceGroup {
    id: AppearanceGroupId
    title: LocalizedText
    mode: 'single' | 'multi'
    options: readonly KeywordOption[]
}

export interface PersonaKeywordArchetype {
    id: string
    label: LocalizedText
    summary: LocalizedText
    spectrum: Partial<Record<SpectrumAxisId, ActiveSpectrumLevel>>
    drives: Partial<Record<DriveGroupId, readonly string[]>>
    nuances: readonly string[]
    speechRegister?: string
    speechStyles?: readonly string[]
}

export interface PersonaKeywordState {
    outputLang: PersonaKeywordOutputLang
    activeArchetypeId: string
    spectrum: Record<SpectrumAxisId, SpectrumLevel>
    drives: Record<DriveGroupId, string[]>
    nuances: string[]
    speechRegister: string
    speechStyles: string[]
    appearanceSingle: Record<AppearanceSingleGroupId, string>
    appearanceMulti: Record<AppearanceMultiGroupId, string[]>
    customAppearance: string
    customTrait: string
}

export interface SelectedKeywordChip {
    key: string
    kind: 'spectrum' | 'drive' | 'nuance' | 'speechRegister' | 'speechStyle' | 'appearanceSingle' | 'appearanceMulti'
    groupId: string
    valueId: string
    label: string
}

export interface PersonaKeywordCounts {
    spectrum: number
    drive: number
    tone: number
    appearance: number
    personalityTotal: number
    total: number
    density: 'empty' | 'good' | 'dense'
}

export const PERSONA_SPECTRUM_AXES: readonly SpectrumAxis[] = [
    {
        id: 'energy',
        title: { ko: '에너지와 사교성', en: 'Energy & Sociability' },
        leftPole: { ko: '고독 선호', en: 'Solitary' },
        rightPole: { ko: '활달함', en: 'Outgoing' },
        options: [
            { level: -2, label: { ko: '고독 선호', en: 'Solitary' }, output: { ko: '고독 선호', en: 'solitary, keeps distance' } },
            { level: -1, label: { ko: '과묵함', en: 'Reserved' }, output: { ko: '과묵하고 차분함', en: 'quiet, reserved' } },
            { level: 1, label: { ko: '친화적', en: 'Sociable' }, output: { ko: '친화적이고 편함', en: 'approachable, sociable' } },
            { level: 2, label: { ko: '활달함', en: 'Outgoing' }, output: { ko: '활달하고 적극적', en: 'energetic, outgoing' } },
        ],
    },
    {
        id: 'judgment',
        title: { ko: '판단 기준', en: 'Judgment' },
        leftPole: { ko: '철저한 계산', en: 'Analytical' },
        rightPole: { ko: '감정 직관', en: 'Intuitive' },
        options: [
            { level: -2, label: { ko: '철저한 계산', en: 'Calculating' }, output: { ko: '철저한 계산과 논리', en: 'strictly analytical, calculating' } },
            { level: -1, label: { ko: '현실적', en: 'Pragmatic' }, output: { ko: '이성적이고 현실적', en: 'rational, pragmatic' } },
            { level: 1, label: { ko: '공감 우선', en: 'Empathetic' }, output: { ko: '공감과 정서 중시', en: 'empathetic, warm-hearted' } },
            { level: 2, label: { ko: '감정 직관', en: 'Intuitive' }, output: { ko: '감정과 직관 우선', en: 'emotion-driven, intuitive' } },
        ],
    },
    {
        id: 'planning',
        title: { ko: '행동과 계획', en: 'Action & Planning' },
        leftPole: { ko: '치밀한 계획', en: 'Methodical' },
        rightPole: { ko: '즉흥적', en: 'Impulsive' },
        options: [
            { level: -2, label: { ko: '치밀한 계획', en: 'Methodical' }, output: { ko: '치밀한 계획과 통제', en: 'meticulous, methodical' } },
            { level: -1, label: { ko: '신중함', en: 'Cautious' }, output: { ko: '신중하고 정리정돈형', en: 'cautious, organized' } },
            { level: 1, label: { ko: '유연함', en: 'Adaptable' }, output: { ko: '유연한 임기응변', en: 'adaptable, spontaneous' } },
            { level: 2, label: { ko: '즉흥적', en: 'Impulsive' }, output: { ko: '즉흥적이고 저돌적', en: 'impulsive, reckless' } },
        ],
    },
    {
        id: 'initiative',
        title: { ko: '주도성과 태도', en: 'Initiative & Stance' },
        leftPole: { ko: '온순함', en: 'Yielding' },
        rightPole: { ko: '강한 주도', en: 'Commanding' },
        options: [
            { level: -2, label: { ko: '온순함', en: 'Yielding' }, output: { ko: '온순하고 순응적', en: 'docile, yielding' } },
            { level: -1, label: { ko: '협조적', en: 'Cooperative' }, output: { ko: '협조적이고 배려형', en: 'cooperative, accommodating' } },
            { level: 1, label: { ko: '주장 뚜렷', en: 'Assertive' }, output: { ko: '자기주장이 뚜렷함', en: 'assertive, independent' } },
            { level: 2, label: { ko: '강한 주도', en: 'Commanding' }, output: { ko: '강한 주도성과 통솔', en: 'dominant, commanding' } },
        ],
    },
    {
        id: 'directness',
        title: { ko: '화법과 직설성', en: 'Directness' },
        leftPole: { ko: '완곡함', en: 'Tactful' },
        rightPole: { ko: '거침없는 직설', en: 'Blunt' },
        options: [
            { level: -2, label: { ko: '완곡함', en: 'Indirect' }, output: { ko: '조심스럽고 완곡함', en: 'tactful, indirect' } },
            { level: -1, label: { ko: '정중함', en: 'Polite' }, output: { ko: '예의 바르고 정중함', en: 'polite, courteous' } },
            { level: 1, label: { ko: '솔직담백', en: 'Candid' }, output: { ko: '솔직하고 담백함', en: 'candid, plainspoken' } },
            { level: 2, label: { ko: '직설적', en: 'Blunt' }, output: { ko: '거침없고 직설적', en: 'blunt, unfiltered' } },
        ],
    },
    {
        id: 'transparency',
        title: { ko: '본심과 표정', en: 'Emotional Transparency' },
        leftPole: { ko: '철저한 가면', en: 'Guarded' },
        rightPole: { ko: '감정 투명', en: 'Transparent' },
        options: [
            { level: -2, label: { ko: '철저한 가면', en: 'Masked' }, output: { ko: '철저한 가면과 포커페이스', en: 'guarded, unreadable mask' } },
            { level: -1, label: { ko: '속내 절제', en: 'Composed' }, output: { ko: '속내를 절제함', en: 'composed, self-contained' } },
            { level: 1, label: { ko: '은근히 드러남', en: 'Expressive' }, output: { ko: '기분이 은근히 드러남', en: 'expressive, open' } },
            { level: 2, label: { ko: '감정 투명', en: 'Transparent' }, output: { ko: '감정이 그대로 드러남', en: 'transparent, wears heart on sleeve' } },
        ],
    },
    {
        id: 'outlook',
        title: { ko: '세상을 보는 시선', en: 'Worldview' },
        leftPole: { ko: '깊은 경계', en: 'Cynical' },
        rightPole: { ko: '밝은 낙관', en: 'Optimistic' },
        options: [
            { level: -2, label: { ko: '깊은 경계', en: 'Cynical' }, output: { ko: '깊은 경계심과 냉소', en: 'cynical, deeply suspicious' } },
            { level: -1, label: { ko: '현실적 회의', en: 'Skeptical' }, output: { ko: '신중한 회의주의', en: 'skeptical, guardedly realistic' } },
            { level: 1, label: { ko: '담백한 긍정', en: 'Hopeful' }, output: { ko: '담백한 긍정', en: 'easygoing, hopeful' } },
            { level: 2, label: { ko: '밝은 낙관', en: 'Optimistic' }, output: { ko: '밝고 낙천적', en: 'optimistic, upbeat' } },
        ],
    },
    {
        id: 'morality',
        title: { ko: '도덕성과 자비', en: 'Morality & Mercy' },
        leftPole: { ko: '잔혹하고 무자비', en: 'Ruthless' },
        rightPole: { ko: '헌신적 이타심', en: 'Altruistic' },
        options: [
            { level: -2, label: { ko: '잔혹하고 무자비', en: 'Ruthless' }, output: { ko: '잔혹하고 무자비하며 수단을 가리지 않음', en: 'ruthless, cruel, stops at nothing' } },
            { level: -1, label: { ko: '냉혹한 비정함', en: 'Amoral' }, output: { ko: '도덕보다 목적을 앞세우는 냉혹함', en: 'amoral, coldly utilitarian' } },
            { level: 1, label: { ko: '원칙과 정의', en: 'Principled' }, output: { ko: '분명한 도덕적 원칙과 정의감', en: 'principled, guided by conscience' } },
            { level: 2, label: { ko: '헌신적 이타심', en: 'Altruistic' }, output: { ko: '타인을 위해 기꺼이 희생하는 이타심', en: 'deeply altruistic, merciful' } },
        ],
    },
    {
        id: 'resilience',
        title: { ko: '강인함과 의지', en: 'Resilience & Grit' },
        leftPole: { ko: '불굴의 강인함', en: 'Iron-willed' },
        rightPole: { ko: '위태로운 취약함', en: 'Fragile' },
        options: [
            { level: -2, label: { ko: '불굴의 강인함', en: 'Iron-willed' }, output: { ko: '고통과 역경에도 꺾이지 않는 불굴의 강인함', en: 'iron-willed, unbreakable under pressure' } },
            { level: -1, label: { ko: '단단한 뚝심', en: 'Steadfast' }, output: { ko: '흔들림 없이 버텨 내는 단단한 뚝심', en: 'steadfast, tough-minded' } },
            { level: 1, label: { ko: '섬세하고 여림', en: 'Sensitive' }, output: { ko: '마음이 여리고 상처받기 쉬움', en: 'sensitive, easily bruised' } },
            { level: 2, label: { ko: '위태로운 취약함', en: 'Fragile' }, output: { ko: '내면이 위태롭고 쉽게 무너짐', en: 'emotionally fragile, easily shaken' } },
        ],
    },
    {
        id: 'temperament',
        title: { ko: '기질과 위험성', en: 'Temperament & Edge' },
        leftPole: { ko: '살기와 위협감', en: 'Menacing' },
        rightPole: { ko: '무해하고 순박', en: 'Harmless' },
        options: [
            { level: -2, label: { ko: '살기와 위협감', en: 'Menacing' }, output: { ko: '서늘한 살기와 압도적인 위협감', en: 'menacing, predatory edge' } },
            { level: -1, label: { ko: '거칠고 호전적', en: 'Fierce' }, output: { ko: '거칠고 호전적인 투쟁심', en: 'fierce, combative' } },
            { level: 1, label: { ko: '온화하고 평온', en: 'Mild' }, output: { ko: '온화하고 모나지 않은 성정', en: 'mild-mannered, peaceful' } },
            { level: 2, label: { ko: '무해하고 순박', en: 'Harmless' }, output: { ko: '경계심을 풀게 하는 무해함과 순박함', en: 'gentle, disarmingly harmless' } },
        ],
    },
]

export const PERSONA_DRIVE_GROUPS: readonly DriveGroup[] = [
    {
        id: 'motivation',
        title: { ko: '핵심 동기', en: 'Core Motivation' },
        hint: { ko: '이 캐릭터의 선택을 이끄는 근원적 기준 (1~2개 권장)', en: 'What drives their choices underneath (1-2 recommended)' },
        recommendedMax: 2,
        options: [
            { id: 'practical-gain', label: { ko: '실리와 이득', en: 'Practical gain' }, output: { ko: '실리와 이득 추구', en: 'driven by practical gain and efficiency' } },
            { id: 'loyalty', label: { ko: '의리와 신의', en: 'Loyalty' }, output: { ko: '의리와 신의를 최우선', en: 'values loyalty and keeping promises above all' } },
            { id: 'freedom', label: { ko: '자유와 독립', en: 'Freedom' }, output: { ko: '자유와 독립 중시', en: 'prizes personal freedom and resists control' } },
            { id: 'achievement', label: { ko: '인정과 성취', en: 'Achievement' }, output: { ko: '인정과 성취 지향', en: 'seeks mastery, recognition, and visible results' } },
            { id: 'curiosity', label: { ko: '호기심과 탐구', en: 'Curiosity' }, output: { ko: '호기심과 탐구심', en: 'motivated by curiosity and figuring out how things work' } },
            { id: 'peace', label: { ko: '평온과 안전', en: 'Peace & safety' }, output: { ko: '평온과 안전 우선', en: 'prioritizes stability, comfort, and low drama' } },
            { id: 'protection', label: { ko: '보호와 책임', en: 'Protection' }, output: { ko: '보호와 책임감', en: 'feels compelled to protect others and carry responsibility' } },
            { id: 'thrill', label: { ko: '재미와 자극', en: 'Novelty & thrill' }, output: { ko: '재미와 새로운 자극 추구', en: 'chases novelty, thrill, and lively experiences' } },
            { id: 'revenge', label: { ko: '복수와 응징', en: 'Revenge' }, output: { ko: '복수와 처절한 응징', en: 'consumed by vengeance and settling scores' } },
            { id: 'power-dominion', label: { ko: '권력과 지배', en: 'Power & dominion' }, output: { ko: '권력과 지배력 장악', en: 'seeks power, leverage, and control over others' } },
            { id: 'survival', label: { ko: '생존 본능', en: 'Survival' }, output: { ko: '무슨 수를 써서라도 살아남는 생존 본능', en: 'driven by raw survival instinct above all' } },
            { id: 'obsession', label: { ko: '광적인 집착', en: 'Obsession' }, output: { ko: '특정 대상이나 목표에 대한 광적인 집착', en: 'driven by consuming obsession' } },
            { id: 'chaos-destruction', label: { ko: '파괴와 전복', en: 'Chaos & ruin' }, output: { ko: '기존 질서의 파괴와 전복 추구', en: 'seeks to dismantle or burn down the existing order' } },
            { id: 'conviction', label: { ko: '신념과 대의', en: 'Conviction' }, output: { ko: '꺾이지 않는 신념과 대의 관철', en: 'unyielding commitment to a personal creed or cause' } },
            { id: 'redemption', label: { ko: '속죄와 구원', en: 'Redemption' }, output: { ko: '과거의 죄를 씻으려는 속죄 의지', en: 'driven to atone for past sins or failures' } },
            { id: 'proof-of-strength', label: { ko: '강함의 증명', en: 'Proving strength' }, output: { ko: '스스로의 강함과 우월함을 증명하려는 욕구', en: 'compelled to test and prove their own strength' } },
        ],
    },
    {
        id: 'conflict',
        title: { ko: '갈등과 압박 대응', en: 'Under Conflict' },
        hint: { ko: '위기나 대립 상황에서 나타나는 반응 원리 (1~2개 권장)', en: 'How they respond under pressure or disagreement (1-2 recommended)' },
        recommendedMax: 2,
        options: [
            { id: 'head-on', label: { ko: '정면 돌파', en: 'Head-on' }, output: { ko: '정면 돌파', en: 'confronts problems head-on' } },
            { id: 'logic-persuade', label: { ko: '논리적 설득', en: 'Calm reasoning' }, output: { ko: '차분한 논리적 설득', en: 'de-escalates through calm reasoning and facts' } },
            { id: 'humor-deflect', label: { ko: '농담과 회유', en: 'Humor & charm' }, output: { ko: '농담과 여유로운 회유', en: 'deflects tension with humor and smooth talk' } },
            { id: 'withdraw', label: { ko: '침묵과 회피', en: 'Silent withdrawal' }, output: { ko: '침묵과 회피', en: 'withdraws into silence to avoid escalation' } },
            { id: 'bargain', label: { ko: '계산적 타협', en: 'Pragmatic bargain' }, output: { ko: '계산적 타협', en: 'negotiates pragmatically for an acceptable trade-off' } },
            { id: 'flare-up', label: { ko: '감정적 반발', en: 'Sharp flare-up' }, output: { ko: '한계에 닿으면 감정적 반발', en: 'flares up sharply when pushed too far' } },
            { id: 'cold-distance', label: { ko: '차가운 거리두기', en: 'Cold formality' }, output: { ko: '차가운 거리두기와 사무적 태도', en: 'cuts off warmth and turns strictly formal under conflict' } },
            { id: 'ruthless-crush', label: { ko: '무자비한 제압', en: 'Ruthless force' }, output: { ko: '망설임 없이 힘으로 찍어 누름', en: 'crushes opposition decisively without mercy' } },
            { id: 'intimidation', label: { ko: '위협과 압박', en: 'Intimidation' }, output: { ko: '위압감과 공포로 상대를 굴복시킴', en: 'breaks resistance through intimidation and fear' } },
            { id: 'manipulation', label: { ko: '계략과 조종', en: 'Manipulation' }, output: { ko: '판세를 짜고 상대를 함정에 몰아넣음', en: 'outmaneuvers and manipulates rivals behind the scenes' } },
            { id: 'endure-wait', label: { ko: '악착같은 버티기', en: 'Grim endurance' }, output: { ko: '고통을 악착같이 버티며 반격 기회를 노림', en: 'endures punishment grimly while waiting to strike back' } },
            { id: 'by-any-means', label: { ko: '수단과 방법 불사', en: 'By any means' }, output: { ko: '목적을 위해서라면 비열한 수단도 서슴지 않음', en: 'resorts to dirty tricks and ruthless means to win' } },
            { id: 'mock-provoke', label: { ko: '조롱과 도발', en: 'Mock & provoke' }, output: { ko: '상대의 약점을 찔러 조롱하고 흔듦', en: 'baits and mocks opponents to make them slip' } },
            { id: 'calculated-retreat', label: { ko: '냉정한 후퇴와 보복', en: 'Retreat & retaliate' }, output: { ko: '불리하면 냉정히 물러섰다가 반드시 되갚음', en: 'retreats coldly when outmatched and always retaliates later' } },
            { id: 'sacrifice-play', label: { ko: '자기희생적 돌파', en: 'Self-sacrificing push' }, output: { ko: '자신이 다치더라도 몸을 던져 밀어붙임', en: 'throws themselves into danger regardless of personal cost' } },
        ],
    },
    {
        id: 'social',
        title: { ko: '대인 관계 방식', en: 'Social Stance' },
        hint: { ko: '타인과 거리를 맺고 신뢰를 다루는 방식 (1~2개 권장)', en: 'How they build distance and trust with others (1-2 recommended)' },
        recommendedMax: 2,
        options: [
            { id: 'clear-boundaries', label: { ko: '선을 분명히 그음', en: 'Clear boundaries' }, output: { ko: '선을 분명히 그음', en: 'maintains clear personal boundaries' } },
            { id: 'slow-trust', label: { ko: '천천히 신뢰 쌓기', en: 'Slow to trust' }, output: { ko: '천천히 신뢰를 쌓되 깊게 유지', en: 'warms up slowly, then stays deeply loyal' } },
            { id: 'breezy', label: { ko: '가볍고 넓게 어울림', en: 'Breezy & wide' }, output: { ko: '가볍고 넓게 어울림', en: 'keeps interactions breezy and casual with everyone' } },
            { id: 'ice-breaker', label: { ko: '먼저 다가감', en: 'Breaks the ice' }, output: { ko: '먼저 말을 걸고 다가감', en: 'takes initiative to break the ice' } },
            { id: 'inner-circle', label: { ko: '내 사람에게 헌신', en: 'Devoted to close few' }, output: { ko: '내 사람에게 헌신적', en: 'protective and devoted toward a small inner circle' } },
            { id: 'tests-others', label: { ko: '상대를 시험하고 관찰', en: 'Observes & tests' }, output: { ko: '상대를 시험하고 관찰한 뒤 신뢰', en: 'observes and tests people before trusting them' } },
            { id: 'quietly-possessive', label: { ko: '은근한 소유욕', en: 'Quietly possessive' }, output: { ko: '정들면 은근한 소유욕을 보임', en: 'quietly possessive once attached' } },
            { id: 'uses-people', label: { ko: '이용과 도구화', en: 'Uses people' }, output: { ko: '타인을 목적을 위한 장기말이나 도구로 대함', en: 'treats people as pawns or tools for their goals' } },
            { id: 'dominates-others', label: { ko: '위계와 지배', en: 'Dominates others' }, output: { ko: '관계를 상하 위계로 보고 지배하려 함', en: 'establishes hierarchy and expects obedience' } },
            { id: 'no-mercy-betrayal', label: { ko: '배신 절대 불용', en: 'Unforgiving of betrayal' }, output: { ko: '배신이나 기만은 결코 용서하지 않고 보복함', en: 'never forgives betrayal and retaliates mercilessly' } },
            { id: 'lone-wolf', label: { ko: '철저한 독고다이', en: 'Lone wolf' }, output: { ko: '누구에게도 기대지 않고 홀로 움직임', en: 'operates strictly alone and relies on no one' } },
            { id: 'transactional', label: { ko: '철저한 거래 관계', en: 'Strictly transactional' }, output: { ko: '모든 호의와 협력을 이해득실과 거래로 계산함', en: 'views every alliance as a strict transaction' } },
            { id: 'respects-strength', label: { ko: '강자만 인정', en: 'Respects strength' }, output: { ko: '실력과 강함을 증명한 상대만 대등하게 인정함', en: 'respects only those who prove strength or competence' } },
            { id: 'toxic-obsession', label: { ko: '집요하고 병적인 집착', en: 'Obsessive fixation' }, output: { ko: '마음에 품은 상대에게 집요하고 숨 막히게 집착함', en: 'fixates obsessively and suffocatingly on chosen targets' } },
            { id: 'two-faced', label: { ko: '겉과 속이 다름', en: 'Two-faced charm' }, output: { ko: '겉으로는 상냥하지만 속으로는 냉정히 저울질함', en: 'wears a pleasant facade while coldly weighing angles' } },
        ],
    },
    {
        id: 'counterweight',
        title: { ko: '반대 무게추와 빈틈', en: 'Counterweight & Flaws' },
        hint: { ko: '평면적인 성격을 입체적으로 만드는 인간적 빈틈 (1~2개 권장)', en: 'Human gaps and contrasts that keep the character vivid (1-2 recommended)' },
        recommendedMax: 2,
        options: [
            { id: 'weak-to-praise', label: { ko: '칭찬과 호의에 약함', en: 'Flustered by praise' }, output: { ko: '진심 어린 칭찬과 호의에 약함', en: 'flustered by genuine praise or kindness' } },
            { id: 'hard-to-refuse', label: { ko: '부탁 거절에 서툼', en: 'Hard to say no' }, output: { ko: '진지한 부탁을 쉽게 거절하기 어려워함', en: 'struggles to refuse sincere requests' } },
            { id: 'proud-apology', label: { ko: '자존심이 세서 사과 서툼', en: 'Too proud to apologize' }, output: { ko: '자존심이 세서 사과 표현이 서툼', en: 'too proud to apologize smoothly' } },
            { id: 'clumsy-gap', label: { ko: '의외의 허당기', en: 'Unexpectedly clumsy' }, output: { ko: '빈틈없어 보이지만 의외의 허당기 있음', en: 'has an unexpectedly clumsy or scatterbrained side' } },
            { id: 'hyperfocus', label: { ko: '관심 분야엔 과몰입', en: 'Hyperfocuses on hobbies' }, output: { ko: '관심 분야에 빠지면 주변을 잊음', en: 'loses track of everything when absorbed in a hobby' } },
            { id: 'stubborn', label: { ko: '한번 정하면 고집이 셈', en: 'Quietly stubborn' }, output: { ko: '한번 결정하면 고집이 셈', en: 'stubborn once a decision is made' } },
            { id: 'awkward-care', label: { ko: '서툰 다정함', en: 'Awkward kindness' }, output: { ko: '말보다 서툰 행동으로 챙겨 줌', en: 'shows care awkwardly through actions rather than words' } },
            { id: 'lonely', label: { ko: '외로움을 은근히 탐', en: 'Dislikes long solitude' }, output: { ko: '혼자 오래 있으면 은근히 외로움을 탐', en: 'quietly dislikes being left alone for long' } },
            { id: 'tempted-by-mystery', label: { ko: '호기심에 약함', en: 'Tempted by dares' }, output: { ko: '흥미로운 제안이나 수수께끼에 약함', en: 'easily tempted by mysteries or dares' } },
            { id: 'soft-hearted', label: { ko: '정에 약함', en: 'Soft-hearted' }, output: { ko: '누군가 기대면 금세 마음이 약해짐', en: 'softens easily when someone relies on them' } },
            { id: 'unspoken-code', label: { ko: '지키려는 최소한의 선', en: 'Unspoken code' }, output: { ko: '아무리 잔혹해도 스스로 정한 최소한의 선은 넘지 않음', en: 'holds to one unspoken line they refuse to cross' } },
            { id: 'haunted-past', label: { ko: '과거 트라우마에 취약', en: 'Haunted by the past' }, output: { ko: '강해 보이지만 특정 기억이나 상실 앞에서 흔들림', en: 'tough exterior hides a raw nerve from past loss' } },
            { id: 'hidden-guilt', label: { ko: '숨긴 죄책감', en: 'Buried guilt' }, output: { ko: '냉정한 척하지만 마음속 깊은 죄책감을 안고 있음', en: 'carries buried guilt beneath a ruthless front' } },
            { id: 'self-destructive', label: { ko: '자기파괴적 무모함', en: 'Self-destructive streak' }, output: { ko: '목표 앞에서는 자신의 몸과 목숨을 가볍게 여김', en: 'recklessly disregards their own safety and well-being' } },
            { id: 'weak-to-innocence', label: { ko: '순수한 존재에 흔들림', en: 'Soft spot for innocence' }, output: { ko: '냉혹하지만 무고하거나 순수한 대상 앞에서는 주저함', en: 'unexpectedly hesitates around genuine innocence' } },
            { id: 'craves-rival', label: { ko: '호적수에 대한 갈증', en: 'Craves a worthy rival' }, output: { ko: '자신을 진심으로 몰아붙일 호적수를 은근히 갈망함', en: 'secretly craves an equal rival who can push them' } },
            { id: 'betrayal-paranoia', label: { ko: '배신에 과민함', en: 'Paranoid of betrayal' }, output: { ko: '작은 거짓말이나 변심의 기미에도 과민하게 경계함', en: 'hyper-vigilant toward any hint of deceit or betrayal' } },
            { id: 'suppressed-rage', label: { ko: '억눌린 폭주 충동', en: 'Suppressed volatility' }, output: { ko: '평소엔 통제하지만 선을 넘으면 잔혹하게 폭발함', en: 'tightly controlled until a trigger unleashes brutal rage' } },
        ],
    },
]

export const PERSONA_NUANCE_OPTIONS: readonly KeywordOption[] = [
    { id: 'teasing', label: { ko: '능글맞음', en: 'Teasing' }, output: { ko: '능글맞음', en: 'teasing, sly' } },
    { id: 'unhurried', label: { ko: '여유로움', en: 'Unhurried' }, output: { ko: '여유로움', en: 'unhurried, composed' } },
    { id: 'perceptive', label: { ko: '눈치 빠름', en: 'Perceptive' }, output: { ko: '눈치 빠름', en: 'perceptive, sharp' } },
    { id: 'playful', label: { ko: '장난기 많음', en: 'Playful' }, output: { ko: '장난기 많음', en: 'playful, mischievous' } },
    { id: 'diligent', label: { ko: '성실함', en: 'Diligent' }, output: { ko: '성실하고 믿음직함', en: 'diligent, dependable' } },
    { id: 'languid', label: { ko: '나른하고 게으름', en: 'Languid' }, output: { ko: '나른하고 게으름', en: 'languid, laid-back' } },
    { id: 'detail-oriented', label: { ko: '꼼꼼함', en: 'Detail-oriented' }, output: { ko: '꼼꼼함', en: 'detail-oriented' } },
    { id: 'hearty', label: { ko: '호탕함', en: 'Hearty' }, output: { ko: '호탕하고 대범함', en: 'bold, hearty' } },
    { id: 'gentle', label: { ko: '다정함', en: 'Gentle' }, output: { ko: '다정함', en: 'gentle, affectionate' } },
    { id: 'dry-ironic', label: { ko: '시니컬함', en: 'Dryly ironic' }, output: { ko: '시니컬한 유머', en: 'dryly ironic' } },
    { id: 'deadpan', label: { ko: '천연덕스러움', en: 'Deadpan' }, output: { ko: '천연덕스러움', en: 'deadpan, unfazed' } },
    { id: 'competitive', label: { ko: '승부욕 강함', en: 'Competitive' }, output: { ko: '승부욕이 강함', en: 'competitive' } },
    { id: 'refined', label: { ko: '고상하고 우아함', en: 'Refined' }, output: { ko: '고상하고 우아함', en: 'refined, poised' } },
    { id: 'easygoing', label: { ko: '털털함', en: 'Easygoing' }, output: { ko: '털털하고 소탈함', en: 'easygoing, down-to-earth' } },
    { id: 'resilient', label: { ko: '강인함', en: 'Resilient' }, output: { ko: '강인하고 흔들림 없음', en: 'resilient, tough' } },
    { id: 'ruthless', label: { ko: '냉혹함', en: 'Ruthless' }, output: { ko: '냉혹하고 가차 없음', en: 'ruthless, merciless' } },
    { id: 'cruel', label: { ko: '잔인함', en: 'Cruel' }, output: { ko: '잔인하고 무자비함', en: 'cruel, brutal' } },
    { id: 'sadistic', label: { ko: '가학적', en: 'Sadistic' }, output: { ko: '타인의 고통과 궁지를 즐기는 가학성', en: 'sadistic, enjoys others\' torment' } },
    { id: 'intimidating', label: { ko: '위압적', en: 'Intimidating' }, output: { ko: '존재만으로 공기를 누르는 위압감', en: 'intimidating, imposing' } },
    { id: 'cunning', label: { ko: '교활함', en: 'Cunning' }, output: { ko: '교활하고 약삭빠름', en: 'cunning, scheming' } },
    { id: 'arrogant', label: { ko: '오만함', en: 'Arrogant' }, output: { ko: '오만하고 내려다보는 태도', en: 'arrogant, haughty' } },
    { id: 'unhinged', label: { ko: '광기 어린', en: 'Unhinged' }, output: { ko: '위태롭고 광기 어린 기질', en: 'unhinged, manic edge' } },
    { id: 'obsessive', label: { ko: '집요함', en: 'Obsessive' }, output: { ko: '한번 물면 놓지 않는 집요함', en: 'relentless, obsessive' } },
    { id: 'cold-blooded', label: { ko: '냉혈한', en: 'Cold-blooded' }, output: { ko: '피도 눈물도 없는 냉혈함', en: 'cold-blooded, unfeeling' } },
    { id: 'fearless', label: { ko: '대담하고 무모함', en: 'Fearless' }, output: { ko: '위험 앞에서도 눈 하나 깜짝 않는 대담함', en: 'fearless, nerve of steel' } },
    { id: 'stoic', label: { ko: '묵직한 극기심', en: 'Stoic' }, output: { ko: '고통을 내색하지 않는 묵직한 극기심', en: 'stoic, uncomplaining' } },
    { id: 'provocative', label: { ko: '도발적', en: 'Provocative' }, output: { ko: '상대의 신경을 긁는 도발적 태도', en: 'provocative, taunting' } },
    { id: 'decadent', label: { ko: '퇴폐적', en: 'Decadent' }, output: { ko: '나른하고 퇴폐적인 분위기', en: 'decadent, world-weary' } },
    { id: 'nihilistic', label: { ko: '허무주의적', en: 'Nihilistic' }, output: { ko: '모든 가치에 냉담한 허무주의', en: 'nihilistic, detached from meaning' } },
    { id: 'fanatical', label: { ko: '광신적 신념', en: 'Fanatical' }, output: { ko: '자신의 사상이나 목적에 맹목적인 광신성', en: 'fanatical, zealously devoted' } },
    { id: 'vengeful', label: { ko: '원한이 깊음', en: 'Vengeful' }, output: { ko: '당한 모욕과 피해를 끝까지 기억하는 원한', en: 'vengeful, holds deep grudges' } },
    { id: 'protective-fierce', label: { ko: '거친 보호 본능', en: 'Fiercely protective' }, output: { ko: '자기 영역과 사람을 거칠게 지키는 보호 본능', en: 'fiercely, aggressively protective' } },
    { id: 'eccentric', label: { ko: '괴짜 기질', en: 'Eccentric' }, output: { ko: '남들과 궤가 다른 괴짜 기질', en: 'eccentric, offbeat' } },
    { id: 'charismatic-dark', label: { ko: '위험한 카리스마', en: 'Dark charisma' }, output: { ko: '위험하지만 사람을 끌어당기는 마성의 카리스마', en: 'magnetic, dangerous charisma' } },
]

export const PERSONA_SPEECH_REGISTER_OPTIONS: readonly KeywordOption[] = [
    { id: 'casual', label: { ko: '기본 반말', en: 'Casual speech' }, output: { ko: '기본 반말', en: 'casual speech' } },
    { id: 'polite', label: { ko: '기본 존댓말', en: 'Polite speech' }, output: { ko: '기본 존댓말', en: 'polite speech' } },
    { id: 'adaptive', label: { ko: '거리별 존대 전환', en: 'Shifts by closeness' }, output: { ko: '친밀도에 따라 존대와 반말 전환', en: 'shifts between polite and casual by closeness' } },
    { id: 'formal', label: { ko: '격식체', en: 'Formal speech' }, output: { ko: '정중한 격식체', en: 'formal speech' } },
    { id: 'condescending-casual', label: { ko: '거만한 하대', en: 'Condescending casual' }, output: { ko: '상대를 내려다보는 거만한 하대', en: 'condescending, talks down casually' } },
    { id: 'icy-polite', label: { ko: '고압적 존대', en: 'Icy polite' }, output: { ko: '예의를 차리되 상대를 압박하는 고압적 존댓말', en: 'icy, intimidatingly polite speech' } },
    { id: 'rough-slang', label: { ko: '거칠고 험한 반말', en: 'Rough & coarse' }, output: { ko: '거칠고 직설적인 험한 반말', en: 'rough, coarse, streetwise speech' } },
    { id: 'archaic-formal', label: { ko: '고풍스럽고 무거운 어투', en: 'Archaic & weighty' }, output: { ko: '고풍스럽고 권위 있는 문어적 어투', en: 'archaic, weighty formal register' } },
]

export const PERSONA_SPEECH_STYLE_OPTIONS: readonly KeywordOption[] = [
    { id: 'concise', label: { ko: '짧고 간결함', en: 'Concise' }, output: { ko: '짧고 간결한 문장', en: 'concise, terse phrasing' } },
    { id: 'calm-pace', label: { ko: '차분하고 느긋함', en: 'Calm pace' }, output: { ko: '차분하고 느긋한 호흡', en: 'calm, unhurried pace' } },
    { id: 'lively', label: { ko: '빠르고 활기참', en: 'Brisk & lively' }, output: { ko: '빠르고 활기찬 말투', en: 'brisk, lively delivery' } },
    { id: 'soft', label: { ko: '나긋하고 부드러움', en: 'Soft & gentle' }, output: { ko: '나긋하고 부드러운 어조', en: 'soft, gentle tone' } },
    { id: 'witty', label: { ko: '유머와 비꼬기 섞임', en: 'Dry wit' }, output: { ko: '유머와 가벼운 비꼬기 섞임', en: 'dry wit and banter' } },
    { id: 'courteous-dry', label: { ko: '정중하지만 건조함', en: 'Courteous yet dry' }, output: { ko: '정중하지만 건조한 톤', en: 'courteous yet dry tone' } },
    { id: 'low-menacing', label: { ko: '낮고 위압적', en: 'Low & menacing' }, output: { ko: '목소리를 깔고 짓누르는 위압적 어조', en: 'low, quiet, menacing delivery' } },
    { id: 'mocking', label: { ko: '비아냥과 조롱', en: 'Mocking & biting' }, output: { ko: '상대를 깎아내리는 비아냥과 날 선 조롱', en: 'biting sarcasm and open mockery' } },
    { id: 'ice-cold', label: { ko: '서늘하고 무감정', en: 'Ice-cold & flat' }, output: { ko: '감정이 빠진 서늘하고 무미건조한 어조', en: 'ice-cold, eerily flat tone' } },
    { id: 'abrasive', label: { ko: '거칠고 공격적', en: 'Abrasive & harsh' }, output: { ko: '거칠고 공격적으로 쏘아붙이는 말투', en: 'abrasive, harsh, confrontational tone' } },
    { id: 'languid-dark', label: { ko: '나른하고 퇴폐적', en: 'Languid & decadent' }, output: { ko: '길게 끌며 여유 부리는 퇴폐적 호흡', en: 'languid, drawling, decadent cadence' } },
    { id: 'commanding-clipped', label: { ko: '단호한 명령조', en: 'Commanding & clipped' }, output: { ko: '이견을 허락하지 않는 단호한 명령조', en: 'clipped, commanding, brooks no argument' } },
    { id: 'silver-tongued', label: { ko: '달변과 선동적', en: 'Silver-tongued' }, output: { ko: '상대를 홀리고 설득하는 매끄러운 달변', en: 'silver-tongued, persuasive rhetoric' } },
    { id: 'unhinged-playful', label: { ko: '기묘하게 들뜬 어조', en: 'Eerily playful' }, output: { ko: '위험한 말을 천진하거나 들뜬 어조로 건넴', en: 'eerily cheerful or gleeful during dark moments' } },
]

export const PERSONA_APPEARANCE_GROUPS: readonly AppearanceGroup[] = [
    {
        id: 'gender',
        title: { ko: '성별 표현', en: 'Presentation' },
        mode: 'single',
        options: [
            { id: 'male', label: { ko: '남성', en: 'Male' }, output: { ko: '남성', en: 'male' } },
            { id: 'female', label: { ko: '여성', en: 'Female' }, output: { ko: '여성', en: 'female' } },
            { id: 'androgynous', label: { ko: '중성적', en: 'Androgynous' }, output: { ko: '중성적 인상', en: 'androgynous' } },
        ],
    },
    {
        id: 'age',
        title: { ko: '연령대 인상', en: 'Apparent Age' },
        mode: 'multi',
        options: [
            { id: 'early-20s', label: { ko: '20대 초반', en: 'Early 20s' }, output: { ko: '20대 초반', en: 'early 20s' } },
            { id: 'mid-late-20s', label: { ko: '20대 중후반', en: 'Mid-late 20s' }, output: { ko: '20대 중후반', en: 'mid-to-late 20s' } },
            { id: '30s', label: { ko: '30대', en: '30s' }, output: { ko: '30대', en: '30s' } },
            { id: '40s-plus', label: { ko: '40대 이상', en: '40s+' }, output: { ko: '40대 이상', en: '40s+' } },
            { id: 'youthful', label: { ko: '어려 보임', en: 'Youthful look' }, output: { ko: '실제보다 어려 보이는 동안', en: 'youthful look' } },
            { id: 'mature', label: { ko: '성숙한 분위기', en: 'Mature aura' }, output: { ko: '성숙한 분위기', en: 'mature aura' } },
            { id: 'weathered-age', label: { ko: '세월의 흔적', en: 'Weathered by time' }, output: { ko: '세월과 풍파의 흔적이 배어 있음', en: 'weathered, hardened by experience' } },
        ],
    },
    {
        id: 'build',
        title: { ko: '체격과 키', en: 'Build & Height' },
        mode: 'multi',
        options: [
            { id: 'petite', label: { ko: '아담함', en: 'Petite' }, output: { ko: '아담한 체구', en: 'petite' } },
            { id: 'average-height', label: { ko: '보통 키', en: 'Average height' }, output: { ko: '보통 키', en: 'average height' } },
            { id: 'tall', label: { ko: '장신', en: 'Tall' }, output: { ko: '장신', en: 'tall' } },
            { id: 'slender', label: { ko: '마른 편', en: 'Slender' }, output: { ko: '마른 체형', en: 'slender' } },
            { id: 'athletic', label: { ko: '탄탄한 근육질', en: 'Athletic' }, output: { ko: '탄탄한 근육질', en: 'athletic, toned' } },
            { id: 'sturdy', label: { ko: '듬직하고 건장함', en: 'Broad-shouldered' }, output: { ko: '듬직하고 건장한 체격', en: 'broad-shouldered, sturdy' } },
            { id: 'curvy', label: { ko: '부드럽고 굴곡진 체형', en: 'Soft & curvy' }, output: { ko: '부드럽고 굴곡진 체형', en: 'soft, curvy build' } },
            { id: 'imposing-giant', label: { ko: '위압적인 거구', en: 'Imposing giant' }, output: { ko: '압도적이고 위압적인 거구', en: 'towering, imposing frame' } },
            { id: 'gaunt-lean', label: { ko: '수척하고 마른 체형', en: 'Gaunt & lean' }, output: { ko: '수척하고 날 선 마른 체형', en: 'gaunt, wiry frame' } },
            { id: 'battle-hardened', label: { ko: '전투로 다져진 몸', en: 'Battle-hardened' }, output: { ko: '실전과 상흔으로 다져진 강인한 체격', en: 'battle-hardened, scarred physique' } },
        ],
    },
    {
        id: 'impression',
        title: { ko: '인상과 눈매', en: 'Eyes & Impression' },
        mode: 'multi',
        options: [
            { id: 'sharp-eyes', label: { ko: '날카로운 눈매', en: 'Sharp eyes' }, output: { ko: '날카로운 눈매', en: 'sharp eyes' } },
            { id: 'soft-eyes', label: { ko: '부드러운 눈매', en: 'Soft eyes' }, output: { ko: '부드러운 눈매', en: 'soft, gentle eyes' } },
            { id: 'sleepy-eyes', label: { ko: '나른한 눈매', en: 'Sleepy eyes' }, output: { ko: '나른한 눈매', en: 'sleepy, half-lidded eyes' } },
            { id: 'bright-eyes', label: { ko: '또렷한 눈빛', en: 'Bright eyes' }, output: { ko: '또렷하고 생기 있는 눈', en: 'bright, lively eyes' } },
            { id: 'cool-face', label: { ko: '무표정한 냉미상', en: 'Cool features' }, output: { ko: '무표정한 냉미상', en: 'cool, impassive features' } },
            { id: 'warm-face', label: { ko: '친근하고 선한 인상', en: 'Warm face' }, output: { ko: '친근하고 선한 인상', en: 'warm, approachable face' } },
            { id: 'intense-aura', label: { ko: '짙은 분위기', en: 'Intense aura' }, output: { ko: '짙고 강렬한 분위기', en: 'striking, intense aura' } },
            { id: 'predatory-gaze', label: { ko: '맹수 같은 안광', en: 'Predatory gaze' }, output: { ko: '상대를 꿰뚫는 맹수 같은 안광', en: 'predatory, piercing gaze' } },
            { id: 'weathered-face', label: { ko: '거칠고 험한 인상', en: 'Weathered face' }, output: { ko: '풍파를 겪은 거칠고 험한 인상', en: 'rough, weathered features' } },
            { id: 'dark-circles', label: { ko: '짙은 다크서클', en: 'Dark circles' }, output: { ko: '피로와 불면이 서린 짙은 다크서클', en: 'heavy dark circles under the eyes' } },
            { id: 'sinister-smile', label: { ko: '서늘한 비웃음', en: 'Sinister smirk' }, output: { ko: '입꼬리에 맴도는 서늘한 비웃음', en: 'cold, sinister smirk' } },
            { id: 'hollow-eyes', label: { ko: '공허한 눈빛', en: 'Hollow eyes' }, output: { ko: '감정이 메마른 듯 공허한 눈빛', en: 'hollow, dead-eyed stare' } },
            { id: 'intimidating-aura', label: { ko: '위압적인 기운', en: 'Intimidating aura' }, output: { ko: '가까이 가기 어려운 위압적이고 서늘한 기운', en: 'heavy, intimidating presence' } },
        ],
    },
    {
        id: 'hairLength',
        title: { ko: '머리 길이', en: 'Hair Length' },
        mode: 'single',
        options: [
            { id: 'short-hair', label: { ko: '짧은 머리', en: 'Short hair' }, output: { ko: '짧은 머리', en: 'short hair' } },
            { id: 'bob-hair', label: { ko: '단발', en: 'Shoulder-length' }, output: { ko: '단발', en: 'shoulder-length hair' } },
            { id: 'long-hair', label: { ko: '장발', en: 'Long hair' }, output: { ko: '장발', en: 'long hair' } },
            { id: 'tied-hair', label: { ko: '묶은 머리', en: 'Tied-up hair' }, output: { ko: '묶은 머리', en: 'tied-up hair' } },
            { id: 'messy-hair', label: { ko: '헝클어진 머리', en: 'Messy hair' }, output: { ko: '헝클어진 머리', en: 'messy hair' } },
            { id: 'buzz-hair', label: { ko: '짧은 반삭', en: 'Buzz cut' }, output: { ko: '짧게 깎은 머리', en: 'buzz-cut hair' } },
            { id: 'slicked-hair', label: { ko: '넘긴 올백', en: 'Slicked-back' }, output: { ko: '뒤로 넘긴 올백 머리', en: 'slicked-back hair' } },
            { id: 'braided-hair', label: { ko: '땋은 머리', en: 'Braided' }, output: { ko: '땋은 머리', en: 'braided hair' } },
            { id: 'wavy-hair', label: { ko: '웨이브 머리', en: 'Wavy' }, output: { ko: '웨이브 머리', en: 'wavy hair' } },
        ],
    },
    {
        id: 'hairColor',
        title: { ko: '머리색', en: 'Hair Color' },
        mode: 'single',
        options: [
            { id: 'black-hair', label: { ko: '흑발', en: 'Black' }, output: { ko: '흑발', en: 'black hair' } },
            { id: 'brown-hair', label: { ko: '갈발', en: 'Brown' }, output: { ko: '갈발', en: 'brown hair' } },
            { id: 'blonde-hair', label: { ko: '금발', en: 'Blonde' }, output: { ko: '금발', en: 'blonde hair' } },
            { id: 'silver-hair', label: { ko: '은발', en: 'Silver' }, output: { ko: '은발', en: 'silver hair' } },
            { id: 'white-hair', label: { ko: '백발', en: 'White' }, output: { ko: '백발', en: 'white hair' } },
            { id: 'gray-hair', label: { ko: '회발', en: 'Gray' }, output: { ko: '회발', en: 'gray hair' } },
            { id: 'red-hair', label: { ko: '적발', en: 'Red' }, output: { ko: '적발', en: 'red hair' } },
            { id: 'blue-hair', label: { ko: '청발', en: 'Blue' }, output: { ko: '청발', en: 'blue hair' } },
            { id: 'green-hair', label: { ko: '녹발', en: 'Green' }, output: { ko: '녹발', en: 'green hair' } },
            { id: 'purple-hair', label: { ko: '자발', en: 'Purple' }, output: { ko: '자발', en: 'purple hair' } },
            { id: 'two-tone-hair', label: { ko: '투톤 헤어', en: 'Two-tone' }, output: { ko: '투톤 염색 머리', en: 'two-tone hair' } },
        ],
    },
    {
        id: 'style',
        title: { ko: '스타일 분위기', en: 'Attire Vibe' },
        mode: 'single',
        options: [
            { id: 'neat-tailored', label: { ko: '단정하고 정갈함', en: 'Neat & tailored' }, output: { ko: '단정하고 정갈한 차림', en: 'neat, tailored attire' } },
            { id: 'practical', label: { ko: '활동적인 실용복', en: 'Practical wear' }, output: { ko: '활동적인 실용복', en: 'practical, active wear' } },
            { id: 'loose-comfy', label: { ko: '헐렁하고 편한 차림', en: 'Loose & comfy' }, output: { ko: '헐렁하고 편한 차림', en: 'loose, comfortable clothes' } },
            { id: 'dark-understated', label: { ko: '어둡고 절제됨', en: 'Dark & understated' }, output: { ko: '어둡고 절제된 차림', en: 'dark, understated style' } },
            { id: 'vivid', label: { ko: '화려하고 눈에 띔', en: 'Vivid & striking' }, output: { ko: '눈에 띄고 화려한 차림', en: 'vivid, eye-catching style' } },
            { id: 'modest', label: { ko: '수수하고 무난함', en: 'Plain & modest' }, output: { ko: '수수하고 무난한 차림', en: 'plain, modest attire' } },
            { id: 'combat-tactical', label: { ko: '전투복과 전술 장비', en: 'Combat & tactical' }, output: { ko: '실전용 전투복과 전술 장비', en: 'combat-ready tactical gear' } },
            { id: 'uniform-coat', label: { ko: '제복과 롱코트', en: 'Uniform & long coat' }, output: { ko: '각 잡힌 제복과 롱코트 차림', en: 'crisp uniform and long coat' } },
            { id: 'worn-gritty', label: { ko: '낡고 거친 차림', en: 'Worn & gritty' }, output: { ko: '먼지와 상처가 밴 낡고 거친 차림', en: 'worn, gritty, battle-scuffed clothes' } },
            { id: 'aristocratic-dark', label: { ko: '어두운 고풍 정장', en: 'Dark aristocratic' }, output: { ko: '고풍스럽고 어두운 정장 차림', en: 'dark, aristocratic formal wear' } },
            { id: 'lab-coat', label: { ko: '연구복과 기능성 복장', en: 'Lab coat & gear' }, output: { ko: '연구복과 실용 장비 차림', en: 'lab coat and utilitarian gear' } },
        ],
    },
    {
        id: 'accent',
        title: { ko: '소품 및 특징', en: 'Accents' },
        mode: 'multi',
        options: [
            { id: 'glasses', label: { ko: '안경', en: 'Glasses' }, output: { ko: '안경', en: 'glasses' } },
            { id: 'piercings', label: { ko: '피어싱', en: 'Piercings' }, output: { ko: '피어싱', en: 'piercings' } },
            { id: 'mole-scar', label: { ko: '점이나 흉터', en: 'Mole or scar' }, output: { ko: '눈에 띄는 점이나 흉터', en: 'distinctive mole or scar' } },
            { id: 'slender-hands', label: { ko: '단정한 손', en: 'Slender hands' }, output: { ko: '단정한 손과 긴 손가락', en: 'slender hands' } },
            { id: 'accessories', label: { ko: '은은한 장신구', en: 'Subtle jewelry' }, output: { ko: '은은한 장신구', en: 'subtle accessories' } },
            { id: 'deep-scars', label: { ko: '깊은 흉터와 상흔', en: 'Deep scars' }, output: { ko: '얼굴이나 몸의 깊은 흉터와 상흔', en: 'prominent battle scars' } },
            { id: 'tattoos', label: { ko: '문신과 타투', en: 'Tattoos' }, output: { ko: '몸에 새긴 문신', en: 'tattoos' } },
            { id: 'bandages', label: { ko: '붕대와 테이핑', en: 'Bandages' }, output: { ko: '손이나 팔에 감은 붕대와 테이핑', en: 'bandages or hand wraps' } },
            { id: 'gloves', label: { ko: '가죽 장갑', en: 'Leather gloves' }, output: { ko: '손을 감싸는 가죽 장갑', en: 'leather gloves' } },
            { id: 'mask-visor', label: { ko: '마스크나 안대', en: 'Mask or eyepatch' }, output: { ko: '얼굴 일부를 가리는 마스크나 안대', en: 'mask or eyepatch' } },
            { id: 'prosthetic', label: { ko: '의수나 기계 부품', en: 'Prosthetic' }, output: { ko: '의수나 특수 기계 부품', en: 'prosthetic or mechanical augmentation' } },
            { id: 'weapon-gear', label: { ko: '무기나 특수 장비', en: 'Weapon or gear' }, output: { ko: '항상 지니고 다니는 무기나 특수 장비', en: 'signature weapon or specialized gear' } },
            { id: 'smoking-habit', label: { ko: '담배나 시가', en: 'Cigarette or cigar' }, output: { ko: '손에 든 담배나 시가', en: 'cigarette or cigar' } },
        ],
    },
]

export const PERSONA_KEYWORD_ARCHETYPES: readonly PersonaKeywordArchetype[] = [
    {
        id: 'cool-pro',
        label: { ko: '쿨한 실력파', en: 'Cool Professional' },
        summary: { ko: '과묵하고 현실적, 책임감 중심', en: 'Reserved, pragmatic, responsibility-driven' },
        spectrum: { energy: -1, judgment: -1, planning: -1, transparency: -1 },
        drives: { motivation: ['protection', 'practical-gain'], conflict: ['logic-persuade'], social: ['clear-boundaries'], counterweight: ['awkward-care'] },
        nuances: ['diligent', 'unhurried'],
        speechRegister: 'adaptive',
        speechStyles: ['concise', 'calm-pace'],
    },
    {
        id: 'warm-supporter',
        label: { ko: '듬직한 조력자', en: 'Warm Supporter' },
        summary: { ko: '다정하고 협조적, 부탁에 약함', en: 'Empathetic, cooperative, soft-hearted' },
        spectrum: { energy: 1, judgment: 1, initiative: -1, directness: -1, outlook: 1 },
        drives: { motivation: ['protection', 'loyalty'], conflict: ['logic-persuade'], social: ['inner-circle'], counterweight: ['hard-to-refuse'] },
        nuances: ['gentle', 'diligent'],
        speechRegister: 'polite',
        speechStyles: ['soft', 'calm-pace'],
    },
    {
        id: 'sly-strategist',
        label: { ko: '능글맞은 전략가', en: 'Sly Strategist' },
        summary: { ko: '여유롭고 계산적, 속내를 숨김', en: 'Unhurried, calculating, unreadable mask' },
        spectrum: { energy: 1, judgment: -2, planning: 1, transparency: -2 },
        drives: { motivation: ['practical-gain', 'curiosity'], conflict: ['humor-deflect', 'bargain'], social: ['clear-boundaries', 'tests-others'], counterweight: ['tempted-by-mystery'] },
        nuances: ['teasing', 'perceptive', 'unhurried'],
        speechRegister: 'polite',
        speechStyles: ['calm-pace', 'witty'],
    },
    {
        id: 'lively-spark',
        label: { ko: '활기찬 직진형', en: 'Lively Spark' },
        summary: { ko: '활달하고 즉흥적, 거침없이 솔직함', en: 'Energetic, impulsive, unfiltered and bright' },
        spectrum: { energy: 2, judgment: 2, planning: 2, directness: 2, transparency: 2, outlook: 2 },
        drives: { motivation: ['thrill', 'freedom'], conflict: ['head-on'], social: ['ice-breaker', 'breezy'], counterweight: ['clumsy-gap'] },
        nuances: ['playful', 'hearty'],
        speechRegister: 'casual',
        speechStyles: ['lively'],
    },
    {
        id: 'shy-scholar',
        label: { ko: '심지 굳은 탐구자', en: 'Quiet Scholar' },
        summary: { ko: '조심스럽지만 관심 분야엔 몰입', en: 'Cautious and polite, hyperfocused on interests' },
        spectrum: { energy: -1, planning: -1, directness: -2, transparency: 1 },
        drives: { motivation: ['curiosity', 'peace'], conflict: ['withdraw'], social: ['slow-trust'], counterweight: ['hyperfocus', 'stubborn'] },
        nuances: ['detail-oriented', 'gentle'],
        speechRegister: 'polite',
        speechStyles: ['soft'],
    },
    {
        id: 'free-spirit',
        label: { ko: '마이페이스 자유인', en: 'Free Spirit' },
        summary: { ko: '유연하고 털털함, 간섭을 싫어함', en: 'Adaptable, candid, values personal freedom' },
        spectrum: { planning: 1, initiative: 1, directness: 1, outlook: 1 },
        drives: { motivation: ['freedom', 'peace'], conflict: ['humor-deflect'], social: ['breezy'], counterweight: ['tempted-by-mystery'] },
        nuances: ['easygoing', 'languid', 'deadpan'],
        speechRegister: 'casual',
        speechStyles: ['calm-pace'],
    },
    {
        id: 'guarded-tsundere',
        label: { ko: '까칠하지만 정 많음', en: 'Prickly Softheart' },
        summary: { ko: '직설적이고 경계하지만 내 사람에겐 약함', en: 'Blunt and guarded, secretly devoted and soft' },
        spectrum: { energy: -1, directness: 2, transparency: 1, outlook: -1 },
        drives: { motivation: ['loyalty'], conflict: ['flare-up', 'head-on'], social: ['slow-trust', 'inner-circle'], counterweight: ['weak-to-praise', 'proud-apology'] },
        nuances: ['competitive'],
        speechRegister: 'casual',
        speechStyles: ['concise'],
    },
    {
        id: 'commanding-leader',
        label: { ko: '위엄 있는 주도자', en: 'Commanding Leader' },
        summary: { ko: '치밀하고 강한 통솔력, 절제된 표정', en: 'Methodical, commanding, composed exterior' },
        spectrum: { judgment: -1, planning: -2, initiative: 2, transparency: -1 },
        drives: { motivation: ['achievement', 'protection'], conflict: ['head-on', 'cold-distance'], social: ['clear-boundaries'], counterweight: ['stubborn', 'lonely'] },
        nuances: ['refined', 'perceptive'],
        speechRegister: 'formal',
        speechStyles: ['courteous-dry', 'concise'],
    },
    {
        id: 'ruthless-mastermind',
        label: { ko: '냉혹한 책사', en: 'Ruthless Mastermind' },
        summary: { ko: '도덕을 버리고 판을 짜는 냉혈한 지략가', en: 'Cold-blooded schemer who treats everyone as pawns' },
        spectrum: { judgment: -2, planning: -2, transparency: -2, morality: -2, resilience: -1 },
        drives: { motivation: ['power-dominion', 'practical-gain'], conflict: ['manipulation', 'by-any-means'], social: ['uses-people', 'two-faced'], counterweight: ['betrayal-paranoia'] },
        nuances: ['ruthless', 'cunning', 'cold-blooded'],
        speechRegister: 'icy-polite',
        speechStyles: ['ice-cold', 'silver-tongued'],
    },
    {
        id: 'iron-veteran',
        label: { ko: '강철 같은 베테랑', en: 'Iron-Willed Veteran' },
        summary: { ko: '꺾이지 않는 강인함과 거친 실전 감각', en: 'Unbreakable grit, battle-hardened and fierce' },
        spectrum: { energy: -1, initiative: 1, directness: 2, resilience: -2, temperament: -1 },
        drives: { motivation: ['survival', 'conviction'], conflict: ['head-on', 'endure-wait'], social: ['respects-strength', 'lone-wolf'], counterweight: ['haunted-past'] },
        nuances: ['resilient', 'stoic', 'fearless'],
        speechRegister: 'rough-slang',
        speechStyles: ['concise', 'low-menacing'],
    },
    {
        id: 'dark-vigilante',
        label: { ko: '어둠의 자경단원', en: 'Dark Vigilante' },
        summary: { ko: '수단을 가리지 않지만 최소한의 선은 지킴', en: 'Brutal methods bound by one unspoken code' },
        spectrum: { energy: -2, judgment: -1, outlook: -2, morality: -1, resilience: -2, temperament: -2 },
        drives: { motivation: ['conviction', 'revenge'], conflict: ['by-any-means', 'intimidation'], social: ['lone-wolf', 'no-mercy-betrayal'], counterweight: ['unspoken-code', 'self-destructive'] },
        nuances: ['ruthless', 'obsessive', 'intimidating'],
        speechRegister: 'casual',
        speechStyles: ['low-menacing', 'concise'],
    },
    {
        id: 'cruel-tyrant',
        label: { ko: '무자비한 지배자', en: 'Merciless Tyrant' },
        summary: { ko: '압도적 위압감과 힘으로 굴복시키는 강자', en: 'Dominates through fear, pride, and brutal force' },
        spectrum: { initiative: 2, directness: 2, morality: -2, resilience: -2, temperament: -2 },
        drives: { motivation: ['power-dominion', 'proof-of-strength'], conflict: ['ruthless-crush', 'intimidation'], social: ['dominates-others', 'no-mercy-betrayal'], counterweight: ['craves-rival'] },
        nuances: ['cruel', 'arrogant', 'intimidating', 'charismatic-dark'],
        speechRegister: 'condescending-casual',
        speechStyles: ['commanding-clipped', 'low-menacing'],
    },
    {
        id: 'unhinged-heretic',
        label: { ko: '광기 어린 이단아', en: 'Unhinged Heretic' },
        summary: { ko: '집착과 파괴 충동, 서늘한 가학성', en: 'Obsessive, sadistic, gleefully dismantles order' },
        spectrum: { planning: 2, outlook: -2, morality: -2, temperament: -2 },
        drives: { motivation: ['chaos-destruction', 'obsession'], conflict: ['mock-provoke', 'by-any-means'], social: ['toxic-obsession', 'uses-people'], counterweight: ['self-destructive'] },
        nuances: ['unhinged', 'sadistic', 'cruel', 'provocative'],
        speechRegister: 'casual',
        speechStyles: ['unhinged-playful', 'mocking'],
    },
    {
        id: 'lone-avenger',
        label: { ko: '고독한 복수자', en: 'Lone Avenger' },
        summary: { ko: '상실을 품고 홀로 응징을 향해 걸음', en: 'Haunted by loss, driven by relentless vengeance' },
        spectrum: { energy: -2, transparency: -2, outlook: -2, morality: -1, resilience: -2 },
        drives: { motivation: ['revenge', 'obsession'], conflict: ['endure-wait', 'calculated-retreat'], social: ['lone-wolf', 'no-mercy-betrayal'], counterweight: ['haunted-past', 'hidden-guilt'] },
        nuances: ['resilient', 'vengeful', 'cold-blooded', 'stoic'],
        speechRegister: 'casual',
        speechStyles: ['ice-cold', 'concise'],
    },
]

function emptySpectrum(): Record<SpectrumAxisId, SpectrumLevel> {
    return {
        energy: 0,
        judgment: 0,
        planning: 0,
        initiative: 0,
        directness: 0,
        transparency: 0,
        outlook: 0,
        morality: 0,
        resilience: 0,
        temperament: 0,
    }
}

function emptyDrives(): Record<DriveGroupId, string[]> {
    return {
        motivation: [],
        conflict: [],
        social: [],
        counterweight: [],
    }
}

export function createEmptyPersonaKeywordState(
    outputLang: PersonaKeywordOutputLang = 'ko',
): PersonaKeywordState {
    return {
        outputLang,
        activeArchetypeId: '',
        spectrum: emptySpectrum(),
        drives: emptyDrives(),
        nuances: [],
        speechRegister: '',
        speechStyles: [],
        appearanceSingle: {
            gender: '',
            hairLength: '',
            hairColor: '',
            style: '',
        },
        appearanceMulti: {
            age: [],
            build: [],
            impression: [],
            accent: [],
        },
        customAppearance: '',
        customTrait: '',
    }
}

export function toggleSpectrumLevel(
    state: PersonaKeywordState,
    axisId: SpectrumAxisId,
    level: SpectrumLevel,
): PersonaKeywordState {
    const nextLevel: SpectrumLevel = state.spectrum[axisId] === level ? 0 : level
    return {
        ...state,
        activeArchetypeId: '',
        spectrum: {
            ...state.spectrum,
            [axisId]: nextLevel,
        },
    }
}

export function toggleListValue(list: readonly string[], value: string): string[] {
    return list.includes(value)
        ? list.filter((item) => item !== value)
        : [...list, value]
}

export function toggleDriveOption(
    state: PersonaKeywordState,
    groupId: DriveGroupId,
    optionId: string,
): PersonaKeywordState {
    return {
        ...state,
        activeArchetypeId: '',
        drives: {
            ...state.drives,
            [groupId]: toggleListValue(state.drives[groupId], optionId),
        },
    }
}

export function toggleNuanceOption(
    state: PersonaKeywordState,
    optionId: string,
): PersonaKeywordState {
    return {
        ...state,
        activeArchetypeId: '',
        nuances: toggleListValue(state.nuances, optionId),
    }
}

export function toggleSpeechRegister(
    state: PersonaKeywordState,
    optionId: string,
): PersonaKeywordState {
    return {
        ...state,
        activeArchetypeId: '',
        speechRegister: state.speechRegister === optionId ? '' : optionId,
    }
}

export function toggleSpeechStyle(
    state: PersonaKeywordState,
    optionId: string,
): PersonaKeywordState {
    return {
        ...state,
        activeArchetypeId: '',
        speechStyles: toggleListValue(state.speechStyles, optionId),
    }
}

export function toggleAppearanceOption(
    state: PersonaKeywordState,
    groupId: AppearanceGroupId,
    optionId: string,
): PersonaKeywordState {
    const group = PERSONA_APPEARANCE_GROUPS.find((item) => item.id === groupId)
    if (!group) return state
    if (group.mode === 'single') {
        const singleId = groupId as AppearanceSingleGroupId
        return {
            ...state,
            appearanceSingle: {
                ...state.appearanceSingle,
                [singleId]: state.appearanceSingle[singleId] === optionId ? '' : optionId,
            },
        }
    }
    const multiId = groupId as AppearanceMultiGroupId
    return {
        ...state,
        appearanceMulti: {
            ...state.appearanceMulti,
            [multiId]: toggleListValue(state.appearanceMulti[multiId], optionId),
        },
    }
}

export function applyPersonaKeywordArchetype(
    state: PersonaKeywordState,
    archetypeId: string,
): PersonaKeywordState {
    const archetype = PERSONA_KEYWORD_ARCHETYPES.find((item) => item.id === archetypeId)
    if (!archetype) return state
    const spectrum = emptySpectrum()
    for (const axis of PERSONA_SPECTRUM_AXES) {
        const presetLevel = archetype.spectrum[axis.id]
        if (presetLevel) spectrum[axis.id] = presetLevel
    }
    const drives = emptyDrives()
    for (const group of PERSONA_DRIVE_GROUPS) {
        const presetList = archetype.drives[group.id]
        if (presetList) drives[group.id] = [...presetList]
    }
    return {
        ...state,
        activeArchetypeId: archetype.id,
        spectrum,
        drives,
        nuances: [...archetype.nuances],
        speechRegister: archetype.speechRegister ?? '',
        speechStyles: [...(archetype.speechStyles ?? [])],
    }
}

function pickRandom<T>(items: readonly T[], count: number, rng: () => number): T[] {
    const pool = [...items]
    const result: T[] = []
    while (pool.length > 0 && result.length < count) {
        const index = Math.min(pool.length - 1, Math.floor(rng() * pool.length))
        result.push(pool.splice(index, 1)[0])
    }
    return result
}

export function randomizePersonaKeywords(
    state: PersonaKeywordState,
    scope: 'all' | PersonaKeywordTabId = 'all',
    rng: () => number = Math.random,
): PersonaKeywordState {
    let next: PersonaKeywordState = {
        ...state,
        activeArchetypeId: '',
        spectrum: { ...state.spectrum },
        drives: {
            motivation: [...state.drives.motivation],
            conflict: [...state.drives.conflict],
            social: [...state.drives.social],
            counterweight: [...state.drives.counterweight],
        },
        nuances: [...state.nuances],
        speechStyles: [...state.speechStyles],
        appearanceSingle: { ...state.appearanceSingle },
        appearanceMulti: {
            age: [...state.appearanceMulti.age],
            build: [...state.appearanceMulti.build],
            impression: [...state.appearanceMulti.impression],
            accent: [...state.appearanceMulti.accent],
        },
    }

    if (scope === 'all' || scope === 'spectrum') {
        const spectrum = emptySpectrum()
        const activeAxes = pickRandom(PERSONA_SPECTRUM_AXES, 4, rng)
        for (const axis of activeAxes) {
            const picked = pickRandom(axis.options, 1, rng)[0]
            if (picked) spectrum[axis.id] = picked.level
        }
        next.spectrum = spectrum
    }

    if (scope === 'all' || scope === 'drive') {
        const drives = emptyDrives()
        for (const group of PERSONA_DRIVE_GROUPS) {
            const count = group.id === 'motivation' ? 2 : 1
            drives[group.id] = pickRandom(group.options, count, rng).map((item) => item.id)
        }
        next.drives = drives
    }

    if (scope === 'all' || scope === 'tone') {
        next.nuances = pickRandom(PERSONA_NUANCE_OPTIONS, 2, rng).map((item) => item.id)
        next.speechRegister = pickRandom(PERSONA_SPEECH_REGISTER_OPTIONS, 1, rng)[0]?.id ?? ''
        next.speechStyles = pickRandom(PERSONA_SPEECH_STYLE_OPTIONS, 1, rng).map((item) => item.id)
    }

    if (scope === 'all' || scope === 'appearance') {
        for (const group of PERSONA_APPEARANCE_GROUPS) {
            if (group.mode === 'single') {
                const singleId = group.id as AppearanceSingleGroupId
                next.appearanceSingle[singleId] = pickRandom(group.options, 1, rng)[0]?.id ?? ''
            }
            else {
                const multiId = group.id as AppearanceMultiGroupId
                const count = multiId === 'accent' ? (rng() < 0.5 ? 1 : 0) : 1
                next.appearanceMulti[multiId] = pickRandom(group.options, count, rng).map((item) => item.id)
            }
        }
    }

    return next
}

function splitCustomTokens(value: string): string[] {
    return value
        .split(/[,;\n]+/)
        .map((token) => token.trim())
        .filter(Boolean)
}

export function getPersonaKeywordCounts(state: PersonaKeywordState): PersonaKeywordCounts {
    const spectrum = PERSONA_SPECTRUM_AXES.filter((axis) => state.spectrum[axis.id] !== 0).length
    const drive = PERSONA_DRIVE_GROUPS.reduce((sum, group) => sum + state.drives[group.id].length, 0)
    const customTraitCount = splitCustomTokens(state.customTrait).length
    const tone = state.nuances.length + (state.speechRegister ? 1 : 0) + state.speechStyles.length + customTraitCount
    const appearanceSingleCount = Object.values(state.appearanceSingle).filter(Boolean).length
    const appearanceMultiCount = Object.values(state.appearanceMulti).reduce((sum, list) => sum + list.length, 0)
    const appearance = appearanceSingleCount + appearanceMultiCount + splitCustomTokens(state.customAppearance).length
    const personalityTotal = spectrum + state.nuances.length + customTraitCount
    const total = spectrum + drive + tone + appearance
    const density: PersonaKeywordCounts['density'] = total === 0
        ? 'empty'
        : personalityTotal > 9 || drive > 9
            ? 'dense'
            : 'good'

    return {
        spectrum,
        drive,
        tone,
        appearance,
        personalityTotal,
        total,
        density,
    }
}

function lookupOption(options: readonly KeywordOption[], id: string): KeywordOption | undefined {
    return options.find((item) => item.id === id)
}

export function getSelectedKeywordChips(
    state: PersonaKeywordState,
    uiLang: PersonaKeywordOutputLang,
): SelectedKeywordChip[] {
    const chips: SelectedKeywordChip[] = []

    for (const axis of PERSONA_SPECTRUM_AXES) {
        const level = state.spectrum[axis.id]
        if (level === 0) continue
        const option = axis.options.find((item) => item.level === level)
        if (!option) continue
        chips.push({
            key: `spectrum:${axis.id}:${level}`,
            kind: 'spectrum',
            groupId: axis.id,
            valueId: String(level),
            label: option.label[uiLang],
        })
    }

    for (const group of PERSONA_DRIVE_GROUPS) {
        for (const id of state.drives[group.id]) {
            const option = lookupOption(group.options, id)
            if (!option) continue
            chips.push({
                key: `drive:${group.id}:${id}`,
                kind: 'drive',
                groupId: group.id,
                valueId: id,
                label: option.label[uiLang],
            })
        }
    }

    for (const id of state.nuances) {
        const option = lookupOption(PERSONA_NUANCE_OPTIONS, id)
        if (!option) continue
        chips.push({
            key: `nuance:${id}`,
            kind: 'nuance',
            groupId: 'nuances',
            valueId: id,
            label: option.label[uiLang],
        })
    }

    if (state.speechRegister) {
        const option = lookupOption(PERSONA_SPEECH_REGISTER_OPTIONS, state.speechRegister)
        if (option) {
            chips.push({
                key: `speechRegister:${option.id}`,
                kind: 'speechRegister',
                groupId: 'speechRegister',
                valueId: option.id,
                label: option.label[uiLang],
            })
        }
    }

    for (const id of state.speechStyles) {
        const option = lookupOption(PERSONA_SPEECH_STYLE_OPTIONS, id)
        if (!option) continue
        chips.push({
            key: `speechStyle:${id}`,
            kind: 'speechStyle',
            groupId: 'speechStyles',
            valueId: id,
            label: option.label[uiLang],
        })
    }

    for (const group of PERSONA_APPEARANCE_GROUPS) {
        if (group.mode === 'single') {
            const singleId = group.id as AppearanceSingleGroupId
            const selectedId = state.appearanceSingle[singleId]
            if (!selectedId) continue
            const option = lookupOption(group.options, selectedId)
            if (!option) continue
            chips.push({
                key: `appearanceSingle:${singleId}:${selectedId}`,
                kind: 'appearanceSingle',
                groupId: singleId,
                valueId: selectedId,
                label: option.label[uiLang],
            })
        }
        else {
            const multiId = group.id as AppearanceMultiGroupId
            for (const selectedId of state.appearanceMulti[multiId]) {
                const option = lookupOption(group.options, selectedId)
                if (!option) continue
                chips.push({
                    key: `appearanceMulti:${multiId}:${selectedId}`,
                    kind: 'appearanceMulti',
                    groupId: multiId,
                    valueId: selectedId,
                    label: option.label[uiLang],
                })
            }
        }
    }

    return chips
}

/**
 * Opposing keyword axes used for hover previews and soft/hard conflict hints.
 * Options inside `drive:counterweight:*` are intentionally excluded because
 * counterweights are designed to introduce deliberate contrast.
 * Options within the same single-select group (spectrum axis, speechRegister,
 * appearanceSingle group) are skipped automatically when building the index.
 */
export const PERSONA_KEYWORD_CONFLICT_AXES: readonly PersonaKeywordConflictAxis[] = [
    // Hard contradictions: physically or factually incompatible appearance combos
    {
        id: 'age-band',
        kind: 'contradiction',
        groups: [
            ['appearanceMulti:age:early-20s'],
            ['appearanceMulti:age:mid-late-20s'],
            ['appearanceMulti:age:30s'],
            ['appearanceMulti:age:40s-plus'],
        ],
    },
    {
        id: 'height-band',
        kind: 'contradiction',
        groups: [
            ['appearanceMulti:build:petite'],
            ['appearanceMulti:build:average-height'],
            ['appearanceMulti:build:tall', 'appearanceMulti:build:imposing-giant'],
        ],
    },
    {
        id: 'frame-mass',
        kind: 'contradiction',
        groups: [
            ['appearanceMulti:build:slender', 'appearanceMulti:build:gaunt-lean'],
            ['appearanceMulti:build:sturdy', 'appearanceMulti:build:imposing-giant'],
        ],
    },
    {
        id: 'eye-shape',
        kind: 'contradiction',
        groups: [
            ['appearanceMulti:impression:sharp-eyes', 'appearanceMulti:impression:predatory-gaze'],
            ['appearanceMulti:impression:soft-eyes'],
        ],
    },
    {
        id: 'eye-vitality',
        kind: 'contradiction',
        groups: [
            ['appearanceMulti:impression:bright-eyes'],
            ['appearanceMulti:impression:hollow-eyes', 'appearanceMulti:impression:sleepy-eyes'],
        ],
    },
    {
        id: 'face-warmth',
        kind: 'contradiction',
        groups: [
            ['appearanceMulti:impression:warm-face'],
            [
                'appearanceMulti:impression:cool-face',
                'appearanceMulti:impression:weathered-face',
                'appearanceMulti:impression:sinister-smile',
                'appearanceMulti:impression:intimidating-aura',
            ],
        ],
    },

    // Soft contrasts: opposing personality, drive, voice, or vibe combinations
    {
        id: 'mercy-vs-ruthless',
        kind: 'contrast',
        groups: [
            [
                'spectrum:morality:1',
                'spectrum:morality:2',
                'spectrum:temperament:1',
                'spectrum:temperament:2',
                'nuance:gentle',
            ],
            [
                'spectrum:morality:-2',
                'spectrum:morality:-1',
                'spectrum:temperament:-2',
                'nuance:ruthless',
                'nuance:cruel',
                'nuance:sadistic',
                'nuance:cold-blooded',
                'drive:conflict:ruthless-crush',
                'drive:conflict:intimidation',
                'drive:conflict:by-any-means',
                'drive:social:uses-people',
                'drive:social:dominates-others',
            ],
        ],
    },
    {
        id: 'sociable-vs-solitary',
        kind: 'contrast',
        groups: [
            [
                'spectrum:energy:1',
                'spectrum:energy:2',
                'drive:social:breezy',
                'drive:social:ice-breaker',
            ],
            [
                'spectrum:energy:-2',
                'drive:social:lone-wolf',
            ],
        ],
    },
    {
        id: 'inner-circle-vs-lone-wolf',
        kind: 'contrast',
        groups: [
            ['drive:social:inner-circle'],
            ['drive:social:lone-wolf'],
        ],
    },
    {
        id: 'loyalty-vs-transactional',
        kind: 'contrast',
        groups: [
            ['drive:motivation:loyalty'],
            ['drive:social:transactional', 'drive:social:uses-people'],
        ],
    },
    {
        id: 'diligent-vs-languid',
        kind: 'contrast',
        groups: [
            [
                'spectrum:planning:-2',
                'spectrum:planning:-1',
                'nuance:diligent',
                'nuance:detail-oriented',
            ],
            [
                'spectrum:planning:2',
                'nuance:languid',
            ],
        ],
    },
    {
        id: 'resilient-vs-fragile',
        kind: 'contrast',
        groups: [
            [
                'spectrum:resilience:-2',
                'spectrum:resilience:-1',
                'nuance:resilient',
                'nuance:stoic',
                'nuance:fearless',
            ],
            [
                'spectrum:resilience:1',
                'spectrum:resilience:2',
            ],
        ],
    },
    {
        id: 'calm-vs-volatile',
        kind: 'contrast',
        groups: [
            [
                'spectrum:temperament:1',
                'spectrum:temperament:2',
                'nuance:unhurried',
                'nuance:refined',
                'drive:motivation:peace',
            ],
            [
                'nuance:unhinged',
                'nuance:provocative',
                'drive:motivation:chaos-destruction',
                'drive:conflict:flare-up',
                'drive:conflict:mock-provoke',
            ],
        ],
    },
    {
        id: 'optimism-vs-nihilism',
        kind: 'contrast',
        groups: [
            ['spectrum:outlook:1', 'spectrum:outlook:2'],
            ['spectrum:outlook:-2', 'nuance:nihilistic', 'nuance:decadent'],
        ],
    },
    {
        id: 'yielding-vs-dominant',
        kind: 'contrast',
        groups: [
            ['spectrum:initiative:-2', 'spectrum:initiative:-1'],
            [
                'spectrum:initiative:2',
                'nuance:arrogant',
                'nuance:intimidating',
                'drive:motivation:power-dominion',
                'drive:social:dominates-others',
            ],
        ],
    },
    {
        id: 'masked-vs-transparent',
        kind: 'contrast',
        groups: [
            ['spectrum:transparency:-2', 'drive:social:two-faced'],
            ['spectrum:transparency:2'],
        ],
    },
    {
        id: 'conflict-direct-vs-avoid',
        kind: 'contrast',
        groups: [
            ['drive:conflict:head-on', 'drive:conflict:ruthless-crush', 'drive:conflict:sacrifice-play'],
            ['drive:conflict:withdraw', 'drive:conflict:calculated-retreat'],
        ],
    },
    {
        id: 'speech-politeness-vs-rough',
        kind: 'contrast',
        groups: [
            [
                'spectrum:directness:-2',
                'spectrum:directness:-1',
                'speechRegister:polite',
                'speechRegister:formal',
                'speechRegister:archaic-formal',
                'speechStyle:soft',
                'speechStyle:courteous-dry',
            ],
            [
                'speechRegister:rough-slang',
                'speechRegister:condescending-casual',
                'speechStyle:abrasive',
                'speechStyle:mocking',
            ],
        ],
    },
    {
        id: 'speech-pace',
        kind: 'contrast',
        groups: [
            ['speechStyle:lively'],
            [
                'speechStyle:calm-pace',
                'speechStyle:languid-dark',
                'speechStyle:ice-cold',
                'speechStyle:low-menacing',
            ],
        ],
    },
    {
        id: 'speech-soft-vs-commanding',
        kind: 'contrast',
        groups: [
            ['speechStyle:soft'],
            ['speechStyle:low-menacing', 'speechStyle:commanding-clipped', 'speechStyle:ice-cold'],
        ],
    },
    {
        id: 'speech-concise-vs-verbose',
        kind: 'contrast',
        groups: [
            ['speechStyle:concise'],
            ['speechStyle:silver-tongued', 'speechStyle:languid-dark'],
        ],
    },
    {
        id: 'refined-vs-rough',
        kind: 'contrast',
        groups: [
            ['nuance:refined'],
            ['nuance:easygoing', 'spectrum:temperament:-1', 'speechRegister:rough-slang'],
        ],
    },
    {
        id: 'age-vibe',
        kind: 'contrast',
        groups: [
            ['appearanceMulti:age:youthful'],
            ['appearanceMulti:age:weathered-age'],
        ],
    },
]

function getSingleSelectScope(optionKey: string): string | null {
    if (optionKey.startsWith('spectrum:')) {
        const parts = optionKey.split(':')
        return parts.length >= 2 ? `spectrum:${parts[1]}` : null
    }
    if (optionKey.startsWith('speechRegister:')) {
        return 'speechRegister'
    }
    if (optionKey.startsWith('appearanceSingle:')) {
        const parts = optionKey.split(':')
        return parts.length >= 2 ? `appearanceSingle:${parts[1]}` : null
    }
    return null
}

function isSameSingleSelectGroup(aKey: string, bKey: string): boolean {
    const scopeA = getSingleSelectScope(aKey)
    return scopeA !== null && scopeA === getSingleSelectScope(bKey)
}

function mergeConflictKind(
    existing: KeywordConflictKind | undefined,
    incoming: KeywordConflictKind,
): KeywordConflictKind {
    return existing === 'contradiction' || incoming === 'contradiction' ? 'contradiction' : 'contrast'
}

const EMPTY_CONFLICT_MAP: ReadonlyMap<string, KeywordConflictKind> = new Map()

const KEYWORD_CONFLICT_INDEX: ReadonlyMap<string, ReadonlyMap<string, KeywordConflictKind>> = (() => {
    const index = new Map<string, Map<string, KeywordConflictKind>>()
    const link = (a: string, b: string, kind: KeywordConflictKind) => {
        if (a === b || isSameSingleSelectGroup(a, b)) return
        if (a.startsWith('drive:counterweight:') || b.startsWith('drive:counterweight:')) return
        let mapA = index.get(a)
        if (!mapA) {
            mapA = new Map()
            index.set(a, mapA)
        }
        mapA.set(b, mergeConflictKind(mapA.get(b), kind))
    }

    for (const axis of PERSONA_KEYWORD_CONFLICT_AXES) {
        for (let i = 0; i < axis.groups.length; i++) {
            for (let j = i + 1; j < axis.groups.length; j++) {
                for (const a of axis.groups[i]) {
                    for (const b of axis.groups[j]) {
                        link(a, b, axis.kind)
                        link(b, a, axis.kind)
                    }
                }
            }
        }
    }
    return index
})()

export function getConflictingOptionKinds(optionKey: string): ReadonlyMap<string, KeywordConflictKind> {
    return KEYWORD_CONFLICT_INDEX.get(optionKey) ?? EMPTY_CONFLICT_MAP
}

export function getSelectedKeywordConflicts(
    state: PersonaKeywordState,
    uiLang: PersonaKeywordOutputLang,
): SelectedKeywordConflictPair[] {
    const chips = getSelectedKeywordChips(state, uiLang)
    const pairs: SelectedKeywordConflictPair[] = []
    for (let i = 0; i < chips.length; i++) {
        const a = chips[i]
        const conflictMap = getConflictingOptionKinds(a.key)
        if (conflictMap.size === 0) continue
        for (let j = i + 1; j < chips.length; j++) {
            const b = chips[j]
            const kind = conflictMap.get(b.key)
            if (!kind) continue
            pairs.push({
                id: `${a.key}|${b.key}`,
                kind,
                aKey: a.key,
                bKey: b.key,
                aLabel: a.label,
                bLabel: b.label,
            })
        }
    }
    pairs.sort((left, right) => {
        if (left.kind === right.kind) return 0
        return left.kind === 'contradiction' ? -1 : 1
    })
    return pairs
}

export function buildSelectedConflictSummaryMap(
    pairs: readonly SelectedKeywordConflictPair[],
): ReadonlyMap<string, KeywordConflictSummary> {
    const map = new Map<string, KeywordConflictSummary>()
    const addPeer = (key: string, peer: KeywordConflictPeer) => {
        const current = map.get(key)
        if (!current) {
            map.set(key, { kind: peer.kind, peers: [peer] })
            return
        }
        current.kind = mergeConflictKind(current.kind, peer.kind)
        if (!current.peers.some((item) => item.key === peer.key)) {
            current.peers.push(peer)
        }
    }
    for (const pair of pairs) {
        addPeer(pair.aKey, { key: pair.bKey, label: pair.bLabel, kind: pair.kind })
        addPeer(pair.bKey, { key: pair.aKey, label: pair.aLabel, kind: pair.kind })
    }
    return map
}

export function getOptionConflictsAgainstSelected(
    optionKey: string,
    selectedChips: readonly SelectedKeywordChip[],
): KeywordConflictSummary | undefined {
    const conflictMap = getConflictingOptionKinds(optionKey)
    if (conflictMap.size === 0 || selectedChips.length === 0) return undefined
    let kind: KeywordConflictKind | undefined
    const peers: KeywordConflictPeer[] = []
    for (const chip of selectedChips) {
        if (chip.key === optionKey) continue
        const matchKind = conflictMap.get(chip.key)
        if (!matchKind) continue
        kind = mergeConflictKind(kind, matchKind)
        peers.push({ key: chip.key, label: chip.label, kind: matchKind })
    }
    return kind ? { kind, peers } : undefined
}

export function removePersonaKeywordChip(
    state: PersonaKeywordState,
    chip: SelectedKeywordChip,
): PersonaKeywordState {
    switch (chip.kind) {
        case 'spectrum':
            return toggleSpectrumLevel(state, chip.groupId as SpectrumAxisId, Number(chip.valueId) as SpectrumLevel)
        case 'drive':
            return toggleDriveOption(state, chip.groupId as DriveGroupId, chip.valueId)
        case 'nuance':
            return toggleNuanceOption(state, chip.valueId)
        case 'speechRegister':
            return toggleSpeechRegister(state, chip.valueId)
        case 'speechStyle':
            return toggleSpeechStyle(state, chip.valueId)
        case 'appearanceSingle':
        case 'appearanceMulti':
            return toggleAppearanceOption(state, chip.groupId as AppearanceGroupId, chip.valueId)
    }
}

function uniqueStrings(items: readonly string[]): string[] {
    const seen = new Set<string>()
    const result: string[] = []
    for (const raw of items) {
        const trimmed = raw.trim()
        if (!trimmed) continue
        const key = trimmed.toLocaleLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        result.push(trimmed)
    }
    return result
}

function formatHairPhrase(
    state: PersonaKeywordState,
    lang: PersonaKeywordOutputLang,
): string {
    const lengthGroup = PERSONA_APPEARANCE_GROUPS.find((item) => item.id === 'hairLength')
    const colorGroup = PERSONA_APPEARANCE_GROUPS.find((item) => item.id === 'hairColor')
    const lengthOption = lengthGroup ? lookupOption(lengthGroup.options, state.appearanceSingle.hairLength) : undefined
    const colorOption = colorGroup ? lookupOption(colorGroup.options, state.appearanceSingle.hairColor) : undefined

    if (!lengthOption && !colorOption) return ''
    if (lengthOption && !colorOption) return lengthOption.output[lang]
    if (!lengthOption && colorOption) return colorOption.output[lang]

    if (lang === 'ko') {
        const lengthMap: Record<string, string> = {
            'short-hair': '짧은',
            'bob-hair': '단발',
            'long-hair': '긴',
            'tied-hair': '묶은',
            'messy-hair': '헝클어진',
            'buzz-hair': '짧게 깎은',
            'slicked-hair': '뒤로 넘긴',
            'braided-hair': '땋은',
            'wavy-hair': '웨이브',
        }
        const prefix = lengthMap[lengthOption!.id]
        return prefix ? `${prefix} ${colorOption!.output.ko}` : `${lengthOption!.output.ko}, ${colorOption!.output.ko}`
    }

    const lengthEn = lengthOption!.output.en.replace(/\s+hair$/i, '')
    const colorEn = colorOption!.output.en.replace(/\s+hair$/i, '')
    return `${lengthEn} ${colorEn} hair`
}

export function buildPersonaKeywordSheet(state: PersonaKeywordState): string {
    const lang = state.outputLang
    const labels = lang === 'ko'
        ? {
            appearance: '외형',
            personality: '성격',
            coreDrive: '행동 원리',
            motivation: '핵심 동기',
            conflict: '갈등 대응',
            social: '대인 방식',
            counterweight: '빈틈과 양면성',
            speech: '말투',
        }
        : {
            appearance: 'Appearance',
            personality: 'Personality',
            coreDrive: 'Core Drive',
            motivation: 'Motivation',
            conflict: 'Under Conflict',
            social: 'Social Stance',
            counterweight: 'Counterweight',
            speech: 'Speech',
        }

    const lines: string[] = []

    const appearanceTokens: string[] = []
    for (const group of PERSONA_APPEARANCE_GROUPS) {
        if (group.id === 'hairLength' || group.id === 'hairColor') continue
        if (group.mode === 'single') {
            const singleId = group.id as AppearanceSingleGroupId
            const option = lookupOption(group.options, state.appearanceSingle[singleId])
            if (option) appearanceTokens.push(option.output[lang])
        }
        else {
            const multiId = group.id as AppearanceMultiGroupId
            for (const id of state.appearanceMulti[multiId]) {
                const option = lookupOption(group.options, id)
                if (option) appearanceTokens.push(option.output[lang])
            }
        }
        if (group.id === 'impression') {
            const hairPhrase = formatHairPhrase(state, lang)
            if (hairPhrase) appearanceTokens.push(hairPhrase)
        }
    }
    appearanceTokens.push(...splitCustomTokens(state.customAppearance))
    const appearanceList = uniqueStrings(appearanceTokens)
    if (appearanceList.length > 0) {
        lines.push(`- ${labels.appearance}: ${appearanceList.join(', ')}`)
    }

    const personalityTokens: string[] = []
    for (const axis of PERSONA_SPECTRUM_AXES) {
        const level = state.spectrum[axis.id]
        if (level === 0) continue
        const option = axis.options.find((item) => item.level === level)
        if (option) personalityTokens.push(option.output[lang])
    }
    for (const id of state.nuances) {
        const option = lookupOption(PERSONA_NUANCE_OPTIONS, id)
        if (option) personalityTokens.push(option.output[lang])
    }
    personalityTokens.push(...splitCustomTokens(state.customTrait))
    const personalityList = uniqueStrings(personalityTokens)
    if (personalityList.length > 0) {
        lines.push(`- ${labels.personality}: ${personalityList.join(', ')}`)
    }

    const driveSubLines: string[] = []
    const drivePairs: ReadonlyArray<[Exclude<DriveGroupId, 'counterweight'>, string]> = [
        ['motivation', labels.motivation],
        ['conflict', labels.conflict],
        ['social', labels.social],
    ]
    const driveSeparator = lang === 'ko' ? ', ' : '; '
    for (const [groupId, label] of drivePairs) {
        const group = PERSONA_DRIVE_GROUPS.find((item) => item.id === groupId)
        if (!group) continue
        const outputs = uniqueStrings(
            state.drives[groupId]
                .map((id) => lookupOption(group.options, id)?.output[lang] ?? ''),
        )
        if (outputs.length > 0) {
            driveSubLines.push(`  - ${label}: ${outputs.join(driveSeparator)}`)
        }
    }
    if (driveSubLines.length > 0) {
        lines.push(`- ${labels.coreDrive}:`)
        lines.push(...driveSubLines)
    }

    const counterweightGroup = PERSONA_DRIVE_GROUPS.find((item) => item.id === 'counterweight')
    const counterweightOutputs = counterweightGroup
        ? uniqueStrings(
            state.drives.counterweight
                .map((id) => lookupOption(counterweightGroup.options, id)?.output[lang] ?? ''),
        )
        : []
    if (counterweightOutputs.length > 0) {
        lines.push(`- ${labels.counterweight}: ${counterweightOutputs.join(driveSeparator)}`)
    }

    const speechTokens: string[] = []
    if (state.speechRegister) {
        const option = lookupOption(PERSONA_SPEECH_REGISTER_OPTIONS, state.speechRegister)
        if (option) speechTokens.push(option.output[lang])
    }
    for (const id of state.speechStyles) {
        const option = lookupOption(PERSONA_SPEECH_STYLE_OPTIONS, id)
        if (option) speechTokens.push(option.output[lang])
    }
    const speechList = uniqueStrings(speechTokens)
    if (speechList.length > 0) {
        lines.push(`- ${labels.speech}: ${speechList.join(', ')}`)
    }

    return lines.join('\n')
}

export function mergePersonaKeywordSheet(
    existingDraft: string,
    generatedSheet: string,
    mode: 'replace' | 'append',
): string {
    const cleanSheet = generatedSheet.trim()
    if (!cleanSheet) return existingDraft
    if (mode === 'replace') return cleanSheet
    const cleanExisting = existingDraft.trim()
    return cleanExisting ? `${cleanExisting}\n\n${cleanSheet}` : cleanSheet
}

export function buildPersonaKeywordRefinementInstruction(
    lang: PersonaKeywordOutputLang,
    options?: {
        mode?: PersonaKeywordRefineMode
        sheet?: string
        selectedCategories?: readonly PersonaKeywordCategoryId[]
        hasCoreConcept?: boolean
    },
): string {
    const mode = options?.mode ?? 'overwrite'
    const cleanSheet = options?.sheet?.trim() ?? ''
    const hasCoreConcept = Boolean(options?.hasCoreConcept)
    const categories = options?.selectedCategories ?? []
    const categoryLabels: Record<PersonaKeywordCategoryId, LocalizedText> = {
        appearance: { ko: '외형', en: 'Appearance' },
        personality: { ko: '성격', en: 'Personality' },
        coreDrive: { ko: '행동 원리', en: 'Core Drive' },
        counterweight: { ko: '빈틈과 양면성', en: 'Counterweight' },
        speech: { ko: '말투', en: 'Speech' },
    }
    const selectedNames = categories.map((id) => categoryLabels[id][lang])
    const allCategoryIds: PersonaKeywordCategoryId[] = ['appearance', 'personality', 'coreDrive', 'counterweight', 'speech']
    const unselectedNames = allCategoryIds
        .filter((id) => !categories.includes(id))
        .map((id) => categoryLabels[id][lang])

    if (mode === 'preserve') {
        if (cleanSheet) {
            if (lang === 'ko') {
                const targetScope = selectedNames.length > 0 ? `(${selectedNames.join(', ')})` : ''
                const keepItems = ['기본 정보', '소속과 신분', ...unselectedNames, '일상', '배경', '대사']
                const basis = hasCoreConcept ? '입력한 핵심 개성과 아래 키워드' : '아래 키워드'
                return [
                    `기존 페르소나 원문을 그대로 유지하면서, 선택한 항목${targetScope}만 ${basis}에 맞게 반영해 줘.`,
                    `선택하지 않은 항목(${keepItems.join(', ')} 등)과 기존 고유명사, 핵심 디테일은 임의로 변경하거나 새로 지어내지 말고 그대로 보존해 줘.`,
                    '선택한 항목 안에서 원문과 직접 충돌하는 부분만 새 기준에 맞게 고치고, 비어 있는 부분만 자연스럽게 보완해 줘.',
                    '',
                    '[반영할 키워드]',
                    cleanSheet,
                ].join('\n')
            }

            const targetScope = selectedNames.length > 0 ? ` (${selectedNames.join(', ')})` : ''
            const keepItems = ['basic info', 'occupation/role', ...unselectedNames.map((n) => n.toLowerCase()), 'daily life', 'background', 'sample lines']
            const basis = hasCoreConcept ? 'the core concept and the keywords below' : 'the keywords below'
            return [
                `Keep the existing persona draft intact and update only the selected sections${targetScope} using ${basis}.`,
                `Preserve every unselected section (${keepItems.join(', ')}, etc.), proper nouns, and established details without rewriting or inventing replacements.`,
                'Within the selected sections, replace only details that directly conflict with the new criteria and fill any gaps naturally.',
                '',
                '[Keywords to Apply]',
                cleanSheet,
            ].join('\n')
        }

        if (hasCoreConcept) {
            return lang === 'ko'
                ? '기존 페르소나 원문을 최대한 유지하면서, 입력한 핵심 개성과 직접 충돌하는 부분만 수정하고 빠진 내용만 자연스럽게 보완해 줘. 관련 없는 기존 설정, 고유명사, 핵심 디테일은 그대로 보존해 줘.'
                : 'Keep the existing persona draft intact, updating only details that conflict with the core concept and filling clear gaps while preserving unrelated facts, proper nouns, and established details.'
        }
    }

    if (mode === 'transform') {
        if (cleanSheet) {
            if (lang === 'ko') {
                const targetScope = selectedNames.length > 0 ? `(${selectedNames.join(', ')})` : ''
                const keepBackbone = ['소속과 신분', '세계관 배경', ...unselectedNames]
                const basis = hasCoreConcept ? '입력한 핵심 개성과 아래 키워드' : '아래 키워드'
                return [
                    `기존 페르소나의 세계관, 소속, 신분, 배경 같은 핵심 뼈대는 유지하면서, 선택한 항목${targetScope}을 중심으로 캐릭터를 ${basis}에 맞게 적극적으로 변조해 줘.`,
                    '기존 원문의 성격이나 분위기에 얽매이지 말고, 선택한 항목과 충돌하거나 결이 다른 묘사는 새 기준에 맞춰 과감히 재구성해 줘.',
                    '캐릭터성이 바뀌면서 자연스럽게 달라져야 하는 인상, 행동 습관, 대사 샘플도 새 인물상에 맞게 일관되게 다시 써 줘.',
                    `선택하지 않은 항목(${keepBackbone.join(', ')} 등)의 핵심 사실과 고유명사는 유지하되, 새 인물상과 어긋나지 않게 자연스럽게 연결해 줘.`,
                    '',
                    '[변조 기준 키워드]',
                    cleanSheet,
                ].join('\n')
            }

            const targetScope = selectedNames.length > 0 ? ` (${selectedNames.join(', ')})` : ''
            const keepBackbone = ['affiliation/role', 'world background', ...unselectedNames.map((n) => n.toLowerCase())]
            const basis = hasCoreConcept ? 'the core concept and the keywords below' : 'the keywords below'
            return [
                `Keep the core backbone of the existing persona (setting, affiliation, role, and background), while actively remodeling the character around the selected sections${targetScope} to match ${basis}.`,
                'Do not stay tied to the original tone or temperament; boldly rewrite traits and descriptions within the selected sections that clash with the new direction.',
                'Update impressions, everyday habits, and sample dialogue lines so the entire sheet reads consistently as this remodeled persona.',
                `Preserve established proper nouns and factual anchors in unselected areas (${keepBackbone.join(', ')}, etc.), tying them naturally into the new characterization.`,
                '',
                '[Remodel Keywords]',
                cleanSheet,
            ].join('\n')
        }

        if (hasCoreConcept) {
            return lang === 'ko'
                ? '기존 페르소나의 세계관, 소속, 신분, 배경 같은 핵심 뼈대는 유지하면서, 입력한 핵심 개성을 중심으로 캐릭터를 적극적으로 변조해 줘. 기존 캐릭터성에 얽매이지 말고 인상, 성격, 행동 습관, 대사 샘플을 새 인물상에 맞게 일관되게 재구성해 줘.'
                : 'Keep the core backbone of the existing persona (setting, affiliation, role, and background), while actively remodeling the character around the core concept. Rewrite traits, impressions, habits, and sample lines consistently to fit the new characterization.'
        }
    }

    // overwrite (write fresh)
    if (cleanSheet) {
        if (lang === 'ko') {
            const lead = hasCoreConcept
                ? '기존 초안에 얽매이지 말고, 입력한 핵심 개성을 중심 뼈대로 삼아 아래 키워드와 행동 원리를 유기적으로 결합해 완성된 페르소나 시트를 새로 작성해 줘.'
                : '기존 초안에 얽매이지 말고, 아래 키워드와 행동 원리를 중심으로 완성된 페르소나 시트를 새로 작성해 줘.'
            return [
                lead,
                '키워드를 기계적으로 나열하지 말고, 성격 축과 행동 원리, 빈틈과 양면성이 일상 행동과 말투에 자연스럽게 배어나게 구성하며 서로 다른 상황의 짧은 대사 샘플 2개를 추가해 줘.',
                '',
                '[반영할 키워드]',
                cleanSheet,
            ].join('\n')
        }

        const lead = hasCoreConcept
            ? 'Write a fresh, complete persona sheet from scratch using the core concept as the central identity and weaving in the keywords and core drives below.'
            : 'Write a fresh, complete persona sheet from scratch built around the selected keywords and core drives below.'
        return [
            lead,
            'Avoid mechanically listing tags; integrate the traits, drives, and counterweights into concrete daily behavior and voice, and include two short sample lines from contrasting moods.',
            '',
            '[Keywords to Apply]',
            cleanSheet,
        ].join('\n')
    }

    if (hasCoreConcept) {
        return lang === 'ko'
            ? '입력한 핵심 개성을 중심으로 간결하고 선명한 페르소나 시트를 새로 작성해 줘. 핵심 개성이 드러나는 성격 키워드, 반대 무게추, 관찰 가능한 행동과 일상 재료, 서로 다른 상황의 짧은 대사 샘플 2개를 포함해 줘.'
            : 'Write a fresh, concise persona sheet centered on the core concept, including vivid personality keywords, a counterweight, observable everyday habits, and two short sample lines from contrasting moods.'
    }

    return lang === 'ko'
        ? '초안의 키워드와 행동 원리를 그대로 살리면서 자연스럽고 간결한 페르소나 시트로 다듬고, 서로 다른 상황의 짧은 대사 샘플 2개를 추가해 줘.'
        : 'Refine the draft into a concise persona sheet while preserving every selected keyword and core drive, and add two short sample lines from contrasting moods.'
}

export function getSelectedKeywordCategories(state: PersonaKeywordState): PersonaKeywordCategoryId[] {
    const categories: PersonaKeywordCategoryId[] = []
    const hasAppearance = Object.values(state.appearanceSingle).some(Boolean)
        || Object.values(state.appearanceMulti).some((list) => list.length > 0)
        || splitCustomTokens(state.customAppearance).length > 0
    if (hasAppearance) categories.push('appearance')

    const hasPersonality = PERSONA_SPECTRUM_AXES.some((axis) => state.spectrum[axis.id] !== 0)
        || state.nuances.length > 0
        || splitCustomTokens(state.customTrait).length > 0
    if (hasPersonality) categories.push('personality')

    const hasCoreDrive = state.drives.motivation.length > 0
        || state.drives.conflict.length > 0
        || state.drives.social.length > 0
    if (hasCoreDrive) categories.push('coreDrive')

    if (state.drives.counterweight.length > 0) categories.push('counterweight')

    if (state.speechRegister || state.speechStyles.length > 0) categories.push('speech')

    return categories
}

export function updateKeywordRefinementInstruction(
    currentInstruction: string,
    nextAutoInstruction: string,
    lastAutoInstruction: string,
): string {
    const trimmedCurrent = currentInstruction.trim()
    if (!trimmedCurrent || trimmedCurrent === lastAutoInstruction.trim()) {
        return nextAutoInstruction
    }
    const cleanLast = lastAutoInstruction.trim()
    if (cleanLast && trimmedCurrent.includes(cleanLast)) {
        return trimmedCurrent.replace(cleanLast, nextAutoInstruction).trim()
    }
    return `${trimmedCurrent}\n\n${nextAutoInstruction}`
}

export function sanitizePersonaKeywordState(
    raw: unknown,
    fallbackLang: PersonaKeywordOutputLang = 'ko',
): PersonaKeywordState {
    const base = createEmptyPersonaKeywordState(fallbackLang)
    if (!raw || typeof raw !== 'object') return base
    const obj = raw as Record<string, unknown>
    const outputLang: PersonaKeywordOutputLang = obj.outputLang === 'en' ? 'en' : obj.outputLang === 'ko' ? 'ko' : fallbackLang
    const spectrum = { ...base.spectrum }
    if (obj.spectrum && typeof obj.spectrum === 'object') {
        const rawSpec = obj.spectrum as Record<string, unknown>
        for (const axis of PERSONA_SPECTRUM_AXES) {
            const v = rawSpec[axis.id]
            if (v === -2 || v === -1 || v === 0 || v === 1 || v === 2) {
                spectrum[axis.id] = v
            }
        }
    }
    const drives = { ...base.drives }
    if (obj.drives && typeof obj.drives === 'object') {
        const rawDrives = obj.drives as Record<string, unknown>
        for (const group of PERSONA_DRIVE_GROUPS) {
            const validIds = new Set(group.options.map((o) => o.id))
            const list = rawDrives[group.id]
            if (Array.isArray(list)) {
                drives[group.id] = list.filter((id): id is string => typeof id === 'string' && validIds.has(id))
            }
        }
    }
    const validNuances = new Set(PERSONA_NUANCE_OPTIONS.map((o) => o.id))
    const nuances = Array.isArray(obj.nuances)
        ? obj.nuances.filter((id): id is string => typeof id === 'string' && validNuances.has(id))
        : []
    const validRegisters = new Set(PERSONA_SPEECH_REGISTER_OPTIONS.map((o) => o.id))
    const speechRegister = typeof obj.speechRegister === 'string' && validRegisters.has(obj.speechRegister)
        ? obj.speechRegister
        : ''
    const validSpeechStyles = new Set(PERSONA_SPEECH_STYLE_OPTIONS.map((o) => o.id))
    const speechStyles = Array.isArray(obj.speechStyles)
        ? obj.speechStyles.filter((id): id is string => typeof id === 'string' && validSpeechStyles.has(id))
        : []

    const appearanceSingle = { ...base.appearanceSingle }
    const appearanceMulti = { ...base.appearanceMulti }
    const rawSingle = obj.appearanceSingle && typeof obj.appearanceSingle === 'object'
        ? (obj.appearanceSingle as Record<string, unknown>)
        : {}
    const rawMulti = obj.appearanceMulti && typeof obj.appearanceMulti === 'object'
        ? (obj.appearanceMulti as Record<string, unknown>)
        : {}
    for (const group of PERSONA_APPEARANCE_GROUPS) {
        const validIds = new Set(group.options.map((o) => o.id))
        if (group.mode === 'single') {
            const key = group.id as AppearanceSingleGroupId
            const v = rawSingle[key]
            if (typeof v === 'string' && validIds.has(v)) appearanceSingle[key] = v
        } else {
            const key = group.id as AppearanceMultiGroupId
            const list = rawMulti[key]
            if (Array.isArray(list)) {
                appearanceMulti[key] = list.filter((id): id is string => typeof id === 'string' && validIds.has(id))
            }
        }
    }
    const validArchetypes = new Set(PERSONA_KEYWORD_ARCHETYPES.map((a) => a.id))
    const activeArchetypeId = typeof obj.activeArchetypeId === 'string' && validArchetypes.has(obj.activeArchetypeId)
        ? obj.activeArchetypeId
        : ''

    return {
        outputLang,
        activeArchetypeId,
        spectrum,
        drives,
        nuances,
        speechRegister,
        speechStyles,
        appearanceSingle,
        appearanceMulti,
        customAppearance: typeof obj.customAppearance === 'string' ? obj.customAppearance : '',
        customTrait: typeof obj.customTrait === 'string' ? obj.customTrait : '',
    }
}

export function hasPersonaKeywordSelections(state: PersonaKeywordState): boolean {
    return getPersonaKeywordCounts(state).total > 0
}

export function sanitizePersonaBuilderMetadata(
    raw: unknown,
    fallbackLang: PersonaKeywordOutputLang = 'ko',
): PersonaBuilderMetadata | undefined {
    if (!raw || typeof raw !== 'object') return undefined
    const obj = raw as Record<string, unknown>
    if (!obj.keywordState || typeof obj.keywordState !== 'object') return undefined
    const keywordState = sanitizePersonaKeywordState(obj.keywordState, fallbackLang)
    const coreConcept = typeof obj.coreConcept === 'string' ? obj.coreConcept.trim() : ''
    if (!hasPersonaKeywordSelections(keywordState) && !coreConcept) return undefined
    const updatedAt = typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
        ? obj.updatedAt
        : Date.now()
    return {
        version: 1,
        keywordState,
        ...(coreConcept ? { coreConcept } : {}),
        updatedAt,
    }
}

export function createPersonaBuilderMetadata(input: {
    keywordState: PersonaKeywordState
    coreConcept?: string
    updatedAt?: number
}): PersonaBuilderMetadata | undefined {
    return sanitizePersonaBuilderMetadata({
        version: 1,
        keywordState: input.keywordState,
        coreConcept: input.coreConcept,
        updatedAt: input.updatedAt ?? Date.now(),
    }, input.keywordState.outputLang)
}

export function resolveNextPersonaBuilderMetadata(
    existing: PersonaBuilderMetadata | undefined,
    current: {
        keywordState?: PersonaKeywordState
        coreConcept?: string
        updatedAt?: number
    },
): PersonaBuilderMetadata | undefined {
    const next = current.keywordState
        ? createPersonaBuilderMetadata({
            keywordState: current.keywordState,
            coreConcept: current.coreConcept,
            updatedAt: current.updatedAt,
        })
        : undefined
    if (next) return next
    return sanitizePersonaBuilderMetadata(existing)
}

const PERSONA_KEYWORD_CLIPBOARD_FORMAT = 'risubard-persona-keywords'

function compactPersonaKeywordState(state: PersonaKeywordState): Record<string, unknown> {
    const compact: Record<string, unknown> = { outputLang: state.outputLang }
    if (state.activeArchetypeId) compact.activeArchetypeId = state.activeArchetypeId

    const spectrum: Record<string, SpectrumLevel> = {}
    for (const axis of PERSONA_SPECTRUM_AXES) {
        if (state.spectrum[axis.id] !== 0) spectrum[axis.id] = state.spectrum[axis.id]
    }
    if (Object.keys(spectrum).length > 0) compact.spectrum = spectrum

    const drives: Record<string, string[]> = {}
    for (const group of PERSONA_DRIVE_GROUPS) {
        if (state.drives[group.id].length > 0) drives[group.id] = [...state.drives[group.id]]
    }
    if (Object.keys(drives).length > 0) compact.drives = drives

    if (state.nuances.length > 0) compact.nuances = [...state.nuances]
    if (state.speechRegister) compact.speechRegister = state.speechRegister
    if (state.speechStyles.length > 0) compact.speechStyles = [...state.speechStyles]

    const appearanceSingle: Record<string, string> = {}
    const appearanceMulti: Record<string, string[]> = {}
    for (const group of PERSONA_APPEARANCE_GROUPS) {
        if (group.mode === 'single') {
            const key = group.id as AppearanceSingleGroupId
            if (state.appearanceSingle[key]) appearanceSingle[key] = state.appearanceSingle[key]
        } else {
            const key = group.id as AppearanceMultiGroupId
            if (state.appearanceMulti[key].length > 0) appearanceMulti[key] = [...state.appearanceMulti[key]]
        }
    }
    if (Object.keys(appearanceSingle).length > 0) compact.appearanceSingle = appearanceSingle
    if (Object.keys(appearanceMulti).length > 0) compact.appearanceMulti = appearanceMulti
    if (state.customAppearance.trim()) compact.customAppearance = state.customAppearance.trim()
    if (state.customTrait.trim()) compact.customTrait = state.customTrait.trim()
    return compact
}

export function serializePersonaKeywordPayload(
    state: PersonaKeywordState,
    coreConcept?: string,
): string {
    const sanitized = sanitizePersonaKeywordState(state, state.outputLang)
    const trimmedConcept = coreConcept?.trim() ?? ''
    const payload: Record<string, unknown> = {
        format: PERSONA_KEYWORD_CLIPBOARD_FORMAT,
        version: 1,
        keywordState: compactPersonaKeywordState(sanitized),
    }
    if (trimmedConcept) payload.coreConcept = trimmedConcept
    return JSON.stringify(payload)
}

export function parsePersonaKeywordPayload(
    text: string,
    fallbackLang: PersonaKeywordOutputLang = 'ko',
): { keywordState: PersonaKeywordState; coreConcept?: string } | null {
    const trimmed = text.trim()
    if (!trimmed) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed)
    } catch {
        return null
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const obj = parsed as Record<string, unknown>
    const isRecognizedEnvelope =
        obj.format === PERSONA_KEYWORD_CLIPBOARD_FORMAT
        || (obj.version === 1 && obj.keywordState && typeof obj.keywordState === 'object')
    if (!isRecognizedEnvelope || !obj.keywordState || typeof obj.keywordState !== 'object') return null

    const keywordState = sanitizePersonaKeywordState(obj.keywordState, fallbackLang)
    const coreConcept = typeof obj.coreConcept === 'string' ? obj.coreConcept.trim() : ''
    if (!hasPersonaKeywordSelections(keywordState) && !coreConcept) return null

    return {
        keywordState,
        ...(coreConcept ? { coreConcept } : {}),
    }
}

export function collectPersonaKeywordImportCandidates(input: {
    globalPersonas?: readonly PersonaKeywordImportSource[]
    characterPersonas?: readonly PersonaKeywordImportSource[]
    characterName?: string
    excludePersonaId?: string
    uiLang: PersonaKeywordOutputLang
}): PersonaKeywordImportCandidate[] {
    const results: PersonaKeywordImportCandidate[] = []
    const seen = new Set<string>()
    const excludeId = input.excludePersonaId?.trim() || ''

    const pushFromScope = (
        personas: readonly PersonaKeywordImportSource[] | undefined,
        scope: 'global' | 'character',
        scopeLabel?: string,
    ) => {
        if (!Array.isArray(personas)) return
        personas.forEach((persona, index) => {
            if (!persona || typeof persona !== 'object') return
            const personaId = typeof persona.id === 'string' ? persona.id.trim() : ''
            if (excludeId && personaId && personaId === excludeId) return
            const metadata = sanitizePersonaBuilderMetadata(persona.builderMetadata, input.uiLang)
            if (!metadata) return
            const key = `${scope}:${personaId || index}`
            if (seen.has(key)) return
            seen.add(key)

            const chipLabels = getSelectedKeywordChips(metadata.keywordState, input.uiLang).map((chip) => chip.label)
            const customLabels = [
                ...splitCustomTokens(metadata.keywordState.customTrait),
                ...splitCustomTokens(metadata.keywordState.customAppearance),
            ]
            const previewLabels = uniqueStrings([...chipLabels, ...customLabels]).slice(0, 4)
            const totalCount = getPersonaKeywordCounts(metadata.keywordState).total

            results.push({
                key,
                personaId,
                name: (persona.name ?? '').trim() || 'User',
                icon: typeof persona.icon === 'string' ? persona.icon : '',
                scope,
                ...(scopeLabel ? { scopeLabel } : {}),
                metadata,
                previewLabels,
                totalCount,
            })
        })
    }

    pushFromScope(input.characterPersonas, 'character', input.characterName?.trim() || undefined)
    pushFromScope(input.globalPersonas, 'global')

    results.sort((a, b) => b.metadata.updatedAt - a.metadata.updatedAt)
    return results
}
