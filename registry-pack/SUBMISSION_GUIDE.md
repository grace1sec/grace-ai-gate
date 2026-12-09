# GRACE AI Gate — 제출 가이드 (SUBMISSION_GUIDE)

`https://grace1sec.com` 를 **GitHub → 공식 MCP Registry → Smithery → Glama → mcp.so** 순서로 올리는 절차입니다.
아래 명령·입력값은 그대로 복사해서 쓰면 됩니다. 총 30~40분(계정 로그인·심사 대기 제외).

> **보안**: 이 패키지에는 서버 코드, `GATE_SECRET`, D1 ID, 계좌번호, 키 발급 스크립트가 **없습니다**. 공개 엔드포인트
> 주소만 담았습니다. 저장소에 올릴 때도 이 5개 파일만 올리세요 — `work/yt-gate` 폴더 전체를 올리면 `.secrets/gate.env`,
> `wrangler.toml`, `functions/` 가 함께 공개됩니다.

---

## 0. 준비물

| 항목 | 확인 |
|---|---|
| GitHub 계정 (공개 저장소 만들 수 있는 개인 계정) | 필요 |
| 이 컴퓨터의 터미널 (macOS/Linux, 또는 Windows는 WSL) | 필요 |
| 라이브 서비스 응답 | `curl -s -o /dev/null -w "%{http_code}\n" https://grace1sec.com/` → `200` |
| MCP 서버 응답 | `curl -s https://grace1sec.com/mcp` → `"name": "grace-ai-gate"` |

**가장 먼저 할 일 — GitHub 아이디 확인.** 이 패키지는 `grace1sec` 계정 기준으로 맞춰져 있습니다. 다른 계정으로
등록한다면 아래 3개 파일에서 한 번에 바꾸세요(저장소를 만들기 **전에**).

```bash
cd grace-ai-gate
# 예: 아이디가 'myid' 라면
grep -rl "grace1sec" . | xargs sed -i.bak 's/grace1sec/YOUR_GITHUB_ID/g' && rm -f *.bak
grep -rn "YOUR_GITHUB_ID" server.json glama.json smithery.yaml
```

> 공식 Registry는 `server.json` 의 `name` 접두사(`io.github.<아이디>`)와 로그인한 GitHub 계정이 **정확히 같아야**
> 발급합니다. 다르면 `You do not have permission to publish this server` 로 거절됩니다.

---

## 1. GitHub 공개 저장소 만들기 — `grace-ai-gate`

### 1-A. 웹에서 (가장 간단)

1. <https://github.com/new> 접속
2. **Repository name**: `grace-ai-gate`
3. **Public** 선택 · Add a README file 체크 해제 · .gitignore/None · license/None
4. **Create repository**
5. `uploading an existing file` 링크 → 압축을 푼 `grace-ai-gate` 폴더의 파일 **5개**를 끌어다 놓기
   (`README.md`, `server.json`, `glama.json`, `smithery.yaml`, `SUBMISSION_GUIDE.md`)
6. **Commit changes**

### 1-B. 터미널에서

```bash
cd grace-ai-gate
git init -b main
git add README.md server.json glama.json smithery.yaml SUBMISSION_GUIDE.md
git commit -m "GRACE AI Gate — registry metadata (public endpoints only)"
gh repo create grace-ai-gate --public --source=. --remote=origin --push
# gh 가 없으면: GitHub에서 빈 저장소를 만든 뒤
# git remote add origin https://github.com/<아이디>/grace-ai-gate.git && git push -u origin main
```

### 1-C. 올린 뒤 확인

```bash
curl -s https://raw.githubusercontent.com/<아이디>/grace-ai-gate/main/server.json | head -5
```

---

## 2. 공식 MCP Registry — `registry.modelcontextprotocol.io`

절차: CLI 설치 → 검증 → GitHub 로그인 → 게시. `server.json` 은 이미 **최신 스키마(2025-12-11)로 통과 검증**되었습니다.

```bash
# 2-1. mcp-publisher 설치 (macOS / Linux, amd64)
curl -L "https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_$(uname -s | tr '[:upper:]' '[:lower:]')_amd64.tar.gz" \
  | tar xz mcp-publisher && sudo mv mcp-publisher /usr/local/bin/

# 2-2. 게시 전 검증 (server.json 이 있는 폴더에서)
mcp-publisher validate server.json
#    → "✅ server.json is valid"

# 2-3. GitHub 로그인 (터미널에 뜨는 코드를 https://github.com/login/device 에 입력)
mcp-publisher login github

# 2-4. 게시 (server.json 이 있는 폴더에서)
mcp-publisher publish
#    → "✓ Successfully published  ✓ Server io.github.<아이디>/grace-ai-gate version 1.0.0"
```

