#!/usr/bin/env bash
# rdk-record.sh - `rdk record`: record every act of a demo and render the video.
#   preflight -> source env script -> rdk login -> reset -> playwright per act -> rdk render -> redact out dir
# Secrets stay in the environment: this script never prints, traces or passes them on a command line.
# Run from the demo repo root. Bash 3.2 compatible.
set -eu

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

usage() {
    cat <<'USAGE'
rdk record [options]   (run from the demo repo root)
  --acts a,b          record only these act ids (default: all acts of the storyboard, in order)
  --env-script FILE   bash file sourced first (set -a), for example scripts/recording-env.sh
  --reset FILE        bash script run once before the first act (put the demo into its start state)
  --reset-each        run the --reset script before every act instead of once
  --skip-login        do not run `rdk login` (terminal-only demos, or a still-valid recording/.auth/state.json)
  --min S --max S     required video duration in seconds, passed to `rdk render`
  --no-render         record only (skip render and the contact sheet)
  --storyboard FILE   default recording/storyboard.yaml
  --out DIR           default recording/out
Per act it runs: DEMO_RECORD=1 RDK_ACT=<id> npx playwright test <act spec>
(spec = the act's `spec` in the storyboard, else recording/acts/<id>.spec.ts)
Ends by printing the mp4, srt and contact sheet paths.
USAGE
}

ACTS="" ENVS="" RESET="" RESET_EACH=0 SKIP_LOGIN=0 MIN="" MAX="" RENDER=1
SB="recording/storyboard.yaml" OUT="recording/out"
need() { [ "$2" -ge 2 ] || { echo "rdk record: $1 needs a value" >&2; exit 2; }; }
while [ $# -gt 0 ]; do
    case "$1" in
        --acts) need "$1" $#; ACTS="$2"; shift 2 ;;
        --env-script) need "$1" $#; ENVS="$2"; shift 2 ;;
        --reset) need "$1" $#; RESET="$2"; shift 2 ;;
        --reset-each) RESET_EACH=1; shift ;;
        --skip-login) SKIP_LOGIN=1; shift ;;
        --min) need "$1" $#; MIN="$2"; shift 2 ;;
        --max) need "$1" $#; MAX="$2"; shift 2 ;;
        --no-render) RENDER=0; shift ;;
        --storyboard) need "$1" $#; SB="$2"; shift 2 ;;
        --out) need "$1" $#; OUT="$2"; shift 2 ;;
        -h|--help) usage; exit 0 ;;
        *) echo "rdk record: unknown option $1" >&2; usage >&2; exit 2 ;;
    esac
done
if [ "$RESET_EACH" -eq 1 ] && [ -z "$RESET" ]; then echo "rdk record: --reset-each needs --reset FILE" >&2; exit 2; fi
[ -f "$SB" ] || { echo "rdk record: storyboard $SB not found (run from the demo repo root)" >&2; exit 2; }
[ -z "$ENVS" ] || [ -f "$ENVS" ] || { echo "rdk record: env script $ENVS not found" >&2; exit 2; }
[ -z "$RESET" ] || [ -f "$RESET" ] || { echo "rdk record: reset script $RESET not found" >&2; exit 2; }

rdk() {
    if [ -n "${RDK_BIN:-}" ]; then "$RDK_BIN" "$@"; else node "$ROOT/dist/cli/index.js" "$@"; fi
}

# Act list: "id<TAB>spec" lines from the storyboard.
ALL="$(rdk acts --storyboard "$SB")" || exit 1
SEL=""
if [ -n "$ACTS" ]; then
    for a in $(printf '%s' "$ACTS" | tr ',' ' '); do
        line="$(printf '%s\n' "$ALL" | awk -F'\t' -v a="$a" '$1==a')"
        [ -n "$line" ] || { echo "rdk record: act '$a' is not in $SB" >&2; exit 2; }
    done
    # keep storyboard order
    SEL="$(printf '%s\n' "$ALL" | awk -F'\t' -v l=",$ACTS," 'index(l, "," $1 ",")')"
else
    SEL="$ALL"
fi
[ -n "$SEL" ] || { echo "rdk record: no acts to record" >&2; exit 2; }

# --- preflight ---------------------------------------------------------------
missing=""
if [ "$RENDER" -eq 1 ]; then
    command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 || missing="$missing ffmpeg/ffprobe"
fi
if grep -Eq 'source:[[:space:]]*"?terminal' "$SB"; then
    command -v ttyd >/dev/null 2>&1 || missing="$missing ttyd"
fi
CHECK="${RDK_CHROMIUM_CHECK:-node --input-type=module -e 'import {existsSync} from \"node:fs\"; import {chromium} from \"@playwright/test\"; process.exit(existsSync(chromium.executablePath()) ? 0 : 1)'}"
sh -c "$CHECK" >/dev/null 2>&1 || missing="$missing chromium(npx playwright install chromium)"
if [ -n "$missing" ]; then echo "rdk record: preflight failed, missing:$missing" >&2; exit 1; fi
printf '%s\n' "$SEL" | while IFS="$(printf '\t')" read -r id spec; do
    [ -f "$spec" ] || { echo "rdk record: spec $spec for act '$id' not found" >&2; exit 1; }
done || exit 1

# --- environment, login, reset ----------------------------------------------
if [ -n "$ENVS" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$ENVS"
    set +a
fi
if [ "$SKIP_LOGIN" -eq 0 ]; then
    echo "rdk record: login"
    rdk login || { echo "rdk record: login failed" >&2; exit 1; }
fi
run_reset() {
    echo "rdk record: reset"
    bash "$RESET" || { echo "rdk record: reset script failed" >&2; exit 1; }
}
[ -n "$RESET" ] && [ "$RESET_EACH" -eq 0 ] && run_reset

# --- record ------------------------------------------------------------------
FIRST=1
while IFS="$(printf '\t')" read -r id spec <&3; do
    [ -n "$id" ] || continue
    [ -n "$RESET" ] && [ "$RESET_EACH" -eq 1 ] && run_reset
    echo "rdk record: act $id ($spec)"
    DEMO_RECORD=1 RDK_ACT="$id" RDK_OUT="$OUT" npx playwright test "$spec" \
        || { echo "rdk record: act '$id' failed" >&2; exit 1; }
    FIRST=0
done 3<<RDK_ACTS
$SEL
RDK_ACTS
[ "$FIRST" -eq 0 ] || { echo "rdk record: nothing recorded" >&2; exit 1; }

# --- render, redact, report --------------------------------------------------
if [ "$RENDER" -eq 1 ]; then
    set -- --storyboard "$SB" --out "$OUT"
    [ -z "$MIN" ] || set -- "$@" --min "$MIN"
    [ -z "$MAX" ] || set -- "$@" --max "$MAX"
    rdk render "$@" || { echo "rdk record: render failed" >&2; exit 1; }
fi
rdk redact "$OUT" || { echo "rdk record: redaction gate failed on $OUT" >&2; exit 1; }
if [ "$RENDER" -eq 1 ]; then
    mp4="$(ls -t "$OUT"/*.mp4 2>/dev/null | head -1)"
    if [ -n "$mp4" ]; then
        echo "mp4:   $mp4"
        echo "srt:   ${mp4%.mp4}.srt"
        echo "sheet: ${mp4%.mp4}-sheet.png"
    fi
fi
