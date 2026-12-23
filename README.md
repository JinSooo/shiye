# 拾页 · Shiye

**在微信里随手发，在 Notion 里慢慢读。**

读到一篇好文章，把链接发给微信机器人。顺手写一句为什么想留着，下次打开 Notion，就能看到文章和当时的想法。

[下载 Mac 安装包](https://github.com/JinSooo/shiye/archive/refs/heads/main.zip) · [Notion 模板](./TEMPLATE.md) · [Docker 部署](#docker-部署) · [MIT 许可证](./LICENSE)

| 发给机器人的消息 | 拾页会怎么存 |
| --- | --- |
| `https://example.org/post #阅读` | 收藏文章，添加「阅读」标签 |
| `下次散步试试不带耳机 #生活` | 记录一条想法 |
| `https://example.org/post 这个开头值得学 #写作` | 保存文章和想法，自动关联两者 |

每条消息最多一条链接。标签前留空格，可以写多个。重复发送同一网址会补标签。文章无法读取时先保存链接，之后重发可再试。请发送文字或复制链接，分享卡片、图片和语音暂不支持。

## 在 Mac 上安装

需要能绑定微信 ClawBot 的个人微信，以及可以创建内部集成的 Notion 工作区。Mac 需要保持唤醒、联网。只运行一个实例，已有其他机器人时注意微信的替换提示。

1. 在 [Notion 集成管理页](https://www.notion.so/my-integrations) 创建内部集成，允许读取、插入和更新内容。在同一工作区新建空白父页面，在右上角「•••」的连接菜单中添加该集成，复制页面链接。只需授权这一页。
2. [下载 ZIP](https://github.com/JinSooo/shiye/archive/refs/heads/main.zip)，解压，双击 **install.command**。如果系统限制打开脚本，先检查源码，再在终端进入解压目录运行 `bash install.command`。
3. 按提示粘贴父页面链接和内部集成密钥，用本人微信扫描终端中的二维码。密钥输入时不会显示。二维码显示错行时请拉宽终端窗口重新运行。

安装器会校验并安装独立的 Node.js 24 环境、生成空白「拾页」模板、将凭据写入 macOS 钥匙串并设置当前用户登录自启。无需配置数据库 ID、域名或公网入口。安装完成后，下载目录可以移走。

**试一次**　发 `今天想早一点出门 #日常`，收到「已存想法」后，到拾页的「想法」里查看。成功写入会有回执，请勿只凭进程状态判断。

## Docker 部署

在有 Docker Compose v2 的 Linux 主机或 NAS 上解压项目，进入目录执行

```sh
bash docker-install.sh
```

输入同样的页面链接和密钥，扫码后容器在后台启动。也可以由密钥管理工具注入 NOTION_TOKEN、NOTION_PARENT 和已有的 WECHAT_SESSION。会话是包含绑定凭据的敏感数据。Docker 管理员可查看容器环境，请只在可信主机运行，不要公开容器配置或日志。

- 查看状态用 `docker compose ps`，查看收发用 `docker compose logs --tail 20 capture`。
- 暂停和恢复分别用 `docker compose stop`、`docker compose start`。不要在未注入凭据时直接重建容器。
- 队列、去重进度和模板 ID 保存在卷 `state` 的 `/data`。迁移前停旧实例，保留原卷和绑定凭据，避免未处理的消息无法解密。不要执行 `docker compose down -v`。

## Mac 管理

```sh
# 查看日志
tail -n 20 "$HOME/Library/Logs/Shiye/service.log"
# 暂停至下次登录
launchctl bootout "gui/$UID/io.github.shiye.capture"
# 恢复
launchctl bootstrap "gui/$UID" "$HOME/Library/LaunchAgents/io.github.shiye.capture.plist"
```

更新时重新运行安装器，填写原父页面链接，密钥可以留空。若微信绑定已失效，确认没有待处理消息后运行 `bash install.command --login`。更换绑定后，旧会话加密的待处理消息可能无法恢复。

卸载时先暂停服务，移走 `~/Library/LaunchAgents/io.github.shiye.capture.plist`，再按需备份和移走 `~/Library/Application Support/Shiye` 与 `~/Library/Logs/Shiye`。在「钥匙串访问」中搜索 `io.github.shiye.capture` 删除对应凭据，在微信和 Notion 取消授权。Notion 中已保存的内容会保留。

## 数据与限制

- 仅处理绑定用户发来的私聊。消息通过微信 iLink 收取，直接写入你授权的 Notion。没有项目方中转服务。请勿上传含私人访问凭据的链接。
- 读取公开网页时会访问原站和图片服务器。若本机 DNS 返回 198.18.0.0/15 代理地址，会向 Google DNS 查询域名。网站登录、验证码、动态页面都可能导致只保留链接。请尊重原作者和网站使用条款。
- 仅尝试上传不超过 5 MB 的 HTTPS JPEG、PNG、GIF 和 WebP 图片。上传失败时保留外链，外链可能失效。
- 本地 SQLite 保存进度和去重信息，待处理消息正文及回执加密保存。写入最多尝试 3 次，回执最多尝试 8 次。回执失败时请先查看 Notion，再决定是否重发。
- 日志中 `poll ok` 表示微信轮询成功，`capture ok` 表示处理完成，`send ok` 表示回执已发出。Notion 401 请检查密钥，403 或 404 请检查目标工作区、父页面连接及内容权限。
- 本项目为独立开源工具，与微信、Notion 无官方隶属关系。接口变化可能影响使用。

## 开发

使用 Node.js 24.12 或更新的 24.x 版本，运行 `npm ci --ignore-scripts` 和 `npm test`。测试使用模拟消息、临时队列与模拟 Notion 接口。容器离线验证见 [CI](.github/workflows/test.yml)。提交问题前请移除二维码、凭据、私人页面链接和消息正文。
