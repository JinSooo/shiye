#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
dest=$1
case "$(uname -m)" in
  arm64) arch=arm64; sum=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
  x86_64) arch=x64; sum=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  *) echo "需要 Apple Silicon 或 Intel Mac"; exit 1 ;;
esac
archive=node-v24.24.0-darwin-$arch.tar.gz
mkdir -p "$dest/runtime" "$dest/app"
curl --fail --silent --show-error --location --retry 2 "https://nodejs.org/dist/v24.24.0/$archive" -o "$dest/node.tar.gz"
echo "$sum  $dest/node.tar.gz" | shasum -a 256 -c -
tar -xzf "$dest/node.tar.gz" -C "$dest/runtime" --strip-components=1
rm "$dest/node.tar.gz"
export PATH="$dest/runtime/bin:/usr/bin:/bin:/usr/sbin:/sbin"
cp article.ts sources.ts pdf.mjs main.ts notion.ts queue.ts setup.ts template.ts wx.mjs package*.json "$dest/app/"
cd "$dest/app"
npm ci --ignore-scripts --no-fund --no-audit
