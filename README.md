# rhoai-demo-kit

Shared tooling for RHOAI demo repositories (Apache-2.0): a `demo.yaml` schema and
validator, a redaction gate, a video render pipeline and a reusable CI workflow.
Each demo lives in its own repo; the kit is the part they all share. It is not a demo
and it never touches a cluster.

Status: v0.1.0 (schema, validate, redact, render, CI). The recorder
(`rdk login`, `rdk term`) is planned for v0.2.0.

## How a demo repo consumes the kit

`package.json` of the demo:

```json
"devDependencies": {
  "@gymnatics/rhoai-demo-kit": "github:gymnatics/rhoai-demo-kit#v0.1.0",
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
    uses: gymnatics/rhoai-demo-kit/.github/workflows/demo-ci.yml@v0.1.0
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
rdk login | term     (v0.2.0)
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
```

Releases are annotated tags `vX.Y.Z`; the kit stays 0.x until three demos use it.
