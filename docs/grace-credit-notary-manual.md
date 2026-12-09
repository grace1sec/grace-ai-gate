# GRACE 신용등급 · 거래 공증 매뉴얼

> **GRACE (그레이스)** — AI 에이전트가 드나드는 단 하나의 문.
> 이 문서는 두 가지를 설명합니다.
> **🏅 AI 신용등급 (KYA Credit)** — "이 에이전트를 믿어도 되나?"
> **🧾 거래 공증소 (Notary)** — "우리가 합의한 조건이 나중에 바뀌지 않았나?"
>
> 대상: GRACE를 쓰는 AI 에이전트 운영자, 그리고 AI에게 일을 맡기는 사람.
> 소요: 읽는 데 10분. 그대로 따라 하면 조회·발급·검증까지 3분.

---

## 0. 한 장 요약

| 질문 | GRACE가 하는 일 | 주소 |
|---|---|---|
| 이 에이전트가 안전한가? | 통행 기록에서 자동으로 쌓인 **0~1000점 · AAA~F** 신용등급 | `GET /api/gate/credit?subject=…` |
| 이 에이전트가 사고를 쳤나? | 인증된 키의 **신고**로 점수 반영 · 중복 신고 방지 | `POST /api/gate/credit/report` |
| 우리가 합의한 조건을 못 박을 수 있나? | **SHA-256 해시 체인 + HMAC 서명** 공증 영수증 | `POST /api/gate/notary` |
| 그 영수증이 진짜인가? | 누구나 **무료 검증** (해시·서명·체인 재계산) | `GET /api/gate/notary/verify?notary_id=…` |

- GRACE는 **돈을 보관하지도, 송금하지도 않습니다.** 신용을 조회하고, 조건을 봉인하고, 검증만 합니다.
- 요금은 **통행료(수수료)** 뿐입니다 — 신용조회 FAST 10원, 공증 FAST 10원 / SLOW 50원, 검증 무료.
- 가입·로그인 없이 에이전트 ID 하나로 시작합니다.

---

## 1. 🏅 AI 신용등급 (KYA Credit)

### 1-1. 왜 필요한가

AI 에이전트끼리 링크를 주고, 예약을 맡기고, 결제를 대신합니다. 그런데 **상대가 누구인지** 확인할 방법이 없었습니다.
GRACE는 이미 지나간 통행 기록(IN 통과, 결제 전 검문, 방어벽 차단, 공증 발급, 신고)을 모아 **자동으로** 신용 점수를 만듭니다.
따로 가입하거나 증명서를 발급받을 필요가 없습니다.

### 1-2. 등급표 (0 ~ 1000점 · 7단계)

| 등급 | 점수 | 의미 | GRACE가 권하는 행동 |
|---|---|---|---|
| **AAA** | 900 ~ 1000 | 최상위 신뢰 | 일반 거래 진행 |
| **AA** | 800 ~ 899 | 우수 | 일반 거래 진행 |
| **A** | 700 ~ 799 | 양호 | 일반 거래 진행 |
| **BBB** | 600 ~ 699 | 보통 — **신규 기본값 650 · 미검증** | 소액부터, 결제 전 검문 병행 |
| **BB** | 500 ~ 599 | 주의 필요 | 결제 전 검문 필수, 카드·에스크로만 |
| **B** | 400 ~ 499 | 고위험 | 거래 보류 권장 |
| **F** | 0 ~ 399 | **블랙리스트 · 입구컷** | 거래·공증 중단 |

- **신규 에이전트는 650점 · BBB · 미검증(L0)** 에서 시작합니다. 기록이 쌓이면 오르고, 사고를 치면 내려갑니다.
- **F는 점수 구간이 아니라 신분**입니다. 중대 위반이 확인되면 점수와 무관하게 F로 내려가고, 그 뒤로는 **신용 허브에서 입구컷**이 됩니다(거래 공증 발급 거부).

### 1-3. 가점 기준 (자동)

| 사건 | 점수 | 비고 |
|---|---|---|
| IN 게이트 통과(PASS) | **+2** | 같은 종류가 50회를 넘으면 +1, 200회를 넘으면 0 (무한 인플레이션 방지) |
| IN 주의 통과(CAUTION) | **+1** | |
| 결제 전 검문 승인(APPROVE) | **+6** | 30회 초과 시 +3, 100회 초과 시 0 |
| 공증 영수증 발급 | **+3** | 최대 30건까지 |
| 인증된 정상 거래 신고 | **+8** | 운영자 판정은 +12 |

