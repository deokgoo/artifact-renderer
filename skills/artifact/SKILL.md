---
name: artifact
description: Use when the user asks to "make an artifact", build a small web app/widget/demo/dashboard, or create a local page. json-render spec artifacts (22-component catalog incl. HtmlEmbed for custom html). Local-only and zero-dependency — produces a static HTML preview via the artifact-build CLI. Publishing/sharing is a separate skill (artifact-publish).
version: 2.7.0
---

# Artifact Authoring

> Korean version: [SKILL.ko.md](SKILL.ko.md) — agents auto-load only `SKILL.md`, so the Korean file is reference-only and is not loaded automatically.

Use this skill when the user asks to "make an artifact", "build a small app/widget/dashboard/demo", or "create a local page".
**This skill is authoring-only** — it works locally and does not publish or share. If a shareable link is needed, use the `artifact-publish` skill.

## Core principles

- **Every artifact is a spec.** There used to be separate spec/html kinds; that distinction is gone.
  Custom html goes inside the spec as the **HtmlEmbed component** (one of the 22 catalog components), not as a separate kind.
  An html-only artifact is expressed as "a spec whose root is HtmlEmbed".
- **Zero-dependency baseline.** With just this skill + the `artifact-renderer` package, you must be able to
  produce a local static html output. Firestore, a server, a DB, and tailwind are all optional.
- **Static-first.** spec → static html is the default build path. Publishing is a later step;
  whether it is required/optional/excluded is decided by the `publish` value in `~/.config/artifact/config.json`.

## Output layout

- **Local working directory**: `~/artifacts/{slug}/` — all creation and editing happens here
- **Version snapshots**: `~/artifacts/{slug}/versions/` — pre-edit snapshots accumulate here (for rollback); local only

```
~/artifacts/{slug}/
├── spec.json         # artifact definition (the only working file)
├── versions/
│   └── v1.json       # pre-edit snapshots accumulate here
└── meta.json         # { "slug", "title", "summary" } — optional
```

- Even an html artifact is expressed with a single `spec.json` (no separate `index.html` needed).
- The `summary` in `meta.json` is a 1–2 sentence summary — used when publishing.

## Workflow

### 0. Spec first + gap assessment (before starting)

Map the requirements onto the 22 components in `references/spec-format.md`
(report sections → Code/Checklist/Decision; when a prop is unclear, run
`artifact-build contract <ComponentName>` instead of guessing)
(summary metric → Stat, table → DataTable, chart → Chart, flow diagram → Mermaid, input/state → TextInput/Select/Checkbox + setState, etc.).

- **If there is a gap, consider extending the catalog first** — the normal path for a missing component is to add it
  to `src/artifactCatalog.ts` + `src/ArtifactSpecRenderer.tsx` in the external `artifact-renderer` repository
  (github.com/deokgoo/artifact-renderer) (e.g. how the doughnut chart and HtmlEmbed were added).
- Custom markup/interaction sections go in **HtmlEmbed** — tell the user where the boundary lies between
  what the spec can express and what needs html, then proceed.
- If extending the catalog is overkill or needed immediately, cover just that section with HtmlEmbed and revisit extending later.
- **HtmlEmbed is the last resort.** Use it only for a functional need the catalog cannot express (free-form layout,
  canvas/animation, complex interaction). Decorative purposes (gradients, custom colors,
  a "hero-like impression") are not a reason — catalog components (Card/Stat/Badge/Text)
  handle responsiveness, theming, and height automatically, so there is no room for bugs.

### 1. Write spec → data → validate

1. **Choose components**: map the requirements to catalog components, then write `~/artifacts/{slug}/spec.json`
   (format: `references/spec-format.md`)
2. **Add data**: fill the spec with real data. If state binding is needed, use `state` + `$bindState`
3. **Validate**:
   - Check JSON parsing (`node -e "JSON.parse(require('fs').readFileSync('spec.json'))"`)
   - Cross-check that every prop matches the catalog zod schema (the props table in spec-format.md)
   - A successful `artifact-build` completes validation — the spec is validated against the zod schema at build time.
     Note the scope is **structural errors** (schema mismatch, bad child references, etc.). **Semantic errors** such as
     mermaid syntax or the html inside HtmlEmbed **are not caught by the build**, so those sections need a browser check.
   - **If the spec contains HtmlEmbed, a layout probe before publishing is mandatory** — measure at a 390px viewport
     with browser automation and judge pass/fail (by numbers, not impressions):
     ① no horizontal overflow (`scrollWidth` ≤ viewport width) ② iframe height == inner content height
     (clipping from a fixed height is a fail) ③ text blocks are not compressed below a readable width (140px).
     If any check fails, fix and re-measure. A screenshot is optional evidence (the probe is judged from text output,
     so a model without vision can still validate — validation ability does not depend on vision).
     If no browser automation tool is available in the environment, do not skip silently — explicitly report
     **probe not run** and hand the decision to the user.
     Other sections get browser validation only when the user asks or when debugging rendering.

### 2. Embed custom html with HtmlEmbed (when needed)

Sections the spec cannot express (free-form layout, canvas/animation, complex interaction) go in HtmlEmbed:

```json
{
  "type": "HtmlEmbed",
  "props": {
    "html": "<!doctype html><html>...complete html document...</html>",
    "caption": "What this section shows"
  }
}
```

- The iframe renders with `sandbox="allow-scripts"` (no allow-same-origin) — for security, it cannot access the parent origin.
- **file:// behavior differs by mode** — static mode (default) always emits a sandboxed iframe with srcdoc.
  Bundle mode (--bundle) cannot create a sandboxed iframe under file:// (browser security restriction), so it falls back to
  inline rendering (scripts do not run). To verify script behavior in bundle mode, serve over http(s).
