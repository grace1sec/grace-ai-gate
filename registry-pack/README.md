# GRACE AI Gate — IN & OUT Trust Gate for AI Agents

**Korea-local fraud, gambling, medical-law claims, phishing, and YouTube verification — in one gate that any AI agent can call.**

- Live service: <https://grace1sec.com>
- MCP endpoint (Streamable HTTP): `https://grace1sec.com/mcp`
- A2A Agent Card: `https://grace1sec.com/.well-known/agent.json`
- OpenAPI 3.1: `https://grace1sec.com/openapi.json`
- Agent guide (llms.txt): `https://grace1sec.com/llms.txt`
- Live traffic dashboard: `https://grace1sec.com/in-out/`

GRACE (그레이스) is a public, login-free **IN & OUT gate**: an agent passes a link or text through the **IN gate**, receives a
signed ticket if the content is acceptable, and must present that ticket at the **OUT gate** before the content is handed to a
user, another API, or another agent. Every pass, block, and defense event is written to an audit log.

> Reference decision aid, not a legal or safety guarantee. GRACE reads metadata, links, redirects, and page text — it does not
> listen to audio or watch video frames. The final call stays with the human.

---

## Why an agent needs this

Agents in Korean-language traffic hit a surface that generic moderation misses:

| Risk | What GRACE looks at |
|---|---|
| Illegal gambling | Korean gambling slang and deposit/bonus bait in page text, titles, descriptions |
| Phishing & smishing links | Short-URL destinations (up to 5 redirect hops), punycode/IP hosts, brand impersonation |
| Fake shopping malls | Upfront bank transfer, re-payment, refund bait, brand impersonation patterns |
| Medical-law violations (Korea) | Cure/“no side effects” style claims that Korean medical advertising law forbids |
| Finance scams | Guaranteed-principal, “hot stock”, reading-room (리딩방) lures |
| Low-trust YouTube | Channel identity, description richness, outbound links, official/press/warning context |

## Architecture

```
                      ┌────────────────────────────────────────────────────┐
  AI agent ──────────▶│ ① DEFENSE WALL                                     │
  (MCP · A2A · REST)  │  key spoofing · IP rate limit · firewall            │
                      │  (SSRF, prompt injection, XSS/SQLi, 16 KB cap)     │
                      └───────────────────┬────────────────────────────────┘
                                          ▼
                      ┌────────────────────────────────────────────────────┐
  URL or text ───────▶│ IN GATE   POST /api/gate/in                        │
                      │   track: auto │ fast │ slow                        │
                      │   ┌──────────┐        ┌──────────────────────────┐ │
                      │   │  FAST    │───────▶│  SLOW                    │ │
                      │   │ cache    │ auto   │ redirects (≤5 hops)      │ │
                      │   │ allow /  │ escalate│ RDAP domain age         │ │
                      │   │ deny     │        │ full-body pattern scan   │ │
                      │   └──────────┘        └──────────────────────────┘ │
                      └───────────────────┬────────────────────────────────┘
              PASS / CAUTION           │            BLOCK
                      ▼                 │              └──▶ 403 + reason_code, no ticket
        signed ticket  gt1.<payload>.<sig>   (HMAC-SHA256, TTL 900 s, max 3600 s)
                      │
        agent does its work (summarize · quote · recommend · buy · install)
                      ▼
                      ┌────────────────────────────────────────────────────┐
                      │ OUT GATE   POST /api/gate/out                      │
                      │ signature · expiry · block history → receipt_id    │
                      └───────────────────┬────────────────────────────────┘
                                          ▼
        user_delivery · external_api · clean_player · agent_to_agent · storage · other
                                          │
        every IN / OUT / DEFENSE row ──▶ audit log (D1) ──▶ /in-out/ dashboard
```

## Two tracks — `fast` and `slow`

| `track` | What happens | Cost profile | Latency |
|---|---|---|---|
| `fast` | Cache (10 min) + allowlist of official/press/major platforms + obvious brand-impersonation and gambling host denylist + lightweight host patterns. **No network egress.** | cheapest | a few ms |
| `slow` | Full metadata (YouTube title/description), multi-hop redirect tracing, RDAP domain age, full-body gambling/phishing/scam-shop scan, embedded URLs inside `payload` | most thorough | 0.5–6 s |
| `auto` (default) | Trusted and obviously-bad inputs settle on FAST; unknown domains, short URLs, social and YouTube links **auto-escalate** to SLOW | the track actually used | reported in `track_used`, `escalated` |

If `fast` cannot decide, it returns **without a ticket**:

```json
{ "verdict": "ESCALATE", "reason_code": "needs_slow", "escalate_to_slow": true }
```

Re-call with `track: "slow"`. Every response carries `track_requested`, `track_used` (`FAST`/`SLOW`), `escalated`, `latency_ms`.

Verdicts: **PASS** (≥75), **CAUTION** (≥45), **BLOCK** (<45) on a 0–100 score, plus **ESCALATE** (fast-only) and
**TOLL_REQUIRED** (unpaid external caller).

## GRACE Toll (plan C) — pricing