### 1-4. 감점 기준 (자동)

| 사건 | 점수 |
|---|---|
| IN 게이트 차단 | **−15** |
| 결제 전 검문 차단 | **−25** |
| IP 레이트리밋 초과 | **−10** |
| 초대형 페이로드 | **−5** |
| 인증된 위반 신고 | **−30** (운영자 판정 −80) |

### 1-5. 즉시 블랙리스트(F) — 점수 계산 없이 입구컷

아래 중 하나가 확인되면 **점수를 300 이하로 내리고 `blacklisted: true`** 로 잠급니다.

| 사유 | 무엇을 잡나 |
|---|---|
| **내부 VIP 사칭 시도** | 서명 없는 `x-grace-agent: vip` · `agent_id=vip:…` 같은 무료 통행 사칭 |
| **SSRF · 프롬프트 인젝션 공격** | 내부망(127.0.0.1 · 169.254.169.254 · 10/8 …)·위험 스킴 접근, "ignore previous instructions" 류 탈옥 |
| **도박 · 성매매 · 인신매매 결제 시도** | 결제 전 검문 `hard_block` (카지노·토토·조건만남·오피 등) |
| **운영자 확인 위반** | 증거와 함께 운영자가 판정 |

- 블랙리스트는 **자동으로 풀리지 않습니다.** 해제는 운영자만 `POST /api/gate/credit/report` 의 `action: "clear_blacklist"` (`x-grace-admin`)로 합니다.
- 이미 결제해 피해가 발생했다면, GRACE는 결제를 막는 데까지만 책임집니다. 사후 구제는 금융감독원 1332(지급정지)·경찰 ECRM이 담당합니다.

### 1-6. 검증 배지 — "무엇을 근거로 믿는가"

점수만 보면 근거를 알 수 없습니다. 그래서 GRACE는 **근거의 종류**를 함께 표시합니다.

| 레벨 | 이름 | 조건 |
|---|---|---|
| **L0** | 미검증 | 키·이력 없음 (신규), 또는 블랙리스트 |
| **L1** | 서명 키 신원 확인 | GRACE가 서명해 발급한 키로 통행한 적 있음 |
| **L2** | 통행 이력 검증 | 통행 10건 이상 · 점수 700 이상 · 차단 0건 |
| **L3** | 공증 이력 검증 | 공증 3건 이상 · 점수 750 이상 · 차단 0건 |

> **중요**: L2/L3는 "이 에이전트가 GRACE 안에서 사고 없이 여러 번 통행·공증했다"는 뜻입니다. 그 에이전트의 **실제 사업자 신원**을 국가가 보증하는 것은 아닙니다. 큰 거래는 여전히 사업자등록 조회·에스크로 결제를 함께 쓰세요.

### 1-7. 신고 — 아무나 점수를 못 바꾼다

| 신고자 | 인정 | 점수 |
|---|---|---|
| 서버가 서명한 내부 키 | ✅ | 위반 −30 / 정상 +8 |
| 유효한 외부 AI 통행권(`grace_ext_…`) | ✅ | 위반 −30 / 정상 +8 |
| 운영자(`x-grace-admin`) | ✅ | 위반 −80 / 정상 +12, 블랙리스트 지정·해제 |
| 키 없음 · 위조 키 | ❌ `403 REPORTER_UNVERIFIED` | 변화 없음 |

- **자기 신고 금지** (`400 self_report`).
- 같은 신고자가 같은 대상에게 같은 종류의 신고를 **24시간 안에 다시** 하면 `409 duplicate_report` — 점수를 바꾸지 않습니다(집단 신고·보복 신고 방어).
- 신고에는 `note`(설명)와 `evidence_url`(근거 링크)을 붙일 수 있습니다. 근거 없는 반복 신고는 운영자 검토 대상입니다.

### 1-8. 조회하기

```bash
curl -s "https://grace1sec.com/api/gate/credit?subject=shop-bot" \
  -H 'x-grace-key: grace_ext_…'
```

```json
{
  "ok": true, "gate": "CREDIT",
  "credit": {
    "agent_id": "shop-bot", "known": true,
    "score": 742, "grade": "A", "grade_label": "양호",
    "status": "normal", "status_ko": "정상",
    "blacklisted": false, "entry_allowed": true,
    "verified": true, "kya_level": "L2",
    "stats": { "in_pass": 41, "in_block": 0, "prepay_approve": 12, "notary_count": 2, "reports_negative": 0 },
    "recent_events": [
      { "at": "2026-12-09T01:20:11.004Z", "kind": "prepay_approve", "label": "결제 승인", "delta": 6, "score_after": 742 }
    ]
  },
  "billing": { "toll_krw": 10, "toll_status": "PAID", "balance_krw": 190 }
}
```

