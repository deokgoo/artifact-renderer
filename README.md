# artifact-renderer

**English** | [한국어](README.ko.md)

**Raw HTML fails silently. A spec fails the build.**

When an AI writes raw HTML, a small mistake renders wrong and nobody notices until a human looks. Here the AI writes a declarative JSON spec against a fixed 22-component catalog instead: the spec is schema-validated at build time, so a malformed artifact fails the build with an error the agent can fix — instead of shipping broken. That matters most with local models, which drift from formats far more than frontier ones.

Render declarative JSON specs into React UI (via [json-render](https://json-render.dev)) and build them into single-file static HTML pages. Ships with agent skills so an AI agent can author artifacts end-to-end.

**One repo, everything included:** the renderer library, the `artifact-build` CLI (zero runtime dependencies for CLI execution, React pre-bundled), and the agent skills.

Background: [why I built artifact-renderer](https://duckblog.dev/blog/ai/why-i-built-artifact-renderer) (blog post in Korean).

![Demo artifact rendered to static HTML: spec is the source, HTML is a previewable cache](docs/demo.gif)

The screenshot above is itself an artifact — rendered from [`examples/demo.spec.json`](examples/demo.spec.json) into a single static HTML file (~26KB, `--credit` footer included). Rebuild it with `artifact-build --spec examples/demo.spec.json --credit`.

### What a failed build looks like

A spec with one wrong type — `Stat.value` must be a string, the model wrote a number:

```json
"stats": { "type": "Stat", "props": { "label": "Downloads", "value": 614, "hint": "last 7 days" } }
```

The build refuses, and says exactly where:

```text
Error: spec schema validation failed:
  - elements.stats.props.value: Invalid input: expected string, received number
Hint: Check that component types and props match the catalog schema.
```

Raw HTML would have rendered `614` just fine — and the next mistake, the one that actually breaks the page, would have shipped just as quietly. The spec is also diffable: review the JSON, not a wall of markup. And because the output is a standalone HTML file, you can share it or drop it into a blog post as-is. Add `--credit` if you want a small "Built with artifact-renderer" footer on shared pages (opt-in, off by default).

## Quick start

### Install with an AI agent (easiest)

Paste this into your AI agent (OpenCode, Claude Code, Cursor, Codex, …) and it will do the rest:

> Install artifact-renderer for me: run `npm install -g artifact-renderer`, then copy the skills from the package into your agent's skills directory (e.g. `~/.config/opencode/skill/` for OpenCode, `~/.claude/skills/` for Claude Code), then build a test artifact to verify.

Or run the one-liner yourself:

```bash
npm install -g artifact-renderer
# SKILLS_DIR = your agent's skills directory (e.g. ~/.config/opencode/skill, ~/.claude/skills)
mkdir -p "$SKILLS_DIR" && cp -R "$(npm root -g)/artifact-renderer/skills/artifact" "$SKILLS_DIR/"
```

After that, ask your agent: *"make an artifact about X"*.

### 1. Install the CLI

```bash
npm install -g artifact-renderer
```

To track the dev branch instead of the published release:

```bash
npm install -g github:deokgoo/artifact-renderer
```

The CLI needs nothing else — no project, no `node_modules`, no peer packages. It reads a spec and emits one self-contained `.html` file.

### 2. Install the agent skills (optional, for AI-agent workflows)

The skills ship inside the npm package:

```bash
cp -R "$(npm root -g)/artifact-renderer/skills/"* "$SKILLS_DIR/"
```

- `skills/artifact` — authoring workflow (spec → local static HTML). Local-only, self-contained.
- `skills/publish-init` — one-time setup wizard for online publishing (backend → CLI → config).
- `skills/artifact-publish` — publishing adapter; reads `~/.config/artifact/config.json` and publishes via your CLI.

After copying, restart your agent (or reload skills). Then just ask the agent: *"make an artifact about X"*.
To enable online publishing, ask the agent: *"set up artifact publishing"* (runs `publish-init`).

**Hermes Agent**: install the Hermes-adapted skill directly from this repo — it renders artifacts inline in the Hermes chat via the `::preview` directive:

```bash
hermes skills install deokgoo/artifact-renderer/hermes/artifact
```

Updating an earlier install? The hub lock can pin the old revision and block the
reinstall — add `--force` to refresh it:
`hermes skills install deokgoo/artifact-renderer/hermes/artifact --force`

### 3. Build a page manually (no agent needed)

Save a minimal spec as `spec.json`:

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

Then build it and open the result in your browser:

```bash
artifact-build --spec spec.json --out preview.html
# {"preview":"preview.html","sizeKB":18,"validated":true,"mode":"static","warnings":0}
```

That spec builds to a single self-contained HTML file of about 18KB (static rendering, no React bundle). See `--help` for options.

A spec may also set optional top-level `lang` (the page's `<html lang>`, default `en`) and `title` (the page `<title>`, default `Artifact — {spec file name}`).

## CLI details

- **Zero runtime dependencies (CLI only).** The React renderer is pre-bundled into the CLI package at build time, but it is inlined into the output HTML only in `--bundle` mode; the default static output contains no React. Only Node built-ins (`fs`, `path`, `os`, `url`) are used at runtime. The library entry point (`import ... from 'artifact-renderer'`) declares `react`, `@json-render/core`, `@json-render/react`, and `zod` as *optional* peer dependencies — install them only when using the library form; the CLI never needs them.
- **Mermaid is loaded from CDN** (`mermaid@11.12.0` via jsdelivr) only when a spec actually contains a Mermaid component. Artifacts without Mermaid are fully offline.
- **`artifact-build contract [ComponentName]`** prints the component contract as JSON, derived from the catalog zod schemas — agents read the installed version's contract instead of a copied table, so docs cannot drift from the schema.
- **Editorial length warnings.** Over-long titles/labels/messages (e.g. a Card title over 80 chars) build with a warning, not an error — a soft guardrail against rambling agent output.
- **HtmlEmbed** lets a spec embed raw HTML in a sandboxed iframe (`srcdoc`, `allow-scripts` only), with automatic height sync.

### Rendering modes

- **Static rendering (default).** The output HTML contains no React bundle — only Tailwind CSS and statically rendered markup are inlined. Measured on a typical spec: ~22KB static vs ~981KB bundled. Charts render as build-time SVG; Mermaid emits a `<pre>` fallback with the original chart text plus a CDN bootstrap script (the original stays visible if the CDN fails).
- **`--bundle` (interactive mode).** Inlines the React bundle (~1MB) and renders at runtime in the browser. Use it for artifacts that need state coupling (`$bindState` form bindings) or real-time interactivity.
- **No silent fallback.** When static rendering is not possible, the build fails with guidance to use `--bundle`. Form inputs with `$bindState` bindings are rejected in static mode (they work with `--bundle`), and so are `watch` state watchers. Display-only form inputs (literal values) render as static snapshots with a warning. Button `press` / LinkButton `click` events are dead code in static mode and are logged as warnings (LinkButton's `href` still works).
- **Determinism.** Same spec + same renderer version → byte-identical output (unless the spec sets `title`, the page title is derived from the spec file name, so the file name must match too).
- **Spec embedding & extraction.** The output HTML embeds the normalized spec in `<script type="application/json" id="artifact-renderer-spec" data-version="..." data-sha256="...">`. `artifact-build --extract-spec <html> [--out <spec.json>]` extracts it with sha256 integrity verification and full re-validation (version mismatch → warn and continue, schema violation → reject).

## Library usage (React apps)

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

The spec format follows json-render conventions: a `root` element id plus an `elements` map of `{ type, props, children }` nodes. Optional top-level `state` enables input components (TextInput/Select/Checkbox) bound through the built-in `setState` action.

Styling uses Tailwind utility classes (including `dark:` variants). Add the package to your Tailwind `content` globs:

```js
// tailwind.config.js
content: [
  './node_modules/artifact-renderer/dist/**/*.js',
  // ...your existing content
]
```

Props are defined as zod schemas in `artifactCatalog` (exported), so you can validate LLM-generated specs before rendering.

## Component catalog (22)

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
| Code | code block, optional diff line colouring (`diff: true`) and line numbers |
| Checklist | status checklist (done/doing/todo/blocked/dropped) |
| Decision | decision record: question, options with pros/cons, chosen option |
| Mermaid | diagram (loaded from CDN on demand) |
| Chart | line/bar/doughnut chart (build-time SVG in static mode; chart.js lazy-loaded in --bundle mode) |
| HtmlEmbed | raw HTML in a sandboxed iframe |

If a request exceeds the catalog, the intended path is to extend the catalog (add a component, rebuild) rather than fall back to raw HTML — except when raw HTML is genuinely the right tool, which is what HtmlEmbed is for.

## Publishing (optional)

Local static HTML is the default and complete output. Publishing is a separate, opt-in step: the `artifact-publish` skill reads your config and publishes via **your own CLI** (any backend — a Firestore-backed server, a git registry, static hosting, …). Run the `publish-init` wizard once ("set up artifact publishing") and nothing else changes. See [docs/publishing-adapter.md](docs/publishing-adapter.md) for the CLI contract.

### Publish config

All publishing settings live in a single user-editable file:

```json
// ~/.config/artifact/config.json
{
  "publish": "optional",
  "cli": "~/.config/artifact/publish.mjs",
  "urlBase": "https://your-domain/artifact"
}
```

| Key | Meaning |
|---|---|
| `publish` | Policy: `optional` (default; also when the file is missing) / `required` / `never` |
| `cli` | Publishing CLI path (`ARTIFACT_PUBLISH_CLI` env var takes precedence) |
| `urlBase` | Base URL of published artifacts; used as `{urlBase}/{slug}` when the CLI doesn't return a URL |

### Publish policy

| Value | Behavior |
|---|---|
| `"optional"` (default; also used when the file is missing) | Build finishes locally; publishing happens only on request via the `artifact-publish` skill |
| `"required"` | After a successful build the agent must publish and report the URL; if no publishing backend is available it must report the failure instead of declaring the task done |
| `"never"` | Local HTML is the final output; publishing steps are skipped entirely |

The policy is enforced at the agent-skill level (the `artifact` skill reads it as its final workflow step); the `artifact-build` CLI itself stays backend-agnostic to preserve the zero-dependency baseline.

## Repository layout

```
skills/
  artifact/          # authoring skill (steps: spec → local HTML)
  publish-init/      # one-time publishing setup wizard
  artifact-publish/  # publishing adapter (config-driven)
docs/
  publishing-adapter.md     # CLI contract for custom publishing backends
  publishing-adapter.ko.md  # Korean version
src/
  index.ts           # library entry (ArtifactSpecRenderer, artifactCatalog)
  cli.ts             # artifact-build CLI
  cliEntry.tsx       # renderer bundle entry (pre-bundled into the CLI, --bundle mode)
  ArtifactSpecRenderer.tsx
  artifactCatalog.ts # zod schemas for the 22 components
  contract.ts        # catalog-derived component contract (artifact-build contract)
  staticRenderer.ts  # build-time static HTML renderer (default mode)
  staticChart.ts     # build-time Chart → SVG rendering
dist/                # build output (published to npm)
```

## Development

```bash
npm install
npm run build        # tsup (library + cli + renderer bundle) + tailwind styles
npm link             # or: npm install -g . — try the CLI locally
```

The CLI inlines `dist/styles.css` into every HTML output, plus `dist/renderer-bundle.js` in `--bundle` mode only, escaping `</script` / `</style` literals so inlining can't break the page.

### Version bump

Never edit `package.json` / `package-lock.json` versions by hand — that is how the 0.1.5 lockfile drift (root still at 0.1.4) happened. Use npm so both files stay in sync:

```bash
npm version patch   # or minor / major — updates package.json + package-lock.json, creates a git tag
npm publish
git push --follow-tags
```

## Peer dependencies (library form only)

All peer dependencies are optional (`peerDependenciesMeta.optional: true`) — package managers do not install them automatically, and the CLI works without any of them. Install what you need when using the library form:

- `react` >= 18
- `@json-render/core`, `@json-render/react` >= 0.23
- `zod` >= 3
- `chart.js` (only in --bundle mode when using Chart components; static mode renders Chart as build-time SVG. Mermaid is CDN-loaded)

## License

MIT