# Artifact spec format

> Korean version: [spec-format.ko.md](spec-format.ko.md) — agents auto-load only `SKILL.md`; this reference is read on demand, and the Korean file is reference-only.

Documents the storage format, catalog schema, and known pitfalls of json-render spec artifacts.
Source: `src/artifactCatalog.ts` (catalog) and `src/ArtifactSpecRenderer.tsx` (renderer) in the external
`artifact-renderer` repository (github.com/deokgoo/artifact-renderer).
duck-blog consumes this package as a dependency.

## 1. Spec top-level structure

```json
{
  "root": "page",
  "lang": "en",
  "title": "Artifact — page",
  "state": { "count": 0 },
  "elements": {
    "page": {
      "type": "Stack",
      "props": { "gap": 16 },
      "children": ["hero", "section1"]
    },
    "hero": { "type": "Text", "props": { "content": "Title", "variant": "h1" } }
  }
}
```

- `root`: id of the starting element
- `elements`: an `id → node` dictionary. `children` holds only id references (a graph). The same node can be reused.
- `state`: initialState. Optional.
- `lang`: optional. Language tag for the built html document (e.g. `"en"`, `"ko"`). Defaults to `"en"` when omitted;
  set it to match the artifact's content language.
- `title`: optional. Document title of the built html. Defaults to `"Artifact — {name}"` when omitted
  (`{name}` is the artifact name derived from the spec file/directory).
- A node is `type` (catalog component name) + `props` + optional `children` (only components with a slot).

## 2. State binding

- Two-way binding in props: `{ "$bindState": "/path" }` (e.g. `value: { "$bindState": "/count" }`)
- The built-in `setState` action takes `statePath` / `value` params.
- Bindable components: TextInput (`value`), Textarea (`value`), Select (`value`), Checkbox (`checked`).
- `$bindState`-bound form inputs and `watch` state watchers need a live runtime, so static mode
  (the default) **rejects** them at build time and points to `--bundle`. There is no silent fallback.
  Display-only form inputs (literal values) render as a static snapshot with a warning.

## 3. Catalog — props schema for the 22 components

> The table below is a summary. The authoritative, version-matched contract is
> `artifact-build contract [ComponentName]` (JSON Schema derived from the catalog) —
> run it when a prop is unclear instead of guessing.

| Component | props | Notes |
|---|---|---|
| Stack | direction(vertical/horizontal, default vertical), gap(0–64, default 12), align, justify, wrap, padding | Has slot. The default for all layout |
| Card | title?, subtitle? | Has slot |
| Text | content(required), variant(h1/h2/h3/body/caption/muted/code, default body) | code is a pre block (preserves line breaks) |
| Button | label(required), variant(primary/secondary/ghost/danger), size(sm/md), disabled | Bind an action to press |
| TextInput | label?, placeholder?, value($bindState), type(text/number/email/url/date) | |
| Textarea | label?, placeholder?, value($bindState), rows(2–20, default 4) | |
| Select | label?, value($bindState), options(string[] or {label,value}[]) | |
| Checkbox | label(required), checked($bindState) | |
| Badge | label(required), tone(default/info/success/warning/danger) | |
| Stat | label(required), value(string), hint? | |
| Alert | tone(info/success/warning/danger), title?, message(required) | Has slot |
| ProgressBar | value(≥0), max(default 100), label? | |
| Divider | (none) | |
| Image | src(required), alt, caption? | |
| LinkButton | href(required), label(required), variant(primary/secondary/ghost) | |
| DataTable | columns(string[]), rows(**string[][]**) | ⚠️ pitfall 1 |
| Code | code(required), title?, language?, diff?, lineNumbers? | diff colours +/-/@@ lines; no syntax highlighting |
| Checklist | title?, items({text, state(done/doing/todo/blocked/dropped), note?}[], 1–20) | Report status lists |
| Decision | question(required), options({label, pros?, cons?, chosen?}[], 2–4), decision?, rationale? | At most one option chosen |
| Mermaid | chart(mermaid source), caption? | ⚠️ pitfall 2. Loaded from CDN — only artifacts using this component need network |
| Chart | type(line/bar/doughnut), labels(string[]), series({label,data,color?}[]), horizontal?, colorByValue?, cutout?, ySuffix?, height?, caption? | Static mode renders build-time SVG (no network); --bundle mode lazy-loads chart.js. colorByValue: green/red by value sign for a single bar series. doughnut: single series, labels=segments, cutout=center hole (default "62%") |
| HtmlEmbed | html(required, complete html document), height?(100–2000), title?, caption? | Sandboxed iframe (srcdoc, allow-scripts only). Parent tailwind tokens are not inherited — define styles inside the html. Omit height for postMessage auto-adjust. ⚠️ pitfall 6 |

