#!/usr/bin/env bash
# rdk-redact.sh - redaction gate. Reports file:line and the rule name only,
# never the matched value. Exit 1 on any hit.
#
# Usage: rdk-redact.sh <path>... | --tracked | --staged
#   paths may be files or directories (scanned recursively).
#   --tracked  every file in `git ls-files` (run from the repo root)
#   --staged   files in the git index (pre-commit use)
# Optional local denylist (fixed strings, one per line, '#' comments):
#   ${RDK_DENYLIST:-$HOME/.config/rhoai-demo-kit/denylist.txt}
# Bash 3.2 compatible.
set -u

# Rules are split in pieces so this file does not match its own patterns.
NAMES=()
REGEXES=()
add_rule() { NAMES+=("$1"); REGEXES+=("$2"); }

add_rule "apps-domain"   'apps\.[a-z0-9-]+\.[a-z0-9.-]+'
add_rule "api-port"      ':64''43'
add_rule "ocp-token"     'sha256''~[A-Za-z0-9_-]{20,}'
add_rule "maas-key"      'sk-oai''-[A-Za-z0-9]'
add_rule "jwt"           'ey''J[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'
add_rule "lab-name"      'open''tlc|sand''box[0-9]{3,}'
add_rule "private-key"   'BEGIN'' [A-Z ]*PRIV''ATE'
add_rule "aws-key-id"    'AK''IA[0-9A-Z]{16}'

# Matches that are allowed for a rule (prefix match on the matched text).
allowed() { # rule match
    case "$1" in
        apps-domain) case "$2" in apps.example.com*) return 0 ;; esac ;;
    esac
    return 1
}

DENYLIST="${RDK_DENYLIST:-$HOME/.config/rhoai-demo-kit/denylist.txt}"
DENY_CLEAN=""

scan_file() {
    local f="$1" i m n v
    [ -f "$f" ] || return 0
    i=0
    while [ "$i" -lt "${#NAMES[@]}" ]; do
        grep -InoE -- "${REGEXES[$i]}" "$f" 2>/dev/null | while IFS= read -r m; do
            n="${m%%:*}"; v="${m#*:}"
            allowed "${NAMES[$i]}" "$v" && continue
            printf '%s:%s: %s\n' "$f" "$n" "${NAMES[$i]}"
        done
        i=$((i + 1))
    done
    if [ -n "$DENY_CLEAN" ]; then
        grep -InoiF -f "$DENY_CLEAN" -- "$f" 2>/dev/null | while IFS= read -r m; do
            printf '%s:%s: denylist\n' "$f" "${m%%:*}"
        done
    fi
}

scan_path() {
    local p="$1" f
    if [ -d "$p" ]; then
        find "$p" -type f -not -path '*/.git/*' -not -path '*/node_modules/*' | while IFS= read -r f; do
            scan_file "$f"
        done
    else
        scan_file "$p"
    fi
}

main() {
    local mode="paths"
    case "${1:-}" in
        -h|--help|"") echo "usage: rdk-redact.sh <path>... | --tracked | --staged" >&2; return 2 ;;
        --tracked) mode="tracked"; shift ;;
        --staged) mode="staged"; shift ;;
    esac

    if [ -f "$DENYLIST" ]; then
        DENY_CLEAN="$(mktemp "${TMPDIR:-/tmp}/rdk-deny.XXXXXX")"
        grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "$DENYLIST" > "$DENY_CLEAN" || true
        [ -s "$DENY_CLEAN" ] || { rm -f "$DENY_CLEAN"; DENY_CLEAN=""; }
    fi
    trap '[ -n "$DENY_CLEAN" ] && rm -f "$DENY_CLEAN"' EXIT

    local out="" f
    case "$mode" in
        tracked)
            out="$(git ls-files | while IFS= read -r f; do scan_file "$f"; done)" ;;
        staged)
            out="$(git diff --cached --name-only --diff-filter=ACMR | while IFS= read -r f; do scan_file "$f"; done)" ;;
        paths)
            out="$(for f in "$@"; do scan_path "$f"; done)" ;;
    esac
    if [ -n "$out" ]; then
        printf '%s\n' "$out" | sort -u
        echo "redact: FAILED (values are never printed; see file:line above)" >&2
        return 1
    fi
    echo "redact: clean"
    return 0
}

main "$@"
