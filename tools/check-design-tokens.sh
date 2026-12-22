#!/bin/sh
# Compares the colours in DesignTokens.swift and the web package's DesignTokens.ts with RawBoy's DESIGN.md front matter,
# so the apps can't drift apart. (The rest of the two files is compared by the web package's DesignTokens.test.ts.)
# Usage: tools/check-design-tokens.sh [path to a RawBoy checkout]   (default: ../RawBoy)
set -e
cd "$(dirname "$0")/.."
RAWBOY=${1:-../RawBoy}
DESIGN="$RAWBOY/DESIGN.md"
SWIFT=Packages/Sources/RawBoyBrowseKit/DesignTokens.swift
TS=web/packages/viewer/src/kit/DesignTokens.ts
[ -f "$DESIGN" ] || { echo "No $DESIGN: pass the path to a RawBoy checkout." >&2; exit 2; }

# kebab-case name → camelCase, as DesignTokens names them.
camel() { echo "$1" | awk -F- '{ out = $1; for (i = 2; i <= NF; i++) out = out toupper(substr($i, 1, 1)) substr($i, 2); print out }'; }

upper() { tr 'a-f' 'A-F'; }

# check <file> <name in RawBoy> <its hex> <our hex, empty when missing>
check() {
    if [ -z "$4" ]; then
        echo "missing: $2 (#$3) is not in $1"
        echo fail > "$FAIL"
    elif [ "$4" != "$3" ]; then
        echo "differs: $2 is #$3 in RawBoy, #$4 in $1"
        echo fail > "$FAIL"
    else
        echo "ok: $2 #$3 ($(basename "$1"))"
    fi
}

FAIL=$(mktemp)
trap 'rm -f "$FAIL"' EXIT
# The colours block of the front matter: lines like `  ink-black: "#121212"` until the next top-level key.
COLOURS=$(sed -n '/^colors:/,/^[a-z]/p' "$DESIGN" | grep -E '^ +[a-z-]+: "#[0-9a-fA-F]{6}"') \
    || { echo "No colours in $DESIGN." >&2; exit 2; }
echo "$COLOURS" | while IFS= read -r line; do
    name=$(echo "$line" | sed -E 's/^ *([a-z-]+):.*/\1/')
    hex=$(echo "$line" | sed -E 's/.*"#([0-9a-fA-F]{6})".*/\1/' | upper)
    ours=$(camel "$name")
    check "$SWIFT" "$name" "$hex" "$(sed -nE "s/.*static let $ours: UInt32 = 0x([0-9A-Fa-f]{6}).*/\1/p" "$SWIFT" | upper)"
    check "$TS" "$name" "$hex" "$(sed -nE "s/^ *$ours: '#([0-9A-Fa-f]{6})'.*/\1/p" "$TS" | upper)"
done
[ ! -s "$FAIL" ]
