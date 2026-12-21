# rhoai-demo-kit

Shared tooling for RHOAI demo repositories (Apache-2.0): a `demo.yaml` schema and
validator, a redaction gate, a video render pipeline and a reusable CI workflow.
Each demo lives in its own repo; the kit is the part they all share. It is not a demo
and it never touches a cluster.

Status: v0.3.0 (schema, validate, redact, render, CI, recorder, terminal helper, fast-forward, snap, record).

## How a demo repo consumes the kit

`package.json` of the demo:

```json
"devDependencies": {
  "@gymnatics/rhoai-demo-kit": "github:gymnatics/rhoai-demo-kit#v0.3.0",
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
    uses: gymnatics/rhoai-demo-kit/.github/workflows/demo-ci.yml@v0.3.0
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
rdk runsheet [--storyboard F]
rdk snap <url...> [--out DIR]
rdk record [--acts a,b] [--env-script F] [--reset F] [--reset-each] [--skip-login]
           [--min S --max S] [--no-render] [--storyboard F] [--out DIR]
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
with `{"steps":[{"id":"<step id>","t_start":<seconds>}],"ff":[{"t_start":<s>,"t_end":<s>,"factor":<n>}]}`
(`ff` is optional, see Fast-forward).

`render` also writes `<out>/<demo>-<version>-sheet.png`, a contact sheet (one frame every 4 s,
6x4 tiles of 560 px; a long video gets `-sheet-2.png`, ...). It is a review aid and is never published:
look at it for unexplained errors before you publish.

### Storyboard

`recording/storyboard.yaml` (schema `schema/storyboard.schema.json`, unknown keys are rejected):

```yaml
schemaVersion: 1
title: My demo
acts:
  - id: act-02-agent
    source: terminal            # browser | terminal
    steps:
      - id: p1-ask
        caption: "The agent answers from inside the sandbox"   # max 84 chars, max 2 lines
        proof_point: P1         # optional, ^[A-Za-z0-9-]{1,16}$, shown in the runsheet
        expect: "answer mentions the policy name"              # optional, max 200: what a good take shows
        fallback: "re-run once; if empty, check the model route"  # optional, max 200
        kind: proof             # proof (default) | explain
        min_hold: 3             # optional seconds, render warns when the step is shown shorter
        fast_forward: 8         # optional factor: speed up this whole step (act-level also allowed)
