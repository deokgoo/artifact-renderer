---
name: artifact-renderer
description: Render validated JSON specs as inline HTML artifacts.
version: 1.0.1
author: deokgoo (github.com/deokgoo)
license: MIT
metadata:
  hermes:
    tags: [artifact, dashboard, html, visualization, report]
    category: productivity
    requires_toolsets: [terminal]
---

# Artifact Renderer Skill

Build small visual artifacts — dashboards, reports, tables, charts, demos — that render
inline in the Hermes chat. You write a declarative JSON spec against a fixed 22-component
catalog; the `artifact-build` CLI validates it against the catalog schema and renders a
single self-contained static HTML file (typically ~18KB, spec embedded). The spec is the
source of truth: to change an artifact, edit the spec and rebuild, never hand-edit the HTML.

This skill is local-only. It does not publish or share anything; the HTML file stays in the
session working directory and is shown with Hermes' `::preview` directive.

## When to Use

- The user asks to "make an artifact", build a dashboard/report/demo/widget, or show data
  as cards, a table, or a chart instead of plain text.
- A result is easier to read visually: metrics with deltas, tabular data, a trend, a
  comparison, a status summary.
- Not for: full web apps with routing or a backend, long-form documents (write markdown),
  or anything that needs live data fetching at view time (data is frozen at build time).

## Prerequisites

- Node.js >= 20 and the `artifact-build` CLI from the `artifact-renderer` npm package.
  Check with `terminal`: `artifact-build --version`. If missing, install it:
  `npm install -g artifact-renderer` (zero runtime dependencies for CLI execution).
- The spec format and component catalog: `references/spec-format.md`.
  Design rules: `references/design-guidelines.md`. Read both before first use.

## How to Run

Everything happens inside the session working directory — `::preview` only renders files
that live there; files outside it fall back to a preview card.

```bash
mkdir -p artifacts/{slug}
# write artifacts/{slug}/spec.json
artifact-build --spec artifacts/{slug}/spec.json --out artifacts/{slug}/index.html
```

Then emit the preview directive as its own paragraph in your reply:

```
::preview{file="artifacts/{slug}/index.html"}
```

That renders the artifact inline in the chat. When the user wants the full page instead
of an inline widget, open it in the side pane with the `desktop_preview` tool:
`desktop_preview(action="open", url="artifacts/{slug}/index.html")`.

## Quick Reference

| Need | Component |
|---|---|
| Headline metric | `Stat` |
| Rows of data | `DataTable` |
| Trend / comparison | `Chart` (bar, line, area) |
| Flow / sequence diagram | `Mermaid` |
| Callout / warning | `Alert`, `Badge` |
| Code / diff | `Code` (`diff: true` for unified diffs) |
| Status list | `Checklist` |
| Decision / trade-offs | `Decision` |
| Progress | `ProgressBar` |
| Layout | `Stack`, `Card`, `Divider` |
| Custom markup the catalog cannot express | `HtmlEmbed` (last resort) |

Full props for all 22 components: `references/spec-format.md`.
When a prop is unclear, run `artifact-build contract <ComponentName>` — it prints
the installed version's contract as JSON Schema, derived from the catalog.

## Procedure

1. **Map requirements to components** using the table above and `references/spec-format.md`.
   If a section needs free-form layout, canvas, or custom interaction, plan an `HtmlEmbed`
   for that section only and tell the user where the catalog boundary lies. Decorative
   purposes are not a reason for `HtmlEmbed` — catalog components handle theming,
   responsiveness, and height automatically.
2. **Write the spec** to `artifacts/{slug}/spec.json` with real data. Set `lang`/`title`
   in the spec when the user's language is not English (e.g. `"lang": "ko"`).
3. **Build and validate**: `artifact-build --spec artifacts/{slug}/spec.json --out artifacts/{slug}/index.html`.
   A successful build means the spec passed schema validation. On error, the CLI prints
   the failing path and a hint — fix the spec and rebuild; do not bypass validation by
   writing raw HTML instead.
4. **Show it**: emit `::preview{file="artifacts/{slug}/index.html"}` as a standalone
   paragraph, with one or two sentences of summary before it. Inline is the default;
   if the user asks for the full page, open the side pane instead with
   `desktop_preview(action="open", url="artifacts/{slug}/index.html")`. On surfaces
   that cannot render previews (Telegram, CLI), the directive degrades to a card or
   text — there, summarize the key numbers in text and give the file path.
5. **Iterate**: on every edit, copy `spec.json` to `artifacts/{slug}/versions/v{N}.json`
   first, then edit and rebuild. If only the HTML is at hand, recover the spec with
   `artifact-build --extract-spec artifacts/{slug}/index.html --out artifacts/{slug}/spec.json`.

## Pitfalls

- **File outside the working directory**: `::preview` will not render it inline. Keep
  spec and HTML under the session working directory (e.g. `./artifacts/{slug}/`).
- **Static mode rejects state binding**: specs using `$bindState` form binding or `watch`
  watchers fail the static build with guidance to use `--bundle` (~1MB output, scripts
  run). That is intentional — there is no silent fallback. Display-only inputs with
  literal values render as a static snapshot with a warning.
- **Semantic errors are not caught**: schema validation is structural. Mermaid syntax and
  the HTML inside `HtmlEmbed` are not checked by the build. For `HtmlEmbed`, keep layout
  fluid (no fixed pixel widths, stack on narrow viewports) and omit `height` so it
  auto-adjusts.
- **Safety scope**: catalog components are schema-validated; `HtmlEmbed` runs scripts in a
  sandboxed iframe. Do not claim the whole artifact is script-free when `HtmlEmbed` is used.
- **Data is a snapshot**: numbers are frozen at build time. Say so when the user might
  expect live data, and rebuild to refresh.

## Verification

- `artifact-build` exits 0 and prints the output path and size (static mode, tens of KB).
- The reply contains exactly one `::preview{file="..."}` paragraph pointing at the built
  HTML inside the working directory, and it renders inline on Hermes Desktop/Webapp.
- `--extract-spec` on the built HTML returns a spec that rebuilds cleanly (round-trip).
