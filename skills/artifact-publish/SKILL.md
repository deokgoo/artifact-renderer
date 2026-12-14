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
node "$CLI" create --kind spec --spec <spec.json> --title "제목" [--summary "한줄요약"] [--slug <slug>] [--visibility public|private]
node "$CLI" create --file <html> --title "제목" [...]
node "$CLI" list
node "$CLI" get --slug <slug>
node "$CLI" update --slug <slug> [...]
node "$CLI" delete --slug <slug>
```

출력은 stdout JSON. `create`는 `{ "id": "...", "url": "..." }` 반환.

## 워크플로

```bash
# config에서 CLI 경로 해석 (환경변수 우선, ~ 확장)
CLI="${ARTIFACT_PUBLISH_CLI:-$(node -p "require(process.env.HOME+'/.config/artifact/config.json').cli||''")}"
CLI="${CLI/#\~/$HOME}"
[ -n "$CLI" ] || { echo "발행 CLI 미설정 — publish-init 스킬을 먼저 실행하세요"; exit 1; }
```

### 1. 발행

발행은 **이르게** 한다 — 링크를 확보한 뒤 수정하며 다듬는다.

```bash
node "$CLI" create --kind spec \
  --spec ~/artifacts/{slug}/spec.json \
  --title "제목" --summary "한 줄 요약" [--visibility public]
```

- 이미 발행된 slug면 `update --slug {slug}`로 갱신 (항상 최신본만 저장되는 백엔드가 기본)
- 출력 JSON의 `url`을 그대로 보고. 없으면 `{urlBase}/{slug}`로 조립
- 발행 후 `curl -s -o /dev/null -w "%{http_code}" "{url}"`로 200 확인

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
- 이 스킬은 백엔드를 모른다. Firestore든 git 레지스트리든 정적 호스팅이든, config의 `cli`가 뭘 감싸는지와 무관하게 동일하게 동작한다.