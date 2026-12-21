# rhoai-demo-kit

Shared tooling for RHOAI demo repositories (Apache-2.0): a `demo.yaml` schema and
validator, a redaction gate, a video render pipeline and a reusable CI workflow.
Each demo lives in its own repo; the kit is the part they all share. It is not a demo
and it never touches a cluster.

Status: v0.2.0 (schema, validate, redact, render, CI, recorder).

## How a demo repo consumes the kit

`package.json` of the demo:

```json
"devDependencies": {
  "@gymnatics/rhoai-demo-kit": "github:gymnatics/rhoai-demo-kit#v0.2.0",
  "@playwright/test": "~1.66.0",
  "typescript": "^5.9.0"
}
```

npm runs the kit's `prepare` (`tsc`) on a git install and `package-lock.json` records the
commit, so the tag is effectively pinned to a SHA. Nothing is published to npm.

`.github/workflows/ci.yml` of the demo:

```yaml
name: ci
on: [push, pull_request]
permissions:
  contents: read
jobs:
  ci:
    uses: gymnatics/rhoai-demo-kit/.github/workflows/demo-ci.yml@v0.2.0
    permissions:
      contents: read
```

The reusable workflow runs, offline only: `bash -n` and shellcheck on every `*.sh`;
`kustomize build` (pinned version, default 5.8.0) for every `manifests/**/kustomization.yaml`;
`DEMO_OFFLINE=true DEMO_APPS_DOMAIN=apps.example.com ./deploy.sh render`; `npx rdk validate`;
a check that `PRD.md` and `Decisions.md` are not tracked; `npx rdk redact --tracked`;
`npx tsc --noEmit` and `npx playwright test --list` (when the config exists);
and `tests/offline/run.sh` when present.

Bash helpers are copied into each demo repo, never sourced from `node_modules`:
`deploy.sh` must run without `npm install`.

## Commands

```
rdk validate [demo.yaml|dir] [--no-fs] [--name NAME] [--tag vX.Y.Z]
rdk redact   <paths...> | --tracked | --staged
rdk render   [--storyboard F] [--demo-yaml F] [--out DIR] [--raw DIR] [--timeline DIR]
             [--min S --max S] [--card-seconds S] [--logo FILE] [--no-publish]
rdk login [--headed]
rdk term  [--rc FILE]
```

- `validate` checks `demo.yaml` against `schema/demo.schema.json`, then, unless `--no-fs`,
  that every entrypoint file exists (relative to the `demo.yaml` directory), that the storyboard
  and its ids are valid and unique, and that `PRD.md`/`Decisions.md` are not tracked by git.
  `--name` checks the manifest name against a registry name, and `--tag` (or `GITHUB_REF_TYPE=tag`
  in CI) requires the tag to equal `v<version>`. Exit 1 prints one line per problem, naming the field.
- `redact` scans for cluster hostnames, API ports, OpenShift and JWT tokens, API-key prefixes,
  lab names, AWS key ids and private-key headers (the pattern list is in `bin/rdk-redact.sh`).
  `apps.example.com` is allowed. Output is `file:line: rule` only, never the matched value.
  An optional local `~/.config/rhoai-demo-kit/denylist.txt` (fixed strings, never committed)
  adds customer names. Exit 1 on any hit.
- `render` turns raw act recordings plus step timelines into `<demo>-<version>.mp4` and `.srt`
  in `recording/out/` (gitignored), then copies both to `~/DemoVideos/<demo>/<version>/`
  (override with `RDK_DEMOVIDEOS`, skip with `--no-publish`). Captions come only from
  `storyboard.yaml`, so re-captioning needs no re-recording. The output is checked with ffprobe
  (`h264,1920,1080,yuv420p`, `mov_text`, duration within +-0.5 s of the parts, or `--min/--max`).
  Google Drive's player ignores the embedded `mov_text` track: upload the `.srt` as a caption track.

Inputs of `render`: `recording/out/raw/<act>.webm|mp4|mkv` and `recording/out/timeline/<act>.json`
with `{"steps":[{"id":"<step id>","t_start":<seconds>}]}`.

## Recorder (v0.2.0)

```ts
import { test, expect, hold, typeHuman, highlight, clearHighlight, startTerm } from "@gymnatics/rhoai-demo-kit/recorder";

test("act1", async ({ page, step }) => {     // act id = spec file name (or env RDK_ACT)
  await page.goto("https://example.com/");
  await step("p1-open");                      // logs t_start, writes recording/out/dom/p1-open.txt
  await highlight(page, page.locator("h1"), "Login screen");
  await hold(2500);
  await clearHighlight(page);
});
```

