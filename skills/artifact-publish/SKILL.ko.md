---
name: artifact-publish
description: Publish a locally finalized artifact to a user-configured backend and return a shareable URL. Takes a spec from ~/artifacts/{slug}/spec.json, publishes via the CLI configured in ~/.config/artifact/config.json. Authoring is handled by the artifact skill; this skill is the publishing adapter. If no CLI is configured, run the publish-init skill first.
---

# Artifact Publish (발행 어댑터)

로컬에서 확정된 아티팩트를 **사용자가 설정한 백엔드**로 발행하고 공유 링크를 반환한다.
작성(authoring)은 `artifact` 스킬의 책임이고, 이 스킬은 발행 어댑터다.

## 설정 (단일 진실: config.json)

모든 발행 설정은 `~/.config/artifact/config.json`에서 읽는다:

```json
{
  "publish": "optional",
  "cli": "~/.config/artifact/publish.mjs",
  "urlBase": "https://your-domain/artifact"
}
```

| 키 | 의미 |
|---|---|
| `publish` | 발행 정책: `optional`(기본) / `required` / `never` |
| `cli` | 발행 CLI 경로. `ARTIFACT_PUBLISH_CLI` 환경변수가 우선 |
| `urlBase` | 발행본 서빙 기본 URL. CLI가 url을 반환하지 않을 때 `{urlBase}/{slug}`로 조립 |

**`cli`가 없거나 파일이 없으면 발행할 수 없다** — 이 경우 `publish-init` 스킬을 실행해
설정을 먼저 완료하고 나 돌아온다. 절대 경로 추측이나 임의 CLI 생성을 시도하지 않는다.

## CLI 계약

CLI는 다음 명령을 지원해야 한다 (상세 명세: 저장소 `docs/publishing-adapter.md`):

```bash
node "$CLI" create --kind spec --spec <spec.json> --title "제목" [--summary "한줄요약"] [--slug <slug>] [--visibility public|private] [--rendered-html <정적 html> --renderer-version <버전>] [--ttl-hours <N|null>]
node "$CLI" create --file <html> --title "제목" [...]
node "$CLI" list
node "$CLI" get --slug <slug>
node "$CLI" update --slug <slug> [...]
node "$CLI" delete --slug <slug>
```

출력은 stdout JSON. `create`는 `{ "id": "...", "url": "..." }` 반환.

### renderedHtml 정적 캐시 (spec 아티팩트)

spec 백엔드는 발행 시점 정적 HTML 캐시를 지원한다 (duckblog: ADR 0008):

- `--rendered-html`: `artifact-build` **정적 모드** 산출물(수십 KB). 뷰어가 이 HTML을 그대로
  서빙해 렌더러 번들을 로드하지 않는다.
- `--renderer-version`: 산출물을 만든 artifact-renderer 버전 (예: `0.2.0`).
- **spec과 renderedHtml은 함께 보낸다** — spec만 갱신하면 백엔드가 캐시를 무효화한다
  (낡은 캐시 서빙 방지). 갱신 시에도 재빌드한 HTML을 같은 요청에 싣는다.
- **번들 모드(`--bundle`, ~1MB) 산출물은 올리지 않는다** — 상한 초과로 거부된다.
- 정적 빌드가 거부된 spec($bindState 등)은 renderedHtml 없이 spec만 발행한다 —
  뷰어가 클라이언트 렌더러로 폴백하며 인터랙션은 그대로 동작한다.

### 만료 (TTL)

create/update 모두 `--ttl-hours`로 만료를 설정한다:

- `--ttl-hours <N>`: 지금부터 N시간 후 만료 (양의 수).
- `--ttl-hours null`: 무한 전환 — `expiresAt`를 비운다.
- 미지정 시: create는 만료 없음, update는 기존 만료 유지.
- 만료는 **lazy 삭제** semantics — 만료 후 첫 접근 시 문서가 삭제되고 404를 반환한다.
  (백엔드가 TTL을 지원하지 않으면 CLI는 인자를 무시하지 않고 오류를 내야 한다.)
- 자연어 만료 요청은 시간 단위로 환산한다: "오늘로 설정" = 그날 23:59:59 사용자 시간대까지 남은
  시간, "3일" = 72, "2시간" = 2 등. 환산 근거는 사용자에게 한 줄로 알린다.
- 설정 후 `get`/`list`의 `expiresAt`(epoch ms, 없으면 null)로 확인한다.

## 워크플로

