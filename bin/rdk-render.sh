#!/usr/bin/env bash
# rdk-render.sh - ffmpeg half of `rdk render` (stock ffmpeg: overlay, libx264, mov_text).
# Called by src/cli/render.ts with a work dir holding cards/*.png, captions/*.{png,txt}
# and plan.tsv:
#   ACT <tab> act-id <tab> raw-video
#   STEP <tab> act-id <tab> step-id <tab> t_start <tab> png <tab> txt <tab> min_hold
#   FF   <tab> act-id <tab> t_start <tab> t_end <tab> factor <tab> badge-png   (optional, sped-up spans of the raw video)
# Times in STEP/FF lines are seconds in the RAW act video; the script retimes them after the speed-up.
# Bash 3.2 compatible.
set -eu

WORK="" OUT="" NAME="" VERSION="" MIN="" MAX="" CARD="5" PUBLISH=1
while [ $# -gt 0 ]; do
    case "$1" in
        --work) WORK="$2"; shift 2 ;;
        --out) OUT="$2"; shift 2 ;;
        --name) NAME="$2"; shift 2 ;;
        --version) VERSION="$2"; shift 2 ;;
        --min) MIN="$2"; shift 2 ;;
        --max) MAX="$2"; shift 2 ;;
        --card-seconds) CARD="$2"; shift 2 ;;
        --publish) PUBLISH=1; shift ;;
        --no-publish) PUBLISH=0; shift ;;
        *) echo "rdk-render: unknown option $1" >&2; exit 2 ;;
    esac
done
[ -n "$WORK" ] && [ -n "$OUT" ] && [ -n "$NAME" ] && [ -n "$VERSION" ] || { echo "rdk-render: --work --out --name --version are required" >&2; exit 2; }
command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 || { echo "rdk-render: ffmpeg and ffprobe are required" >&2; exit 1; }

FF="ffmpeg -y -v error -nostdin"
ENC="-c:v libx264 -preset medium -crf 18 -x264-params keyint=60 -an -video_track_timescale 15360"
NORM="fps=30,scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,format=yuv420p"

probe_dur() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1"; }
fmt_srt() { # seconds -> HH:MM:SS,mmm
    awk -v t="$1" 'BEGIN{ms=int(t*1000+0.5); h=int(ms/3600000); ms-=h*3600000; m=int(ms/60000); ms-=m*60000; s=int(ms/1000); ms-=s*1000; printf "%02d:%02d:%02d,%03d", h,m,s,ms}'
}
# mapt <ffc-file> <t>: time t of the raw video -> time in the sped-up video
mapt() { awk -F'\t' -v t="$2" 'BEGIN{d=0} {s=$1+0; e=$2+0; f=$3+0; if (t>s) { x=(t<e?t:e)-s; d+=x*(1-1/f) } } END{printf "%.3f", t-d}' "$1"; }
add() { awk -v a="$1" -v b="$2" 'BEGIN{printf "%.3f", a+b}'; }

mkdir -p "$OUT"
SEGS="$WORK/segs"; mkdir -p "$SEGS"
LIST="$WORK/list.txt"; : > "$LIST"
SRT_BODY="$WORK/body.srt"; : > "$SRT_BODY"
CUE=0

card_clip() { # png -> mp4
    $FF -loop 1 -framerate 30 -t "$CARD" -i "$1" -vf format=yuv420p $ENC "$2"
}
card_clip "$WORK/cards/title.png" "$SEGS/00-title.mp4"
printf "file '%s'\n" "$SEGS/00-title.mp4" >> "$LIST"
OFFSET="$CARD"
EXPECT="$CARD"

