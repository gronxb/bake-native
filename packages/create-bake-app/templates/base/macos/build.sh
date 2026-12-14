#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ -x ./node_modules/.bin/bake ]; then
  ./node_modules/.bin/bake package desktop --target mac --viewport 640x480__LINK_BAKENATIVE__
else
  npx --no-install bake package desktop --target mac --viewport 640x480__LINK_BAKENATIVE__
fi
