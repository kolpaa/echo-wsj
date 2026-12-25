#!/bin/sh
set -eu
: "${1:?Usage: native/build.sh <output-path>}"
dir=$(dirname "$0")
mkdir -p "$(dirname "$1")"
xcrun swiftc -O -target arm64-apple-macosx14.0 -parse-as-library \
    "$dir/Audio.swift" "$dir/Capture.swift" -o "$1"
