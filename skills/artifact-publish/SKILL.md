---
name: artifact-publish
description: Use when the user asks to publish an artifact, get a shareable link, put a local page online, or manage published artifacts. Takes a locally finalized artifact from ~/artifacts/{slug}/spec.json and publishes it to Firestore (served at duckblog.dev/artifact/{slug}). Authoring is handled by the artifact skill; this skill is the optional publishing adapter.
version: 2.1.0
---

# Artifact Publish

사용자가 "아티팩트 발행해줘", "공유 링크 만들어줘", "온라인에 올려줘", "공개로 전환해줘" 요청을 하면 이 스킬을 사용한다.
**이 스킬은 발행(publishing) 전담이다** — 아티팩트 작성은 `artifact` 스킬의 책임이다.
전제: `~/artifacts/{slug}/spec.json`이 로컬에서 확정되어 있어야 한다 (artifact 스킬의 미리보기 통과).

## 성격: 선택 어댑터

- 발행은 **opt-in**이다. `artifact` 스킬(0~3단계)은 이 스킬을 모르고도 완결된다 — 로컬 정적 html만으로.
- 이 스킬(4~6단계)은 발행 인프라에 대한 **어댑터**다. 현재 기본 어댑터는 duck-blog의
  Firestore 경로지만, 다른 저장소(다른 Firestore 프로젝트, git registry, 정적 호스팅 등)로
  교체 가능해야 한다. 아래 "발행 인프라"의 경로나 CLI만 바꾸면 다른 어댑터로 동작한다.
- 발행을 원하지 않는 사용자에게는 이 스킬을 절대 제안하지 않는다.

## 발행 인프라

- **로컬 원본**: `~/artifacts/{slug}/spec.json` — 유일한 작업 파일. 발행본도 spec이다
  (html 아티팩트는 "root가 HtmlEmbed인 spec"으로 표현 — kind 분리가 폐지됐다)
- **저장소**: Firestore `artifacts` 컬렉션 (문서 ID = slug) — 항상 **최신본만** 저장
- **서빙**: Next.js — `https://duckblog.dev/artifact/{slug}`
- **목록/관리**: `https://duckblog.dev/artifact` (관리자 로그인 필요)
- **가시성**: `public` = 링크 아는 누구나 접근, `private` = 관리자만 접근 (기본값)
- **CLI**: `$DUCKBLOG_REPO/scripts/artifact.mjs` — `$DUCKBLOG_REPO`는 발행 CLI를 호스팅하는
  저장소 루트 (기본 어댑터: next-duck-blog). 환경변수로 지정하지 않았다면 아래 워크플로의
  `REPO=` 줄에서 경로를 직접 수정한다.

> **외부 사용자 참고**: 이 스킬의 기본 어댑터는 Firestore + Next.js 서빙(duckblog.dev)이다.
> 다른 인프라를 쓰려면 `scripts/artifact.mjs` 동급 CLI(또는 다른 발행 스크립트)와 경로만
> 바꾸면 된다 — 스킬의 워크플로 구조(4~6단계)는 그대로 유지된다.

## 워크플로

### 4. 발행 (Firestore CLI)

발행은 **이르게** 한다 — 링크를 확보한 뒤 수정하며 다듬는다.

```bash
REPO="${DUCKBLOG_REPO:-/path/to/next-duck-blog}"   # 환경변수 또는 경로 직접 지정
node "$REPO/scripts/artifact.mjs" create --kind spec \
  --spec ~/artifacts/{slug}/spec.json \
  --title "제목" --summary "한 줄 요약" [--slug ...] [--visibility public]
```

- `--slug` 생략 시 8자리 랜덤 slug 자동 생성 — 이 경우 로컬 디렉터리도 같은 slug로 맞춘다
- 출력 JSON: `{ "id": "...", "kind": "spec", "url": "https://duckblog.dev/artifact/..." }`
- 기본 가시성은 `private` — 사용자가 공개를 원하면 `--visibility public` 명시
- 발행 후 `curl -s -o /dev/null -w "%{http_code}" "https://duckblog.dev/artifact/{slug}"`로 200 확인
- `meta.json`에 `slug`/`title`/`summary`/`visibility`/`version`/`publishedAt`을 기록한다

### 5. 반복 수정 (버전 스냅샷 → 갱신)

수정할 때마다 다음 순서를 지킨다:

1. **스냅샷**: 현재 `spec.json`을 `versions/v{N}.json`으로 복사 (N은 현재 버전+1, `meta.json`의 `version` 필드 갱신)
2. **편집**: spec 수정 후 로컬 검증 (`artifact-build`로 미리보기 재확인 — artifact 스킬 참조)
3. **갱신**: Firestore 최신본 덮어쓰기

```bash
cp ~/artifacts/{slug}/spec.json ~/artifacts/{slug}/versions/v{N}.json
# ... 편집 ...
node "$REPO/scripts/artifact.mjs" update --slug {slug} \
  --spec ~/artifacts/{slug}/spec.json [--title ...] [--visibility public|private]
```

### 6. 롤백

`versions/v{N}.json`을 `spec.json`으로 복사한 뒤 `update`로 Firestore에 반영한다.

## 관리 명령

```bash
SCRIPT="$REPO/scripts/artifact.mjs"   # REPO는 위 4단계와 동일
node "$SCRIPT" list                          # 목록 (html 제외)
node "$SCRIPT" get --slug {slug}             # html 포함 전체 조회
node "$SCRIPT" update --slug {slug} [--spec ...] [--title ...] [--visibility public|private]
node "$SCRIPT" delete --slug {slug}
```

수정 후 검증은 `get`으로 반영 확인. 사용자에게 "공개로 전환해줘" 요청이면 `update --visibility public`.

## 주의

- Firestore 인증정보는 전역 환경변수(`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_DATABASE_ID`)로 주입된다 — `~/.zshenv`에 설정되어 있으므로 별도 처리 불필요. `.env.local`이 있으면 dotenv가 로드하지만, 이미 설정된 전역 환경변수가 우선한다.
- 삭제는 즉시 반영된다 (캐시 없음).
- 배포 전에는 Vercel 수동 배포가 필요할 수 있다 — API/페이지 코드가 아직 프로덕션에 없으면 404일 수 있음. 이 경우 사용자에게 Vercel 배포를 요청한다.
- Firestore에는 버전 히스토리를 올리지 않는다 (비용 최소화). 히스토리는 로컬 `versions/`에만 존재.