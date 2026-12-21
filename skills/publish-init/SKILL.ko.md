---
name: publish-init
description: Interactive setup wizard for artifact publishing. Configures ~/.config/artifact/config.json (backend CLI, urlBase, publish policy), verifies the publish CLI works, and wires the artifact-publish adapter skill. Use when the user wants to publish artifacts online, set up a publishing backend, or when artifact-publish reports no CLI configured.
---

# Publish Init (발행 설정 위저드)

아티팩트 발행을 위한 **최초 1회 설정** 위저드. 사용자에게 질문하면서
`~/.config/artifact/config.json`을 채우고, 발행 CLI가 동작하는지 검증한다.

목표 산출물:

```json
// ~/.config/artifact/config.json
{
  "publish": "optional",
  "cli": "~/.config/artifact/publish.mjs",
  "urlBase": "https://your-domain/artifact"
}
```

## 사전 확인

1. `artifact-renderer` 설치 여부 — 아래 순서로 확인하고 **먼저 발견되는 방식을 인정**한다:
   - 전역: `artifact-build --version` (전혀 없으면 `npm install -g artifact-renderer` 안내)
   - 프로젝트 로컬: `node_modules/.bin/artifact-build --version`
   - 온디맨드: `npx -p artifact-renderer artifact-build --version`
     (npx는 패키지 이름으로 찾으므로 `-p`로 패키지를 지정한다 — `npx artifact-build`는 404가 난다)
2. `artifact-publish` 스킬 설치 여부: 현재 에이전트의 스킬 디렉터리에서 확인
   (예: OpenCode `~/.config/opencode/skill/artifact-publish/SKILL.md`,
   Claude Code `~/.claude/skills/artifact-publish/SKILL.md`,
   Muse `~/workspace/custom-skills/artifact-publish/SKILL.md`)
   (없으면 복사 안내 — 전역 설치면 `cp -R "$(npm root -g)/artifact-renderer/skills/artifact-publish" <스킬 디렉터리>/`,
   프로젝트 로컬 설치면 `cp -R node_modules/artifact-renderer/skills/artifact-publish <스킬 디렉터리>/`.
   스킬 추가 후 **재시작이 필요한지는 에이전트 환경마다 다르다** — 즉시 반영되는 환경도 있고
   세션/앱 재시작이 필요한 환경도 있으므로, 설치 후 스킬 목록에 보이는지 확인한다)
3. 기존 `~/.config/artifact/config.json`이 있으면 currentValue를 보여주고 덮어쓰기 전 확인

## 위저드 단계

### 1. 백엔드 선택

사용자에게 물어본다:

| 옵션 | 필요 것 |
|---|---|
| Firestore (예시 기본값) | Firebase 프로젝트 + 서비스 계정 키 → 환경변수 `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (+ 선택 `FIREBASE_DATABASE_ID`) |
| 다른 Firestore 프로젝트 | 동일 (프로젝트만 다름) |
| git 레지스트리 / 정적 호스팅 / 기타 | 발행 저장소 접근 수단 (git remote, 배포 토큰 등) |

인증정보는 **반드시 전역 환경변수**(셸 프로필 등에 설정)로 주입하게 한다. spec·html·챗 로그에
자격증명을 남기지 않는다.

셸 프로필에 설정했더라도 **에이전트 실행 환경에서 실제로 보이는지** 변수 이름만으로 확인한다
(값은 절대 출력하지 않는다):

```bash
[ -n "$FIREBASE_PROJECT_ID" ] && echo ok || echo missing
```

`missing`이면 에이전트가 환경 변수를 못 보는 것이다 — 셸 프로필 설정 후 에이전트 재시작
(또는 에이전트 세션에 변수 주입)을 요청하고 재확인한다.

### 2. 발행 CLI 확보

사용자 선택지에 따라:

- **직접 작성**: 저장소의 `docs/publishing-adapter.md` CLI 계약 명세를 보여주고,
  에이전트가 명세대로 작성 (의존성은 사용자 백엔드에 맞게 선택. 예: Firestore면 `firebase-admin`)
- **기존 스크립트 사용**: 이미 있는 발행 스크립트가 있으면 경로만 확인

CLI 가이드: CLI는 `create/list/get/update/delete` 5개 명령과 stdout JSON 출력을 구현해야 한다.
위치는 보통 `~/.config/artifact/publish.mjs` (비공개 개인 인프라로 취급 — 공개 저장소에 두지 않음).

**CLI를 `~/.config/artifact/`에 두고 의존성(예: `firebase-admin`)을 import하면,
그 디렉터리에 자체 package.json/node_modules가 필요하다**:

```bash
cd ~/.config/artifact
npm init -y                        # package.json이 없다면
npm install firebase-admin@^13     # Firestore 예시 (v13 권장 — v14는 API가 개편됨)
```

### 3. config 작성

```json
{
  "publish": "<optional|required|never — 사용자에게 질문, 기본 optional>",
  "cli": "<CLI 절대경로 또는 ~ 경로>",
  "urlBase": "<발행본 서빙 기본 URL — 사용자에게 질문. 예: https://my-site.dev/artifact>"
}
```

값 검증 규칙 (위반 시 즉시 다시 질문하거나 수정):

| 키 | 규칙 |
|---|---|
| `publish` | `optional`/`required`/`never` 중 하나만 허용. 그 외 값 → 다시 질문 |
| `cli` | 절대경로 또는 `~/`로 시작하는 경로만 저장. 저장 후 파일 존재 확인 (`[ -f "<경로>" ]`) |
| `urlBase` | `https://`로 시작하는지 확인. 끝 슬래시는 제거하고 저장 (`https://x.dev/artifact/` → `https://x.dev/artifact`) |