### Mermaid vs Chart selection rule (do not confuse)

- **Numeric data visualization → Chart**: time-series trends, value comparisons, bar/line charts. If the x-axis has dates or numeric labels, always Chart.
- **Structure/flow/relationships → Mermaid**: flowcharts, sequence diagrams, class diagrams, mind maps, Gantt.
- **Do not use Mermaid `xychart-beta`** — its axis-label/date handling is too weak for real data. Data charts are always Chart.
- When in doubt: "if it would go in a spreadsheet, Chart; if it would go on a whiteboard, Mermaid".

### Catalog vs HtmlEmbed selection rule (HtmlEmbed is the last resort)

- **Catalog components are the default.** Use HtmlEmbed only for a functional need the catalog cannot express
  (canvas/animation, complex interaction, free-form layout).
- **Decorative purposes are not a reason** — gradients, custom colors, and a "hero-like impression" are
  expressible with Card/Stat/Badge/Text. HtmlEmbed brings iframe isolation, manual height management, and escaping
  costs, and layout bugs inside it are not caught by the build.
- When you do use it, **omit height** (postMessage auto-adjust). A fixed height clips content on mobile.
- Embedded html **must use a fluid layout** — multi-column content stacks/wraps on narrow viewports (`flex-wrap`/media
  queries); no fixed pixel widths.

## 4. Known pitfalls (actually stepped on)

1. **DataTable rows is a nested array** — `rows: [["a","b"],["c","d"]]`. A flat array (`["a","b"]`) crashes.
2. **Mermaid line breaks are `<br/>`** — `\n` does not work inside chart labels. `A["first line<br/>second line"]`.
3. **Text code variant is a pre block** — not inline code, so `\n` is preserved as-is. Good for JSON examples and the like.
4. **Default visibility is private** — to publish publicly, pass `--visibility public` explicitly at publish time.
5. **The spec in Firestore is a string** — stored as a `JSON.stringify`ed string, not an object. Schema validation happens on the client (zod).
6. **HtmlEmbed is a sandboxed iframe** — without `allow-same-origin`, scripts inside the iframe cannot access the parent origin, localStorage, or top navigation. Parent tailwind tokens are not inherited either, so styles must be defined inside the html. Height is either fixed via the `height` prop or, when omitted, auto-adjusted by the iframe via `postMessage`.

## 5. Authoring workflow

1. Write `~/artifacts/{name}/spec.json` locally
2. Preview (static html build): `artifact-build --dir ~/artifacts/{name}` → creates `~/artifacts/_preview/{name}.html`.
   `artifact-build` is the CLI of the `artifact-renderer` package. It works even when the consuming project has no tailwind.
   Static rendering is the default (no React bundle in the output). Use `--bundle` when `$bindState` form binding,
   `watch` state watchers, or live interaction is needed — if a spec cannot be rendered statically, the build fails and
   points to `--bundle` (no silent fallback).
   To edit an artifact when only the built html is at hand, recover the spec with
   `artifact-build --extract-spec <html> [--out <spec.json>]` (the extracted spec is fully re-validated).
3. Publishing is a separate skill's (`artifact-publish`) responsibility — this spec covers authoring only.

Validation principle: a successful `artifact-build` completes validation — the spec is validated against the catalog zod
schema at build time. Browser validation (console, screenshots) is optional: only when debugging rendering problems or when
the user asks. Exception: **with HtmlEmbed, the 390px layout probe before publishing is mandatory** — measure horizontal
overflow / iframe height / text block width and judge pass/fail (numeric criteria; see SKILL.md step 1). Layout/responsive
bugs are not caught by the build. If the probe cannot be run in the environment, do not skip it silently — explicitly report
that it was not run.