### 게시 확인

```bash
curl -s "https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.<아이디>/grace-ai-gate" | python3 -m json.tool | head -40
```

### 이후 버전 올리기

`server.json` 의 `version` 을 올리고(예: `1.0.1`) 같은 명령(`mcp-publisher publish`)을 다시 실행하면 됩니다.
같은 버전을 두 번 게시하면 거절됩니다.

---

## 3. Smithery — <https://smithery.ai/new>

현재 Smithery는 **저장소 파일이 아니라 URL**로 등록합니다(`smithery.yaml` 은 더 이상 읽지 않습니다 — 이 패키지의
`smithery.yaml` 은 저장소 설명용 메타데이터로만 남겨 두었습니다).

1. <https://smithery.ai/new> → GitHub/Google로 로그인 (무료)
2. **Namespace**: 본인 계정 그대로
3. **Server ID**: `grace-ai-gate`
4. **MCP Server URL**: `https://grace1sec.com/mcp`
5. **Continue** → *Configure connection settings* 는 **Skip**
   (외부 AI용 `x-grace-key` 는 선택 사항이므로 필수 입력으로 걸지 않습니다)
6. **Releases** 탭에서 상태가 `QUEUED → SUCCESS`, 로그에 `Metadata generated` 확인 (보통 1분 이내)
7. 공개 페이지: `https://smithery.ai/servers/<namespace>/grace-ai-gate` → **Edit** 으로 설명·태그 추가

> 스캔이 `Initialization failed with status 403` 으로 실패하면 6번 항목(문제 해결)을 보세요. 우리 서버는 공개
> 엔드포인트라 보통 그대로 통과합니다.

---

## 4. Glama — <https://glama.ai/mcp/servers>

1. GitHub 저장소가 공개되면 Glama 크롤러가 자동으로 목록을 만듭니다(수 시간~1일).
2. `glama.json`(이 패키지 포함)이 저장소 루트에 있으면 **소유권(Claim)이 바로 인정**됩니다.
   `maintainers` 배열에는 반드시 **GitHub 아이디**가 들어가야 합니다.
3. <https://glama.ai/mcp/servers> 에서 `grace-ai-gate` 를 찾아 **Claim ownership** 클릭
   (개인 저장소면 GitHub 인증만으로도 연결됩니다. 조직 저장소면 `glama.json` 필수)
4. 클레임 후 목록의 이름·설명을 직접 수정할 수 있습니다.

> ⚠️ Glama에서 **Docker 이미지 설정은 하지 마세요.** 우리 서버는 원격(HTTP) 서버라 컨테이너 빌드가 필요 없고,
> 설정하면 검사가 실패합니다.

---

## 5. mcp.so — <https://mcp.so/submit>

1. <https://mcp.so/submit> → **Remote Server** 탭
2. **Remote endpoint URL**: `https://grace1sec.com/mcp`
3. **Name**: `GRACE AI Gate — IN & OUT`
4. 제출 경로 두 가지:
   - **무료 검수** — 심사 후 게시(며칠 걸릴 수 있음). **비용 없음 → 이 경로를 권장.**
   - **유료 $39 1회** — 즉시 게시·인증 배지·상단 노출·dofollow 링크. **돈이 나가는 일이라 대표님 결제 승인 후에만**
     진행하세요(카드 결제는 본인이 직접).
5. (대안) 저장소 <https://github.com/chatmcp/mcpso> 에 `Submit Remote MCP Server` 제목의 이슈로도 접수할 수 있습니다.

---

## 6. 복사용 입력값 (모든 사이트 공통)