```

`rdk runsheet` prints the storyboard as a Markdown table (act, step, kind, caption, proof point,
expect, fallback): the presenter's run sheet and the reviewer's checklist.

Caption kinds: a `proof` caption says what the step proves. An `explain` caption gives context, and
`render` draws it in a different style (blue bar with an "i" icon) so viewers can tell context from proof.

Explain captions: anything on screen that a viewer could misread as a failure (`File not found`,
`No tool named ...`, `command not found`, a retry, a slow wait) gets an `explain` caption that is true
for every take, for example "The agent probes for tools here; these messages are expected". Write it
from what the scripted commands guarantee, never from what one take happened to print. Review the
contact sheet for unexplained errors before publishing.

### Caption strip

Captions sit in a bottom strip of the frame. `CAPTION_STRIP_PX` (200 px of 1080) is the caption bar's
tallest size (two 40 px lines with 20 px padding = 144 px) plus its 40 px offset from the bottom edge and a
16 px margin; `render/templates/caption.html` is filled from the same constants (`src/recorder/layout.ts`).
`openTerminal` keeps terminal text out of that strip.

### Fast-forward

Long waits (an agent thinking, a build) are sped up by `render`, not cut:

```ts
term.fastForward(8);                     // or fastForward(page, 8)
await term.run("opencode run ...", { timeoutMs: 600_000, readMs: 0 });
term.normalSpeed();                      // or normalSpeed(page)
```

The recorder appends `{"t_start","t_end","factor"}` segments (seconds in the act video) to the `ff` array of
`timeline/<act>.json`; a segment still open at the end of the act is closed automatically. `render` plays
each segment `factor` times faster (ffmpeg `trim`+`setpts` per segment, then concat), retimes the step captions
and the `.srt` accordingly, and shows a top-right "8x sped up" badge while a segment plays. The caption of the
step that is active stays visible, so pair a fast-forward with a caption that says what is happening.
`fast_forward: <factor>` on a storyboard act or step does the same without code (recorded segments win
where they overlap). The check on the final duration uses the sped-up length.

## Recorder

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
| `startTerm({rcFile?, command?, cwd?, env?, port?, fontSize?, promptStamp?})` -> `{url, port, stop(), promptCount()}`; `ttydAvailable()` | ttyd on 127.0.0.1. `promptStamp: true` runs bash with a generated wrapper rc (private mkdtemp dir) that sources your absolute `rcFile` and then chains `PROMPT_COMMAND` to bump a counter file, read with `promptCount()` |
| `openTerminal(page, {rcFile?, cwd?, env?, firstPromptMs = 60000, fontSize?, reserveBottomPx = CAPTION_STRIP_PX})` -> `{run, stop, fastForward, normalSpeed}` | presenter terminal in the page: waits for the first prompt (throws if none), reserves the caption strip, focuses xterm |
| `run(cmd, {readMs = 3000, maxReadMs = 7000, timeoutMs = 300000})` | types like a person, waits for the prompt to return (throws on timeout), then holds `min(readMs, maxReadMs)` for reading |
| `fastForward(page, factor = 8)`, `normalSpeed(page)` | mark a sped-up stretch in the timeline (also on the terminal handle) |
| `softHighlight(page, locator, label?, ms = 3000)` | highlight when the element appears within 4 s, otherwise just hold the beat |
| `isRecording()` | `DEMO_RECORD === "1"`; specs call `test.skip(!isRecording(), ...)` so CI can still list them |
| `CAPTION_STRIP_PX`, `CAPTION_BOTTOM_PX`, ... | caption geometry shared with `render` |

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

Terminal acts:

```ts
const term = await openTerminal(page, { rcFile: "recording/term.rc" });   // rc = your presenter shell setup
try {
  await term.run("openshell sandbox list");             // returns after the output, then 3 s of reading time
  term.fastForward(8);
  await term.run("opencode run 'audit the repo'", { timeoutMs: 600_000, readMs: 4000 });
  term.normalSpeed();
} finally {
  term.stop();
}
```

`recording/term.rc` stays free of recorder code: the kit adds the prompt stamp itself. Do not set
`PROMPT_COMMAND` in a way that cannot be chained (an array in bash 5.1+ is not supported).
`reserveBottomPx` (default `CAPTION_STRIP_PX`) shrinks the terminal container, repaints the strip with the
terminal background and makes xterm refit, so text never renders under a caption.

Playwright wipes its `outputDir` at the start of every run. The fixture throws a clear error when that
directory is, contains or is inside `<out>/raw`; set `outputDir: "./recording/out/pw-results"` and a generous
`timeout` (acts run for minutes) in the demo's `playwright.config.ts`.

### rdk snap

`rdk snap <url...> [--out recording/out/snap]` opens each URL with the saved login session and the recorder's
masking, and writes `NN-<slug>.png` plus `NN-<slug>.aria.yml` (Playwright `ariaSnapshot()`, masked). Run it
before writing a spec so selectors come from the real page, not from memory.

### rdk record

`rdk record` runs from the demo repo root: preflight (ffmpeg, ttyd when an act is a terminal act,
Playwright chromium) -> source `--env-script` (bash, exported) -> `rdk login` (unless `--skip-login`) ->
`--reset FILE` (once, or before every act with `--reset-each`) -> for each act (all, or `--acts a,b`)
`DEMO_RECORD=1 RDK_ACT=<id> npx playwright test <spec>` (spec = the act's `spec:` or
`recording/acts/<id>.spec.ts`) -> `rdk render` (`--min/--max`, skipped by `--no-render`) -> `rdk redact`
on the out dir -> prints the mp4, srt and sheet paths. It never prints the environment.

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
bash tests/record.test.sh               # rdk record with stub rdk/npx
npm run test:recorder                   # local-only recording test; ttyd part skipped if ttyd is missing
```

Releases are annotated tags `vX.Y.Z`; the kit stays 0.x until three demos use it.