config에서 CLI 경로를 해석한다. **config 파일 없음 / JSON 파싱 실패 / `cli` 키 없음(또는 문자열이 아닌 값)**
모두 스택 트레이스 대신 안내를 출력하고 종료해야 한다 (첫 사용자가 보이는 화면이므로).
참고로 `artifact` 스킬의 정책 읽기 스니펫은 실패를 `optional`로 안전 수렴시킨다 — 정책 읽기는
참고 값이라 수렴이 안전하지만, 발행 어댑터는 설정 문제를 **반드시 사용자에게 알려야** 하기 때문이다:

```bash
# 환경변수 우선, ~ 확장. 실패 시 안내만 출력하고 exit 1
if [ -n "$ARTIFACT_PUBLISH_CLI" ]; then
  CLI="$ARTIFACT_PUBLISH_CLI"
else
  CLI="$(node -e '
    const fs = require("fs");
    const file = process.env.HOME + "/.config/artifact/config.json";
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (e) {
      console.error(e.code === "ENOENT"
        ? "발행 CLI 미설정 (~/.config/artifact/config.json 없음) — publish-init 스킬을 먼저 실행하세요"
        : "config.json 파싱 실패 — 수정하거나 publish-init 스킬을 다시 실행하세요: " + String(e.message).split("\n")[0]);
      process.exit(1);
    }
    if (!cfg || typeof cfg !== "object" || typeof cfg.cli !== "string" || !cfg.cli.trim()) {
      console.error("config에 cli 키가 없습니다 — publish-init 스킬을 실행하세요");
      process.exit(1);
    }
    process.stdout.write(cfg.cli);
  ')" || exit 1
fi
CLI="${CLI/#\~/$HOME}"
[ -n "$CLI" ] || { echo "발행 CLI 미설정 — publish-init 스킬을 먼저 실행하세요"; exit 1; }
[ -f "$CLI" ] || { echo "cli 파일을 찾을 수 없습니다 ($CLI) — publish-init 스킬을 다시 실행하세요"; exit 1; }
```

### 1. 발행

발행은 **이르게** 한다 — 링크를 확보한 뒤 수정하며 다듬는다.

spec 아티팩트는 발행 직전 정적 빌드를 `build/index.html`에 만들어 함께 넘긴다:

```bash
artifact-build --spec ~/artifacts/{slug}/spec.json --out ~/artifacts/{slug}/build/index.html

node "$CLI" create --kind spec \
  --spec ~/artifacts/{slug}/spec.json \
  --rendered-html ~/artifacts/{slug}/build/index.html \
  --renderer-version "$(artifact-build --version)" \
  --title "제목" --summary "한 줄 요약" [--visibility public]
```

- 정적 빌드가 거부되면($bindState 등) `--rendered-html` 없이 spec만 발행한다 (위 "renderedHtml 정적 캐시" 참조)
- 이미 발행된 slug면 `update --slug {slug}`로 갱신 (항상 최신본만 저장되는 백엔드가 기본).
  spec을 바꿨다면 재빌드한 renderedHtml을 같은 요청에 싣는다 — 단독 전송이면 캐시가 무효화된다
- 출력 JSON의 `url`을 그대로 보고. 없으면 `{urlBase}/{slug}`로 조립
- 발행 후 `curl -s -o /dev/null -w "%{http_code}" "{url}"`로 200 확인. 단, 뷰어가
  문서 없음을 클라이언트에서 렌더하는 구성이면 페이지 URL의 200은 존재 증명이 아니다 —
  이 경우 백엔드 API 라우트 또는 `get --slug`로 존재를 확인한다.
- `list` 출력의 `hasRenderedHtml`/`rendererVersion`으로 캐시 상태를 확인할 수 있다

### 2. 관리

```bash
node "$CLI" list                 # 전체 목록
node "$CLI" get --slug {slug}    # 단건 조회
node "$CLI" delete --slug {slug} # 삭제
```

## 정책 연동

`artifact` 스킬의 4단계는 이 스킬을 `publish` 값에 따라 호출한다:
`"required"`면 빌드 성공 후 무조건 발행, `"optional"`이면 사용자 요청 시에만,
`"never"`면 호출하지 않는다.

## 주의

- 인증정보는 반드시 전역 환경변수(또는 CLI가 읽는 설정)로만 주입한다 — spec·html·인자에 자격증명을 넣지 않는다.
- config는 기본 visibility를 관리하지 않는다 — visibility는 발행 시 `--visibility` 인자로 결정하며
  계약 문서상 기본 권장값은 `private`이다 (publish-init의 테스트 발행은 무관하게 private로 강제).
- 이 스킬은 백엔드를 모른다. Firestore든 git 레지스트리든 정적 호스팅이든, config의 `cli`가 뭘 감싸는지와 무관하게 동일하게 동작한다.