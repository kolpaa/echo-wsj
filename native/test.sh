#!/bin/sh
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d ./test.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -parse-as-library Audio.swift Tests.swift -o "$tmp/tests"
"$tmp/tests"