The `test` fixture replaces `page`: viewport 1920x1080, deviceScaleFactor 1, `ignoreHTTPSErrors`,
`recordVideo` 1920x1080 into `recording/out/raw/`, `storageState` loaded when
`recording/.auth/state.json` exists. On teardown the video is renamed `<act>.webm` and
`recording/out/timeline/<act>.json` (`{"steps":[{"id","t_start"}]}`) is written, which is exactly what
`rdk render` reads. `t_start` is seconds since the page (and so the video) was created, within about
0.1 s. Step ids must match `^[a-z0-9-]+$`. Captions are not drawn while recording: `rdk render`
adds them from `storyboard.yaml`. Highlight boxes do stay in the DOM and so in the video.
Fixture options: `test.use({ rdk: { out, act, mask, storageState } })`.

API (all exported from `@gymnatics/rhoai-demo-kit/recorder`):

| Function | Purpose |
|---|---|
| `loadStoryboard(file?)`, `new TimelineLogger(file, t0?)` (`mark(id)`, `write()`) | validated storyboard, timeline JSON |
| `hold(ms)`, `typeHuman(locatorOrPage, text, cps = 14)` | beats; with a page, keys go to the focused element (a terminal) |
| `highlight(page, locator, label?)`, `clearHighlight(page)`, `installHighlight(ctxOrPage)` | labelled red box (position:fixed) |
| `installMask(ctxOrPage, opts?)`, `maskText(text, opts?)`, `DEFAULT_MASK_RULES` | text masking, see below |
| `login(opts?)` | OIDC/Keycloak form login, saves storageState |
| `startTerm({rcFile?, command?, cwd?, env?, port?, fontSize?})` -> `{url, port, stop()}`; `ttydAvailable()` | ttyd on 127.0.0.1 |

Environment variables for `rdk login` / `login()`:

| Variable | Meaning |
|---|---|
| `RDK_LOGIN_URL` | login page URL |
| `RDK_LOGIN_USER` | user name |
| `RDK_LOGIN_PASSWORD_ENV` | NAME of the variable that holds the password (not the password) |
| `RDK_LOGIN_IDP` | optional text of an identity-provider link to click first (OpenShift OAuth chooser) |
| `RDK_LOGIN_USER_SELECTOR`, `RDK_LOGIN_PASSWORD_SELECTOR`, `RDK_LOGIN_SUBMIT_SELECTOR` | override the default Keycloak-style selectors |
| `RDK_AUTH_STATE` | storageState path (default `recording/.auth/state.json`) |
| `RDK_OUT`, `RDK_ACT` | output root (default `recording/out`) and act id for the fixture |

Security:

- The password is read from the environment variable named by `RDK_LOGIN_PASSWORD_ENV`, typed by
  Playwright, and never printed, logged, put in an error message or written to disk. `rdk login`
  prints only `login ok` or `login failed` (`RDK_DEBUG=1` adds the reason, still without the password).
- The only file written is the Playwright storageState (mode 0600) under `recording/.auth/`, which is
  gitignored: it holds session cookies, so treat it like a credential and delete it after recording.
  Use a dedicated non-admin user.
- Mask defaults replace, in text nodes and in `value/title/placeholder/href/aria-label` attributes:
  any `apps.<host>` name with `<apps-domain>`, OpenShift tokens, JWTs and `sk-` keys with `<redacted>`.
  `input[type=password]` and elements with `data-rdk-mask` are blurred. Add rules with
  `test.use({ rdk: { mask: { rules: [{pattern, flags, replacement}] } } })`. DOM snapshots are masked
  with the same rules. Masking works on DOM text only: canvas content is not covered, which is why
  `startTerm` uses the xterm.js DOM renderer.
- `ttyd` is bound to 127.0.0.1 only and killed on `stop()` and on process exit. Install it with
  `brew install ttyd` (macOS) or `dnf/apt install ttyd`; a clear error is raised if it is missing.

## Render requirements

- `ffmpeg` and `ffprobe` with libx264 and the `mov_text` encoder (stock Homebrew or apt builds are
  enough; `drawtext` and `subtitles` filters are not needed).
- Playwright chromium: `npx playwright install chromium`. It only rasterises the HTML
  templates in `render/templates/` to PNG.
- Cards use Red Hat Display (OFL, see NOTICE). No Red Hat logo is shipped; pass `--logo FILE`
  from a local path if you want one on the cards.

## Drift guard against the toolkit validator

The toolkit validates `demo.yaml` in `lib/functions/external-demos.sh` (`ext_demo_load_manifest`).
The kit schema must stay a strict superset of it. `tests/fixtures/demo-yaml/{valid,invalid}`
mirror the toolkit's `tests/test-external-demos.sh` variants (floatmin, traversal, badsyntax, noentry,
namemis, noargs). When the toolkit validator changes, add a fixture here in the same change.

Standalone fixtures are validated with `--no-fs`; `noentry` is validated with the filesystem checks on.

## Development

```
npm ci && npm run build && npm test     # schema/validator tests
npm run test:redact                     # redaction gate tests
npm run test:render                     # needs ffmpeg and playwright chromium
npm run test:recorder                   # local-only recording test; ttyd part skipped if ttyd is missing
```

Releases are annotated tags `vX.Y.Z`; the kit stays 0.x until three demos use it.