N=0
while IFS="$(printf '\t')" read -r kind act raw _rest; do
    [ "$kind" = "ACT" ] || continue
    N=$((N + 1))
    seg="$SEGS/$(printf '%02d' "$N")-$act-norm.mp4"
    capseg="$SEGS/$(printf '%02d' "$N")-$act.mp4"
    $FF -i "$raw" -vf "$NORM" $ENC "$seg"
    dur="$(probe_dur "$seg")"

    # Sped-up spans: clamp to the clip, then trim + setpts per segment and concat.
    ffc="$WORK/ffc.$N.tsv"
    awk -F'\t' -v a="$act" -v d="$dur" '$1=="FF" && $2==a && $3+0 < d+0 {e=$4+0; if (e>d+0) e=d+0; printf "%s\t%.3f\t%s\t%s\n", $3, e, $5, $6}' "$WORK/plan.tsv" | sort -n > "$ffc"
    if [ -s "$ffc" ]; then
        fgraph="" cursor="0" np=0 cc=""
        while IFS="$(printf '\t')" read -r fs fe ff _png; do
            if awk -v a="$cursor" -v b="$fs" 'BEGIN{exit !(b-a > 0.001)}'; then
                fgraph="${fgraph}[0:v]trim=start=${cursor}:end=${fs},setpts=PTS-STARTPTS[p${np}];"
                cc="${cc}[p${np}]"; np=$((np + 1))
            fi
            fgraph="${fgraph}[0:v]trim=start=${fs}:end=${fe},setpts=(PTS-STARTPTS)/${ff}[p${np}];"
            cc="${cc}[p${np}]"; np=$((np + 1))
            cursor="$fe"
        done < "$ffc"
        if awk -v a="$cursor" -v b="$dur" 'BEGIN{exit !(b-a > 0.001)}'; then
            fgraph="${fgraph}[0:v]trim=start=${cursor},setpts=PTS-STARTPTS[p${np}];"
            cc="${cc}[p${np}]"; np=$((np + 1))
        fi
        fgraph="${fgraph}${cc}concat=n=${np}:v=1:a=0,fps=30[ffout]"
        ffseg="$SEGS/$(printf '%02d' "$N")-$act-ff.mp4"
        $FF -i "$seg" -filter_complex "$fgraph" -map "[ffout]" $ENC "$ffseg"
        seg="$ffseg"
        dur="$(probe_dur "$seg")"
    fi

    awk -F'\t' -v a="$act" '$1=="STEP" && $2==a' "$WORK/plan.tsv" > "$WORK/steps.$N.tsv"
    set -- -i "$seg"
    graph=""
    prev="0:v"
    k=0
    nsteps="$(wc -l < "$WORK/steps.$N.tsv" | tr -d ' ')"
    while IFS="$(printf '\t')" read -r _k _a sid ts_raw png txt hold; do
        k=$((k + 1))
        ts="$(mapt "$ffc" "$ts_raw")"
        if [ "$k" -lt "$nsteps" ]; then
            end="$(mapt "$ffc" "$(sed -n "$((k + 1))p" "$WORK/steps.$N.tsv" | cut -f4)")"
        else
            end="$dur"
        fi
        shown="$(awk -v a="$ts" -v b="$end" 'BEGIN{printf "%.3f", b-a}')"
        if awk -v s="$shown" -v h="$hold" 'BEGIN{exit !(s+0 < h+0)}'; then
            echo "rdk-render: warning: step '$sid' is shown ${shown}s, below min_hold ${hold}s" >&2
        fi
        set -- "$@" -i "$png"
        graph="${graph}[${prev}][${k}:v]overlay=0:0:enable='gte(t,${ts})*lt(t,${end})'[v${k}];"
        prev="v${k}"
        CUE=$((CUE + 1))
        {
            echo "$CUE"
            echo "$(fmt_srt "$(add "$OFFSET" "$ts")") --> $(fmt_srt "$(add "$OFFSET" "$end")")"
            cat "$txt"
            echo
        } >> "$SRT_BODY"
    done < "$WORK/steps.$N.tsv"
    # Badge overlays on top of the captions while a span is sped up.
    ov="$k"
    while IFS="$(printf '\t')" read -r fs fe _ff bpng; do
        ov=$((ov + 1))
        set -- "$@" -i "$bpng"
        bs="$(mapt "$ffc" "$fs")"; be="$(mapt "$ffc" "$fe")"
        graph="${graph}[${prev}][${ov}:v]overlay=0:0:enable='gte(t,${bs})*lt(t,${be})'[v${ov}];"
        prev="v${ov}"
    done < "$ffc"
    if [ "$ov" -gt 0 ]; then
        graph="${graph%;}"
        $FF "$@" -filter_complex "$graph" -map "[$prev]" $ENC "$capseg"
    else
        cp "$seg" "$capseg"
    fi
    printf "file '%s'\n" "$capseg" >> "$LIST"
    OFFSET="$(add "$OFFSET" "$dur")"
    EXPECT="$(add "$EXPECT" "$dur")"
