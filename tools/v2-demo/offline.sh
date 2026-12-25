#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
python3 -B demo.py plan
for file in *.cjs; do node --check "$file"; done
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 -B -c 'from context import *; import sys; context(Path(sys.argv[1]))' "$tmp"
root=$(cd ../.. && pwd)
cd "$tmp"
ln -s "$root/backend/node_modules" app/node_modules
ln -s "$root/frontend/node_modules" ui/node_modules
ln -s app backend
npm --prefix app run build
npm --prefix ui run build
cp *.cjs app/
cp -r workflows app/
cd app
mkdir import
LAB_TOKEN=offline LAB_HOOK=probe node prepare.cjs import
node test.cjs