- 기존 config에 **알 수 없는 키**가 있으면 사용자에게 보존할지 확인한다 (기본: 보존 — 모르는 키는 건드리지 않는다).
- `publish`를 `required`로 설정하면 이후 모든 아티팩트가 자동 발행된다 — 의도를 확인하고 설정.
- **기본 visibility는 config에 저장하지 않는다**: 계약 문서가 `--visibility`의 `private`를
  권장하는 것으로 충분하고, 검증 테스트 발행(4단계 b)은 항상 private로 강제한다.
  `defaultVisibility` 같은 키를 추가하지 않는다.

### 4. 검증 (단계화)

**a. list — 읽기 + 인증 확인.** 항상 실행:

```bash
node "<cli>" list
```

성공: 목록(또는 빈 배열)이 나오면 통과. 실패: 오류를 사용자에게 보여주고 원인 수정 후 재시도.

**b~d는 사용자 확인을 받은 뒤 실행한다.** 사용자가 건너뛰면 보고에
**"부분 검증 (list만 통과)"**임을 명시한다.

- **b. 테스트 아티팩트 create** — `--visibility private`로 **강제**하고, 충돌 없는 임시 slug를 사용.
  임시 파일에는 **`.html` 확장자를 붙인다** (확장자를 검사하는 백엔드가 있다). macOS의 `mktemp`은
  `--suffix`를 지원하지 않으므로 임시 디렉터리를 만든 뒤 그 안에 확장자가 붙은 파일을 쓴다:

```bash
SLUG="publish-init-test-$(date +%s)"
TMPD="$(mktemp -d)" && TMP="$TMPD/publish-init-test.html" && echo "<h1>publish-init test</h1>" > "$TMP"
node "<cli>" create --kind html --file "$TMP" --title "publish-init test" --slug "$SLUG" --visibility private
```

- **c. 서빙 확인** — create가 반환한 `url`이 있으면 그것으로, 없으면 `{urlBase}/{slug}`로 조립해
  curl로 접근해 상태 코드를 확인한다 (urlBase 조립 경로 포함 검증):

```bash
curl -s -o /dev/null -w "%{http_code}" "<url>"
```

상태 코드 해석:

| 코드 | 판정 |
|---|---|
| `200` | 통과 |
| `401`/`403` | **통과로 간주** — 서빙에는 도달했으나 인증이 필요한 상태. 테스트 아티팩트는 private로 발행하므로 인증 요구가 정상일 수 있다. 보고에 "서빙 도달 확인(인증 필요)"로 명시 |
| `404` | 실패 — 원인(urlBase 불일치, 서빙 미구성, slug 조립 오류 등)을 보고하고 설정 완결을 선언하지 않는다 |
| `000`(연결 실패) | 실패 — urlBase/네트워크 원인을 보고 |

- **d. 정리** — b에서 만든 테스트 아티팩트를 삭제하고 로컬 임시 파일을 정리:

```bash
node "<cli>" delete --slug "$SLUG"
rm -rf "$TMPD"
```

삭제 실패 시 **남은 slug를 사용자에게 명시**해 수동 정리를 요청한다 (로컬 임시 파일은 삭제 결과와 무관하게 정리).

**검증 통과 전에는 "설정 완료"를 선언하지 않는다.**

### 5. 보고

완료 시 한 줄 요약: 백엔드, CLI 경로, urlBase, publish 정책, 검증 범위(전체/부분).
이제 `artifact` 스킬로 아티팩트를 만들면 정책에 따라 자동/요청 발행된다고 안내.

## 주의

- 이 스킬은 1회성 설정이다. 이후 일일 발행은 `artifact-publish` 스킬이 담당한다.
- config가 **완전히 설정되어 있으면** 위저드를 생략하고 검증(4단계)만 수행한다.
  "완전히 설정되어 있다"의 기준: `publish`/`cli`/`urlBase` 세 키가 모두 3단계 규칙에 맞게
  유효하고 검증 4a(list)를 통과할 것. 부분 설정이면 부족한(또는 유효하지 않은) 항목만 질문한다.