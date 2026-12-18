---
name: artifact
description: Use when the user asks to "make an artifact", build a small web app/widget/demo/dashboard, or create a local page. json-render spec artifacts (19-component catalog incl. HtmlEmbed for custom html). Local-only and zero-dependency — produces a static HTML preview via the artifact-build CLI. Publishing/sharing is a separate skill (artifact-publish).
version: 2.7.0
---

# Artifact Authoring

사용자가 "아티팩트 만들어줘", "작은 앱/위젯/대시보드/데모 만들어줘", "로컬 페이지 만들어줘" 요청을 하면 이 스킬을 사용한다.
**이 스킬은 작성(authoring) 전담이다** — 로컬에서만 동작하고, 발행/공유는 하지 않는다. 공유 링크가 필요하면 `artifact-publish` 스킬을 사용한다.

## 핵심 원칙

- **모든 아티팩트는 spec이다.** 예전에는 spec/html 두 kind가 있었지만 지금은 폐지됐다.
  커스텀 html이 필요하면 별도 kind가 아니라 spec 안의 **HtmlEmbed 컴포넌트**(19개 카탈로그 중 하나)로 삽입한다.
  html만 있는 아티팩트도 "root가 HtmlEmbed인 spec"으로 표현한다.
- **무의존 기준선(zero-dependency baseline).** 스킬 + `artifact-renderer` 패키지만 있으면
  로컬 정적 html 산출물을 낼 수 있어야 한다. Firestore·서버·DB·tailwind는 선택 사항이다.
- **정적 우선(static-first).** spec → 정적 html 빌드가 기본 경로다. 발행은 그 뒤의 단계이며,
  필수/선택/제외는 `~/.config/artifact/config.json`의 `publish` 값으로 사용자가 정한다.

## 산출물 구조

- **로컬 작업 디렉터리**: `~/artifacts/{slug}/` — 모든 생성/수정은 여기서 이뤄진다
- **버전 스냅샷**: `~/artifacts/{slug}/versions/` — 수정 전 스냅샷 누적(롤백용), 로컬에만 존재

```
~/artifacts/{slug}/
├── spec.json         # 아티팩트 정의 (유일한 작업 파일)
├── versions/
│   └── v1.json       # 수정 전 스냅샷 누적
└── meta.json         # { "slug", "title", "summary" } — 선택
```

- html 아티팩트도 `spec.json` 하나로 표현한다 (`index.html` 별도 파일 불필요).
- `meta.json`의 `summary`는 1~2문장 요약 — 발행 시 사용한다.

## 워크플로

### 0. spec 우선 + 갭 판단 (작업 시작 전)

요구사항을 `references/spec-format.md`의 19개 컴포넌트에 매핑한다
(요약 지표→Stat, 표→DataTable, 차트→Chart, 흐름도→Mermaid, 입력/상태→TextInput/Select/Checkbox+setState 등).

- **갭이 있으면 카탈로그 확장을 먼저 검토한다** — 빠진 컴포넌트는 외부 저장소
  `artifact-renderer`(github.com/deokgoo/artifact-renderer)의 `src/artifactCatalog.ts` +
  `src/ArtifactSpecRenderer.tsx`에 추가하는 것이 정상 경로다 (예: doughnut 차트, HtmlEmbed 추가 사례).
- 커스텀 마크업·인터랙션 구간은 **HtmlEmbed**로 처리한다 — spec으로 표현 가능한 부분과
  html이 필요한 부분의 경계를 사용자에게 알리고 진행.
- 카탈로그 확장이 과하거나 즉시 필요하면, 해당 구간만 HtmlEmbed로 때우고 나중 확장을 검토한다.
- **HtmlEmbed는 마지막 선택이다.** 카탈로그가 표현 못 하는 기능적 필요(자유 레이아웃,
  canvas/애니메이션, 복잡한 인터랙션)일 때만 쓴다. 장식적 목적(그라디언트, 커스텀 색상,
  "히어로 같은 인상")은 사용 사유가 아니다 — 카탈로그 컴포넌트(Card/Stat/Badge/Text)가
  반응형·테마·높이를 자동 처리하므로 버그 여지가 없다.

### 1. spec 작성 → 데이터 → 검증

1. **컴포넌트 선택**: 요구사항을 카탈로그 컴포넌트에 매핑한 뒤 `~/artifacts/{slug}/spec.json`에 작성
   (형식은 `references/spec-format.md`)
