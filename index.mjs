import { getSettings, applySettingsUpdate, SETTINGS_KEY } from './lib/settings.mjs'
import { handleQuery, extractMessageRest } from './lib/service.mjs'
import { settingsPageHtml } from './lib/settings-page.mjs'

const busyChats = new Set()

function chatKey(message) {
  if (message?.groupId) return `g:${message.groupId}`
  if (message?.userId) return `u:${message.userId}`
  return ''
}

async function safeHandle(ctx, message, rawArgs) {
  const key = chatKey(message)
  if (key && busyChats.has(key)) {
    try {
      await ctx.reply(message, '上一波图还在来，等小鱼发完再试哦～')
    } catch {}
    return
  }
  if (key) busyChats.add(key)
  try {
    await handleQuery(ctx, message, rawArgs)
  } catch (err) {
    ctx.logger?.warn?.(`来点二次元处理失败：${err?.stack || err}`)
    try {
      await ctx.reply(message, '图图出错啦，等会儿再试试吧～')
    } catch {}
  } finally {
    if (key) busyChats.delete(key)
  }
}

export default {
  setup(ctx) {
    ctx.command('来', {
      description: '来点二次元图片（多图源：Lolicon / Danbooru / Wallhaven 等）',
      usage: '~来3张初音未来 / ~来5张可莉',
      async handler(message, args) {
        await safeHandle(ctx, message, args)
      },
    })

    // 支持不带空格的写法：~来3张初音未来（核心指令按空格切分，命中不了）
    ctx.on('message', async (message) => {
      const rest = extractMessageRest(message?.text)
      if (rest === null) return
      await safeHandle(ctx, message, rest)
    })

    if (typeof ctx.web?.page === 'function' && typeof ctx.web?.route === 'function') {
      ctx.web.page({
        slug: 'settings',
        title: '来点二次元设置',
        nav: 'more',
        html: settingsPageHtml(),
      })
      ctx.web.route('GET', '/settings', async () => {
        const settings = await getSettings(ctx)
        return { ok: true, ...settings }
      })
      ctx.web.route('POST', '/settings', async ({ body } = {}) => {
        const current = await getSettings(ctx)
        const result = applySettingsUpdate(current, body || {})
        if (result.error) return { ok: false, error: result.error }
        await ctx.storage.set(SETTINGS_KEY, result.settings)
        return { ok: true, ...result.settings }
      })
    }
  },
}
