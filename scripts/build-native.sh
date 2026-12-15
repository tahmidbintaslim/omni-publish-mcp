#!/bin/sh
set -eu
mkdir -p dist
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for name in Keychain Buffer; do
  output=$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]')
  for arch in arm64 x86_64; do
    swiftc -O -target "$arch-apple-macosx13.0" "native/$name.swift" -o "$work/$arch"
  done
  xcrun lipo -create "$work/arm64" "$work/x86_64" -output "$work/$output"
  codesign --force --sign - "$work/$output"
  codesign --verify --all-architectures "$work/$output"
  mv "$work/$output" "dist/$output"
done
