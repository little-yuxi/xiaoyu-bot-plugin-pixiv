# 来点二次元 · xiaoyu-bot-plugin-pixiv

小鱼机器人的独立取图插件：用 [Lolicon 公共接口](https://api.lolicon.app/) 随机或按标签来二次元图片。

- 插件 ID：`xiaoyubot.pixiv`
- 显示名：**来点二次元**
- npm 包名：`xiaoyu-bot-plugin-pixiv`
- 版本：0.1.0
- 许可证：Apache-2.0
- 依赖：**零 npm 依赖**（只用 Node 内置模块），不需要配置 Key

## 功能

- 指令：`~来3张初音未来`、`~来5张可莉`、`~来初音未来`（见 [COMMANDS.md](./COMMANDS.md)）
- 一次 1–5 张，逐张发送；不写标签就随机来图
- 标签用空格分开，最多 3 个，按同时满足（AND）匹配
- 固定 `r18=0`，不发 R18；可在设置页选择排除 AI 图
- **10 分钟去重**：同一作品（pid）发过后 10 分钟内不会再发
- 设置页可配置：默认张数、排除 AI 图、屏蔽词（标题/标签包含就跳过）、作品黑名单（pid 或 pid_页码）
- 下载失败或图源返回异常时会换下一张；最多重试 3 次请求图源
- 默认走 `i.pixiv.cat` 图片代理并并发下载，凑够张数就立刻返回（可用环境变量 `XIAOYU_PIXIV_PROXY` 换代理）
- 图源目前为 Lolicon 公共接口，**无需 Key**；设置页「关于 Key」会说明以后若接入需要 Key 的图源时如何获取（现在不用填）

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
- 排除 AI 图：打开后请求图源时带 `excludeAI=true`，并再次过滤 `aiType > 0` 的条目
- 屏蔽词：每行一个，大小写不敏感的包含匹配（匹配标题和标签）
- 作品黑名单：每行一个 `pid` 或 `pid_页码`（例如 `12345678_2`）
- 关于 Key：当前使用 Lolicon 公共接口，不需要 Key

设置保存在插件自己的 `storage`（key 为 `settings`）；10 分钟去重记录在 `storage` 的 `recent`（key 为 pid，值为发送时间戳）。

## 实现

```
index.mjs              插件入口：注册「来」指令、无空格 message 监听、设置页与设置 API
lib/settings.mjs       设置默认值、解析/校验/归一化
lib/lolicon.mjs        Lolicon API 请求、图片下载、文件名与 Content-Type
lib/service.mjs        参数解析、过滤、去重、重试、发送流程
lib/settings-page.mjs  设置页 HTML + JS
plugin.json            插件清单
test/plugin.test.mjs   node:test 测试
```

`~来` 的请求参数：`num`、`size=regular`、`r18=0`，可选 `excludeAI=true`，标签用重复 `tag=` 传递。图源响应字段：`pid`、`p`、`title`、`author`、`tags`、`r18`、`aiType`、`ext`、`urls.regular`。

## 测试

```bash
npm test
```

测试用 mock 的 `ctx.fetch`，不会访问外网。

## 获取 Key 的说明

当前版本**不需要 Key**，装好直接能用。以后如果接入需要 Key 的图源（比如 Pixiv 官方搜索），会在插件设置页的「关于 Key」里写清楚申请/获取步骤；现在这一栏只是说明，不用填写任何内容。

---

作者：XiaoyuBot（小鱼）· 许可证 Apache-2.0
