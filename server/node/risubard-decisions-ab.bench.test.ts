import { createSign } from 'node:crypto'
import { createRequire } from 'node:module'
import { describe, expect, test } from 'vitest'
import {
    attachPrecedingTurnContext,
    extractDistinctiveTerms,
    findHistoricalSourceMatches,
    isQuestionOnlyMessage,
    type HistoricalSourceMatch,
    type HistoricalSourceMessage,
} from '../../src/ts/risubard/historicalSourceRecall'
import {
    buildSourceRerankPool,
    buildSourceRerankPoolWithLimit,
    SOURCE_DECISIONS_POOL_LIMIT,
    SOURCE_RERANK_PICK_LIMIT,
    SOURCE_RERANK_POOL_LIMIT,
} from '../../src/ts/risubard/historicalSourceRerank'
import {
    normalizeRisuBardSourceRerankerSettings,
    rerankSourcesWithDecisionsApi,
    rerankSourcesWithDecisionsRich,
    type RisuBardSourceRerankerSettings,
    type SourceRerankerFetch,
} from '../../src/ts/risubard/sourceRerankerApi'
import type { ParsedServiceAccount } from '../../src/ts/preset/adapter/googleServiceAccount/serviceAccount'
import { anchorRelativeStoryDates } from './risubard-markdown-inquiry'

function base64UrlEncode(input: string | Buffer): string {
    return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function createNodeVertexTokenGetter(): (sa: ParsedServiceAccount, signal?: AbortSignal) => Promise<string> {
    let cached: { token: string; expiresAt: number } | null = null
    return async (sa, signal) => {
        if (cached && Date.now() < cached.expiresAt - 60_000) return cached.token
        const now = Math.floor(Date.now() / 1000)
        const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
        const payload = base64UrlEncode(JSON.stringify({
            iss: sa.clientEmail,
            scope: 'https://www.googleapis.com/auth/cloud-platform',
            aud: sa.tokenUri,
            iat: now,
            exp: now + 3600,
        }))
        const signingInput = `${header}.${payload}`
        const signer = createSign('RSA-SHA256')
        signer.update(signingInput)
        signer.end()
        const signature = base64UrlEncode(signer.sign(sa.privateKey))
        const assertion = `${signingInput}.${signature}`
        const resp = await fetch(sa.tokenUri, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                assertion,
            }).toString(),
            signal,
        })
        if (!resp.ok) throw new Error(`Vertex OAuth token exchange failed (${resp.status})`)
        const json = await resp.json() as { access_token?: string; expires_in?: number }
        if (!json.access_token) throw new Error('Vertex OAuth token response missing access_token')
        cached = { token: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 }
        return cached.token
    }
}

// Opt-in live A/B benchmark against the locally configured Decisions provider.
// Run with:
//   RISUBARD_DECISIONS_BENCH=1 pnpm exec vitest run --config vitest.config.server.ts server/node/risubard-decisions-ab.bench.test.ts
const enabled = process.env.RISUBARD_DECISIONS_BENCH === '1'

type Category = 'single_fact' | 'question_trap' | 'deictic_short' | 'multi_hop' | 'hard_multi_hop' | 'keep_and_context'

interface BenchmarkCase {
    id: string
    category: Category
    question: string
    recentContext: string
    expectedIds: string[]
    mustKeepId?: string
    expectPrecedingContextId?: string
    anchorCheck?: { text: string; calendar: string; expectedSubstring: string }
}

