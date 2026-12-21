#!/usr/bin/env bash
# `rdk record` tests with stub rdk/npx: order of steps, --acts filter, --reset-each, and that the
# environment (a runtime-built secret) is passed to the children but never echoed.
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"
REC="$HERE/bin/rdk-record.sh"
W="$(mktemp -d "${TMPDIR:-/tmp}/rdk-record.XXXXXX")"
trap 'rm -rf "$W"' EXIT
PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); echo "ok   $1"; }
bad() { FAIL=$((FAIL + 1)); echo "FAIL $1"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$3', want '$2')"; fi; }

SECRET="s3""cr3t-$(date +%s)-$$"
mkdir -p "$W/bin" "$W/demo/recording/acts" "$W/demo/scripts"
LOG="$W/log"

# stub rdk: `acts` goes to the real CLI, everything else is logged (render also creates the mp4)
cat > "$W/bin/rdk" <<STUB
#!/usr/bin/env bash
if [ "\$1" = "acts" ]; then exec node "$HERE/dist/cli/index.js" "\$@"; fi
cmd="\$1"; all="\$*"
echo "rdk \$cmd" >> "$LOG"
if [ "\$cmd" = "render" ]; then
  out=""; while [ \$# -gt 0 ]; do if [ "\$1" = "--out" ]; then out="\$2"; fi; shift; done
  mkdir -p "\$out"; : > "\$out/demo-1.0.0.mp4"
  echo "render-args:\$all" >> "$LOG"
fi
if [ -n "\${RDK_STUB_FAIL:-}" ] && [ "\${RDK_STUB_FAIL:-}" = "\$cmd" ]; then exit 1; fi
exit 0
STUB
cat > "$W/bin/npx" <<STUB
#!/usr/bin/env bash
seen=no; [ -n "\${RDKTEST_SECRET:-}" ] && seen=yes
echo "npx \$* act=\$RDK_ACT record=\$DEMO_RECORD envvisible=\$seen" >> "$LOG"
if [ "\${RDK_STUB_FAIL:-}" = "npx:\$RDK_ACT" ]; then exit 1; fi
exit 0
STUB
chmod +x "$W/bin/rdk" "$W/bin/npx"

cat > "$W/demo/recording/storyboard.yaml" <<'YAML'
schemaVersion: 1
title: Record test
acts:
  - id: a1
    source: browser
    steps:
      - {id: s1, caption: "One"}
  - id: a2
    source: browser
    spec: recording/acts/second.spec.ts
    steps:
      - {id: s2, caption: "Two"}
YAML
: > "$W/demo/recording/acts/a1.spec.ts"
: > "$W/demo/recording/acts/second.spec.ts"
echo "export RDKTEST_SECRET=$SECRET" > "$W/demo/scripts/env.sh"
echo 'echo reset >> "$RDKTEST_LOG"' > "$W/demo/scripts/reset.sh"

export RDK_BIN="$W/bin/rdk" RDK_CHROMIUM_CHECK=true RDKTEST_LOG="$LOG"
run() { : > "$LOG"; OUT="$(cd "$W/demo" && PATH="$W/bin:$PATH" bash "$REC" "$@" 2>&1)"; RC=$?; }
trace() { tr '\n' ',' < "$LOG" | sed 's/,$//'; }

run --env-script scripts/env.sh --reset scripts/reset.sh --min 5 --max 99
check "full run exit" 0 "$RC"
check "full run order" "rdk login,reset,npx playwright test recording/acts/a1.spec.ts act=a1 record=1 envvisible=yes,npx playwright test recording/acts/second.spec.ts act=a2 record=1 envvisible=yes,rdk render,render-args:render --storyboard recording/storyboard.yaml --out recording/out --min 5 --max 99,rdk redact" "$(trace)"
case "$OUT" in *"mp4:   recording/out/demo-1.0.0.mp4"*"sheet: recording/out/demo-1.0.0-sheet.png"*) ok "prints mp4 and sheet paths" ;; *) bad "prints paths: $OUT" ;; esac
case "$OUT$(cat "$LOG")" in *"$SECRET"*) bad "secret echoed" ;; *) ok "environment is never echoed" ;; esac

run --acts a2 --skip-login --no-render
check "acts filter exit" 0 "$RC"
check "acts filter order" "npx playwright test recording/acts/second.spec.ts act=a2 record=1 envvisible=no,rdk redact" "$(trace)"

run --reset scripts/reset.sh --reset-each --skip-login --no-render
check "reset-each order" "reset,npx playwright test recording/acts/a1.spec.ts act=a1 record=1 envvisible=no,reset,npx playwright test recording/acts/second.spec.ts act=a2 record=1 envvisible=no,rdk redact" "$(trace)"

run --acts nope --skip-login
check "unknown act rejected" 2 "$RC"
run --reset-each
check "--reset-each needs --reset" 2 "$RC"
run --bogus
check "unknown option rejected" 2 "$RC"

rm "$W/demo/recording/acts/second.spec.ts"
run --skip-login --no-render
check "missing spec fails before recording" 1 "$RC"
check "nothing ran" "" "$(trace)"
: > "$W/demo/recording/acts/second.spec.ts"

RDK_STUB_FAIL="npx:a1" run --skip-login
check "failing act exits 1" 1 "$RC"
case "$(trace)" in *render*) bad "render must not run after a failed act" ;; *) ok "no render after a failed act" ;; esac

RDK_STUB_FAIL="login" run
check "failed login exits 1" 1 "$RC"
check "failed login stops before recording" "rdk login" "$(trace)"

RDK_CHROMIUM_CHECK=false run --skip-login
check "preflight: chromium missing" 1 "$RC"

echo "record.test: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
