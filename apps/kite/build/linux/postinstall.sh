#!/bin/sh
# Debian postinst and RPM %post for Kite.
#
# The Electron Forge makers install the app payload under /usr/lib/kite. The
# update and domain-block helpers and their polkit rules ship inside the app
# resources because the makers have no hook for arbitrary payload files; this
# script moves them to the fixed system locations that the app and the rules
# expect.

set -eu

APP_DIR='/usr/lib/kite'
UPDATE_HELPER_SOURCE="$APP_DIR/resources/linux/kite-update"
UPDATE_HELPER_TARGET="$APP_DIR/kite-update"
UPDATE_RULE_SOURCE="$APP_DIR/resources/linux/50-kite-update.rules"
UPDATE_RULE_TARGET='/usr/share/polkit-1/rules.d/50-kite-update.rules'
BLOCK_HELPER_SOURCE="$APP_DIR/resources/linux/kite-block"
BLOCK_HELPER_TARGET="$APP_DIR/kite-block"
BLOCK_RULE_SOURCE="$APP_DIR/resources/linux/50-kite-block.rules"
BLOCK_RULE_TARGET='/usr/share/polkit-1/rules.d/50-kite-block.rules'

if [ -f "$UPDATE_HELPER_SOURCE" ]; then
  install -o root -g root -m 0755 "$UPDATE_HELPER_SOURCE" "$UPDATE_HELPER_TARGET"
fi

if [ -f "$BLOCK_HELPER_SOURCE" ]; then
  install -o root -g root -m 0755 "$BLOCK_HELPER_SOURCE" "$BLOCK_HELPER_TARGET"
fi

if [ -d "$APP_DIR/resources/linux" ]; then
  install -d -o root -g root -m 0755 /usr/share/polkit-1/rules.d
fi

if [ -f "$UPDATE_RULE_SOURCE" ]; then
  install -o root -g root -m 0644 "$UPDATE_RULE_SOURCE" "$UPDATE_RULE_TARGET"
fi

if [ -f "$BLOCK_RULE_SOURCE" ]; then
  install -o root -g root -m 0644 "$BLOCK_RULE_SOURCE" "$BLOCK_RULE_TARGET"
fi

exit 0