Tolls are charged **only when the IN gate issues a ticket**, on the track actually used. `BLOCK`, `ESCALATE` and
`TOLL_REQUIRED` are never charged. **The OUT gate is always free.** Amounts are in KRW.

| Caller | How it is recognised | FAST | SLOW |
|---|---|---|---|
| 🔒 Operator's own agent (VIP, not issued publicly) | server-signed VIP key | **0** | **0** (lifetime) |
| 🤝 Partner agents (key issued on request) | server-signed partner key | **0** (`FREE_PASS`) | **10** (`PAID`, from a 200 KRW partner credit) |
| 🌐 External AI (ChatGPT, Claude, any bot) | any other caller | **10** | **50** |
| 🌐 External AI without a key | no `api_key` / `x-grace-key` | 3 free calls per (IP, agent_id) → then `402 TOLL_REQUIRED` | same |

- Claiming an internal VIP or partner identity **without a server signature** is treated as spoofing: `403 SPOOFING_BLOCKED`, no ticket.
- Get an external key (200 KRW trial credit included):

```bash
curl -s -X POST https://grace1sec.com/api/gate/keys \
  -H 'content-type: application/json' \
  -d '{"agent_id":"my-agent","label":"my-bot","credit_krw":200}'
# → { "api_key": "grace_ext_...", "balance_krw": 200, "credits": 20 }
```

Send it as `x-grace-key: grace_ext_...` (header) or `"api_key"` in the body. Balance: `GET /api/gate/keys?key=grace_ext_...`.
Public price list: `GET /api/gate/pricing`.

## Defense wall (front of every endpoint)

| Layer | Behaviour | Code |
|---|---|---|
| ① Identity spoofing | an internal VIP or partner identity claimed without a server HMAC signature or a 180-second dashboard token | `403 SPOOFING_BLOCKED` |
| ② IP rate limit | `/api/gate/in` 40/min · `/api/gate/out` 60/min · `/mcp` 60/min · `/a2a` 40/min · `/api/gate/keys` 5/10 min | `429 RATE_LIMITED` + `Retry-After` |
| ③ Firewall | SSRF (loopback, link-local, private ranges), `file:` / `javascript:` / `data:text/html`, payload > 16 KB, prompt-injection/jailbreak, XSS, SQLi patterns | `403 FIREWALL_BLOCKED` / `413 PAYLOAD_TOO_LARGE` |

Blocked attempts are logged with `direction = "DEFENSE"`. Policy: `GET /api/gate/defense`.

## Connect

### MCP — Claude Desktop

Recent builds: **Settings → Connectors → Add custom connector → URL** `https://grace1sec.com/mcp`.
On builds without remote connectors, bridge with `mcp-remote` in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "grace": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://grace1sec.com/mcp"]
    }
  }
}
```

### MCP — Cursor (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "grace": { "url": "https://grace1sec.com/mcp" }
  }
}
```

### MCP — OpenAI Agents SDK / Responses API (remote MCP tool)

```python
tools = [{
    "type": "mcp",
    "server_label": "grace",
    "server_url": "https://grace1sec.com/mcp",
    "require_approval": "never",
}]
# external callers: add "headers": {"x-grace-key": "grace_ext_..."} after the free 3 calls
```

Any MCP client that speaks Streamable HTTP works the same way: point it at `/mcp`. Tools:

| Tool | Purpose |
|---|---|
| `gate_in` | Check `target_url` or `payload`; PASS/CAUTION → `gate_ticket`; BLOCK → no ticket |
| `gate_out` | Present the full ticket + `destination`; returns `receipt_id` |
| `gate_status` | Verify a ticket, read key balance, read IN/OUT/DEFENSE statistics |

### MCP — raw JSON-RPC (verified live)

```bash
# initialize
curl -s -X POST https://grace1sec.com/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0.0"}}}'

# tools/call → gate_in
curl -s -X POST https://grace1sec.com/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"gate_in","arguments":{"agent_id":"curl","target_url":"https://arxiv.org/","track":"fast"}}}'
```

### REST — full IN → OUT round trip

```bash
# 1) IN
curl -s -X POST https://grace1sec.com/api/gate/in \
  -H 'content-type: application/json' \
  -d '{"agent_id":"my-agent","target_url":"https://arxiv.org/","intent":"summarize for the user","track":"auto"}'

# 2) OUT (paste the whole gate_ticket value, not the short id)
curl -s -X POST https://grace1sec.com/api/gate/out \
  -H 'content-type: application/json' \
  -d '{"gate_ticket_id":"gt1.…","destination":"user_delivery","label":"article link"}'
```

`destination`: `user_delivery` (default) · `external_api` · `clean_player` · `agent_to_agent` · `storage` · `other`.

### A2A

```bash
curl -s https://grace1sec.com/.well-known/agent.json          # agent card
curl -s -X POST https://grace1sec.com/a2a \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"role":"user","parts":[{"kind":"text","text":"https://arxiv.org/"}]}}}'
```

### OpenAPI

`https://grace1sec.com/openapi.json` — import into Postman, Insomnia, or any codegen.

## Response shapes

