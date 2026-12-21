#!/usr/bin/env bash
# Builds two lavfi test clips + a sample storyboard, runs `rdk render`, and
# lets rdk-render.sh assert the output with ffprobe. Prints the three probe lines.
set -eu
HERE="$(cd "$(dirname "$0")/.." && pwd)"
W="$(mktemp -d "${TMPDIR:-/tmp}/rdk-sample.XXXXXX")"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/raw" "$W/timeline"

# Two "recordings" (different sizes on purpose: the normaliser must pad/scale).
ffmpeg -y -v error -nostdin -f lavfi -i testsrc2=size=1280x720:rate=25 -t 6 -c:v libvpx-vp9 -b:v 1M "$W/raw/act1.webm" 2>/dev/null \
  || ffmpeg -y -v error -nostdin -f lavfi -i testsrc2=size=1280x720:rate=25 -t 6 -c:v libx264 "$W/raw/act1.mp4"
ffmpeg -y -v error -nostdin -f lavfi -i testsrc2=size=1920x1080:rate=30 -t 4 -c:v libx264 "$W/raw/act2.mp4"

cat > "$W/storyboard.yaml" <<'YAML'
schemaVersion: 1
title: Sample demo
subtitle: Render pipeline check
end_card:
  lines: ["Same agent.", "Nothing left the sandbox."]
  note: "Technology Preview sample"
acts:
  - id: act1
    source: terminal
    steps:
      - {id: s1, caption: "First step caption", min_hold: 1.0}
      - {id: s2, caption: "Second step caption, a little longer than the first one"}
  - id: act2
    source: browser
    steps:
      - {id: s3, caption: "Third step"}
YAML
echo '{"steps":[{"id":"s1","t_start":0.5},{"id":"s2","t_start":3.0}]}' > "$W/timeline/act1.json"
echo '{"steps":[{"id":"s3","t_start":1.0}]}' > "$W/timeline/act2.json"

node "$HERE/dist/cli/index.js" render \
  --storyboard "$W/storyboard.yaml" --name sample --version 0.0.1 \
  --out "$W/out" --raw "$W/raw" --timeline "$W/timeline" --card-seconds 2 --no-publish

test -s "$W/out/sample-0.0.1.srt"
grep -q "Second step caption" "$W/out/sample-0.0.1.srt"
echo "render-sample: ok"
