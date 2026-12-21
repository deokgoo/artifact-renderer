---
name: publish-init
description: Interactive setup wizard for artifact publishing. Configures ~/.config/artifact/config.json (backend CLI, urlBase, publish policy), verifies the publish CLI works, and wires the artifact-publish adapter skill. Use when the user wants to publish artifacts online, set up a publishing backend, or when artifact-publish reports no CLI configured.
---

# Publish Init (publishing setup wizard)

> Korean version: [SKILL.ko.md](SKILL.ko.md) — agents auto-load only `SKILL.md`, so the Korean file is reference-only and is not loaded automatically.

A **one-time setup** wizard for artifact publishing. It asks the user questions to fill in
`~/.config/artifact/config.json` and verifies that the publish CLI works.

Target output:

```json
// ~/.config/artifact/config.json
{
  "publish": "optional",
  "cli": "~/.config/artifact/publish.mjs",
  "urlBase": "https://your-domain/artifact"
}
```

## Pre-checks

1. Whether `artifact-renderer` is installed — check in this order and **accept the first method found**:
   - Global: `artifact-build --version` (if entirely absent, suggest `npm install -g artifact-renderer`)
   - Project-local: `node_modules/.bin/artifact-build --version`
   - On demand: `npx -p artifact-renderer artifact-build --version`
     (npx resolves by package name, so specify the package with `-p` — `npx artifact-build` returns 404)
2. Whether the `artifact-publish` skill is installed: check the current agent's skill directory
   (e.g. OpenCode `~/.config/opencode/skill/artifact-publish/SKILL.md`,
   Claude Code `~/.claude/skills/artifact-publish/SKILL.md`,
   Muse `~/workspace/custom-skills/artifact-publish/SKILL.md`)
   (if missing, explain how to copy it — for a global install `cp -R "$(npm root -g)/artifact-renderer/skills/artifact-publish" <skill directory>/`,
   for a project-local install `cp -R node_modules/artifact-renderer/skills/artifact-publish <skill directory>/`.
   **Whether a restart is needed after adding a skill varies by agent environment** — some reflect it immediately,
   others need a session/app restart, so check that it appears in the skill list after installing)
3. If `~/.config/artifact/config.json` already exists, show the current values and confirm before overwriting

## Wizard steps

### 1. Choose a backend

Ask the user:

| Option | What is needed |
|---|---|
| Firestore (example default) | Firebase project + service account key → environment variables `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (+ optional `FIREBASE_DATABASE_ID`) |
| A different Firestore project | Same (only the project differs) |
| Git registry / static hosting / other | Access to the publishing store (git remote, deploy token, etc.) |

Credentials must be injected **only via global environment variables** (set in the shell profile, etc.).
Never leave credentials in the spec, html, or chat logs.

Even if set in the shell profile, verify they are **actually visible in the agent's execution environment**,
by variable name only (never print values):

```bash
[ -n "$FIREBASE_PROJECT_ID" ] && echo ok || echo missing
```

`missing` means the agent cannot see the environment variable — ask for an agent restart after setting the shell
profile (or injection into the agent session), then re-check.

### 2. Obtain the publish CLI

Depending on the user's choice:

- **Write it**: show the CLI contract spec in the repository's `docs/publishing-adapter.md` and have the agent
  write it to spec (dependencies chosen to fit the user's backend; e.g. `firebase-admin` for Firestore)
- **Use an existing script**: if a publish script already exists, just confirm its path

CLI guide: the CLI must implement the 5 commands `create/list/get/update/delete` with JSON output on stdout.
It usually lives at `~/.config/artifact/publish.mjs` (treat it as private personal infrastructure — do not put it in a public repository).

**If the CLI lives in `~/.config/artifact/` and imports dependencies (e.g. `firebase-admin`),
that directory needs its own package.json/node_modules**:

```bash
cd ~/.config/artifact
npm init -y                        # if there is no package.json
npm install firebase-admin@^13     # Firestore example (v13 recommended — v14 overhauled the API)
```

### 3. Write config

```json
{
  "publish": "<optional|required|never — ask the user, default optional>",
  "cli": "<absolute CLI path or ~ path>",
  "urlBase": "<base URL for serving published artifacts — ask the user. e.g. https://my-site.dev/artifact>"
}
```

Value validation rules (on violation, immediately re-ask or fix):

| Key | Rule |
|---|---|
| `publish` | Only one of `optional`/`required`/`never` allowed. Any other value → re-ask |
| `cli` | Store only an absolute path or a path starting with `~/`. After storing, verify the file exists (`[ -f "<path>" ]`) |
| `urlBase` | Verify it starts with `https://`. Strip any trailing slash before storing (`https://x.dev/artifact/` → `https://x.dev/artifact`) |

