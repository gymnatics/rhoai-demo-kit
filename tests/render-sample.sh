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

# --- contact sheet: 6 tiles of 560 px ------------------------------------------
test -s "$W/out/sample-0.0.1-sheet.png"
SW="$(ffprobe -v error -select_streams v:0 -show_entries stream=width -of csv=p=0 "$W/out/sample-0.0.1-sheet.png")"
[ "$SW" = "3360" ] || { echo "render-sample: FAIL sheet width $SW, want 3360" >&2; exit 1; }
echo "sheet width: $SW"

# --- fast-forward: 20 s clip, raw 4..16 s played at 8x (12 s -> 1.5 s) => 9.5 s --------
mkdir -p "$W/ff/raw" "$W/ff/timeline"
ffmpeg -y -v error -nostdin -f lavfi -i testsrc2=size=1920x1080:rate=30 -t 20 -c:v libx264 "$W/ff/raw/actff.mp4"
cat > "$W/ff/storyboard.yaml" <<'YAML'
schemaVersion: 1
title: Fast forward check
acts:
  - id: actff
    source: terminal
    steps:
      - {id: sa, caption: "Before the wait", proof_point: P1, expect: "prompt visible", fallback: "rerun", kind: proof}
      - {id: sb, caption: "The agent is working, fast forwarded"}
      - {id: sc, caption: "Same words", kind: explain}
      - {id: sd, caption: "Same words", kind: proof}
YAML
echo '{"steps":[{"id":"sa","t_start":1},{"id":"sb","t_start":10},{"id":"sc","t_start":17},{"id":"sd","t_start":18.5}],"ff":[{"t_start":4,"t_end":16,"factor":8}]}' > "$W/ff/timeline/actff.json"
ERR="$(RDK_KEEP_WORK=1 node "$HERE/dist/cli/index.js" render \
  --storyboard "$W/ff/storyboard.yaml" --name ffs --version 0.0.1 \
  --out "$W/ff/out" --raw "$W/ff/raw" --timeline "$W/ff/timeline" --card-seconds 2 --no-publish 2>&1 >/dev/null)" || { echo "$ERR" >&2; exit 1; }
KEPT="$(printf '%s\n' "$ERR" | sed -n 's/^work dir kept: //p')"
trap 'rm -rf "$W" "$KEPT"' EXIT
F="$W/ff/out/ffs-0.0.1.mp4"
DUR="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$F")"
awk -v d="$DUR" 'BEGIN{x=d-13.5; if(x<0)x=-x; exit !(x<=0.5)}' || { echo "render-sample: FAIL ff duration $DUR, want 13.5 +-0.5" >&2; exit 1; }
echo "ff duration: $DUR (want 13.5)"

# SRT: card 2 s; sa 1 -> 3.000; sb raw 10 -> 4 + 6/8 = 4.75 -> 6.750; sc raw 17 -> 4 + 1.5 + 1 = 6.5 -> 8.500
SRT="$W/ff/out/ffs-0.0.1.srt"
grep -q '^00:00:03,000 --> 00:00:06,750$' "$SRT" || { echo "render-sample: FAIL srt cue 1" >&2; cat "$SRT" >&2; exit 1; }
grep -q '^00:00:06,750 --> 00:00:08,500$' "$SRT" || { echo "render-sample: FAIL srt cue 2" >&2; cat "$SRT" >&2; exit 1; }
grep -q '^00:00:08,500 --> ' "$SRT" || { echo "render-sample: FAIL srt cue 3" >&2; exit 1; }
echo "ff srt: ok"

# Badge: mean colour of a padding strip inside the badge area, inside (t=7.2 s) vs outside (t=4 s) the segment.
badge_rgb() {
    ffmpeg -v error -nostdin -ss "$1" -i "$F" -frames:v 1 -vf "crop=60:6:1700:40,scale=1:1" -f rawvideo -pix_fmt rgb24 - | od -An -tu1 | tr -s ' ' | sed 's/^ //'
}
IN="$(badge_rgb 7.2)"; OUTSIDE="$(badge_rgb 4)"
set -- $IN
{ [ "$1" -gt 200 ] && [ "$2" -lt 60 ] && [ "$3" -lt 60 ]; } || { echo "render-sample: FAIL badge not visible inside segment (rgb: $IN)" >&2; exit 1; }
set -- $OUTSIDE
{ [ "$1" -lt 200 ] || [ "$2" -ge 60 ]; } || { echo "render-sample: FAIL badge visible outside segment (rgb: $OUTSIDE)" >&2; exit 1; }
echo "badge: inside rgb=$IN outside rgb=$OUTSIDE"

# Explain captions use a different style than proof captions with the same text.
A="$(md5 -q "$KEPT/captions/actff__sc.png" 2>/dev/null || md5sum "$KEPT/captions/actff__sc.png" | cut -d' ' -f1)"
B="$(md5 -q "$KEPT/captions/actff__sd.png" 2>/dev/null || md5sum "$KEPT/captions/actff__sd.png" | cut -d' ' -f1)"
[ "$A" != "$B" ] || { echo "render-sample: FAIL explain caption looks like a proof caption" >&2; exit 1; }
echo "explain style: distinct"

# Declared fast_forward (act-level 4x on an 8 s clip -> 2 s; card 2 s each side)
mkdir -p "$W/ff2/raw" "$W/ff2/timeline"
ffmpeg -y -v error -nostdin -f lavfi -i testsrc2=size=1920x1080:rate=30 -t 8 -c:v libx264 "$W/ff2/raw/actd.mp4"
cat > "$W/ff2/storyboard.yaml" <<'YAML'
schemaVersion: 1
title: Declared fast forward
acts:
  - id: actd
    source: terminal
    fast_forward: 4
    steps:
      - {id: s1, caption: "Declared"}
YAML
echo '{"steps":[{"id":"s1","t_start":0}]}' > "$W/ff2/timeline/actd.json"
node "$HERE/dist/cli/index.js" render --storyboard "$W/ff2/storyboard.yaml" --name ffd --version 0.0.1 \
  --out "$W/ff2/out" --raw "$W/ff2/raw" --timeline "$W/ff2/timeline" --card-seconds 2 --no-publish >/dev/null
DUR2="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$W/ff2/out/ffd-0.0.1.mp4")"
awk -v d="$DUR2" 'BEGIN{x=d-6; if(x<0)x=-x; exit !(x<=0.5)}' || { echo "render-sample: FAIL declared ff duration $DUR2, want 6" >&2; exit 1; }
echo "declared ff duration: $DUR2 (want 6)"
echo "render-sample: ok"
