# Publishing Adapter Guide

**English** | [한국어](publishing-adapter.ko.md)

The `artifact` skill only handles the local build; publishing is performed by **a CLI you write yourself**.
This document is the contract that CLI must follow. Any backend other than Firestore (a git registry,
static hosting, …) is compatible with the `artifact-publish` skill as long as it implements this contract.

## Config file

`~/.config/artifact/config.json` — the single source of truth for publishing settings:

```json
{
  "publish": "optional",
  "cli": "~/.config/artifact/publish.mjs",
  "urlBase": "https://your-domain/artifact"
}
```

| Key | Value | Description |
|---|---|---|
| `publish` | `optional` \| `required` \| `never` | Publishing policy. Default `optional` (also when the file is missing) |
| `cli` | path | Publishing CLI. The `ARTIFACT_PUBLISH_CLI` environment variable takes precedence |
| `urlBase` | URL | Base URL for serving published artifacts. Used as `{urlBase}/{slug}` when the CLI doesn't return a URL |

Validation rules (when writing the config):

- `publish`: only one of `optional|required|never` is allowed.
- `cli`: an absolute path or a path starting with `~/`. Check that the file exists.
- `urlBase`: must start with `https://`; strip any trailing slash before saving.
- The config does not manage a default visibility — visibility is decided per publish via the `--visibility` argument.

## CLI contract

### Commands

```bash
<cli> create --kind spec --spec <spec.json> --title "Title" [--summary "One-line summary"] [--slug <slug>] [--description "Description"] [--visibility public|private] [--ttl-hours <N|null>]
<cli> create --file <html> --title "Title" [--summary "One-line summary"] [--slug <slug>] [--description "Description"] [--visibility public|private] [--ttl-hours <N|null>]
<cli> list
<cli> get --slug <slug>
<cli> update --slug <slug> [--file <html>|--spec <json>] [--title "Title"] [--summary "One-line summary"] [--description "Description"] [--visibility public|private] [--ttl-hours <N|null>]
<cli> delete --slug <slug>
```

- `--kind spec` (default): accept a spec JSON and store it together with the rendered html. With `--kind html`, store only the original html.
- If `--slug` is omitted, derive the slug from `--title` or the file name (confirm on duplicates).
- The `--visibility` default is up to the backend, but `private` is recommended.
- `--ttl-hours` (optional): expiration. A positive number = expires N hours from now, `"null"` = make it
  permanent. If omitted, no expiration (existing value kept). Expiration uses **lazy deletion** semantics —
  on first access after expiry the document is deleted and 404 is returned. If the backend does not support
  TTL, it must error on this argument rather than ignore it (no silent drops).

### Output format

- Every command prints **JSON to stdout** (logs and errors go to stderr).
- `create` → `{ "id": "<slug>", "url": "https://..." }`
- `list` → `[{ "id", "title", "kind", "summary", "visibility", "expiresAt", ... }]` (`expiresAt` is epoch ms when TTL is set, otherwise null)
- `get` → the full document (including spec/html)
- On failure, exit code ≠ 0 with the cause on stderr.

### Authentication

- Inject credentials only via **global environment variables** (e.g. for Firestore: `FIREBASE_PROJECT_ID`,
  `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`). Never put credentials in arguments, the spec, or the html.
- The CLI may load a `.env` file, but already-set global environment variables must take precedence.

## Firestore example

The most common implementation. The dependency is `firebase-admin` (the v13 line is recommended — v14 overhauled the API).

If you put `publish.mjs` in `~/.config/artifact/`, that directory needs its own package.json/node_modules
for imports to work:

```bash
cd ~/.config/artifact
npm init -y                        # if there is no package.json yet
npm install firebase-admin@^13     # v13 recommended — v14 overhauled the API
```

```js
// publish.mjs skeleton (node, ESM)
import admin from 'firebase-admin';
import { getFirestore } from 'firebase-admin/firestore';

admin.initializeApp({
  credential: admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
  }),
});
const db = getFirestore();
const col = () => db.collection('artifacts');

// create: document ID = slug, fields { title, kind, summary, description, visibility, spec?, html, updatedAt }
// list: col().orderBy('updatedAt','desc').get()
// get/update/delete: col().doc(slug)
// url: `https://{serving domain}/artifact/{slug}` — assemble to match your serving setup, e.g. a Next.js viewer
```

Serving side (optional): to put artifacts on the web, the usual setup is a `GET /artifact/{slug}` route that
reads the Firestore document and renders it (the repository author's duck-blog is a reference implementation).

## Skill wiring

1. `skills/publish-init` — this wizard writes the config and verifies the CLI (once).
2. `skills/artifact-publish` — reads `cli`/`urlBase` from the config and performs publishing (day to day).
3. `skills/artifact` — reads the `publish` policy and decides whether to publish after a build.

All three skills ship inside the `artifact-renderer` npm package:

```bash
cp -R "$(npm root -g)/artifact-renderer/skills/"* <your agent's skills dir>/   # e.g. ~/.config/opencode/skill/, ~/.claude/skills/
```
