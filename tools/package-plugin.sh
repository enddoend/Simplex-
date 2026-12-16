#!/usr/bin/env bash
set -euo pipefail

readonly ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly SLUG="pf-cc-encrypted-chat"
readonly PACKAGE_ROOT="$ROOT_DIR/dist/packages"
readonly STAGING="$PACKAGE_ROOT/plugin/$SLUG"
readonly PLUGIN_ZIP="$ROOT_DIR/pf-cc-encrypted-chat-plugin.zip"
readonly SOURCE_ZIP="$ROOT_DIR/pf-cc-encrypted-chat-source.zip"

rm -rf "$PACKAGE_ROOT" "$PLUGIN_ZIP" "$SOURCE_ZIP"
mkdir -p "$STAGING"

for required in pf-cc-encrypted-chat.php uninstall.php includes assets; do
  if [[ ! -e "$ROOT_DIR/$required" ]]; then
    echo "Missing required plugin runtime path: $required" >&2
    exit 1
  fi
done

cp "$ROOT_DIR/pf-cc-encrypted-chat.php" "$ROOT_DIR/uninstall.php" "$STAGING/"
cp -R "$ROOT_DIR/includes" "$ROOT_DIR/assets" "$STAGING/"
for optional in README.md readme.txt languages; do
  if [[ -e "$ROOT_DIR/$optional" ]]; then
    cp -R "$ROOT_DIR/$optional" "$STAGING/"
  fi
done

php_files=()
while IFS= read -r -d '' file; do php_files+=("$file"); done < <(find "$STAGING" -type f -name '*.php' -print0)
if (("${#php_files[@]}" == 0)); then
  echo "No PHP runtime files found in plugin package." >&2
  exit 1
fi
for file in "${php_files[@]}"; do php -l "$file"; done

mkdir -p "$PACKAGE_ROOT"
(
  cd "$PACKAGE_ROOT/plugin"
  zip -qr "$PLUGIN_ZIP" "$SLUG"
)
unzip -t "$PLUGIN_ZIP"
unzip -Z1 "$PLUGIN_ZIP" | grep -Fxq "$SLUG/pf-cc-encrypted-chat.php"
unzip -Z1 "$PLUGIN_ZIP" | grep -Fxq "$SLUG/uninstall.php"
unzip -Z1 "$PLUGIN_ZIP" | grep -Fxq "$SLUG/includes/class-pfcc-plugin.php"
unzip -Z1 "$PLUGIN_ZIP" | grep -Fxq "$SLUG/assets/js/app.js"

git -C "$ROOT_DIR" archive --format=zip --prefix="$SLUG-source/" HEAD > "$SOURCE_ZIP"
unzip -t "$SOURCE_ZIP"

echo "WordPress plugin ZIP: $PLUGIN_ZIP"
echo "Complete source ZIP: $SOURCE_ZIP"
echo "Plugin package structure and PHP syntax: PASS"
echo "NOTE: this package contains tracked runtime source; a separately built SQLCipher WASM engine and official SimpleX Agent runtime are not inferred or fabricated here."