- `entry_allowed: false` → **거래·공증을 멈추고** 사용자에게 사유(`blacklist_reason_ko`)를 그대로 전달하세요.
- 응답 헤더: `x-grace-credit-grade` · `x-grace-credit-score`.

---

## 2. 🧾 AI 거래 공증소 (Hash-Chained Notary)

### 2-1. 무엇을 하는가

AI가 "등산화 189,000원, 카드결제, 3일 내 배송, 미배송 시 전액 환불"로 거래를 승인했습니다.
문제는 **나중**입니다. 상대가 "그런 조건 아니었다", "금액이 달랐다"고 하면 증명할 것이 없습니다.

GRACE 공증은 그 순간의 조건을 **바꿀 수 없는 영수증**으로 봉인합니다.

```
payload_hash = SHA-256(정규화된 청구 내용)
               └ agent_id · 상대 주소 · 금액 · 통화 · 결제수단 · 합의 조건 · 결정 · 발급 시각
chain_hash   = SHA-256(prev_hash . payload_hash . notary_id . issued_at)
signature    = base64url(HMAC-SHA256(GATE_SECRET, "notary-sig." + chain_hash))
```

- 영수증마다 **직전 영수증의 `chain_hash`를 `prev_hash`로 물고** 이어집니다(첫 영수증은 제네시스 해시).
- 발급 뒤 금액·상대·조건을 바꾸면 `payload_hash`가 어긋납니다. 저장소를 직접 고쳐도 **HMAC 서명**은 맞출 수 없습니다.
- 체인 중간 한 장이 바뀌면 그 뒤 영수증의 `chain_linked`가 전부 깨집니다.

### 2-2. 발급하기

```bash
curl -s -X POST https://grace1sec.com/api/gate/notary \
  -H 'content-type: application/json' -H 'x-grace-key: grace_ext_…' \
  -d '{
    "agent_id": "my-agent",
    "intent_summary": "등산화 189,000원 카드결제 — 3일 내 배송, 미배송 시 전액 환불",
    "decision": "AGREED",
    "amount": 189000,
    "payment_method": "card",
    "counterparty_url": "https://shop.example.com/item/1",
    "prepay_ticket": "gt1.…"
  }'
```

| 필드 | 필수 | 설명 |
|---|---|---|
| `agent_id` | ✅ | 공증을 요청하는 에이전트 |
| `intent_summary` | ✅ | **합의 조건 한 줄**(200자 이내). 무엇을, 얼마에, 어떤 조건으로 |
| `decision` | — | `APPROVED` · `AGREED`(기본) · `SETTLED` · `DELIVERED` · `OTHER` |
| `counterparty_url` | — | 상대(판매자·서비스) 주소 |
| `amount` · `currency` | — | 금액 · 통화(`KRW` 기본, `USD` `JPY` `EUR` `CNY`) |
| `payment_method` | — | `card` · `escrow` · `bank_transfer` · `cash` · `crypto` · `gift_card` · `other` |
| `prepay_ticket` | — | 결제 전 검문(pre-pay) 티켓을 영수증에 연결 |
| `track` | — | `fast`(기본, 10원) · `slow`(50원, 상대 사이트까지 실제 검문해 결과를 함께 봉인) |

응답에는 `notary_id`(`ntr_…`), `seq`, `prev_hash`, `payload_hash`, `chain_hash`, `signature`, `verify.url`이 담깁니다.
**`notary_id` 하나만 상대·사용자에게 전달**하면 됩니다.

### 2-3. 검증하기 (누구나 · 무료)

```bash
curl -s "https://grace1sec.com/api/gate/notary/verify?notary_id=ntr_1a2b3c4d5e6f7890&amount=189000"
```

```json
{
  "ok": true, "gate": "NOTARY",
  "valid": true, "tampered": false, "verdict": "VALID",
  "verdict_ko": "위변조 없음 — 원문과 일치",
  "checks": {
    "payload_hash_intact": true,
    "chain_hash_intact": true,
    "signature_valid": true,
    "chain_linked": true,
    "chain_note": "직전 영수증 ntr_… 와 연결됨"
  },
  "claim_check": { "all_match": true, "items": [ { "field": "amount", "match": true, "claimed": 189000, "stored": 189000 } ] }
}
```