2. **데이터 추가**: 실제 데이터를 spec에 채워 넣는다. 상태 바인딩이 필요하면 `state` + `$bindState` 사용
3. **검증**:
   - JSON 파싱 확인 (`node -e "JSON.parse(require('fs').readFileSync('spec.json'))"`)
   - 모든 props가 카탈로그 zod 스키마에 맞는지 대조 (spec-format.md의 props 표)
   - `artifact-build` 빌드 성공으로 검증 완결 — 빌드 시 spec이 zod 스키마로 검증된다.
     단, 검증 범위는 **구조적 오류**(스키마 불일치, 잘못된 child 참조 등)다. mermaid 문법,
     HtmlEmbed 내부 html 등 **의미적 오류는 빌드로 잡히지 않으므로** 해당 구간은 브라우저 확인이 필요하다.
   - **spec에 HtmlEmbed가 포함되면 발행 전 레이아웃 프로브가 필수다** — 390px 뷰포트에서
     브라우저 자동화로 측정해 pass/fail을 판정한다(인상이 아니라 수치로):
     ① 가로 오버플로 없음(`scrollWidth` ≤ 뷰포트 폭) ② iframe 높이 == 내부 콘텐츠 높이
     (고정 height로 잘림이면 fail) ③ 텍스트 블록이 판독 폭(140px) 미만으로 압축되지 않음.
     하나라도 fail이면 수정 후 재측정한다. 스크린샷은 근거로 선택 사항이다(비전 없는
     모델도 프로브는 텍스트 출력으로 판정되므로 검증 능력이 비전에 종속되지 않는다).
     브라우저 자동화 도구를 쓸 수 없는 환경이면 조용히 스킵하지 말고 **프로브 미수행**을
     명시적으로 보고하고 판단을 사용자에게 넘긴다.
     그 외 구간은 사용자 요청이나 렌더링 디버깅 시에만 브라우저 검증을 수행한다.

### 2. HtmlEmbed로 커스텀 html 삽입 (필요 시)

spec으로 표현 불가한 구간(자유 레이아웃, canvas/애니메이션, 복잡한 인터랙션)은 HtmlEmbed에 담는다:

```json
{
  "type": "HtmlEmbed",
  "props": {
    "html": "<!doctype html><html>...완성된 html 문서...</html>",
    "caption": "무엇을 보여주는 구간인지"
  }
}
```

- iframe은 `sandbox="allow-scripts"`(allow-same-origin 제외)로 렌더된다 — 보안상 부모 origin 접근 불가.
- **file:// 동작은 모드마다 다르다** — 정적 모드(기본)는 sandbox iframe srcdoc을 항상 출력한다.
  번들 모드(--bundle)는 file://에서 sandbox iframe이 생성되지 않아(브라우저 보안 제한) 인라인
  폴백(스크립트 미실행)으로 전환한다. 번들 모드에서 스크립트 동작까지 확인하려면 http(s)로 서빙한다.
- **부모 tailwind 토큰이 상속되지 않는다** — html 내부에서 `<style>`로 스타일을 자체 정의한다.
- **height는 생략한다** — postMessage 자동 조정. 고정 height(기본 400)는 좁은 뷰포트에서
  콘텐츠를 잘라낸다.
- **fluid 레이아웃이 필수다** — 다열은 좁은 뷰포트에서 적층/wrap된다(`flex-wrap`/media
  query). 고정 픽셀 폭 금지. 임베드 html의 레이아웃 버그는 빌드가 잡지 못하므로 이 규칙이
  1차 방어선이다.
- 무게 최소화: vanilla JS/CSS 우선, 외부 의존성은 CDN만, 인라인 `<style>`/`<script>` 허용.
- html만 있는 아티팩트도 root를 HtmlEmbed로 한 spec으로 작성한다.

### 3. 로컬 미리보기 (artifact-build CLI)

편집 결과를 정적 html로 빌드한다. `artifact-build`는 `artifact-renderer`
패키지의 전역 bin이다 — **어떤 프로젝트 cwd에서든 동작한다** (렌더러가 패키지 안에 사전
번들되어 있어 소비 프로젝트에 react/tailwind 설치가 불필요):

```bash
artifact-build --dir ~/artifacts/{slug}
# → ~/artifacts/_preview/{slug}.html 생성, { "preview": "...", "sizeKB": ... } 출력
```

전역 설치여야 한다. 없으면: `npm install -g artifact-renderer` (또는 로컬 소스:
`npm install -g ~/Documents/develop/artifact-renderer`).