- If the existing config has **unknown keys**, ask the user whether to preserve them (default: preserve — do not touch keys you do not know).
- Setting `publish` to `required` makes every subsequent artifact publish automatically — confirm intent before setting it.
- **Do not store a default visibility in config**: the contract document recommending `private` for `--visibility`
  is sufficient, and the verification test publish (step 4b) is always forced private.
  Do not add a key like `defaultVisibility`.

### 4. Verify (staged)

**a. list — read + auth check.** Always run:

```bash
node "<cli>" list
```

Success: a list (or empty array) means pass. Failure: show the error to the user, fix the cause, retry.

**Run b–d only after user confirmation.** If the user skips them, state explicitly in the report that it is
**"partial verification (list only passed)"**.

- **b. Test artifact create** — **force** `--visibility private` and use a collision-free temporary slug.
  Give the temp file a **`.html` extension** (some backends check the extension). macOS `mktemp` does not
  support `--suffix`, so create a temp directory and write a file with the extension inside it:

```bash
SLUG="publish-init-test-$(date +%s)"
TMPD="$(mktemp -d)" && TMP="$TMPD/publish-init-test.html" && echo "<h1>publish-init test</h1>" > "$TMP"
node "<cli>" create --kind html --file "$TMP" --title "publish-init test" --slug "$SLUG" --visibility private
```

- **c. Serving check** — use the `url` returned by create if present, otherwise assemble `{urlBase}/{slug}`,
  then curl it and check the status code (this also verifies the urlBase assembly path):

```bash
curl -s -o /dev/null -w "%{http_code}" "<url>"
```

Status code interpretation:

| Code | Verdict |
|---|---|
| `200` | Pass |
| `401`/`403` | **Counted as pass** — serving was reached but authentication is required. The test artifact is published private, so an auth requirement can be normal. State "serving reached (auth required)" in the report |
| `404` | Fail — report the cause (urlBase mismatch, serving not configured, slug assembly error, etc.) and do not declare setup complete |
| `000` (connection failure) | Fail — report the urlBase/network cause |

- **d. Cleanup** — delete the test artifact created in b and clean up the local temp files:

```bash
node "<cli>" delete --slug "$SLUG"
rm -rf "$TMPD"
```

If deletion fails, **tell the user the remaining slug explicitly** and ask for manual cleanup (clean up local temp files regardless of the deletion result).

**Do not declare "setup complete" before verification passes.**

### 5. Report

On completion, a one-line summary: backend, CLI path, urlBase, publish policy, verification scope (full/partial).
Tell the user that artifacts made with the `artifact` skill will now publish automatically or on request, per policy.

## Cautions

- This skill is a one-time setup. Day-to-day publishing afterwards is handled by the `artifact-publish` skill.
- If config is **fully set up**, skip the wizard and run only verification (step 4).
  "Fully set up" means: all three keys `publish`/`cli`/`urlBase` are valid per the step-3 rules
  and verification 4a (list) passes. If partially set up, ask only about the missing (or invalid) items.