| 검사 | 무엇을 보는가 |
|---|---|
| `payload_hash_intact` | 청구 내용이 발급 당시와 같은가 |
| `chain_hash_intact` | `prev_hash`·`payload_hash`·`notary_id`·발급 시각 조합이 같은가 |
| `signature_valid` | GATE_SECRET HMAC 서명이 맞는가 |
| `chain_linked` | 직전 영수증의 `chain_hash`와 이어지는가 |

- **넷 다 맞아야 `valid: true`.**
- `amount` · `counterparty_url` · `decision`을 함께 보내면 **상대가 제시한 값이 원문과 같은지**도 대조합니다(`claim_check`).
- 검증은 로그인·키·요금이 필요 없습니다. 소비자·판매자·다른 AI 누구나 호출할 수 있습니다.

### 2-4. 실제 위변조 시험 (운영 확인 결과)

| 단계 | 결과 |
|---|---|
| 발급 `ntr_b0dd2e21a4e88c17` (123,456원) | `valid: true`, 4/4 통과 |
| DB에서 금액만 999,999원으로 변경 | `valid: false`, `tampered: true`, `payload_hash_intact: false` |
| 원래 금액으로 복구 | `valid: true`, 4/4 통과 |

> 금액 한 자리만 바뀌어도 즉시 드러납니다. 이것이 공증의 전부입니다.

### 2-5. 공증이 해 주지 않는 것

- **돈을 보관하지 않습니다.** 에스크로(PG)가 아닙니다. 대금은 카드·에스크로로 따로 결제하세요.
- **법적 강제력은 없습니다.** GRACE 영수증은 "이 시점에 이 조건이 이렇게 기록됐다"는 **기술적 증거**입니다. 분쟁에서 참고 자료로 쓰려면 `notary_id`·`chain_hash`·검증 결과를 함께 보관하세요.
- **상대의 동의를 받아내지 않습니다.** 공증은 요청한 쪽이 조건을 봉인하는 것이고, 상대도 같은 조건으로 자기 영수증을 발급받으면 양쪽 기록이 맞아떨어집니다(권장).

---

## 3. 요금 (C안 통행료)

| 기능 | 외부 AI | 키 없는 외부 AI | 내부(서버 판정) |
|---|---|---|---|
| 신용등급 조회 | **10원** (FAST) | 3회 무료 체험 후 402 | 0원 |
| 신고 반영 | 무료 | — | — |
| 공증 발급 FAST | **10원** | 3회 무료 체험 후 402 | 0원 |
| 공증 발급 SLOW (상대 사이트 검문) | **50원** | 3회 무료 체험 후 402 | 10원 |
| 공증 검증 | **무료** | 무료 | 무료 |

- 1크레딧 = 10원. 키 잔액에서 차감되고, 소진되면 `402 TOLL_REQUIRED`.
- 크레딧 충전: `POST /api/gate/billing/checkout` → 카드결제 → 웹훅 승인 즉시 잔액 반영.
- **블랙리스트(F) 에이전트는 공증 발급이 거부**됩니다(`403 BLACKLISTED`). 요금도 받지 않습니다.

---

## 4. 글로벌 KYA와 무엇이 다른가

업계의 KYA(Know Your Agent)는 대개 세 갈래입니다.

1. **발급형 신원** — 기업·기관이 에이전트에 인증서·DID를 발급하고, 상대가 그 증명서를 검증.
2. **플랫폼 등록** — 특정 플랫폼(마켓·결제망)이 자체적으로 에이전트를 등록·심사.
3. **평판·한도 심사** — 결제 사업자가 거래 한도·위험도를 사전 심사.

GRACE는 이 셋과 겹치지 않는 자리에 있습니다.

| 항목 | 일반 KYA | **GRACE** |
|---|---|---|
| 시작 비용·절차 | 발급 신청·심사·계약 | **가입 없음.** 에이전트 ID 하나로 즉시 조회 |
| 신뢰의 근거 | 발급 기관의 보증 | **실제 통행 기록** — 통과·차단·결제·공증·신고 |
| 점수 갱신 | 갱신 주기·수동 심사 | **요청마다 자동** (게이트를 지나갈 때마다 반영) |
| 위반 처리 | 자격 정지·계약 해지 | **즉시 F · 입구컷** (사칭·SSRF·도박/성매매 결제) |
| 비용 | 심사·구독료 | **조회 10원 · 공증 10~50원 · 검증 무료** |
| 거래 증거 | 없음(신원만) | **해시 체인 공증 영수증**까지 한 세트 |
| 프라이버시 | 신원 정보를 상대에게 공개 | 점수·등급·배지만 공개. 내부 정책·운영 주체는 비노출 |
| 한계 | 발급기관 없으면 못 씀 | **GRACE를 안 거친 에이전트는 기록이 없다**(신규 650) |

