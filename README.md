# artifact-renderer

A JSON-spec artifact renderer built on [json-render](https://json-render.dev) (Vercel Labs). Renders a declarative JSON spec into native React UI using a 17-component catalog.

Extracted from the duckblog.dev artifact system — the same renderer that powers generative-UI artifacts produced by LLM-authored JSON specs.

## Install

```bash
npm install artifact-renderer @json-render/core @json-render/react react zod
# only if your specs use Mermaid/Chart components:
npm install mermaid chart.js
```

## Usage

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
  './node_modules/artifact-renderer/dist/**/*.js',
  // ...your existing content
]
```

`dark:` variants follow your project's `darkMode` setting (`class` or `media`).

## How it works

Three layers, from prompt to published page:

### 1. Agent skill (workflow)

An AI agent follows a fixed workflow to turn a request into a published artifact:

1. **Map** the request onto the 17-component catalog (metrics → Stat, tables → DataTable, charts → Chart, flows → Mermaid, inputs → TextInput/Select/Checkbox + `setState`)
2. **Author** a JSON spec (`spec.json`) — the catalog's zod schemas are the contract, so the LLM only produces schema-valid JSON
3. **Validate** — JSON parse check + props schema check before anything ships
4. **Publish** — the spec is stored as-is (Firestore in this project) and served at a stable URL
5. **Iterate** — every edit snapshots the previous version locally, then overwrites the latest copy remotely; rollback = restore a snapshot

If the request exceeds the catalog, the normal path is to extend the catalog (add a component here, republish) rather than fall back to raw HTML.

### 2. Artifact runtime (this package)

The renderer receives the spec JSON and produces native React UI:

- **No arbitrary code execution** — only schema-constrained JSON is rendered, so artifacts are safe to embed and share
- **Lazy loading** — Mermaid and Chart.js load only when those components actually appear in a spec
- **Dark mode** — styling uses Tailwind utility classes with `dark:` variants, following the host project's `darkMode` setting

### 3. json-render (engine)

The spec format and runtime are provided by [json-render](https://json-render.dev) (Vercel Labs). It handles:

- **Catalog definition** — `defineCatalog` registers components with zod props schemas; the same schemas validate LLM-generated specs
- **Spec traversal** — walks the `root`/`elements` tree and maps each node to the registered React component
- **State & events** — a state store seeded from the spec's `state` field; `setState` actions and prop expressions (`$state`, `$bindState`, `$cond`, …) wire inputs to UI updates without any glue code in the artifact itself

## Peer dependencies

- `react` >= 18
- `@json-render/core`, `@json-render/react` >= 0.23
- `zod` >= 3
- `mermaid`, `chart.js` (optional — only when using those components)

## License

MIT