| 필드 | 값 |
|---|---|
| **Title / Display name** | `GRACE AI Gate — IN & OUT` |
| **Short description** (100자 제한) | `Trust gate for AI agents: Korean fraud, gambling, phishing, medical-claim and YouTube checks.` |
| **MCP endpoint (Streamable HTTP)** | `https://grace1sec.com/mcp` |
| **Website** | `https://grace1sec.com` |
| **Docs / llms.txt** | `https://grace1sec.com/llms.txt` |
| **OpenAPI** | `https://grace1sec.com/openapi.json` |
| **A2A Agent Card** | `https://grace1sec.com/.well-known/agent.json` |
| **Repository** | `https://github.com/<아이디>/grace-ai-gate` |
| **Icon** | `https://grace1sec.com/icons/icon-192.png` |
| **Transport** | `streamable-http` |
| **Authentication** | `none` (선택 키 `x-grace-key` — 외부 AI 3회 무료 체험 해제용) |
| **Version** | `1.0.0` |
| **Categories** | Security · Trust & Safety · Developer Tools · Content Moderation |
| **Tags / keywords** | `mcp`, `mcp-server`, `remote-mcp`, `ai-agents`, `trust-and-safety`, `agent-security`, `fraud-detection`, `phishing`, `gambling`, `content-moderation`, `korea`, `korean`, `youtube`, `url-verification`, `prompt-injection`, `a2a`, `openapi`, `cloudflare-pages` |

**긴 설명 (목록 페이지용, 그대로 붙여넣기)**

> GRACE (그레이스) is a login-free IN & OUT trust gate for AI agents. An agent sends a URL or text to the IN gate
> (`gate_in`) — GRACE actually reads it and screens Korean-local illegal gambling, phishing, fake shopping malls,
> short-URL destinations, domain age, and medical-law-violating claims. Passing content (PASS/CAUTION) gets an
> HMAC-SHA256 signed ticket (default 15 min); blocked content gets no ticket. Before the content reaches a user, an
> API, or another agent, the OUT gate (`gate_out`) re-verifies signature, expiry and block history and issues an audit
> receipt. Two tracks: FAST (cache/allowlist, no network, milliseconds) and SLOW (redirect tracing, RDAP, full body
> scan), with automatic escalation. Works over MCP (Streamable HTTP), A2A and OpenAPI 3.1. Tolls only apply when a
> ticket is issued, and the OUT gate is free. Reference aid — a human keeps the final call.

---

## 7. 등록 후 검증

```bash
# 공식 Registry
curl -s "https://registry.modelcontextprotocol.io/v0.1/servers?search=grace-ai-gate" | python3 -m json.tool | head -30

# MCP 엔드포인트가 여전히 살아있는지 (등록 후에도 매번 확인)
curl -s -X POST https://grace1sec.com/mcp -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  | python3 -c "import sys,json;print([t['name'] for t in json.load(sys.stdin)['result']['tools']])"

# Smithery / Glama / mcp.so 페이지 열어 도구 3개(gate_in·gate_out·gate_status)가 보이는지 확인
```

---

## 8. 문제 해결

| 증상 | 원인 / 해결 |
|---|---|
| `You do not have permission to publish this server` | `server.json` 의 `name` 접두사 ≠ 로그인한 GitHub 아이디. 0번 치환 다시 실행 후 재게시 |
| `Invalid or expired Registry JWT token` | `mcp-publisher login github` 다시 |
| `server.json is not valid` | `mcp-publisher validate server.json` 로 상세 확인. `description` 은 **100자 제한** |
| 이미 같은 버전이 있다는 오류 | `version` 을 올려서(예: `1.0.1`) 재게시 |
| Smithery 스캔 `status 403` | Cloudflare 봇 차단 또는 401 대신 403 응답. Cloudflare 대시보드에서 `SmitheryBot/1.0 (+https://smithery.ai)` 허용 후 재시도 |
| Glama 클레임 안 됨 | `glama.json` 의 `maintainers` 가 GitHub 아이디와 같은지, JSON 문법이 맞는지 확인 후 Claim 재실행 |
| mcp.so 목록이 안 보임 | 무료 경로는 심사 대기. 며칠 뒤 재확인 |

---

## 9. 제출 전 최종 체크리스트

- [ ] `server.json` · `glama.json` · `smithery.yaml` 의 아이디가 내 GitHub 아이디와 같다
- [ ] 저장소에 **5개 파일만** 있다 (`work/yt-gate` 전체가 아니다)
- [ ] 저장소에 `.secrets/`, `wrangler.toml`, `functions/`, `migrations/`, `deploy.py` 가 **없다**
- [ ] `grep -ri "GATE_SECRET\|AI_GATE_DB\|account\|계좌" .` 결과가 비어 있다
- [ ] `curl https://grace1sec.com/mcp` 가 `grace-ai-gate` 를 돌려준다
- [ ] mcp.so 유료($39) 결제는 하지 않았다(원하면 대표님 승인 후 별도 진행)
