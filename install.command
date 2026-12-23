#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
[[ "$(uname -s)" == Darwin ]] || { echo '请在 Mac 上打开安装程序。'; exit 1; }
dir="$HOME/Library/Application Support/Shiye"
label=io.github.shiye.capture
plist="$HOME/Library/LaunchAgents/$label.plist"
log="$HOME/Library/Logs/Shiye/service.log"
mkdir -p "$dir" "$HOME/Library/LaunchAgents" "$(dirname "$log")"
stage=$(mktemp -d "$dir/build.XXXXXX")
trap 'rm -rf "$stage"' EXIT
unset CAPTURE_DATA NOTION_TOKEN WECHAT_SESSION
echo '拾页  ·  准备本地环境'
bash prepare.sh "$stage"

echo '首次安装请先复制完整模板，在自己的拾页副本上添加 Notion 连接。
https://regular-scabiosa-970.notion.site/7b403d38bd8083c983b30102effda794'
read -r -p '拾页副本链接  ' NOTION_PARENT
read -r -s -p 'Notion 密钥（输入隐藏，已安装可留空）  ' NOTION_TOKEN
printf '\n'
NOTION_TOKEN="$NOTION_TOKEN" NOTION_PARENT="$NOTION_PARENT" "$stage/runtime/bin/node" "$stage/app/setup.ts" "$@"
unset NOTION_TOKEN
"$stage/runtime/bin/node" - "$dir" "$label" "$log" <<'JS' | plutil -convert xml1 -o "$stage/service.plist" -
const [root,Label,log]=process.argv.slice(2)
console.log(JSON.stringify({Label,ProgramArguments:[root+'/current/runtime/bin/node',root+'/current/app/main.ts'],
WorkingDirectory:root+'/current/app',RunAtLoad:true,KeepAlive:true,ThrottleInterval:30,
StandardOutPath:log,StandardErrorPath:log}))
JS
plutil -lint "$stage/service.plist"
domain="gui/$UID"
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
fi
if [[ -d "$dir/current" ]]; then
  mv "$dir/current" "$stage/previous"
fi
mkdir "$dir/current"
mv "$stage/app" "$stage/runtime" "$dir/current/"
mv "$stage/service.plist" "$plist"
rm -f "$dir/heartbeat"
launchctl bootstrap "$domain" "$plist"
echo '正在连接微信…'
for i in {1..65}; do
  if [[ -s "$dir/heartbeat" ]]; then
    echo '拾页已启动。给微信机器人发一句话试试。'
    exit 0
  fi
  sleep 1
done
echo "还没有收到微信响应，请检查 $log"
exit 1