개별 파일 빌드도 가능하다: `artifact-build --spec ~/artifacts/{slug}/spec.json [--out <html>]`
- 빌드 성공 = 구조적 오류 없음(스키마 검증 통과). 생성된 html은 사용자가 원할 때 브라우저(file://)로 연다.
- `--validate`: 검증 전용 모드(오류 시 exit 1). `--verbose`: 단계별 빌드 타이밍 출력.
- 렌더링 모드: **정적 렌더링이 기본**이다(출력에 React 번들 없음, 수십 KB). `$bindState` 폼 바인딩이나
  실시간 인터랙션이 필요할 때만 `--bundle`(~1MB)을 사용한다. 정적으로 렌더링할 수 없으면 빌드가 실패하고
  `--bundle`을 안내한다 — 조용한 폴백은 없다. `$bindState` 바인딩 폼 입력은 정적 모드에서 거부되며,
  표시 전용 폼 입력(리터럴 값)은 경고와 함께 정적 스냅샷으로 렌더링된다.
- **발행 핸드오프**: 발행(`artifact-publish` 스킬)을 할 계획이면 정적 빌드 산출물을 안정 경로에
  남긴다 — `artifact-build --spec ~/artifacts/{slug}/spec.json --out ~/artifacts/{slug}/build/index.html`.
  발행 스킬이 이 파일을 `--rendered-html`로 전달해 뷰어가 렌더러 번들 없이 서빙한다.
  정적 빌드가 거부된 spec은 build 산출물 없이 spec만 발행한다(뷰어는 클라이언트 렌더러로 폴백).
- 브라우저 검증(스크린샷·콘솔 확인)은 선택 사항 — 렌더링 이상을 디버깅하거나 사용자가 요청할 때만.
  단 HtmlEmbed 포함 시 390px 레이아웃 프로브(측정 기반 pass/fail)는 발행 전 필수(1.3 검증 참조).

### 4. 발행 (정책에 따름)

`~/.config/artifact/config.json`의 `publish` 값을 확인하고 정책 표에 따라 처리한다
(상세는 아래 "발행 정책" 섹션). `"required"`이면 빌드 직후 `artifact-publish` 스킬로 발행하고
URL을 보고해야 작업이 완결된다.

## 발행 정책 (사용자 토글)

발행 여부(필수/선택/제외)는 **설정 파일**로 결정한다 — 사용자가 직접 값을 바꿔 정책을 변경한다:

```json
// ~/.config/artifact/config.json
{ "publish": "optional" }
```

| 값 | 동작 |
|---|---|
| `"optional"` (기본, 파일 없으면 동일) | 빌드 후 완료. 발행은 사용자가 요청할 때만 `artifact-publish` 스킬로 진행 |
| `"required"` | 빌드 성공 후 **무조건** `artifact-publish` 스킬(또는 동급 CLI)로 발행하고 URL을 보고한다. 발행 수단이 없거나 실패하면 **작업 완결을 선언하지 않고** 오류와 원인을 보고한다 |
| `"never"` | 로컬 html로 완결. 발행 관련 단계를 언급하지 않는다 |

정책 확인은 워크플로 마지막(4단계)에서 한다. 파일이 없거나 파싱 불가면 `"optional"`로 간주하고
사용자에게 현재 설정을 한 줄로 알린다. `artifact-publish` 스킬이 설치되어 있지 않거나
config에 `cli`가 없으면 `"required"`일 때 `publish-init` 스킬(발행 설정 위저드)을 먼저 실행한다.

정책 값은 아래처럼 **안전하게** 읽는다 — 파일 없음/파싱 실패/잘못된 값이 스택 트레이스 없이
`optional`로 수렴해야 한다 (`artifact-publish` 스킬의 CLI 해석 스니펫은 반대로 실패 시 안내 후
종료한다 — 발행은 설정 문제를 사용자에게 알려야 하므로. 정책 읽기는 참고 값이라 수렴이 안전하다):

```bash
PUBLISH="$(node -e '
  const fs = require("fs");
  try {
    const cfg = JSON.parse(fs.readFileSync(process.env.HOME + "/.config/artifact/config.json", "utf8"));
    process.stdout.write(["optional", "required", "never"].includes(cfg.publish) ? cfg.publish : "optional");
  } catch { process.stdout.write("optional"); }
')"
```

## 발행 전 체크리스트

`references/design-guidelines.md` 하단의 체크리스트를 통과한다. 핵심:

- 모바일 대응 (viewport meta, 반응형 레이아웃)
- 타이포/색상이 디자인 토큰 기준을 따르는가
- 빈 상태/로딩/에러 상태 처리
- 다크 모드 고려
- 불필요한 외부 의존성 제거, 페이지 무게 확인

## 반복 수정 (버전 스냅샷)

수정할 때마다: 현재 `spec.json`을 `versions/v{N}.json`으로 복사(N은 현재 버전+1) → 편집 →
`artifact-build`로 재검증. 스냅샷은 로컬에만 유지한다(발행 어댑터에는 올리지 않음).

## 다음 단계

로컬 미리보기가 확정되면 발행 정책(`publish` 값)에 따라 처리한다: `"required"`면 즉시
`artifact-publish` 스킬로 발행, `"optional"`이면 사용자가 요청할 때만 발행, `"never"`면
이 스킬로 완결된다.