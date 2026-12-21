# Changelog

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
