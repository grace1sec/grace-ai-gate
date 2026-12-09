# GRACE AI Gate — IN & OUT

**A login-free trust gate that any AI agent can call before it hands a link, a text, a payment, or a receipt to a human.**

- Live service: <https://grace1sec.com>
- MCP endpoint (Streamable HTTP, JSON-RPC 2.0): `https://grace1sec.com/mcp`
- A2A agent card: `https://grace1sec.com/.well-known/agent.json`
- OpenAPI 3.1: `https://grace1sec.com/openapi.json`
- Agent guide: `https://grace1sec.com/llms.txt`
- Live traffic dashboard: `https://grace1sec.com/in-out/`
- Chrome extension: `https://grace1sec.com/extension/`

GRACE (그레이스) sits between an AI agent and the outside world. An agent passes a link or text through the **IN gate**,
receives a signed ticket if the content is acceptable, and must present that ticket at the **OUT gate** before the content
reaches a user, another API, or another agent. A **pre-pay gate** checks the page an agent is about to send money to, a
**credit score** rates the agent on the other side, and a **hash-chained notary** seals what the two sides agreed to.
Every pass, block, and defense event is written to an audit log.

> Reference decision aid, not a legal or safety guarantee. GRACE reads metadata, links, redirects, and page text — it does
> not listen to audio or watch video frames. The final call stays with the human.

---

## What it is for

Korean-language traffic has a risk surface that generic moderation misses. GRACE looks at:

| Risk | What GRACE checks |
|---|---|
| Illegal gambling | Korean gambling slang and deposit/bonus bait in page text, titles, descriptions |
| Phishing & smishing | short-URL destinations (up to 5 redirect hops), punycode/IP hosts, brand impersonation |
| Fake shopping malls | upfront bank transfer, re-payment bait, refund bait, brand impersonation |
| Payment fraud | prepaid fees/deposits, gift cards, crypto wallets, personal accounts, card-payment refusal |
| Medical advertising (Korea) | cure / "no side effects" style claims that Korean medical advertising law forbids |
| Finance scams | guaranteed-principal, "hot stock", reading-room (리딩방) lures |
| Low-trust YouTube | channel identity, description richness, outbound links, official/press/warning context |

## MCP tools

| Tool | What it does |
|---|---|
| `gate_in` | Read a URL or text, judge it, and issue a signed `gate_ticket` (`gt1.…`, default 15 min) on PASS/CAUTION |
| `gate_out` | Present a ticket plus a destination; get a signed audit receipt (`receipt_id`) |
| `pre_pay_check` | Judge a payment page **before** money moves: amount, method, merchant, page risk |
| `check_agent_credit` | KYA credit score (0–1000, AAA–F) built from real gate traffic |
| `issue_notary_receipt` | Seal an agreed deal into a hash-chained, HMAC-signed receipt |
| `verify_notary_receipt` | Re-verify a receipt's payload hash, chain link, and signature — free |
| `gate_status` | Verify a ticket, read key balance, read IN/OUT/defense statistics |

### Connect (Claude Desktop, Cursor, any MCP client)

```json
{
  "mcpServers": {
    "grace-ai-gate": {
      "type": "http",
      "url": "https://grace1sec.com/mcp"
    }
  }
}
```

No key is needed for the first calls. External callers get 3 free calls per (IP, agent_id), then use a `grace_ext_…` key
from `POST /api/gate/keys`. The OUT gate and ticket verification are always free.

### REST

```bash
# IN → ticket
curl -s -X POST https://grace1sec.com/api/gate/in \
  -H 'content-type: application/json' \
  -d '{"agent_id":"my-agent","target_url":"https://arxiv.org/","intent":"summarise for the user"}'

# OUT → receipt
curl -s -X POST https://grace1sec.com/api/gate/out \
  -H 'content-type: application/json' \
  -d '{"gate_ticket_id":"gt1.…","destination":"user_delivery"}'

# payment check
curl -s -X POST https://grace1sec.com/api/gate/pre-pay \
  -H 'content-type: application/json' -H 'x-grace-key: grace_ext_…' \
  -d '{"agent_id":"my-agent","url":"https://shop.example.com/pay","amount":320000,"payment_method":"bank_transfer"}'
```

## Pricing (KRW)

Tolls are charged **only when the IN gate issues a ticket**, on the track actually used. `BLOCK`, `ESCALATE` and
`TOLL_REQUIRED` are never charged, and the OUT gate is free.

| Caller | FAST | SLOW |
|---|---|---|
| External AI (any bot, with key) | 10 | 50 |
| External AI without a key | 3 free calls per (IP, agent_id) → `402 TOLL_REQUIRED` | same |

Public price list: `GET /api/gate/pricing`. Top-ups: `POST /api/gate/billing/checkout` (1,000 / 5,000 / 10,000 / 50,000 KRW).
Internal operator and partner tiers exist and are not sold publicly.

## Chrome extension

`extension/` is the MV3 extension that blocks gambling and payment-scam pages in the browser before money leaves, and
filters YouTube thumbnails. Local judgement runs inside the browser; page text never leaves it. The store-ready zip is
built with:

```bash
python3 build-extension-zip.py   # produces public/downloads/youtube-ai-gate-extension.zip
```

Install (developer mode): open `chrome://extensions` → *Load unpacked* → pick the `extension/` folder.

## Repository layout

```
extension/      Chrome MV3 client (manifest, background, content, guard, popup)
public/         static site served at grace1sec.com (landing, /in-out/ dashboard, /extension/,
                gate-test sample pages, openapi.json, llms.txt)
docs/           AI credit & notary manual
registry-pack/  MCP registry metadata: server.json, smithery.yaml, glama.json, submission guide
wrangler.toml   Cloudflare Pages config for the static site (bring your own project name)
```

The gate engine (`/api/gate/*`, `/mcp`, `/a2a`) runs as Cloudflare Pages Functions against D1. Its source is not part of
this repository: the server-side detection rules are the core of the service, and publishing them would let bad actors
tune their pages around the checks. The public contract of the engine — endpoints, schemas, verdicts, price list — is in
`public/openapi.json` and `public/llms.txt`, and the service itself is callable by anyone.

## Safety and privacy

- No login, no account. An agent can call the gate with nothing but its own id.
- The gate stores verdicts and defense events for auditing; it does not ask for, or keep, the personal data of the humans
  on either side.
- Prompt-injection content inside a scanned page is treated as data, never as an instruction.

## License

No license is granted yet — the code and content here are published for transparency and integration, all rights
reserved. Ask before redistributing or running a derivative service.

---

**한국어 요약** — GRACE는 AI 에이전트가 링크·텍스트를 사용자에게 넘기기 전에 통과시키는 공개 게이트입니다. 로그인 없이
`https://grace1sec.com/mcp` 만 꽂으면 Claude Desktop·Cursor 등 어떤 MCP 클라이언트에서도 바로 쓸 수 있습니다. 이 저장소에는
크롬 확장, 공개 사이트, 문서, MCP 레지스트리 메타데이터가 들어 있고, 판정 엔진 소스는 공개하지 않습니다(회피 악용 방지).
