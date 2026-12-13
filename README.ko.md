# artifact-renderer

[English](README.md) | **한국어**

선언적 JSON spec을 React UI([json-render](https://json-render.dev) 기반)로 렌더링하고, 단일 파일 정적 HTML 페이지로 빌드합니다. OpenCode 에이전트 스킬이 함께 제공되어 AI 에이전트가 아티팩트 작성을 끝까지 수행할 수 있습니다.

**하나의 저장소, 전부 포함:** 렌더러 라이브러리, `artifact-build` CLI(런타임 의존성 0, React 사전 번들), 에이전트 스킬.

## 빠른 시작

### AI 에이전트로 설치 (가장 쉬움)

아래 문장을 AI 에이전트(OpenCode, Claude Code, Cursor 등)에 붙여넣으면 나머지는 에이전트가 처리합니다:

> artifact-renderer를 설치해줘: `npm install -g artifact-renderer` 실행 → `cp -R "$(npm root -g)/artifact-renderer/skills/artifact" ~/.config/opencode/skill/`로 스킬 복사(에이전트별 스킬 디렉터리로 조정) → 테스트 아티팩트를 빌드해서 검증.

또는 직접 원라이너를 실행하세요:

```bash
npm install -g artifact-renderer && mkdir -p ~/.config/opencode/skill && cp -R "$(npm root -g)/artifact-renderer/skills/artifact" ~/.config/opencode/skill/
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
cp -R "$(npm root -g)/artifact-renderer/skills/artifact" ~/.config/opencode/skill/
# 선택 사항, 온라인 발행이 필요할 때만:
cp -R "$(npm root -g)/artifact-renderer/skills/artifact-publish" ~/.config/opencode/skill/
```

- `skills/artifact` — 작성 워크플로(spec → 로컬 정적 HTML). 로컬 전용, 자체 완결.
- `skills/artifact-publish` — 선택적 발행 어댑터([발행](#발행-선택사항) 참고). 온라인 공유가 필요 없다면 생략하세요.

복사 후 OpenCode를 재시작(또는 스킬 리로드)하세요. 그다음 에이전트에게 *"X에 대한 아티팩트 만들어줘"*라고만 말하면 됩니다.

### 3. 페이지 직접 빌드 (에이전트 없이)

```bash
artifact-build --spec spec.json --out preview.html
open preview.html
```

옵션은 `--help` 참고. 출력물은 모든 것이 인라인된 단일 HTML 파일입니다.

## CLI 상세

- **런타임 의존성 0.** React 렌더러는 패키지 빌드 시점에 CLI에 사전 번들되고 출력 HTML에 인라인됩니다. 런타임에는 Node 내장 모듈(`fs`, `path`, `os`, `url`)만 사용합니다.
- **Mermaid는 CDN에서 로드**됩니다(`mermaid@11.12.0`, jsdelivr 경유) — spec에 실제로 Mermaid 컴포넌트가 있을 때만. Mermaid 없는 아티팩트는 완전 오프라인.
- **HtmlEmbed**는 spec이 샌드박스 iframe(`srcdoc`, `allow-scripts` 전용)에 원시 HTML을 삽입할 수 있게 하며, 높이 자동 동기화를 지원합니다.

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

## 컴포넌트 카탈로그 (18종)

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
| Mermaid | 다이어그램 (필요 시 CDN 로드) |
| Chart | 라인/바 차트 (chart.js, 지연 로드) |
| HtmlEmbed | 샌드박스 iframe에 원시 HTML |

카탈로그를 벗어나는 요청이 필요하면, 원시 HTML로 후퇴하기보다 카탈로그를 확장하는 것(컴포넌트 추가 후 재빌드)이 지향점입니다. 다만 원시 HTML이 진정 올바른 도구인 경우가 있는데, 그게 HtmlEmbed의 용도입니다.

## 발행 (선택사항)

로컬 정적 HTML이 기본이자 완전한 출력입니다. 발행은 별도의 옵트인 단계로 `artifact-publish` 스킬이 담당하며, 이는 **어댑터**입니다: 기본 어댑터는 spec을 Firestore 기반 서버(duckblog.dev)에 전송하지만, 스킬은 다른 백엔드(다른 Firestore 프로젝트, git 레지스트리, 정적 호스팅 등)로 교체하는 방법도 문서화합니다. `skills/artifact-publish`를 설치하지 않아도 로컬 워크플로는 전혀 달라지지 않습니다.

### 발행 정책

발행을 필수로 할지, 선택으로 둘지, 건너뛸지는 사용자가 편집 가능한 단일 설정으로 제어됩니다:

```json
// ~/.config/artifact/config.json
{ "publish": "optional" }
```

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
  artifact-publish/  # 선택적 발행 어댑터 스킬
src/
  index.ts           # 라이브러리 진입점 (ArtifactSpecRenderer, artifactCatalog)
  cli.ts             # artifact-build CLI
  cliEntry.tsx       # 렌더러 번들 진입점 (CLI에 사전 번들됨)
  ArtifactSpecRenderer.tsx
  artifactCatalog.ts # 18개 컴포넌트의 zod 스키마
dist/                # 빌드 출력물 (npm에 게시)
```

## 개발

```bash
npm install
npm run build        # tsup (라이브러리 + cli + 렌더러 번들) + tailwind 스타일
npm link             # 또는: npm install -g . — CLI를 로컬에서 체험
```

CLI는 `dist/renderer-bundle.js`와 `dist/styles.css`를 HTML 출력에 인라인하며, `</script` / `</style` 리터럴을 이스케이프 처리해 인라인이 페이지를 깨뜨리는 일이 없도록 합니다.

## peer 의존성 (라이브러리 형태만 해당)

- `react` >= 18
- `@json-render/core`, `@json-render/react` >= 0.23
- `zod` >= 3
- `chart.js` (선택 — Chart 컴포넌트 사용 시에만; Mermaid는 CDN 로드)

## 라이선스

MIT