# artifact-renderer

[English](README.md) | **한국어**

**Raw HTML fails silently. A spec fails the build.**
(raw HTML은 조용히 깨지고, spec은 빌드에서 걸립니다.)

AI가 raw HTML을 쓰면 작은 실수가 잘못 렌더링되고, 사람이 보기 전까지 아무도 모릅니다. 여기서는 AI가 고정된 22종 컴포넌트 카탈로그에 맞춰 선언적 JSON spec을 쓰고, spec은 빌드 시점에 스키마 검증을 거칩니다. 잘못된 아티팩트는 깨진 채로 나가는 대신, 에이전트가 고칠 수 있는 에러와 함께 빌드가 실패합니다. 형식을 자주 어기는 로컬 모델에서 특히 중요합니다.

선언적 JSON spec을 React UI([json-render](https://json-render.dev) 기반)로 렌더링하고, 단일 파일 정적 HTML 페이지로 빌드합니다. 에이전트 스킬이 함께 제공되어 AI 에이전트가 아티팩트 작성을 끝까지 수행할 수 있습니다.

**하나의 저장소, 전부 포함:** 렌더러 라이브러리, `artifact-build` CLI(CLI 실행 기준 런타임 의존성 0, React 사전 번들), 에이전트 스킬.

배경 글: [artifact-renderer를 만든 이유](https://duckblog.dev/blog/ai/why-i-built-artifact-renderer) (한국어 블로그 글).

![정적 HTML로 렌더링된 데모 아티팩트: spec이 원본, HTML은 미리보기 가능한 캐시](docs/demo.gif)

위 스크린샷 자체가 아티팩트입니다 — [`examples/demo.spec.json`](examples/demo.spec.json)을 단일 정적 HTML 파일(약 26KB, `--credit` 푸터 포함)로 렌더링한 결과입니다. `artifact-build --spec examples/demo.spec.json --credit`으로 다시 빌드할 수 있습니다.

### 빌드가 실패하면 이렇게 보입니다

타입 하나가 틀린 spec — `Stat.value`는 문자열이어야 하는데 모델이 숫자를 썼습니다:

```json
"stats": { "type": "Stat", "props": { "label": "Downloads", "value": 614, "hint": "last 7 days" } }
```

빌드는 거부하고, 어디가 틀렸는지 정확히 말합니다:

```text
Error: spec schema validation failed:
  - elements.stats.props.value: Invalid input: expected string, received number
Hint: Check that component types and props match the catalog schema.
```

raw HTML이었다면 `614`는 멀쩡히 렌더링됐을 겁니다 — 그리고 정작 페이지를 깨는 다음 실수도 똑같이 조용히 나갔겠죠. spec은 diff도 쉽습니다. 마크업 벽이 아니라 JSON을 리뷰하면 됩니다. 산출물이 standalone HTML이라 그대로 공유하거나 블로그에 넣을 수도 있습니다. 공유 페이지에 작은 "Built with artifact-renderer" 푸터를 넣고 싶으면 `--credit`을 붙이세요 (opt-in, 기본 꺼짐).

## 빠른 시작

### AI 에이전트로 설치 (가장 쉬움)

아래 문장을 AI 에이전트(OpenCode, Claude Code, Cursor, Codex 등)에 붙여넣으면 나머지는 에이전트가 처리합니다:

> artifact-renderer를 설치해줘: `npm install -g artifact-renderer` 실행 → 패키지의 스킬을 현재 에이전트의 스킬 디렉터리로 복사(예: OpenCode는 `~/.config/opencode/skill/`, Claude Code는 `~/.claude/skills/`) → 테스트 아티팩트를 빌드해서 검증.

또는 직접 원라이너를 실행하세요:

```bash
npm install -g artifact-renderer
# SKILLS_DIR = 사용 중인 에이전트의 스킬 디렉터리 (예: ~/.config/opencode/skill, ~/.claude/skills)
mkdir -p "$SKILLS_DIR" && cp -R "$(npm root -g)/artifact-renderer/skills/artifact" "$SKILLS_DIR/"
```

이후 에이전트에게 이렇게 말하면 됩니다: *"X에 대한 아티팩트 만들어줘"*.

### 1. CLI 설치

```bash
npm install -g artifact-renderer
```

개발 브랜치를 추적하려면(공개 릴리스 대신):

```bash
npm install -g github:deokgoo/artifact-renderer
```

CLI는 그 외 어떤 것도 필요로 하지 않습니다 — 프로젝트도, `node_modules`도, peer 패키지도 없습니다. spec을 읽어 자체 완결된 `.html` 파일 하나를 출력합니다.

### 2. 에이전트 스킬 설치 (선택, AI 에이전트 워크플로용)

스킬은 npm 패키지 안에 함께 배포됩니다:

```bash
cp -R "$(npm root -g)/artifact-renderer/skills/"* "$SKILLS_DIR/"
```

- `skills/artifact` — 작성 워크플로(spec → 로컬 정적 HTML). 로컬 전용, 자체 완결.
- `skills/publish-init` — 온라인 발행 최초 1회 설정 위저드(백엔드 → CLI → config).
- `skills/artifact-publish` — 발행 어댑터. `~/.config/artifact/config.json`을 읽어 본인 CLI로 발행.

복사 후 에이전트를 재시작(또는 스킬 리로드)하세요. 그다음 에이전트에게 *"X에 대한 아티팩트 만들어줘"*라고만 말하면 됩니다.
온라인 발행을 켜려면 에이전트에게 *"아티팩트 발행 설정해줘"*라고 말하면 됩니다(`publish-init` 실행).

### 3. 페이지 직접 빌드 (에이전트 없이)

최소 spec을 `spec.json`으로 저장하세요:

```json
{
  "root": "page",
  "elements": {
    "page": { "type": "Stack", "props": { "gap": 16 }, "children": ["title", "intro", "card"] },
    "title": { "type": "Text", "props": { "content": "Hello, artifact", "variant": "h1" } },
    "intro": { "type": "Text", "props": { "content": "A declarative JSON spec, rendered to a single static HTML file.", "variant": "body" } },
    "card": { "type": "Card", "props": { "title": "At a glance" }, "children": ["stat", "badge"] },
    "stat": { "type": "Stat", "props": { "label": "Components", "value": "22" } },
    "badge": { "type": "Badge", "props": { "label": "static by default", "tone": "success" } }
  }
}
```

그다음 빌드하고 결과물을 브라우저에서 열면 됩니다:

```bash
artifact-build --spec spec.json --out preview.html
# {"preview":"preview.html","sizeKB":18,"validated":true,"mode":"static","warnings":0}
```

위 spec은 약 18KB의 자체 완결 단일 HTML 파일로 빌드됩니다(정적 렌더링, React 번들 없음). 옵션은 `--help` 참고.

spec 최상위에 선택 필드 `lang`(페이지 `<html lang>`, 기본 `en`)과 `title`(페이지 `<title>`, 기본 `Artifact — {spec 파일명}`)도 지정할 수 있습니다.

## CLI 상세

- **런타임 의존성 0 (CLI 한정).** React 렌더러는 패키지 빌드 시점에 CLI 패키지에 사전 번들되지만, 출력 HTML에 인라인되는 것은 `--bundle` 모드일 때만입니다. 기본 정적 출력에는 React가 들어가지 않습니다. 런타임에는 Node 내장 모듈(`fs`, `path`, `os`, `url`)만 사용합니다. 라이브러리 진입점(`import ... from 'artifact-renderer'`)은 `react`, `@json-render/core`, `@json-render/react`, `zod`를 선택(optional) peer dependency로 선언합니다 — 라이브러리 형태를 쓸 때만 설치하면 되고, CLI는 이를 전혀 요구하지 않습니다.
- **Mermaid는 CDN에서 로드**됩니다(`mermaid@11.12.0`, jsdelivr 경유) — spec에 실제로 Mermaid 컴포넌트가 있을 때만. Mermaid 없는 아티팩트는 완전 오프라인.
- **HtmlEmbed**는 spec이 샌드박스 iframe(`srcdoc`, `allow-scripts` 전용)에 원시 HTML을 삽입할 수 있게 하며, 높이 자동 동기화를 지원합니다.

### 렌더링 모드

- **정적 렌더링 (기본).** 출력 HTML에 React 번들이 들어가지 않는다 — Tailwind CSS와 정적으로 렌더링된 마크업만 인라인된다. typical spec 기준 실측: 정적 ~22KB vs 번들 ~981KB. Chart는 빌드 시점 SVG로, Mermaid는 원문 차트 텍스트 `<pre>` 폴백 + CDN 부트스트랩 스크립트로 렌더링된다(CDN 실패 시에도 원문이 보인다).
- **`--bundle` (인터랙티브 모드).** React 번들(~1MB)을 인라인해 브라우저에서 런타임 렌더링한다. 상태 연동(폼 입력의 `$bindState` 바인딩)이나 실시간 인터랙션이 필요한 아티팩트에 사용한다.
- **조용한 폴백 없음.** 정적으로 렌더링할 수 없으면 빌드가 실패하고 `--bundle` 사용을 안내한다. `$bindState` 바인딩 폼 입력과 `watch` 상태 감시자는 정적 모드에서 거부된다(`--bundle`에서는 동작). 표시 전용 폼 입력(리터럴 값)은 경고와 함께 정적 스냅샷으로 렌더링된다. Button `press` / LinkButton `click` 이벤트는 정적 모드에서 죽은 코드이므로 경고가 기록된다(LinkButton의 `href`는 정적에서도 동작).
- **결정성.** 동일 spec + 동일 렌더러 버전 → 바이트 동일 출력(spec에 `title`이 없으면 페이지 제목은 spec 파일명에서 파생되므로 파일명까지 동일해야 한다).
- **spec 임베드/추출.** 출력 HTML은 정규화 spec을 `<script type="application/json" id="artifact-renderer-spec" data-version="..." data-sha256="...">`에 임베드한다. `artifact-build --extract-spec <html> [--out <spec.json>]`으로 sha256 무결성 검증 + 전체 재검증을 거쳐 추출한다(버전 불일치 → 경고 후 계속, 스키마 위반 → 거부).

## 라이브러리 사용법 (React 앱)

```bash
npm install artifact-renderer @json-render/core @json-render/react react zod
```

```tsx
'use client';
import { ArtifactSpecRenderer } from 'artifact-renderer';

const spec = {
  root: 'page',
  elements: {
    page: { type: 'Stack', props: { gap: 16 }, children: ['hero'] },
    hero: { type: 'Text', props: { content: 'Hello', variant: 'h1' } },
  },
};

export function MyArtifact() {
  return <ArtifactSpecRenderer spec={spec} />;
}
```

spec 형식은 json-render 관례를 따릅니다: `root` 요소 id와 `{ type, props, children }` 노드들의 `elements` 맵. 최상위 `state`를 추가하면 내장 `setState` 액션으로 바인딩되는 입력 컴포넌트(TextInput/Select/Checkbox)를 사용할 수 있습니다.

스타일은 Tailwind 유틸리티 클래스(`dark:` 변형 포함)를 사용합니다. Tailwind `content` 글로브에 패키지를 추가하세요:

```js
// tailwind.config.js
content: [
  './node_modules/artifact-renderer/dist/**/*.js',
  // ...기존 content
]
```

props는 export된 `artifactCatalog`에 zod 스키마로 정의되어 있으므로, LLM이 생성한 spec을 렌더링 전에 검증할 수 있습니다.

## 컴포넌트 카탈로그 (22종)

| 컴포넌트 | 용도 |
|---|---|
| Stack | 세로/가로 배치 컨테이너 |
| Card | 제목 있는 컨테이너 |
| Text | 텍스트 (h1/h2/h3/body/caption/muted/code) |
| Button | 클릭 가능한 버튼 (`press` 이벤트) |
| TextInput / Textarea / Select / Checkbox | 상태 바인딩 입력 |
| Badge | 상태 라벨 |
| Stat | 지표 강조 (라벨 + 값) |
| Alert | 강조 메시지 (info/success/warning/danger) |
| ProgressBar | 진행 표시 |
| Divider | 구분선 |
| Image | 이미지 + 캡션 |
| LinkButton | 외부 링크 버튼 |
| DataTable | 테이블 (columns + string[][]) |
| Code | 코드 블록, diff 줄 색상(`diff: true`)·줄 번호 선택 |
| Checklist | 상태 체크리스트 (done/doing/todo/blocked/dropped) |
| Decision | 결정 기록: 질문, 장단점 있는 선택지, 채택안 표시 |
| Mermaid | 다이어그램 (필요 시 CDN 로드) |
| Chart | 라인/바/도넛 차트 (정적 모드는 빌드 시점 SVG, --bundle 모드는 chart.js 지연 로드) |
| HtmlEmbed | 샌드박스 iframe에 원시 HTML |

카탈로그를 벗어나는 요청이 필요하면, 원시 HTML로 후퇴하기보다 카탈로그를 확장하는 것(컴포넌트 추가 후 재빌드)이 지향점입니다. 다만 원시 HTML이 진정 올바른 도구인 경우가 있는데, 그게 HtmlEmbed의 용도입니다.

## 발행 (선택사항)

로컬 정적 HTML이 기본이자 완전한 출력입니다. 발행은 별도의 옵트인 단계로, `artifact-publish` 스킬이 config를 읽고 **본인이 만든 CLI**를 통해 발행합니다(백엔드는 자유 — Firestore 기반 서버, git 레지스트리, 정적 호스팅 등). `publish-init` 위저드를 한 번 실행("아티팩트 발행 설정해줘")하면 그 외 워크플로는 전혀 달라지지 않습니다. CLI 계약 명세는 [docs/publishing-adapter.ko.md](docs/publishing-adapter.ko.md) 참고 (영어판: [docs/publishing-adapter.md](docs/publishing-adapter.md)).

### 발행 설정

발행 관련 설정은 모두 단일 파일에 모입니다:

```json
// ~/.config/artifact/config.json
{
  "publish": "optional",
  "cli": "~/.config/artifact/publish.mjs",
  "urlBase": "https://your-domain/artifact"
}
```

| 키 | 의미 |
|---|---|
| `publish` | 정책: `optional`(기본, 파일 없으면 동일) / `required` / `never` |
| `cli` | 발행 CLI 경로 (`ARTIFACT_PUBLISH_CLI` 환경변수가 우선) |
| `urlBase` | 발행본 서빙 기본 URL. CLI가 url을 반환하지 않으면 `{urlBase}/{slug}`로 조립 |

### 발행 정책

| 값 | 동작 |
|---|---|
| `"optional"` (기본, 파일이 없을 때도 동일) | 빌드는 로컬에서 완료; 발행은 `artifact-publish` 스킬로 요청할 때만 수행 |
| `"required"` | 빌드 성공 후 에이전트가 발행하고 URL을 보고해야 함; 발행 백엔드가 없으면 작업 완료 선언 대신 실패를 보고 |
| `"never"` | 로컬 HTML이 최종 출력; 발행 단계는 완전히 건너뜀 |

정책은 에이전트 스킬 수준에서 강제됩니다(`artifact` 스킬이 최종 워크플로 단계로 읽음); `artifact-build` CLI 자체는 의존성 0 기준을 유지하기 위해 백엔드 중립을 유지합니다.

## 저장소 구조

```
skills/
  artifact/          # 작성 스킬 (단계: spec → 로컬 HTML)
  publish-init/      # 발행 최초 설정 위저드
  artifact-publish/  # 발행 어댑터 (config 기반)
docs/
  publishing-adapter.md     # 커스텀 발행 백엔드용 CLI 계약 명세 (영어)
  publishing-adapter.ko.md  # 한국어판
src/
  index.ts           # 라이브러리 진입점 (ArtifactSpecRenderer, artifactCatalog)
  cli.ts             # artifact-build CLI
  cliEntry.tsx       # 렌더러 번들 진입점 (CLI에 사전 번들됨, --bundle 모드)
  ArtifactSpecRenderer.tsx
  artifactCatalog.ts # 22개 컴포넌트의 zod 스키마
  staticRenderer.ts  # 빌드 시점 정적 HTML 렌더러 (기본 모드)
  staticChart.ts     # 빌드 시점 Chart → SVG 렌더링
dist/                # 빌드 출력물 (npm에 게시)
```

## 개발

```bash
npm install
npm run build        # tsup (라이브러리 + cli + 렌더러 번들) + tailwind 스타일
npm link             # 또는: npm install -g . — CLI를 로컬에서 체험
```

CLI는 모든 HTML 출력에 `dist/styles.css`를 인라인하고, `dist/renderer-bundle.js`는 `--bundle` 모드에서만 인라인하며, `</script` / `</style` 리터럴을 이스케이프 처리해 인라인이 페이지를 깨뜨리는 일이 없도록 합니다.

### 버전 업

`package.json` / `package-lock.json`의 버전을 손으로 수정하지 않는다 — 0.1.5에서 lockfile 루트 버전이 0.1.4에 머무는 어긋남이 이렇게 발생했다. 두 파일이 함께 동기화되는 npm 명령을 사용한다:

```bash
npm version patch   # 또는 minor / major — package.json + package-lock.json 갱신, git 태그 생성
npm publish
git push --follow-tags
```

## peer 의존성 (라이브러리 형태만 해당)

모든 peer 의존성은 선택(optional)입니다(`peerDependenciesMeta.optional: true`) — 패키지 매니저가 자동 설치하지 않으며, CLI는 peer 의존성 없이도 동작합니다. 라이브러리 형태를 쓸 때 필요한 것만 설치하세요:

- `react` >= 18
- `@json-render/core`, `@json-render/react` >= 0.23
- `zod` >= 3
- `chart.js` (--bundle 모드에서 Chart 컴포넌트 사용 시에만; 정적 모드는 빌드 시점 SVG. Mermaid는 CDN 로드)

## 라이선스

MIT