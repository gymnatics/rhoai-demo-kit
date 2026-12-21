#!/usr/bin/env bash
# Redaction gate tests. Leak samples are built at runtime by string
# concatenation so no real-looking secret is stored in this file.
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"
RED="$HERE/bin/rdk-redact.sh"
W="$(mktemp -d "${TMPDIR:-/tmp}/rdk-redact.XXXXXX")"
trap 'rm -rf "$W"' EXIT
export RDK_DENYLIST="$W/none.txt"
PASS=0; FAIL=0; TOTAL=0

ok()   { TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1)); echo "ok   $1"; }
bad()  { TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1)); echo "FAIL $1"; }
# check <name> <expected rc> <actual rc>
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (rc=$3, want $2)"; fi; }

run() { OUT="$(bash "$RED" "$@" 2>&1)"; RC=$?; }

A="app""s"; DOT="."
HOST="${A}${DOT}clu1.example.net"
TOKEN="sha256""~""abcdefghijklmnopqrstuvwxyz0123456789ABCD"
JWT="ey""JhbGciOiJIUzI1NiJ9"".""ey""JzdWIiOiJ4eHh4eHh4eCJ9"
AWS="AK""IA""ABCDEFGHIJKLMNOP"
PK="-----BEGIN"" RSA PRIV""ATE KEY-----"
LAB="open""tlc"
SBX="sand""box1234"
PORT=":64""43"
MAAS="sk-oai""-ABCDEF123456"

mk() { printf '%s\n' "$2" > "$W/$1"; }

mk clean.txt "nothing to see here, apps.example.com is allowed"
run "$W/clean.txt"; check "clean file passes" 0 "$RC"

mk host.txt "route https://console.${HOST}/x"
run "$W/host.txt"; check "cluster apps hostname flagged" 1 "$RC"
case "$OUT" in *"host.txt:1: apps-domain"*) ok "reports file:line and rule" ;; *) bad "reports file:line and rule: $OUT" ;; esac
case "$OUT" in *"clu1"*) bad "value must not be printed" ;; *) ok "value is never printed" ;; esac

mk allow.txt "visit https://console.${A}.example.com/ and <apps-domain>"
run "$W/allow.txt"; check "apps.example.com allowlisted" 0 "$RC"

mk port.txt "api https://x.example.net${PORT}"
run "$W/port.txt"; check "api port flagged" 1 "$RC"
mk tok.txt "token ${TOKEN}"
run "$W/tok.txt"; check "oc token flagged" 1 "$RC"
mk jwt.txt "bearer ${JWT}"
run "$W/jwt.txt"; check "jwt flagged" 1 "$RC"
mk aws.txt "id ${AWS}"
run "$W/aws.txt"; check "aws key id flagged" 1 "$RC"
mk pk.txt "${PK}"
run "$W/pk.txt"; check "private key header flagged" 1 "$RC"
mk lab.txt "cluster ${LAB} lab"
run "$W/lab.txt"; check "lab name flagged" 1 "$RC"
mk sbx.txt "env ${SBX}"
run "$W/sbx.txt"; check "sandbox number flagged" 1 "$RC"
mk maas.txt "key ${MAAS}"
run "$W/maas.txt"; check "maas key prefix flagged" 1 "$RC"

mkdir -p "$W/d/sub"
mk d/sub/leak.txt "${LAB}"
mk d/ok.txt "fine"
run "$W/d"; check "directories are scanned recursively" 1 "$RC"
case "$OUT" in *"sub/leak.txt:1"*) ok "recursive hit names nested file" ;; *) bad "recursive hit names nested file: $OUT" ;; esac

printf '\000\001%s\n' "$LAB" > "$W/bin.dat"
run "$W/bin.dat"; check "binary files are skipped" 0 "$RC"

printf '# comment\nAcmeCorpCustomer\n' > "$W/deny.txt"
mk cust.txt "contract with acmecorpcustomer ltd"
RDK_DENYLIST="$W/deny.txt" run "$W/cust.txt"; check "denylist hit flagged (case-insensitive)" 1 "$RC"
case "$OUT" in *"cust.txt:1: denylist"*) ok "denylist reports rule only" ;; *) bad "denylist reports rule only: $OUT" ;; esac
RDK_DENYLIST="$W/deny.txt" run "$W/clean.txt"; check "denylist does not flag clean file" 0 "$RC"

# git modes
G="$W/repo"; mkdir -p "$G"
( cd "$G" && git init -q . && git config user.email t@example.com && git config user.name t \
  && printf 'fine\n' > a.txt && git add a.txt && git commit -q -m init )
( cd "$G" && bash "$RED" --tracked >/dev/null 2>&1 ); check "--tracked clean repo passes" 0 $?
( cd "$G" && printf '%s\n' "${LAB}" > b.txt && git add b.txt && bash "$RED" --tracked >/dev/null 2>&1 ); check "--tracked flags a tracked leak" 1 $?
( cd "$G" && git rm -q --cached b.txt && bash "$RED" --tracked >/dev/null 2>&1 ); check "--tracked ignores untracked files" 0 $?
( cd "$G" && git add b.txt && bash "$RED" --staged >/dev/null 2>&1 ); check "--staged flags a staged leak" 1 $?
( cd "$G" && git reset -q && bash "$RED" --staged >/dev/null 2>&1 ); check "--staged clean when nothing staged" 0 $?

bash "$RED" >/dev/null 2>&1; check "no arguments is a usage error" 2 $?

echo "$PASS/$TOTAL passed"
[ "$FAIL" -eq 0 ]
