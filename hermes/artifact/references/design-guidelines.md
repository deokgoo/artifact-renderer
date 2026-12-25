# Design guidelines

> Korean version: [design-guidelines.ko.md](design-guidelines.ko.md) — agents auto-load only `SKILL.md`; this reference is read on demand, and the Korean file is reference-only.

Baseline design standards for artifact HTML. If the user specifies a style, that instruction wins. The default is **neutral modern** — used when no blog tone is specified separately.

## Design tokens

### Colors (light by default)

| Role | Value |
|---|---|
| Background | `#ffffff` / surface `#f8f9fa` |
| Text | `#1a1a1a` / secondary `#6b7280` |
| Border | `#e5e7eb` |
| Accent | `#2563eb` (blue) — links, primary buttons, emphasis |
| Success/warning/danger | `#16a34a` / `#d97706` / `#dc2626` |

- Dark mode: handle with a `prefers-color-scheme: dark` media query. Background `#0f1115`, surface `#1a1d24`, text `#e5e7eb`, accent adjusted for lightness only (`#3b82f6`).
- Use the tokens above instead of pure white/black backgrounds to reduce eye strain.

### Typography

- Font: system font stack first — `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif`. Webfonts only when really needed (page weight).
- Hierarchy: body `15-16px`, secondary `13-14px`, headings `h1 24-28px / h2 18-20px / h3 16px`.
- Line height: body `1.6`; letter spacing: headings around `-0.01em`.

### Spacing and layout

- 4px-multiple spacing scale (4/8/12/16/24/32). Default component inner padding 16px.
- Content max width `640-720px`, centered (tool-style widgets around `480px`).
- Corner radius: cards `12px`, buttons/inputs `8px`.
- Shadow: cards `0 1px 3px rgba(0,0,0,0.08)` at most. No excessive glassmorphism.

### Component defaults

- Buttons: primary = accent background + white text, secondary = border + transparent background. Height 36-40px.
- Inputs: border `1px solid #e5e7eb`, accent border on focus.
- Cards: surface background + 12px radius + faint shadow + 16-24px padding.

## Prohibited

- Inline-style sprawl — organize into classes in a `<style>` block where possible
- Arbitrary per-page color/font combinations (follow the tokens above)
- Autoplaying sound, indiscriminate animation (entrance transitions of 150-200ms at most)
- 3MB-class heavy libraries (Babel standalone, etc.) — only when really needed

## Pre-publish checklist

Check all of the following before publishing:

- [ ] `<meta name="viewport" content="width=device-width, initial-scale=1">` present
- [ ] No layout breakage at mobile width (375px)
- [ ] Colors/typography follow the tokens above
- [ ] Empty state (no data) handled
- [ ] Loading/error states handled (if there is async work)
- [ ] No readability problems in dark mode (`prefers-color-scheme`)
- [ ] External CDN dependencies minimal, and from allowed hosts
- [ ] No console errors (checked in preview)
- [ ] UI text language matches the user's request
