# Changelog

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
