---
name: artifact-publish
description: Publish a locally finalized artifact to a user-configured backend and return a shareable URL. Takes a spec from ~/artifacts/{slug}/spec.json, publishes via the CLI configured in ~/.config/artifact/config.json. Authoring is handled by the artifact skill; this skill is the publishing adapter. If no CLI is configured, run the publish-init skill first.
---

# Artifact Publish (publishing adapter)

> Korean version: [SKILL.ko.md](SKILL.ko.md) — agents auto-load only `SKILL.md`, so the Korean file is reference-only and is not loaded automatically.

Publish a locally finalized artifact to the **user-configured backend** and return a shareable link.
Authoring is the `artifact` skill's responsibility; this skill is the publishing adapter.

## Configuration (single source of truth: config.json)

All publishing configuration is read from `~/.config/artifact/config.json`:

```json
{
  "publish": "optional",
  "cli": "~/.config/artifact/publish.mjs",
  "urlBase": "https://your-domain/artifact"
}
```

| Key | Meaning |
|---|---|
| `publish` | Publish policy: `optional` (default) / `required` / `never` |
| `cli` | Path to the publish CLI. The `ARTIFACT_PUBLISH_CLI` environment variable takes precedence |
| `urlBase` | Base URL where published artifacts are served. When the CLI returns no url, assemble `{urlBase}/{slug}` |

**Without `cli`, or without the file, publishing is impossible** — in that case run the `publish-init` skill to
complete setup first, then come back. Never guess a path or invent a CLI.

## CLI contract

The CLI must support these commands (full spec: `docs/publishing-adapter.md` in the repository):

```bash
node "$CLI" create --kind spec --spec <spec.json> --title "Title" [--summary "One-line summary"] [--slug <slug>] [--visibility public|private] [--rendered-html <static html> --renderer-version <version>] [--ttl-hours <N|null>]
node "$CLI" create --file <html> --title "Title" [...]
node "$CLI" list
node "$CLI" get --slug <slug>
node "$CLI" update --slug <slug> [...]
node "$CLI" delete --slug <slug>
```

Output is JSON on stdout. `create` returns `{ "id": "...", "url": "..." }`.

### renderedHtml static cache (spec artifacts)

Spec backends support a publish-time static HTML cache (duckblog: ADR 0008):

- `--rendered-html`: the `artifact-build` **static mode** output (tens of KB). The viewer serves this HTML as-is
  and does not load the renderer bundle.
- `--renderer-version`: the artifact-renderer version that produced the output (e.g. `0.2.0`).
- **Send spec and renderedHtml together** — updating the spec alone makes the backend invalidate the cache
  (preventing stale-cache serving). On update, include the rebuilt HTML in the same request.
- **Do not upload bundle mode (`--bundle`, ~1MB) output** — it is rejected for exceeding the size limit.
- A spec whose static build was rejected ($bindState, watch, etc.) is published as spec-only, without renderedHtml —
  the viewer falls back to the client renderer and interaction works as-is.

### Expiration (TTL)

Both create and update set expiration via `--ttl-hours`:

- `--ttl-hours <N>`: expires N hours from now (positive number).
- `--ttl-hours null`: make it permanent — clears `expiresAt`.
- If omitted: create has no expiration, update keeps the existing expiration.
- Expiration uses **lazy deletion** semantics — on first access after expiry the document is deleted and 404 is returned.
  (If the backend does not support TTL, the CLI must error rather than ignore the argument.)
- Convert natural-language expiration requests to hours: "until today" = hours remaining until 23:59:59
  in the user's timezone, "3 days" = 72, "2 hours" = 2, etc. Tell the user the conversion basis in one line.
- After setting it, verify via `expiresAt` in the `get`/`list` output (epoch ms, null if none).

## Workflow

Resolve the CLI path from config. **Missing config file / JSON parse failure / missing `cli` key (or a non-string value)**
must all print guidance instead of a stack trace and exit (this is the first screen a new user sees).
For reference, the policy-read snippet in the `artifact` skill converges failures safely to `optional` — a policy read is
advisory so converging is safe, but the publishing adapter **must surface config problems to the user**:

```bash
# Environment variable first, ~ expansion. On failure print guidance only and exit 1
if [ -n "$ARTIFACT_PUBLISH_CLI" ]; then
  CLI="$ARTIFACT_PUBLISH_CLI"
else
  CLI="$(node -e '
    const fs = require("fs");
    const file = process.env.HOME + "/.config/artifact/config.json";
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (e) {
      console.error(e.code === "ENOENT"
        ? "Publish CLI not configured (no ~/.config/artifact/config.json) — run the publish-init skill first"
        : "Failed to parse config.json — fix it or re-run the publish-init skill: " + String(e.message).split("\n")[0]);
      process.exit(1);
    }
    if (!cfg || typeof cfg !== "object" || typeof cfg.cli !== "string" || !cfg.cli.trim()) {
      console.error("No cli key in config — run the publish-init skill");
      process.exit(1);
    }
    process.stdout.write(cfg.cli);
  ')" || exit 1
fi
CLI="${CLI/#\~/$HOME}"
[ -n "$CLI" ] || { echo "Publish CLI not configured — run the publish-init skill first"; exit 1; }
[ -f "$CLI" ] || { echo "CLI file not found ($CLI) — re-run the publish-init skill"; exit 1; }
```

### 1. Publish

Publish **early** — secure the link first, then refine with updates.

For a spec artifact, build the static output into `build/index.html` right before publishing and pass it along:

```bash
artifact-build --spec ~/artifacts/{slug}/spec.json --out ~/artifacts/{slug}/build/index.html

node "$CLI" create --kind spec \
  --spec ~/artifacts/{slug}/spec.json \
  --rendered-html ~/artifacts/{slug}/build/index.html \
  --renderer-version "$(artifact-build --version)" \
  --title "Title" --summary "One-line summary" [--visibility public]
```

- If the static build is rejected ($bindState, watch, etc.), publish the spec only, without `--rendered-html` (see "renderedHtml static cache" above)
- If the slug is already published, update with `update --slug {slug}` (backends that keep only the latest version are the default).
  If the spec changed, include the rebuilt renderedHtml in the same request — sending the spec alone invalidates the cache
- Report the `url` from the output JSON as-is. If absent, assemble `{urlBase}/{slug}`
- After publishing, verify a 200 with `curl -s -o /dev/null -w "%{http_code}" "{url}"`. Note: if the viewer
  renders missing documents client-side, a 200 on the page URL does not prove existence —
  in that case verify existence via the backend API route or `get --slug`.
- Cache state can be checked via `hasRenderedHtml`/`rendererVersion` in the `list` output

### 2. Manage

```bash
node "$CLI" list                 # list all
node "$CLI" get --slug {slug}    # get one
node "$CLI" delete --slug {slug} # delete
```

## Policy integration

Step 4 of the `artifact` skill invokes this skill according to the `publish` value:
`"required"` → always publish after a successful build, `"optional"` → only when the user asks,
`"never"` → do not invoke.

## Cautions

- Credentials must be injected only via global environment variables (or config the CLI reads) — never put credentials in the spec, html, or arguments.
- Config does not manage a default visibility — visibility is decided by the `--visibility` argument at publish time,
  and the contract document's recommended default is `private` (publish-init's test publish is forced private regardless).
- This skill does not know the backend. Firestore, a git registry, static hosting — it behaves identically regardless of what the config `cli` wraps.