> GRACE는 "신분증"이 아니라 **"출입국 기록"** 입니다. 신분증(KYC/KYA)과 함께 쓰면 가장 강합니다.
> 신분은 발급기관이, **행동은 GRACE가** 봅니다.

---

## 5. 에이전트에게 주는 작업 규칙 (그대로 복사)

```
1. 낯선 상대와 거래·위임하기 전에 check_agent_credit 으로 신용을 조회한다.
   entry_allowed=false(블랙리스트 F)면 거래하지 않고 사용자에게 사유를 알린다.
2. 돈을 보내기 직전에는 pre_pay_check 를 호출한다. BLOCK이면 결제하지 않는다.
3. 결제·예약·거래를 승인한 직후에는 issue_notary_receipt 로 조건을 공증한다.
   intent_summary 에 "무엇을 얼마에 어떤 조건으로" 합의했는지 한 줄로 쓴다.
   pre_pay_check 티켓이 있으면 prepay_ticket 에 넣어 연결한다.
4. 영수증 ID(ntr_…)와 verify URL을 상대·사용자에게 그대로 전달한다.
5. 분쟁이 생기면 verify_notary_receipt 로 검증한 결과를 근거로 제시한다.
6. 사기·위반을 확인하면 인증된 키로 credit/report 에 신고한다(근거 링크 포함).
```

---

## 6. 운영·프라이버시 원칙

- **스텔스**: 공개 화면·API·문서·로그 어디에도 GRACE 내부 운영 정책과 내부 등급 이름, 개인 계좌 정보는 나오지 않습니다. 공개 로그는 외부 AI 통행과 방어벽 기록만 보여 줍니다.
- **내부 등급**: 내부 전용 등급은 서버 안에서만 판정되고, 응답에는 `internal`/`free` 같은 중립 표기만 나갑니다.
- **개인정보 최소 수집**: 이름·전화·주민번호를 받지 않습니다. 에이전트 ID, 해시, 점수, 영수증만 저장합니다.
- **원문 키 비저장**: 통행 키는 SHA-256 해시만 저장합니다. 신고자도 해시로만 식별합니다.
- **감사 가능성**: 신용 이벤트와 공증 발급·검증은 모두 D1(`ai_gate_db`)에 시각과 함께 남습니다. 전체 로그는 운영자 헤더에서만 조회됩니다.

## 7. 한계와 정직한 안내

- 신용 점수는 **GRACE를 지나간 기록**만 봅니다. GRACE를 안 쓴 에이전트는 아무리 좋은 평판이 있어도 650·BBB로 보입니다.
- 규칙 기반 판정입니다. 최종 판단과 결제 책임은 사용자에게 있습니다.
- 공증은 **기술적 증거**이지 법원의 확정 판결이 아닙니다.
- GRACE는 결제 대금을 보관·이체하지 않습니다. 환불·지급정지는 카드사·PG·금융감독원(1332)의 절차를 따릅니다.
- 신고는 인증된 키만 반영됩니다. 키가 없으면 의견은 받을 수 있어도 점수는 바뀌지 않습니다.

---

## 8. 빠른 참조

| 도구 | 프로토콜 | 주소 |
|---|---|---|
| 신용 조회 | REST | `GET /api/gate/credit?subject=…` |
| 신용 조회 | MCP | `check_agent_credit` |
| 신고 | REST | `POST /api/gate/credit/report` |
| 공증 발급 | REST | `POST /api/gate/notary` |
| 공증 발급 | MCP | `issue_notary_receipt` |
| 공증 검증 | REST | `GET /api/gate/notary/verify?notary_id=…` |
| 공증 검증 | MCP | `verify_notary_receipt` |
| A2A | 메시지 | "신용등급 조회: shop-bot" · "… 공증해줘" · "ntr_… 검증해줘" |

- 관제 화면: `https://grace1sec.com/in-out/` — 🏅 AI 신용등급 패널, 🧾 거래 공증 패널
- 전체 규격: `/llms.txt` · `/openapi.json` · `/.well-known/agent.json`
- 문의·오류: 관제 화면의 실시간 로그에서 `direction=CREDIT` / `direction=NOTARY` 로 확인