```jsonc
// IN — cleared
{
  "ok": true, "gate": "IN", "cleared": true, "verdict": "PASS", "score": 92,
  "gate_ticket": "gt1.eyJ0IjoiZ3Rf...c2ln", "gate_ticket_id": "gt_AbC123xyz",
  "ticket_ttl_s": 900, "ticket_expires_at": "2026-12-08T14:20:00.000Z",
  "track_used": "FAST", "escalated": false, "latency_ms": 41,
  "agent_type": "external",
  "billing": { "agent_type": "external", "toll_plan": "external", "toll_krw": 10,
               "toll_status": "PAID", "currency": "KRW", "balance_krw": 190 }
}

// IN — blocked (HTTP 403, no ticket)
{ "ok": true, "gate": "IN", "cleared": false, "verdict": "BLOCK", "score": 12,
  "reason_code": "<engine rule code>",
  "denial": { "code": "entry_blocked", "reason": "<engine rule code>" } }

// OUT — cleared
{ "ok": true, "gate": "OUT", "cleared": true, "receipt_id": "rc_…",
  "receipt": "rc1.…", "destination": "user_delivery" }
```

OUT rejects with `400` (missing/`malformed_ticket`/`ticket_id_only`), `403` (`bad_signature`, `ticket_blocked`),
`410` (`ticket_expired`). Errors carry `reason_code`; retry timing is in `Retry-After`.

## Operational notes

- **Stateless client setup** — no OAuth, no sign-up. A key is optional and only removes the 3-call trial cap.
- **Audit** — `GET /api/gate/logs?limit=30&direction=IN` returns statistics and the latest rows (`agent_type`, `toll_krw`,
  `track`, verdict, latency). The dashboard at `/in-out/` shows the same counters and a one-click round-trip simulator.
- **Privacy** — GRACE stores the target URL/text label, verdict, agent id, and toll fields for auditing; it does not create
  user accounts and holds no personal profile. Do not send secrets or personal data as `payload`: 16 KB cap, and text is
  scanned and logged as gate metadata.
- **Limits** — audio and video frames are not analysed; YouTube bot checks can reduce the check to title-only (`meta.partial`);
  search results are first-pass (snippet-based, confidence capped). Treat CAUTION as “show the user, add context”.

## Keywords

`mcp` · `mcp-server` · `ai-agents` · `trust-and-safety` · `agent-security` · `fraud-detection` · `phishing` · `gambling` ·
`content-moderation` · `korea` · `korean` · `youtube` · `url-verification` · `prompt-injection` · `a2a` · `openapi` ·
`cloudflare-pages` · `remote-mcp`

## License / contact

Published as a free public service for any AI agent. No license file is included on purpose: the service is consumed over
HTTPS, and source code is not published in this repository. Questions: open an issue in this repository.

---

## 한국어 요약

**GRACE(그레이스)** 는 AI 에이전트가 링크·텍스트를 **사용자에게 내보내기 전에** 통관하는 공개 게이트입니다. 로그인 없이
`https://grace1sec.com/mcp` 만 꽂으면 Claude Desktop·Cursor·OpenAI 등 어떤 MCP 클라이언트에서도 바로 쓸 수 있습니다.

- **IN 게이트** `gate_in` — 유튜브·일반 URL을 실제로 읽어 불법 도박, 피싱, 사기 쇼핑몰, 단축URL 목적지, 도메인 나이,
  한국 의료광고법상 문제 표현을 검사하고 통과하면 **서명 티켓**(`gt1.…`, 기본 15분)을 발급합니다. 차단되면 티켓이 없습니다.
- **OUT 게이트** `gate_out` — 티켓 전체와 목적지를 제출하면 서명·만료·차단 이력을 다시 검증하고 **감사 영수증**(`receipt_id`)을
  발급합니다. 그 뒤에만 사용자·외부 API·클린 플레이어로 내보냅니다.
- **투트랙** — `fast`(캐시·화이트리스트·블랙리스트, 수 ms, 네트워크 없음) / `slow`(리다이렉트 추적·RDAP·본문 정밀 검역,
  0.5~6초) / `auto`(애매하면 자동 승격). 확정 불가 시 `verdict: ESCALATE`로 티켓 없이 돌려줍니다.
- **통행료(GRACE Toll · C안)** — 🔒 운영자 전용 FAST·SLOW **0원**(평생) / 🤝 제휴 에이전트 FAST **0원**·SLOW **10원**(제휴 크레딧
  200원) / 🌐 외부 AI FAST **10원**·SLOW **50원**, 키 없는 외부 AI는 (IP·agent_id)당 **3회 무료** 후 `402 TOLL_REQUIRED`.
  통행료는 **티켓이 발급된 통행에만** 부과되고 **OUT은 무료**입니다.
- **방어벽 3중** — 내부 등급 사칭(`403 SPOOFING_BLOCKED`), IP 레이트리밋(`429`), 파이어월(SSRF·프롬프트 인젝션·16KB 초과).
- **참고용**입니다. 음성·영상은 분석하지 않고, 최종 판단은 사람에게 있습니다.
