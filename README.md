<div align="center">

# 拾页 · Shiye

**在微信里随手发，在 Notion 里慢慢读。**

链接、随手记和标签，直接存入自己的 Notion。支持 Mac 和 Docker。

[下载 ZIP](https://github.com/JinSooo/shiye/archive/refs/heads/main.zip)　·　[Mac 安装](#在-mac-上安装)　·　[Docker 部署](#docker-部署)　·　[查看并复制 Notion 模板](https://regular-scabiosa-970.notion.site/7b403d38bd8083c983b30102effda794)

</div>

## 一条微信，两条记录

<table>
<tr><th width="42%">微信里发送</th><th>Notion 里回看</th></tr>
<tr><td valign="top">

<img src="./docs/wechat.jpg" alt="微信发送 example.com 链接、收藏助手联调和测试标签" width="100%">

这条消息会生成一篇文章、一条关联想法，两边都带有 <b>#测试</b> 标签。

</td><td>

<a href="https://regular-scabiosa-970.notion.site/7b403d38bd8083c983b30102effda794"><img src="./docs/notion.jpg" alt="拾页首页的快捷操作、阅读流、思想地和领域" width="100%"></a>

</td></tr>
</table>

左图是微信实发消息，右图是可复制的空白模板。正文提取成功后，微信回执示例如下。

```text
已收藏 · Example Domain
已关联想法 · 收藏助手联调
#测试
```

### 平时怎么发

读到一篇好文章，复制链接，再写一句为什么想留着。下次翻到这条想法，点「关联链接」就能回到那篇文章。

| 想存什么 | 在微信里这样发 |
| --- | --- |
| 一篇文章 | `https://example.org/walk #阅读` |
| 一句话 | `下次散步试试不带耳机 #生活` |
| 文章和想法 | `https://example.org/walk 下次散步试试不带耳机 #生活` |

每条消息最多放一个链接。标签前留空格，可以写多个。重复发送同一网址会补上新标签。正文暂时读不到时，拾页会先保存链接，之后可以重发。

> 请发送文字或复制的网址。微信分享卡片、图片和语音暂不支持。

## 在 Notion 里找到拾页

**[复制完整的拾页模板 ↗](https://regular-scabiosa-970.notion.site/7b403d38bd8083c983b30102effda794)**　·　[查看模板结构](./TEMPLATE.md)

打开模板，点击右上角「复制」，选择你的 Notion 工作区。首页保留了新枝操作系统的布局和交互。

- **阅读流**　新文章进入暂存箱，读完点「归档」。想记两句，可以直接点「写关联笔记」。
- **思想地**　在「想法」和「批注」之间切换。微信发来的随手记会出现在「想法」里。
- **领域**　按合辑整理内容。左侧快捷区还能添加文章、记录想法、添加标签和新建合辑。

接下来给**自己的拾页副本**添加 Notion 连接。安装器需要这份副本的链接，请勿填写公开网址、上一级页面或单个数据库的链接。

## 在 Mac 上安装

需要能绑定 ClawBot 的个人微信和可创建内部集成的 Notion 工作区。请保持 Mac 唤醒并联网。

> [!IMPORTANT]
> 同一个微信绑定只能运行一个实例。扫码时如果提示替换已有机器人，请先取消。

1. 在 [Notion 集成管理页](https://www.notion.so/my-integrations) 创建内部集成，允许读取、插入和更新内容。打开同一工作区里刚复制的拾页首页，在右上角「•••」的连接菜单中添加该集成，复制页面链接。只需授权这一页。
2. [下载 ZIP](https://github.com/JinSooo/shiye/archive/refs/heads/main.zip)，解压，双击 **install.command**。如果系统限制打开脚本，先检查源码，再在终端进入解压目录运行 `bash install.command`。
3. 按提示粘贴拾页副本链接和内部集成密钥，用本人微信扫描终端中的二维码。密钥输入时不会显示。二维码显示错行时请拉宽终端窗口重新运行。

安装器会校验并安装独立的 Node.js 24 环境、核对四个数据库及默认合辑、将凭据写入 macOS 钥匙串并设置当前用户登录自启。无需配置数据库 ID、域名或公网入口。安装完成后，下载目录可以移走。

**试一次**　发 `今天想早一点出门 #日常`，收到「已存想法」后，到拾页的「想法」里查看。成功写入会有回执，请勿只凭进程状态判断。

## Docker 部署

在有 Docker Compose v2 的 Linux 主机或 NAS 上解压项目，进入目录执行

```sh
bash docker-install.sh
```

输入同样的页面链接和密钥，扫码后容器在后台启动。也可以由密钥管理工具注入 NOTION_TOKEN、NOTION_PARENT（拾页副本链接）和已有的 WECHAT_SESSION。会话是包含绑定凭据的敏感数据。Docker 管理员可查看容器环境，请只在可信主机运行，不要公开容器配置或日志。

- 查看状态用 `docker compose ps`，查看收发用 `docker compose logs --tail 20 capture`。
- 暂停和恢复分别用 `docker compose stop`、`docker compose start`。不要在未注入凭据时直接重建容器。
- 队列、去重进度和模板 ID 保存在卷 `state` 的 `/data`。迁移前停旧实例，保留原卷和绑定凭据，避免未处理的消息无法解密。不要执行 `docker compose down -v`。

旧版三表用户更新时请继续提供原安装链接。更新会保留原来的库，不会自动搬迁收藏或替换首页。

## 日常使用

<details>
<summary>Mac · 日志、暂停、更新与卸载</summary>


```sh
# 查看日志
tail -n 20 "$HOME/Library/Logs/Shiye/service.log"
# 暂停至下次登录
launchctl bootout "gui/$UID/io.github.shiye.capture"
# 恢复
launchctl bootstrap "gui/$UID" "$HOME/Library/LaunchAgents/io.github.shiye.capture.plist"
```

更新时重新运行安装器，填写首次安装时的链接，密钥可以留空。若微信绑定已失效，确认没有待处理消息后运行 `bash install.command --login`。更换绑定后，旧会话加密的待处理消息可能无法恢复。

卸载时先暂停服务，移走 `~/Library/LaunchAgents/io.github.shiye.capture.plist`，再按需备份和移走 `~/Library/Application Support/Shiye` 与 `~/Library/Logs/Shiye`。在「钥匙串访问」中搜索 `io.github.shiye.capture` 删除对应凭据，在微信和 Notion 取消授权。Notion 中已保存的内容会保留。

</details>

<details>
<summary>隐私、图片保存与故障排查</summary>


- 仅处理绑定用户发来的私聊。消息通过微信 iLink 收取，直接写入你授权的 Notion。没有项目方中转服务。请勿上传含私人访问凭据的链接。
- 读取公开网页时会访问原站和图片服务器。若本机 DNS 返回 198.18.0.0/15 代理地址，会向 Google DNS 查询域名。网站登录、验证码、动态页面都可能导致只保留链接。请尊重原作者和网站使用条款。
- 仅尝试上传不超过 5 MB 的 HTTPS JPEG、PNG、GIF 和 WebP 图片。上传失败时保留外链，外链可能失效。
- 本地 SQLite 保存进度和去重信息，待处理消息正文及回执加密保存。写入最多尝试 3 次，回执最多尝试 8 次。回执失败时请先查看 Notion，再决定是否重发。
- 日志中 `poll ok` 表示微信轮询成功，`capture ok` 表示处理完成，`send ok` 表示回执已发出。Notion 401 请检查密钥，403 或 404 请检查目标工作区、副本连接及内容权限。
- 本项目为独立开源工具，与微信、Notion 无官方隶属关系。接口变化可能影响使用。

</details>

## 开发

使用 Node.js 24.12 或更新的 24.x 版本，运行 `npm ci --ignore-scripts` 和 `npm test`。测试使用模拟消息、临时队列与模拟 Notion 接口。容器离线验证见 [CI](.github/workflows/test.yml)。提交问题前请移除二维码、凭据、私人页面链接和消息正文。

[MIT License](./LICENSE)
