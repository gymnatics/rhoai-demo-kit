# Changelog

## 0.3.3

- Highlights stay clear of the caption strip: an element that would sit under the captions (or at the very top) is scrolled to the middle of the viewport before the box is drawn.

## 0.3.2

- Highlights follow their element: the box is repositioned every animation frame (scrolling, re-layout, content inserted above), is drawn only once the element's position is stable, and hides if the element is removed. Previously the box kept the position from the moment it was drawn, so it drifted on auto-refreshing pages such as log views.

## 0.3.1

- Terminal acts: disable ttyd's resize overlay (a "157x36"-style box appeared when the terminal is resized for the caption strip). The recorder test records any size overlay shown during `openTerminal` and fails on one.

## 0.3.0

- `openTerminal(page, {rcFile, cwd, env, firstPromptMs, fontSize, reserveBottomPx})` returns
  `{run, stop, fastForward, normalSpeed}`. It waits for the first shell prompt (throws if none) and
  `run()` types a command, waits until the prompt returns (throws on timeout) and holds for reading
  (`readMs` 3 s, capped by `maxReadMs` 7 s). Built on `startTerm({promptStamp: true})`: a generated wrapper
  rc sources the user rc, then chains `PROMPT_COMMAND` to bump a counter (`promptCount()`).
- Captions no longer cover the typing line: `openTerminal` reserves a bottom strip
  (`CAPTION_STRIP_PX` = 200 px) by shrinking the ttyd container and refitting xterm. The caption bar uses
  the same constants (`src/recorder/layout.ts`); its offset from the bottom edge went from 72 to 40 px.
- Fast-forward: `fastForward(page|term, factor = 8)` / `normalSpeed()` record `ff` segments in
  `timeline/<act>.json`; `rdk render` plays them faster (trim + setpts), retimes step captions and the SRT and
  shows a "sped up" badge. Storyboard `fast_forward: <factor>` on acts and steps does the same declaratively.
- Storyboard fields `proof_point`, `expect`, `fallback`, `kind: proof|explain`. `explain` captions render in a
  distinct style (blue bar with an "i"). `rdk runsheet` prints the storyboard as a Markdown table.
- `softHighlight`, `isRecording`, and a fixture guard that throws when Playwright's `outputDir` is,
  contains or is inside `<out>/raw` (Playwright would delete the recorded acts).
- `rdk render` writes `<demo>-<version>-sheet.png` (contact sheet, not published). Caption overlays no longer
  show two captions on the boundary frame.
- `rdk snap <url...>` (PNG + masked aria snapshot per URL) and `rdk record` (login, reset, record acts,
  render, redact; `bin/rdk-record.sh`).
- CI installs ttyd so the terminal recorder tests run; `tests/record.test.sh` added.

## 0.2.0

- Recorder, exported as `@gymnatics/rhoai-demo-kit/recorder` with type declarations:
  storyboard loader and timeline logger, `hold`/`typeHuman` beats, `highlight`/`clearHighlight`
  overlay, text and credential masking (`installMask`, `maskText`), generic OIDC/Keycloak form
  `login` (password only from an environment variable, storageState under `recording/.auth/`),
  `startTerm` (ttyd on 127.0.0.1) and a Playwright `test` fixture that records 1920x1080 video,
  writes `recording/out/timeline/<act>.json` and DOM snapshots `recording/out/dom/<step>.txt`.
- `rdk login [--headed]` and `rdk term [--rc FILE]` are implemented (no longer "not available").
- `tests/recorder.spec.ts` (`npm run test:recorder`): local-only recording test.

## 0.1.0

- `demo.yaml` JSON Schema (`schema/demo.schema.json`), a strict superset of the
  toolkit's `ext_demo_load_manifest` checks, and `storyboard.yaml` schema.
- `rdk validate`: schema plus semantic checks (entrypoint files exist,
  storyboard ids unique, `PRD.md`/`Decisions.md` untracked, tag equals `v<version>`).
- `rdk redact`: redaction gate (`<paths>`, `--tracked`, `--staged`).
- `rdk render`: captioned, subtitled 1080p mp4 plus `.srt` from act recordings and
  timelines, using stock ffmpeg and Playwright-rendered PNG cards and captions.
- Reusable workflow `.github/workflows/demo-ci.yml` and the kit's own `ci.yml`.
- Not included yet: recorder (`rdk login`, `rdk term`, highlight, mask) planned for 0.2.0.