done < "$WORK/plan.tsv"

card_clip "$WORK/cards/end.png" "$SEGS/99-end.mp4"
printf "file '%s'\n" "$SEGS/99-end.mp4" >> "$LIST"
EXPECT="$(add "$EXPECT" "$CARD")"

$FF -f concat -safe 0 -i "$LIST" -c copy "$WORK/body.mp4"

BASE="$NAME-$VERSION"
cp "$SRT_BODY" "$OUT/$BASE.srt"
$FF -i "$WORK/body.mp4" -i "$OUT/$BASE.srt" -map 0:v -map 1:s -c:v copy -c:s mov_text \
    -metadata:s:s:0 language=eng -movflags +faststart "$OUT/$BASE.mp4"

# --- contact sheet (review aid, never published): fps=1/4, 6x4 tiles of 560 px; a long video gets -sheet-2.png ...
rm -f "$OUT/$BASE-sheet.png" "$OUT/$BASE"-sheet-*.png
SHEETS="$WORK/sheet"; mkdir -p "$SHEETS"
$FF -i "$OUT/$BASE.mp4" -an -sn -vf "fps=1/4,scale=560:-1,tile=6x4" "$SHEETS/s-%02d.png"
mv "$SHEETS/s-01.png" "$OUT/$BASE-sheet.png"
for extra in "$SHEETS"/s-*.png; do
    [ -e "$extra" ] || continue
    n="${extra##*/s-}"; n="${n%.png}"; n=$((10#$n))
    mv "$extra" "$OUT/$BASE-sheet-$n.png"
done

# --- checks -----------------------------------------------------------------
F="$OUT/$BASE.mp4"
VID="$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,width,height,pix_fmt -of csv=p=0 "$F")"
SUB="$(ffprobe -v error -select_streams s:0 -show_entries stream=codec_name -of csv=p=0 "$F")"
DUR="$(probe_dur "$F")"
echo "$VID"
echo "$SUB"
echo "$DUR"
echo "sheet: $OUT/$BASE-sheet.png"
rc=0
[ "$VID" = "h264,1920,1080,yuv420p" ] || { echo "rdk-render: FAIL video stream '$VID'" >&2; rc=1; }
[ "$SUB" = "mov_text" ] || { echo "rdk-render: FAIL subtitle stream '$SUB'" >&2; rc=1; }
if [ -n "$MIN" ] || [ -n "$MAX" ]; then
    if ! awk -v d="$DUR" -v lo="${MIN:-0}" -v hi="${MAX:-999999}" 'BEGIN{exit !(d>=lo && d<=hi)}'; then
        echo "rdk-render: FAIL duration $DUR outside ${MIN:-0}..${MAX:-inf}" >&2; rc=1
    fi
else
    if ! awk -v d="$DUR" -v e="$EXPECT" 'BEGIN{x=d-e; if(x<0)x=-x; exit !(x<=0.5)}'; then
        echo "rdk-render: FAIL duration $DUR differs from expected $EXPECT by more than 0.5s" >&2; rc=1
    fi
fi
[ "$rc" -eq 0 ] || exit "$rc"

if [ "$PUBLISH" -eq 1 ]; then
    DEST="${RDK_DEMOVIDEOS:-$HOME/DemoVideos}/$NAME/$VERSION"
    mkdir -p "$DEST"
    cp "$F" "$OUT/$BASE.srt" "$DEST/"
    echo "published: $DEST"
fi