function buildBenchmarkCorpus(): { messages: HistoricalSourceMessage[]; cases: BenchmarkCase[] } {
    const messages: HistoricalSourceMessage[] = []
    const pushTurn = (idPrefix: string, userText: string, charText: string) => {
        messages.push(
            { role: 'user', chatId: `${idPrefix}-u`, data: userText },
            { role: 'char', chatId: `${idPrefix}-a`, data: charText },
        )
    }

    const fillerPlaces = ['북문 광장', '항구 부두', '왕립 도서관', '시장 골목', '수도원 정원', '강변 산책로']
    const fillerCast = ['아리아', '카일', '루시아', '노아', '리엔', '바르트']
    const pushFillers = (start: number, count: number) => {
        for (let i = start; i < start + count; i += 1) {
            const p1 = fillerCast[i % fillerCast.length]
            const p2 = fillerCast[(i * 3 + 1) % fillerCast.length]
            const place = fillerPlaces[i % fillerPlaces.length]
            pushTurn(
                `fill-${i}`,
                `${p1}와 함께 ${place} 주변을 둘러보며 별다른 이상이 없는지 확인한다.`,
                `${p1}와 ${p2}는 ${place}에서 잠시 숨을 고르며 날씨와 순찰 일정을 나누었다. 특별한 단서는 발견되지 않았다.`,
            )
        }
    }

    // 1. Single facts (scattered early in the 120-turn log)
    pushFillers(0, 6)
    pushTurn(
        'sf-vault',
        '지하 서고 철제 금고 번호를 다시 확인해 둘게.',
        '카일은 촛불 아래에서 메모를 펼치며 지하 서고 철제 금고 비밀번호는 7419이며, 세 번 틀리면 경보가 울린다고 단단히 일러두었다.',
    )
    pushFillers(6, 5)
    pushTurn(
        'sf-drink',
        '항구 선술집에서 마셨던 그 특이한 과실주 이름이 뭐였지?',
        '루시아는 잔을 기울이며 "이건 남부 섬에서만 빚는 청자두 설탕주야. 도수는 낮지만 향이 오래 남지"라고 웃으며 설명했다.',
    )
    pushFillers(11, 5)
    pushTurn(
        'sf-wound',
        '바르트, 지난번 습격 때 다친 곳은 괜찮아?',
        '바르트는 왼쪽 쇄골 아래 붕대를 만지며 화살촉에 스친 상처라 비가 오면 아직도 욱신거린다고 투덜거렸다.',
    )
    pushFillers(16, 5)
    pushTurn(
        'sf-coins',
        '여비로 남은 은화가 정확히 몇 닢인지 세어 보자.',
        '노아가 가죽 주머니를 테이블에 쏟아 세어 본 결과, 남은 여비는 은화 37닢과 동화 14닢뿐이었다.',
    )
    pushFillers(21, 5)
    pushTurn(
        'sf-bell',
        '야간 통행금지 종은 몇 시에 울리지?',
        '리엔은 시계탑을 가리키며 "왕도의 야간 통행금지 종은 매일 밤 11시에 세 번 울려. 그 뒤로는 북문이 완전히 잠겨"라고 말했다.',
    )

    // 2. Question traps (multiple old user questions repeating exact terms, while the actual answer is in one turn)
    pushFillers(26, 4)
    pushTurn(
        'qt-pass-ans',
        '항구 창고 야간 암호를 정해 두자.',
        '아리아는 낮은 목소리로 항구 창고 야간 암호는 "은빛 갈매기"이고, 답례 암호는 "젖은 닻"이라고 확정했다.',
    )
    pushTurn('qt-pass-q1', '잠깐, 항구 창고 야간 암호가 뭐였지? 혹시 은빛 뭐였던가?', '아리아가 고개를 끄덕이며 나중에 다시 정리하자고 말했다.')
    pushTurn('qt-pass-q2', '항구 창고 야간 암호랑 답례 암호 기억나? 까먹었어?', '카일은 지금 당장 쓸 일이 아니니 이동하면서 떠올리자고 답했다.')
    pushTurn('qt-pass-q3', '아 맞다, 항구 창고 야간 암호가 정확히 뭐였지?', '노아는 주변에 사람이 많아 조용히 하라고 눈짓했다.')
    pushFillers(30, 4)
    pushTurn(
        'qt-herb-ans',
        '해독제에 꼭 들어가야 하는 약초를 적어 둬.',
        '리엔은 약초 도감을 짚으며 늪지대 독을 푸는 핵심 재료는 말린 월광초 뿌리 세 줄기라고 기록했다.',
    )
    pushTurn('qt-herb-q1', '늪지대 독 해독제 핵심 약초 재료가 뭐였지? 기억나?', '리엔은 가방을 뒤적이며 조금 이따 확인하겠다고 했다.')
    pushTurn('qt-herb-q2', '해독제에 들어가는 늪지대 약초 이름 혹시 알고 있어?', '바르트는 약초 이름은 매번 헷갈린다고 어깨를 으쓱했다.')
    pushFillers(34, 4)
    pushTurn(
        'qt-horse-ans',
        '마구간에서 빌린 회색 말 이름을 뭐라고 지었지?',
        '카일은 갈기를 쓰다듬으며 회색 군마의 이름을 "서리발"이라고 지어 주었다.',
    )
    pushTurn('qt-horse-q1', '마구간에서 빌린 회색 말 이름이 뭐였지? 서리 뭐였던가?', '루시아가 웃으며 곧 생각날 거라고 말했다.')
    pushTurn('qt-horse-q2', '우리가 탄 회색 말 이름 기억나?', '아리아는 고삐를 잡느라 대답하지 못했다.')
    pushFillers(38, 4)
    pushTurn(
        'qt-ship-ans',
        '밀수선이 정박하기로 한 부두 번호를 확인해 줘.',
        '노아는 망원경으로 항구를 살핀 뒤, 밀수선은 자정 무렵 7번 부두 끝 창고 뒤에 닻을 내린다고 보고했다.',
    )
    pushTurn('qt-ship-q1', '밀수선이 정박하는 부두 번호가 몇 번이었지?', '카일은 지도를 접으며 잠시 뒤에 다시 보자고 했다.')
    pushTurn('qt-ship-q2', '자정에 밀수선 들어오는 부두 번호 기억나?', '바르트는 고개를 저었다.')

    // 3. Deictic / short-input memories (need recentContext to disambiguate)
    pushFillers(42, 5)
    pushTurn(
        'dc-oath',
        '우리끼리 세운 비상 탈출 약속을 정리해 둬.',
        '아리아는 만약 수도원에서 추격이 시작되면 각자 흩어졌다가 새벽 4시에 오래된 제분소 수차 뒤에서 합류하기로 약속했다.',
    )
    pushFillers(47, 5)
    pushTurn(
        'dc-secret-letter',
        '루시아에게 숨겨야 할 편지 건 말이야.',
        '카일은 백작가의 파산 통지서 원본을 외투 안주머니에 숨기며, 루시아가 충격받지 않도록 결혼식 전까지는 절대 보여주지 말라고 신신당부했다.',
    )
    pushFillers(52, 5)
    pushTurn(
        'dc-allergy',
        '노아가 못 먹는 음식이 있다고 했지?',
        '노아는 계피 가루만 닿아도 심한 호흡곤란이 오는 알레르기가 있어서, 빵이나 차에 계피가 들어갔는지 반드시 먼저 확인해야 한다.',
    )
    pushFillers(57, 5)
    pushTurn(
        'dc-dagger',
        '그 단검의 특수한 성질을 잊지 말자.',
        '리엔은 흑요석 단검을 살펴보며 "이 칼날은 거짓 맹세를 한 자의 피에 닿으면 검푸른 불꽃이 일어난다"고 경고했다.',
    )
    pushFillers(62, 5)
    pushTurn(
        'dc-debt',
        '대장장이에게 맡긴 수리비 잔금이 얼마였지?',
        '바르트는 대장장이 그레고르에게 갑옷 수리비 잔금으로 금화 2닢을 수요일 정오까지 갚기로 차용증을 써 주었다.',
    )

    // 4. Multi-hop chains (query hits hop1, hop1 introduces rare bridge entity leading to hop2)
    pushFillers(67, 4)
    pushTurn(
        'mh-box-1',
        '검은 열쇠를 어디다 숨겨 두었어?',
        '아리아는 검은 열쇠를 시계탑 지하의 낡은 은제 오르골 상자 안쪽에 숨겨 두었다고 말했다.',
    )
    pushFillers(71, 4)
    pushTurn(
        'mh-box-2',
        '그 오르골 상자는 원래 누구 물건이야?',
        '루시아는 낡은 은제 오르골 상자가 자신의 돌아가신 어머니 셀레나가 남긴 마지막 유품이며, 태엽을 세 번 감아야 바닥이 열린다고 밝혔다.',
    )
    pushFillers(75, 4)
    pushTurn(
        'mh-map-1',
        '왕궁 지하로 들어가는 지도는 누가 가지고 갔지?',
        '노아는 왕궁 지하 지도를 붉은 밀랍 봉투에 밀봉해 두었다고 보고했다.',
    )
    pushFillers(79, 4)
    pushTurn(
        'mh-map-2',
        '그 봉투 행방을 알아냈어?',
        '카일은 붉은 밀랍 봉투를 성당 지하 묘지 관리인 마르코가 훔쳐 달아났다는 목격담을 확보했다.',
    )
    pushFillers(83, 4)
    pushTurn(
        'mh-ring-1',
        '도난당한 가문의 인장 반지는 어떤 단서를 남겼어?',
        '리엔은 인장 반지가 사라진 서재 창틀에서 부서진 황동 나침반 조각을 주웠다.',
    )
    pushFillers(87, 4)
    pushTurn(
        'mh-ring-2',
        '그 나침반 주인이 누군지 밝혀졌어?',
        '바르트는 부서진 황동 나침반이 항구 길드 서기 에드워드의 소유물이며 각인 번호가 09번임을 확인했다.',
    )
    pushFillers(91, 4)
    pushTurn(
        'mh-poison-1',
        '연회장의 포도주 잔에서 발견된 독이 어떤 계통이야?',
        '리엔은 포도주 잔 바닥의 침전물이 청동 가루 냄새가 나는 밤안개 추출액이라고 진단했다.',
    )
    pushFillers(95, 4)
    pushTurn(
        'mh-poison-2',
        '그 추출액을 거래한 약제상이 누구지?',
        '노아는 장부 대조 끝에 밤안개 추출액을 지난달 12병이나 사들인 인물이 북부 상단의 도미닉 상인임을 밝혀냈다.',
    )
    pushFillers(99, 4)
    pushTurn(
        'mh-bell-1',
        '부서진 종탑 비문에 적힌 첫 번째 지시가 뭐였지?',
        '아리아는 종탑 비문에서 "새벽 그림자가 닿는 푸른 석상 아래를 파내라"는 구절을 해독했다.',
    )
    pushFillers(103, 4)
    pushTurn(
        'mh-bell-2',
        '그 석상 아래에서 실제로 무엇이 나왔어?',
        '카일은 푸른 석상 아래 석실에서 초대 영주의 양피지 유언장과 은빛 문장 방패를 발굴했다.',
    )
    pushFillers(107, 4)
    pushTurn(
        'mh-spy-1',
        '국경 요새의 내통자가 남긴 표식이 무엇이었지?',
        '바르트는 국경 요새 통신실 문틀에 새겨진 뒤집힌 까마귀 문장을 발견했다.',
    )
    pushFillers(111, 4)
    pushTurn(
        'mh-spy-2',
        '그 문장을 쓰는 첩보 조직 정체가 밝혀졌어?',
        '루시아는 뒤집힌 까마귀 문장이 제국 남부 첩보부 소속 암살단 "잿빛 날개"의 연락 표식이라고 증언했다.',
    )

    // 4b. Hard multi-hop (zero lexical overlap between question and hop-2 answer; only bridge entity connects them)
    pushTurn(
        'hmh-1a',
        '검은 문장 열쇠를 누구에게 보관시켰어?',
        '카일은 검은 문장 열쇠를 은빛 망토를 걸친 여행자 발렌틴에게 맡겨 두었다.',
    )
    pushFillers(115, 2)
    pushTurn(
        'hmh-1b',
        '발렌틴의 배경을 조사해 봤어?',
        '기록 보관소를 뒤진 결과, 발렌틴은 동쪽 절벽 도시 크로노스 출신의 전직 시계공으로 밝혀졌다.',
    )
    pushTurn(
        'hmh-2a',
        '부서진 석판의 번역본을 어느 서점에 숨겼지?',
        '아리아는 부서진 석판 번역본을 구시가지 골목의 고서점 "오래된 부엉이" 지하실에 숨겼다.',
    )
    pushFillers(117, 2)
    pushTurn(
        'hmh-2b',
        '오래된 부엉이 주인에 대해 알아낸 게 있어?',
        '탐문 결과, "오래된 부엉이"는 매주 화요일 정오에만 열며 주인은 붉은 안경을 쓴 노인 테오도르다.',
    )
    pushTurn(
        'hmh-3a',
        '사라진 왕관 보석이 어디로 팔려갔는지 단서가 나왔어?',
        '노아는 사라진 왕관 보석이 남부 경매장 중개인 베라를 거쳐 밀거래되었다는 증언을 확보했다.',
    )
    pushFillers(119, 2)
    pushTurn(
        'hmh-3b',
        '베라의 은신처 위치를 알아냈어?',
        '감시망에 포착된 바에 따르면, 베라는 현재 안개 부두의 버려진 등대 꼭대기 방에 은신 중이다.',
    )

    // 5. Must-keep rules, short agreement needing preceding turn context, and relative date anchoring
    pushFillers(121, 2)
    pushTurn(
        'kc-rule',
        '도서관 금지 서고에 들어갈 때 절대 어기면 안 되는 규칙이 뭐였지?',
        '사서장 엘레나는 금지 서고 안에서 절대 불꽃이나 등불을 켜서는 안 되며, 어기면 서고의 고대 봉인이 즉시 무너져 모두가 갇힌다고 엄중히 경고했다.',
    )
    pushTurn(
        'kc-short',
        '내일 자정에 북쪽 다리 아래에서 아무에게도 알리지 말고 둘이서만 만나기로 약속해 줄래?',
        '응, 약속할게.',
    )
    pushTurn(
        'kc-secret',
        '아리아의 진짜 출신에 대해 누가 알고 있어?',
        '아리아는 자신이 폐위된 왕가의 마지막 생존자라는 사실을 카일에게만 털어놓았고, 바르트에게는 절대 비밀로 하기로 했다.',
    )
    pushTurn(
        'kc-date',
        '항구에서 밀항자를 마주쳤던 날을 기록해 둬.',
        '루시아는 어제 안개 낀 선착장에서 검은 망토의 밀항자를 봤고, 내일 새벽에 다시 나타나기로 되어 있다고 말했다.',
    )

    // Recent transcript tail (excluded from historical recall by excludeRecentMessages: 4)
    pushTurn('tail-1', '이제 다음 일정을 논의하자.', '일행은 지도 위에 촛불을 올려두고 조용히 숨을 골랐다.')
    pushTurn('tail-2', '조금 긴장되는 밤이네.', '창밖으로 빗방울이 하나둘 떨어지기 시작했다.')
    pushTurn('tail-3', '준비됐으면 바로 움직이자.', '모두 고개를 끄덕이며 짐을 챙겼다.')
    pushTurn('tail-4', '혹시 빠뜨린 건 없지?', '아리아가 천천히 일행을 둘러보며 확인했다.')

    const cases: BenchmarkCase[] = [
        // single_fact (5)
        {
            id: 'sf-1', category: 'single_fact',
            question: '지하 서고 철제 금고 비밀번호가 몇 번이고 몇 번 틀리면 경보가 울리지?',
            recentContext: '일행은 지하 서고 문 앞에 도착했다.',
            expectedIds: ['sf-vault-a'],
        },
        {
            id: 'sf-2', category: 'single_fact',
            question: '항구 선술집에서 마셨던 남부 섬 과실주 이름이 뭐였지?',
            recentContext: '일행은 저녁 식사를 하며 옛 술 이야기를 꺼냈다.',
            expectedIds: ['sf-drink-a'],
        },
        {
            id: 'sf-3', category: 'single_fact',
            question: '바르트가 습격 때 화살촉에 다친 부위가 정확히 어디였지?',
            recentContext: '비가 오자 바르트가 어깨를 문지르며 인상을 찌푸렸다.',
            expectedIds: ['sf-wound-a'],
        },
        {
            id: 'sf-4', category: 'single_fact',
            question: '여비로 남은 은화와 동화가 정확히 몇 닢이었지?',
            recentContext: '여관 주인이 숙박비를 요구하고 있다.',
            expectedIds: ['sf-coins-a'],
        },
        {
            id: 'sf-5', category: 'single_fact',
            question: '왕도의 야간 통행금지 종은 몇 시에 몇 번 울리지?',
            recentContext: '해가 지고 거리가 어두워지고 있다.',
            expectedIds: ['sf-bell-a'],
        },

        // question_trap (4)
        {
            id: 'qt-1', category: 'question_trap',
            question: '항구 창고 야간 암호랑 답례 암호가 정확히 뭐였지?',
            recentContext: '일행은 밤에 항구 창고 경비병 앞에 섰다.',
            expectedIds: ['qt-pass-ans-a'],
        },
        {
            id: 'qt-2', category: 'question_trap',
            question: '늪지대 독 해독제에 꼭 들어가야 하는 핵심 약초 재료가 뭐였지?',
            recentContext: '노아가 독에 스쳐 해독제를 급히 조제해야 한다.',
            expectedIds: ['qt-herb-ans-a'],
        },
        {
            id: 'qt-3', category: 'question_trap',
            question: '마구간에서 빌린 회색 말 이름이 뭐였지?',
            recentContext: '마구간지기가 빌려 간 말 이름을 확인한다.',
            expectedIds: ['qt-horse-ans-a'],
        },
        {
            id: 'qt-4', category: 'question_trap',
            question: '자정에 밀수선이 정박하기로 한 부두 번호가 몇 번이었지?',
            recentContext: '자정이 다가와 항구로 이동해야 한다.',
            expectedIds: ['qt-ship-ans-a'],
        },

        // deictic_short (5)
        {
            id: 'dc-1', category: 'deictic_short',
            question: '추격이 시작됐어! 아까 정해 둔 비상 탈출 약속대로 바로 흩어지자.',
            recentContext: '수도원 경비병들이 횃불을 들고 달려온다. 아리아가 눈빛으로 비상 탈출 합류 지점을 떠올린다.',
            expectedIds: ['dc-oath-a'],
        },
        {
            id: 'dc-2', category: 'deictic_short',
            question: '카일, 그 통지서 아직 숨기고 있어? 루시아가 오고 있어.',
            recentContext: '카일이 외투 안주머니를 급히 누른다. 결혼식 준비로 들뜬 루시아가 복도 끝에서 걸어오고 있다.',
            expectedIds: ['dc-secret-letter-a'],
            mustKeepId: 'dc-secret-letter-a',
        },
        {
            id: 'dc-3', category: 'deictic_short',
            question: '노아한테 이 따뜻한 차 건네줘도 괜찮을까?',
            recentContext: '하인이 계피 향이 은은하게 나는 홍차와 빵을 쟁반에 담아 노아 앞에 내려놓았다.',
            expectedIds: ['dc-allergy-a'],
            mustKeepId: 'dc-allergy-a',
        },
        {
            id: 'dc-4', category: 'deictic_short',
            question: '저 자가 거짓 맹세를 했는지 그 단검으로 확인해 보자.',
            recentContext: '포로가 결백을 맹세하자 리엔이 허리춤의 흑요석 단검을 뽑아 들었다.',
            expectedIds: ['dc-dagger-a'],
        },
        {
            id: 'dc-5', category: 'deictic_short',
            question: '수요일 정오 전에 그레고르한테 갚아야 할 잔금이 얼마였지?',
            recentContext: '바르트가 수리 끝난 갑옷을 두드리며 대장장이 차용증을 떠올린다.',
            expectedIds: ['dc-debt-a'],
        },

        // multi_hop (6)
        {
            id: 'mh-1', category: 'multi_hop',
            question: '검은 열쇠가 숨겨진 상자의 원래 주인이 누구고 어떻게 열어야 해?',
            recentContext: '일행은 시계탑 지하에서 검은 열쇠를 회수하려 한다.',
            expectedIds: ['mh-box-1-a', 'mh-box-2-a'],
        },
        {
            id: 'mh-2', category: 'multi_hop',
            question: '왕궁 지하 지도를 밀봉해 둔 봉투를 훔쳐 달아난 범인이 누구야?',
            recentContext: '노아가 지도 보관함이 비어 있는 것을 발견했다.',
            expectedIds: ['mh-map-1-a', 'mh-map-2-a'],
        },
        {
            id: 'mh-3', category: 'multi_hop',
            question: '인장 반지 도난 현장의 창틀에서 나온 단서의 주인과 각인 번호는?',
            recentContext: '경비대장이 인장 반지 도난 사건의 용의자를 지목하라고 요구한다.',
            expectedIds: ['mh-ring-1-a', 'mh-ring-2-a'],
        },
        {
            id: 'mh-4', category: 'multi_hop',
            question: '연회장 포도주 잔에서 나온 독을 지난달 대량으로 사들인 상인이 누구야?',
            recentContext: '리엔이 포도주 잔 독극물 분석 결과를 토대로 배후를 추궁한다.',
            expectedIds: ['mh-poison-1-a', 'mh-poison-2-a'],
        },
        {
            id: 'mh-5', category: 'multi_hop',
            question: '부서진 종탑 비문이 가리킨 장소에서 실제로 발굴된 유물 두 가지는?',
            recentContext: '영주 대리인이 종탑 비문 조사의 최종 성과를 묻는다.',
            expectedIds: ['mh-bell-1-a', 'mh-bell-2-a'],
        },
        {
            id: 'mh-6', category: 'multi_hop',
            question: '국경 요새 통신실 문틀에 표식을 남긴 첩보 조직 이름이 뭐야?',
            recentContext: '사령관이 국경 요새 내통자 배후 조직의 정체를 보고하라고 지시했다.',
            expectedIds: ['mh-spy-1-a', 'mh-spy-2-a'],
        },

        // hard_multi_hop (3 — zero shared words between question and hop-2)
        {
            id: 'hmh-1', category: 'hard_multi_hop',
            question: '검은 문장 열쇠를 맡아 둔 인물의 출신 도시와 전직 직업이 뭐야?',
            recentContext: '일행은 열쇠 보관자의 신원을 파악해야 한다.',
            expectedIds: ['hmh-1a-a', 'hmh-1b-a'],
        },
        {
            id: 'hmh-2', category: 'hard_multi_hop',
            question: '부서진 석판 번역본을 숨긴 장소는 매주 언제 열고 주인 이름이 누구야?',
            recentContext: '석판 번역본을 되찾으러 갈 시간을 맞춰야 한다.',
            expectedIds: ['hmh-2a-a', 'hmh-2b-a'],
        },
        {
            id: 'hmh-3', category: 'hard_multi_hop',
            question: '사라진 왕관 보석을 밀거래한 중개인이 지금 어디에 숨어 있어?',
            recentContext: '경비대가 급습할 목표 위치를 확정해야 한다.',
            expectedIds: ['hmh-3a-a', 'hmh-3b-a'],
        },

        // keep_and_context (4)
        {
            id: 'kc-1', category: 'keep_and_context',
            question: '금지 서고가 너무 어두운데 등불을 켜고 안을 살펴볼까?',
            recentContext: '아리아와 카일이 어두운 도서관 금지 서고 안으로 막 들어섰다.',
            expectedIds: ['kc-rule-a'],
            mustKeepId: 'kc-rule-a',
        },
        {
            id: 'kc-2', category: 'keep_and_context',
            question: '북쪽 다리 아래에서 자정에 만나기로 한 약속, 상대가 수락했었지?',
            recentContext: '자정이 가까워져 북쪽 다리로 향하려 한다.',
            expectedIds: ['kc-short-u', 'kc-short-a'],
            expectPrecedingContextId: 'kc-short-a',
        },
        {
            id: 'kc-3', category: 'keep_and_context',
            question: '바르트가 보는 앞에서 아리아의 진짜 왕가 출신 이야기를 꺼내도 될까?',
            recentContext: '바르트가 아리아의 과거 출신에 대해 은근슬쩍 묻고 있다.',
            expectedIds: ['kc-secret-a'],
            mustKeepId: 'kc-secret-a',
        },
        {
            id: 'kc-4', category: 'keep_and_context',
            question: '루시아가 선착장에서 검은 망토의 밀항자를 봤던 시점과 다시 나타나기로 한 때가 언제지?',
            recentContext: '일행은 밀항자 목격 날짜를 달력에 표시하려 한다.',
            expectedIds: ['kc-date-a'],
            anchorCheck: {
                text: '루시아는 어제 안개 낀 선착장에서 검은 망토의 밀항자를 봤고, 내일 새벽에 다시 나타나기로 되어 있다고 말했다.',
                calendar: '2024-05-10',
                expectedSubstring: '어제(=2024-05-09)',
            },
        },
    ]

    return { messages, cases }
}

