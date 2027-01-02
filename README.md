# 来点二次元 · xiaoyu-bot-plugin-pixiv

小鱼机器人的独立取图插件：用 **Pixiv（Lolicon）、Danbooru、Safebooru、yande.re、Konachan.net、Wallhaven、Safebooru.org、TBIB、nekosapi、nekos.life** 等免 Key 图源随机或按标签来二次元图片。

- 插件 ID：`xiaoyubot.pixiv`
- 显示名：**来点二次元**
- npm 包名：`xiaoyu-bot-plugin-pixiv`
- 版本：0.2.3
- 许可证：Apache-2.0
- 依赖：**零 npm 依赖**（只用 Node 内置模块），不需要配置 Key

## 功能

- 指令：`~来3张初音未来`、`~来5张可莉`、`~来初音未来`（见 [COMMANDS.md](./COMMANDS.md)）
- 一次 1–5 张，逐张发送；不写标签就从开启的图源里随机挑一个来图
- 标签用空格分开，最多 3 个，按同时满足（AND）匹配
- **10 个图源**，每个都能在设置页单独开关，默认全开；**都无需 Key**
- 图源开关、R18 开关（默认关闭）、默认张数、排除 AI 图、屏蔽词、作品黑名单都在设置页里
- 开了 R18 后，支持 R18 的图源只取 R18 图，仅 SFW 的源照常发 SFW；R18 图会按标签过滤幼态类内容（loli / shota / child 等），请确认已成年并遵守当地法律
- 中文标签主要靠 Pixiv（Lolicon），其他源按英文标签搜；`cosplay` 可直接搜
- 标签请求按图源顺序依次尝试（Pixiv 优先），没写标签时随机顺序；某个源失败会自动换下一个
- **10 分钟去重**：同一来源的同一张作品发过后 10 分钟内不会再发（Pixiv 按 pid，其他源按 `源名:id`）
- 图片下载超时或失败（单张最多等 25 秒）时会换下一张；某个图源请求失败就直接换下一个图源，并在接下来 10 分钟内先跳过它（不再每次干等）
- 图源返回 HTTP 200 空响应（如 Gelbooru 系没搜到结果）按没有结果处理，不会误报「不是 JSON」
- Pixiv 图默认走 `i.pixiv.cat` 图片代理并并发下载（最多同时 2 张），凑够张数就立刻返回；图床下载失败会自动换 `i.pixiv.re`、`i.pximg.net`（可用环境变量 `XIAOYU_PIXIV_PROXY` 换首选）；直连不稳时可在设置页「图片代理」填本机 HTTP 代理（如 `http://127.0.0.1:7897`）
- 直连不了 Pixiv 图床时会提示「可在设置里填图片代理，或改用英文标签（Safebooru.org / TBIB 等）」
- 设置页「关于 Key」列了所有免 Key 图源；以后若接入需要 Key 的图源会在那里写清楚获取方式（现在不用填）

## 指令

| 写法 | 作用 |
| --- | --- |
| `~来3张初音未来` | 来 3 张标签含「初音未来」的图 |
| `~来5张可莉` | 来 5 张标签含「可莉」的图 |
| `~来初音未来` | 不写张数，按设置里的默认张数（默认 1） |
| `~来 3张 初音未来` | 带空格的写法（走核心指令分发） |
| `~来帮助` / `~来 帮助` | 查看用法 |

> 无空格写法（`~来3张初音未来`）依赖 `message` 事件监听补全，因为核心指令分发按空格切分指令名。带空格时会走注册的 `来` 指令。

详细规则与报错见 [COMMANDS.md](./COMMANDS.md)。

## 安装

作为独立插件放进小鱼机器人的 `plugins/` 目录即可（或等插件市场上架后从市场安装）：

```bash
# 在 xiaoyu-bot 仓库根目录
cp -r /path/to/xiaoyu-bot-plugin-pixiv plugins/xiaoyubot.pixiv
```

也可以直接用本仓库目录作为插件目录，然后在控制台「插件」里启用「来点二次元」。

插件权限声明（`plugin.json`）：`messages:read`、`messages:send`、`network:http`、`storage:own`、`web:page`。

## 设置页

启用后，在控制台「插件」页找到「来点二次元」，点「设置」进入「来点二次元设置」：

- 默认张数：1–5
- 图源开关：10 个源逐个开关，默认全开
- 允许 R18 内容：默认关闭；打开后支持 R18 的源只取 R18 图
- 排除 AI 图：打开后请求图源时带 `excludeAI=true`，并再次过滤 `aiType > 0` 的条目
- 屏蔽词：每行一个，大小写不敏感的包含匹配（匹配标题和标签）
- 作品黑名单：每行一个 `pid` 或 `pid_页码`（例如 `12345678_2`）
- 关于 Key：当前所有图源都不需要 Key

设置保存在插件自己的 `storage`（key 为 `settings`）；10 分钟去重记录在 `storage` 的 `recent`（key 为 `pid` 或 `源名:id`，值为发送时间戳）。

## 实现

```
index.mjs              插件入口：注册「来」指令、无空格 message 监听、设置页与设置 API
lib/settings.mjs       设置默认值、解析/校验/归一化
lib/lolicon.mjs        Lolicon API 请求、图片下载、文件名与 Content-Type
lib/sources.mjs        多图源适配（10 个源）、图源开关、独立源标签/字段归一化与请求
lib/service.mjs        参数解析、过滤、去重、多源回退/重试、发送流程
lib/settings-page.mjs  设置页 HTML + JS
plugin.json            插件清单
test/plugin.test.mjs   node:test 测试（指令、设置、Pixiv 流程）
test/sources.test.mjs  node:test 测试（多图源、R18 与设置开关）
```

`~来` 发往 Pixiv（Lolicon）的请求参数：`num`、`size=regular`、`r18=0|1`（0 默认，1 仅在设置里开 R18 时）、可选 `excludeAI=true`、`proxy=i.pixiv.cat`，标签用重复 `tag=` 传递。其他源字段见 `lib/sources.mjs`：

- Danbooru / Safebooru：`/posts.json`，`rating:general|explicit` + `order:score`
- yande.re / Konachan.net：`/post.json`，`rating:safe|explicit`
- Wallhaven：`/api/v1/search`，`purity=100`
- Safebooru.org / TBIB：dapi `json=1`，`rating:safe|explicit`
- nekosapi：`/v4/images/random`（rating + 可选 tags）
- nekos.life：`/api/v2/img/<type>`（不支持标签）

## 测试

```bash
npm test
```

测试用 mock 的 `ctx.fetch`，不会访问外网。

## 获取 Key 的说明

当前版本**不需要 Key**，装好直接能用。所有图源都是公共免 Key 接口。以后如果接入需要 Key 的图源，会在插件设置页的「关于 Key」里写清楚申请/获取步骤；现在这一栏只是说明，不用填写任何内容。

---

作者：XiaoyuBot（小鱼）· 许可证 Apache-2.0
