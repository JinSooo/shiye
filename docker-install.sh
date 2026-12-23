#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ -n "$(docker compose ps -q capture)" ]]; then
  echo '拾页正在运行。请先停止服务，避免重复绑定。'
  exit 1
fi
echo '首次安装请先复制完整模板，在自己的拾页副本上添加 Notion 连接。
https://regular-scabiosa-970.notion.site/7b403d38bd8083c983b30102effda794'
if [[ -z "${NOTION_PARENT:-}" ]]; then read -r -p '拾页副本链接  ' NOTION_PARENT; fi
if [[ -z "${NOTION_TOKEN:-}" ]]; then read -r -s -p 'Notion 密钥（输入隐藏）  ' NOTION_TOKEN; echo; fi
export NOTION_TOKEN NOTION_PARENT
docker compose build capture
docker compose run --rm -T capture node setup.ts
if [[ -z "${WECHAT_SESSION:-}" ]]; then
  WECHAT_SESSION=$(docker compose run --rm -T capture node --input-type=module -e \
    'import {login} from "./wx.mjs"; process.stdout.write(await login())')
fi
export WECHAT_SESSION
docker compose up -d --no-build capture
docker compose logs --tail 5 capture