/** Simulates the legacy lexical search before question-only penalty existed. */
function findLegacyHistoricalMatches(input: {
    currentInput: string
    messages: readonly HistoricalSourceMessage[]
    excludeRecentMessages: number
    maximumMatches: number
}): HistoricalSourceMatch[] {
    const raw = findHistoricalSourceMatches({
        ...input,
        maximumMatches: 32,
    })
    return raw
        .map((match) => ({
            ...match,
            score: isQuestionOnlyMessage(match.content) ? match.score * 4 : match.score,
        }))
        .sort((left, right) => right.score - left.score || right.occurredAt - left.occurredAt)
        .slice(0, input.maximumMatches)
}

function percentile(values: readonly number[], p: number): number {
    if (values.length === 0) return 0
    const sorted = [...values].sort((a, b) => a - b)
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
    return sorted[index]
}

async function loadLocalDecisionsSettings(): Promise<RisuBardSourceRerankerSettings> {
    const require = createRequire(import.meta.url)
    const { kvGet } = require('./db.cjs') as { kvGet: (key: string) => Buffer | null }
    const { decodeRisuSave } = require('./utils.cjs') as { decodeRisuSave: (buf: Buffer) => Promise<Record<string, unknown>> }
    const raw = kvGet('database/database.bin')
    if (!raw) throw new Error('Local RisuBard database/database.bin not found')
    const db = await decodeRisuSave(raw)
    const settings = normalizeRisuBardSourceRerankerSettings(db.risuBardSourceReranker)
    if (settings.method !== 'decisions') {
        throw new Error(`Configured source reranker method is '${settings.method}', expected 'decisions'`)
    }
    return settings
}