- **Parent tailwind tokens are not inherited** — define styles inside the html with its own `<style>`.
- **Omit height** — it auto-adjusts via postMessage. A fixed height (default 400) clips content on narrow viewports.
- **Fluid layout is mandatory** — multi-column layouts must stack/wrap on narrow viewports (`flex-wrap`/media
  queries). No fixed pixel widths. Layout bugs inside embedded html are not caught by the build, so this rule is
  the first line of defense.
- Keep it light: vanilla JS/CSS first, external dependencies via CDN only, inline `<style>`/`<script>` allowed.
- An html-only artifact is also written as a spec with HtmlEmbed as the root.

### 3. Local preview (artifact-build CLI)

Build the edited result into static html. `artifact-build` is the global bin of the `artifact-renderer`
package — **it works from any project cwd** (the renderer is pre-bundled inside the package,
so the consuming project needs no react/tailwind install):

```bash
artifact-build --dir ~/artifacts/{slug}
# → creates ~/artifacts/_preview/{slug}.html, prints { "preview": "...", "sizeKB": ... }
```

It must be installed globally. If it is missing: `npm install -g artifact-renderer` (or from local source:
`npm install -g ~/Documents/develop/artifact-renderer`).

Building a single file also works: `artifact-build --spec ~/artifacts/{slug}/spec.json [--out <html>]`
- Build success = no structural errors (schema validation passed). Open the generated html in a browser (file://) when the user wants to see it.
- `--validate`: validation-only mode (exit 1 on error). `--verbose`: prints per-step build timings.
- `--extract-spec <html> [--out <spec.json>]`: extract the embedded spec back out of a built html file
  (for editing an artifact when only the html is at hand). The extracted spec is fully re-validated;
  without `--out` it prints to stdout. Cannot be combined with `--spec`/`--dir`/`--validate`.
- Rendering mode: **static rendering is the default** (no React bundle in the output, tens of KB). Use `--bundle` (~1MB)
  only when `$bindState` form binding or live interaction is needed. If a spec cannot be rendered statically, the build
  fails and points you to `--bundle` — there is no silent fallback. Form inputs bound with `$bindState` are rejected in
  static mode, and specs with `watch` state watchers are likewise rejected in static mode (watchers never run there);
  display-only form inputs (literal values) render as a static snapshot with a warning.
- **Publish handoff**: if you plan to publish (the `artifact-publish` skill), leave the static build output at a stable path —
  `artifact-build --spec ~/artifacts/{slug}/spec.json --out ~/artifacts/{slug}/build/index.html`.
  The publish skill passes this file as `--rendered-html` so the viewer serves it without the renderer bundle.
  A spec whose static build was rejected is published as spec-only, with no build output (the viewer falls back to the client renderer).
- Browser validation (screenshots, console checks) is optional — only when debugging rendering problems or when the user asks.
  Exception: with HtmlEmbed, the 390px layout probe (measurement-based pass/fail) is mandatory before publishing (see validation in step 1).

### 4. Publish (per policy)

Check the `publish` value in `~/.config/artifact/config.json` and follow the policy table
(details in the "Publish policy" section below). If it is `"required"`, publish via the `artifact-publish` skill
right after building and report the URL — only then is the task complete.

## Publish policy (user toggle)

Whether to publish (required/optional/excluded) is decided by a **config file** — the user changes the value to change the policy:

```json
// ~/.config/artifact/config.json
{ "publish": "optional" }
```

| Value | Behavior |
|---|---|
| `"optional"` (default; same if the file is missing) | Done after building. Publish via the `artifact-publish` skill only when the user asks |
| `"required"` | After a successful build, **always** publish via the `artifact-publish` skill (or an equivalent CLI) and report the URL. If no publish route exists or publishing fails, **do not declare the task complete** — report the error and its cause |
| `"never"` | Complete with the local html. Do not mention any publishing steps |

Check the policy at the end of the workflow (step 4). If the file is missing or unparseable, treat it as `"optional"` and
tell the user the current setting in one line. If the `artifact-publish` skill is not installed or
the config has no `cli`, run the `publish-init` skill (publishing setup wizard) first when the policy is `"required"`.

Read the policy value **safely** as below — a missing file / parse failure / invalid value must converge to
`optional` without a stack trace (the CLI-resolution snippet in the `artifact-publish` skill does the opposite and
explains then exits on failure — publishing must surface config problems to the user, while a policy read is
advisory, so converging is safe):

```bash
PUBLISH="$(node -e '
  const fs = require("fs");
  try {
    const cfg = JSON.parse(fs.readFileSync(process.env.HOME + "/.config/artifact/config.json", "utf8"));
    process.stdout.write(["optional", "required", "never"].includes(cfg.publish) ? cfg.publish : "optional");
  } catch { process.stdout.write("optional"); }
')"
```

## Pre-publish checklist

Pass the checklist at the bottom of `references/design-guidelines.md`. The essentials:

- Mobile support (viewport meta, responsive layout)
- Typography/colors follow the design tokens
- Empty/loading/error states handled
- Dark mode considered
- Unnecessary external dependencies removed; page weight checked

## Iterating (version snapshots)

On every edit: copy the current `spec.json` to `versions/v{N}.json` (N = current version + 1) → edit →
re-validate with `artifact-build`. Snapshots stay local only (never uploaded to the publish adapter).

## Next step

Once the local preview is final, follow the publish policy (`publish` value): `"required"` → publish immediately
via the `artifact-publish` skill, `"optional"` → publish only when the user asks, `"never"` → this skill completes the task.
