#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
version=0.25.3
expected=5b51e4b63f54f1e624beba2a65ed7570eac5d14998849bddfdf9d2ca398e4e24
directory="${TECHPACK_VECTORCRAFT_DIR:-.data/vendor/vectorcraft-web-$version}"
if [ -f "$directory/.run-verified-release" ] &&
   [ "$(cat "$directory/.run-verified-release")" = "$expected" ] &&
   [ -f "$directory/index.html" ]; then
  printf '%s\n' "Drawing editor already installed at $directory"
  exit 0
fi
if [ -e "$directory" ]; then
  printf '%s\n' "Choose an empty install path with TECHPACK_VECTORCRAFT_DIR. Existing files were kept." >&2
  exit 1
fi

parent=$(dirname "$directory")
mkdir -p "$parent"
staging=$(mktemp -d "$parent/.vectorcraft-install.XXXXXX")
# Remove the download folder however the script ends; the verified editor is moved out first.
trap 'rm -rf "$staging"' EXIT
archive="$staging/vectorcraft-web-$version.zip"
url="https://github.com/storytold/vectorcraft/releases/download/v$version/vectorcraft-web-$version.zip"
curl --fail --location --retry 2 --output "$archive" "$url"
printf '%s  %s\n' "$expected" "$archive" | shasum -a 256 -c -
unzip -q "$archive" -d "$staging/unpacked"
runtime="$staging/unpacked/vectorcraft-web-$version"
if [ ! -f "$runtime/index.html" ]; then
  runtime="$staging/unpacked"
fi
test -f "$runtime/index.html"
test -n "$(find "$runtime" -maxdepth 1 -name '*.wasm' -print -quit)"
printf '%s\n' "$expected" > "$runtime/.run-verified-release"
mv "$runtime" "$directory"
printf '%s\n' "Drawing editor installed at $directory. Restart the studio to use it."