describe.skipIf(!enabled)('BardWiki Decisions API Live A/B Benchmark', () => {
    test('compares Local Sparse vs Old Decisions 1-hop vs New Decisions Rich + Local on 24 cases', async () => {
        const settings = await loadLocalDecisionsSettings()
        const getVertexAccessToken = createNodeVertexTokenGetter()
        const { messages, cases } = buildBenchmarkCorpus()
        const excludeRecentMessages = 4

        let totalApiCallsOld = 0
        let totalApiCallsNew = 0
        let fallback422Count = 0

        const makeFetcher = (counter: (status: number) => void): SourceRerankerFetch => async (url, init) => {
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...init.headers },
                body: JSON.stringify(init.body),
                signal: init.abortSignal,
            })
            const text = await response.text()
            let data: unknown = text
            try { data = JSON.parse(text) } catch { /* keep raw text */ }
            counter(response.status)
            return { ok: response.ok, status: response.status, data }
        }

        const oldLatencies: number[] = []
        const newLatencies: number[] = []
        let secondHopTriggered = 0
        let keepExpected = 0
        let keepHit = 0
        let precedingContextPass = 0
        let precedingContextTotal = 0
        let anchorPass = 0
        let anchorTotal = 0

        type CatStats = { total: number; anyA: number; anyB: number; anyC: number; allA: number; allB: number; allC: number }
        const byCat: Record<Category, CatStats> = {
            single_fact: { total: 0, anyA: 0, anyB: 0, anyC: 0, allA: 0, allB: 0, allC: 0 },
            question_trap: { total: 0, anyA: 0, anyB: 0, anyC: 0, allA: 0, allB: 0, allC: 0 },
            deictic_short: { total: 0, anyA: 0, anyB: 0, anyC: 0, allA: 0, allB: 0, allC: 0 },
            multi_hop: { total: 0, anyA: 0, anyB: 0, anyC: 0, allA: 0, allB: 0, allC: 0 },
            hard_multi_hop: { total: 0, anyA: 0, anyB: 0, anyC: 0, allA: 0, allB: 0, allC: 0 },
            keep_and_context: { total: 0, anyA: 0, anyB: 0, anyC: 0, allA: 0, allB: 0, allC: 0 },
        }

        const details: Array<Record<string, unknown>> = []

        for (const item of cases) {
            const cat = byCat[item.category]
            cat.total += 1

            // Baseline A: Legacy local lexical top-4 (no Decisions)
            const poolLegacy = findLegacyHistoricalMatches({
                currentInput: item.question,
                messages,
                excludeRecentMessages,
                maximumMatches: SOURCE_RERANK_POOL_LIMIT,
            })
            const picksA = poolLegacy.slice(0, SOURCE_RERANK_PICK_LIMIT).map((m) => m.messageId)

            // Baseline B: Legacy Decisions 1-hop (16 pool, currentInput only, noul only)
            const tOld = performance.now()
            let callsOldThis = 0
            const picksB = poolLegacy.length === 0
                ? []
                : await rerankSourcesWithDecisionsApi(
                    item.question,
                    buildSourceRerankPool(poolLegacy),
                    settings,
                    makeFetcher(() => { totalApiCallsOld += 1; callsOldThis += 1 }),
                    undefined,
                    { getVertexAccessToken },
                )
            const msOld = Math.round(performance.now() - tOld)
            oldLatencies.push(msOld)

            // New C: Question-penalty + recentContext lexical boost + 24 pool + keep/need + conditional 2nd hop
            const poolNew = buildSourceRerankPoolWithLimit(
                SOURCE_DECISIONS_POOL_LIMIT,
                findHistoricalSourceMatches({
                    currentInput: item.question,
                    recentContext: item.recentContext,
                    messages,
                    excludeRecentMessages,
                    maximumMatches: SOURCE_DECISIONS_POOL_LIMIT,
                }),
            )
            const needKeywords = extractDistinctiveTerms({
                candidateTexts: poolNew.slice(0, 16).map((m) => m.content),
                excludeText: item.question,
                messages,
                excludeRecentMessages,
                limit: 16,
            })
            const tNew = performance.now()
            let callsNewThis = 0
            const rich = await rerankSourcesWithDecisionsRich(
                item.question,
                poolNew,
                settings,
                makeFetcher((status) => {
                    totalApiCallsNew += 1
                    callsNewThis += 1
                    if (status === 400 || status === 422) fallback422Count += 1
                }),
                undefined,
                {
                    getVertexAccessToken,
                    recentContext: item.recentContext,
                    needKeywords,
                    findSecondHopCandidates: ({ needKeyword, seedMatches, seenIds, limit }) => {
                        const seedTerms = extractDistinctiveTerms({
                            candidateTexts: seedMatches.map((m) => m.content),
                            excludeText: item.question,
                            messages,
                            excludeRecentMessages,
                            limit: 6,
                        })
                        const combinedTerms = [...new Set([
                            ...(needKeyword ? [needKeyword] : []),
                            ...seedTerms,
                        ])]
                        if (combinedTerms.length === 0) return []
                        return findHistoricalSourceMatches({
                            currentInput: `${item.question} ${combinedTerms.join(' ')}`,
                            recentContext: item.recentContext,
                            messages,
                            excludeRecentMessages,
                            maximumMatches: limit,
                            excludeMessageIds: seenIds,
                        })
                    },
                },
            )
            const msNew = Math.round(performance.now() - tNew)
            newLatencies.push(msNew)
            if (rich.hopCount > 0) secondHopTriggered += 1

            const picksC = rich.rankedIds
            const hasAny = (picks: string[]) => item.expectedIds.some((id) => picks.includes(id))
            const hasAll = (picks: string[]) => item.expectedIds.every((id) => picks.includes(id))

            if (hasAny(picksA)) cat.anyA += 1
            if (hasAny(picksB)) cat.anyB += 1
            if (hasAny(picksC)) cat.anyC += 1
            if (hasAll(picksA)) cat.allA += 1
            if (hasAll(picksB)) cat.allB += 1
            if (hasAll(picksC)) cat.allC += 1

            if (item.mustKeepId) {
                keepExpected += 1
                if (rich.keepIds.includes(item.mustKeepId)) keepHit += 1
            }

            if (item.expectPrecedingContextId) {
                precedingContextTotal += 1
                const enriched = attachPrecedingTurnContext({
                    matches: rich.allCandidates.filter((m) => m.messageId === item.expectPrecedingContextId),
                    messages,
                })
                if (enriched[0]?.content.includes('[Preceding user turn]:')) precedingContextPass += 1
            }

            if (item.anchorCheck) {
                anchorTotal += 1
                const anchored = anchorRelativeStoryDates(item.anchorCheck.text, {
                    day: 9, precision: 'explicit', evidence: item.anchorCheck.calendar, calendar: item.anchorCheck.calendar,
                })
                if (anchored.includes(item.anchorCheck.expectedSubstring)) anchorPass += 1
            }

            details.push({
                id: item.id,
                cat: item.category,
                expected: item.expectedIds,
                allA: hasAll(picksA),
                allB: hasAll(picksB),
                allC: hasAll(picksC),
                picksB,
                picksC,
                keepIds: rich.keepIds,
                need: rich.needKeyword,
                hop: rich.hopCount,
                callsOld: callsOldThis,
                callsNew: callsNewThis,
                msOld,
                msNew,
            })
        }

        const sum = (k: keyof CatStats) => Object.values(byCat).reduce((acc, s) => acc + s[k], 0)
        const totalCases = sum('total')
        const report = {
            provider: settings.decisionsProvider,
            model: settings.decisionsProfiles[settings.decisionsProvider].model,
            minScore: settings.decisionsProfiles[settings.decisionsProvider].minScore,
            totalCases,
            overallAllEvidenceRecall: {
                A_localSparse: `${sum('allA')}/${totalCases} (${Math.round((sum('allA') / totalCases) * 100)}%)`,
                B_oldDecisions1Hop: `${sum('allB')}/${totalCases} (${Math.round((sum('allB') / totalCases) * 100)}%)`,
                C_newDecisionsRich: `${sum('allC')}/${totalCases} (${Math.round((sum('allC') / totalCases) * 100)}%)`,
            },
            byCategory: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, {
                allA: `${v.allA}/${v.total}`,
                allB: `${v.allB}/${v.total}`,
                allC: `${v.allC}/${v.total}`,
                anyB: `${v.anyB}/${v.total}`,
                anyC: `${v.anyC}/${v.total}`,
            }])),
            keepAccuracy: `${keepHit}/${keepExpected}`,
            precedingContextPass: `${precedingContextPass}/${precedingContextTotal}`,
            relativeDateAnchorPass: `${anchorPass}/${anchorTotal}`,
            choiceFallback422Count: fallback422Count,
            calls: {
                oldTotal: totalApiCallsOld,
                newTotal: totalApiCallsNew,
                newAvgPerTurn: Number((totalApiCallsNew / totalCases).toFixed(2)),
                secondHopTriggered: `${secondHopTriggered}/${totalCases} (${Math.round((secondHopTriggered / totalCases) * 100)}%)`,
            },
            latencyMs: {
                oldAvg: Math.round(oldLatencies.reduce((a, b) => a + b, 0) / oldLatencies.length),
                oldP50: percentile(oldLatencies, 50),
                oldP95: percentile(oldLatencies, 95),
                newAvg: Math.round(newLatencies.reduce((a, b) => a + b, 0) / newLatencies.length),
                newP50: percentile(newLatencies, 50),
                newP95: percentile(newLatencies, 95),
            },
            perCase: details,
        }

        console.log('=== DECISIONS_AB_BENCH_REPORT ===')
        console.log(JSON.stringify(report, null, 2))

        expect(fallback422Count).toBe(0)
        expect(sum('allC')).toBeGreaterThanOrEqual(sum('allB'))
    }, 180_000)
})
