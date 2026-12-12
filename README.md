# duck-artifact-renderer

A JSON-spec artifact renderer built on [json-render](https://json-render.dev) (Vercel Labs). Renders a declarative JSON spec into native React UI using a 17-component catalog.

Extracted from the [duckblog.dev](https://duckblog.dev) artifact system — the same renderer that powers generative-UI artifacts produced by LLM-authored JSON specs.

## Install

```bash
npm install duck-artifact-renderer @json-render/core @json-render/react react zod
# only if your specs use Mermaid/Chart components:
npm install mermaid chart.js
```

## Usage

```tsx
'use client';
import { ArtifactSpecRenderer } from 'duck-artifact-renderer';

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

The spec format follows json-render conventions: a `root` element id plus an `elements` map of `{ type, props, children }` nodes. Optional top-level `state` enables input components (TextInput/Select/Checkbox) bound through the built-in `setState` action.

## Component catalog (17)

| Component | Purpose |
|---|---|
| Stack | vertical/horizontal layout container |
| Card | titled container |
| Text | text (h1/h2/h3/body/caption/muted/code) |
| Button | clickable button (`press` event) |
| TextInput / Textarea / Select / Checkbox | inputs with state binding |
| Badge | status label |
| Stat | metric highlight (label + value) |
| Alert | emphasis message (info/success/warning/danger) |
| ProgressBar | progress indicator |
| Divider | horizontal rule |
| Image | image + caption |
| LinkButton | external link button |
| DataTable | table (columns + string[][]) |
| Mermaid | diagram (lazy-loaded) |
| Chart | line/bar chart (lazy-loaded) |

Props are defined as zod schemas in `artifactCatalog` (exported), so you can validate LLM-generated specs before rendering.

## Tailwind

The renderer is styled with Tailwind utility classes (including `dark:` variants). Add the package to your Tailwind `content` globs:

```js
// tailwind.config.js
content: [
  './node_modules/duck-artifact-renderer/dist/**/*.js',
  // ...your existing content
]
```

`dark:` variants follow your project's `darkMode` setting (`class` or `media`).

## Peer dependencies

- `react` >= 18
- `@json-render/core`, `@json-render/react` >= 0.23
- `zod` >= 3
- `mermaid`, `chart.js` (optional — only when using those components)

## License

MIT

## 한국어

duckblog.dev 아티팩트 시스템에서 추출한 json-render 기반 spec 렌더러입니다. LLM이 생성한 JSON spec을 17개 컴포넌트 카탈로그로 네이티브 렌더링하며, tailwind 유틸리티 클래스로 스타일링됩니다(다크모드 지원). 소비 프로젝트는 tailwind content에 dist glob을 추가해야 합니다.