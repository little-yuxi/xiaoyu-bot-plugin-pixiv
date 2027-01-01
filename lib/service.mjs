import { getSettings } from './settings.mjs'
import { fetchLolicon, downloadImage, imageFilename } from './lolicon.mjs'

export const MAX_IMAGES = 5
export const MAX_TAGS = 3
export const RECENT_TTL_MS = 10 * 60 * 1000
export const RECENT_KEY = 'recent'
const SEARCH_ATTEMPTS = 3

function downloadBatch(ctx, items, need, errors) {
  return new Promise((resolve) => {
    if (!items.length) return resolve([])
    const stop = new AbortController()
    const successes = []
    let finished = 0
    let settled = false
    const finish = () => {
      if (settled) return
      if (successes.length >= need || finished === items.length) {
        settled = true
        stop.abort()
        resolve(successes.sort((a, b) => a.index - b.index).slice(0, need))
      }
    }
    items.forEach((item, index) => {
      downloadImage(ctx, item, stop.signal).then((file) => {
        if (!settled) successes.push({ index, item, file })
      }).catch((err) => {
        if (!settled && !stop.signal.aborted) errors.push(`图片下载失败（pid ${item.pid}）：${err?.message || err}`)
      }).finally(() => {
        finished += 1
        finish()
      })
    })
  })
}

export function extractMessageRest(text) {
  const match = /^\s*[~～/！!]\s*来(?=\S)([\s\S]*)$/.exec(String(text ?? ''))
  return match ? match[1].trim() : null
}

const CHINESE_COUNTS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }

function parseCountToken(token) {
  if (/^\d+$/.test(token)) return Number(token)
  if (token.length === 1 && Object.hasOwn(CHINESE_COUNTS, token)) return CHINESE_COUNTS[token]
  return Number.NaN
}

export function parseCommandArgs(raw, defaultCount = 1) {
  const text = String(raw ?? '').trim()
  if (/^(帮助|help)$/i.test(text)) return { kind: 'help' }
  let count = defaultCount
  let rest = text
  const match = /^(\d+|[零一二两三四五六七八九十])\s*张\s*([\s\S]*)$/.exec(text)
  if (match) {
    count = parseCountToken(match[1])
    rest = match[2].trim()
  }
  if (!Number.isInteger(count) || count < 1) return { kind: 'error', error: '至少来 1 张哦～' }
  if (count > MAX_IMAGES) return { kind: 'error', error: `一次最多来 ${MAX_IMAGES} 张哦～` }
  const tags = rest ? rest.split(/\s+/).filter(Boolean) : []
  if (tags.length > MAX_TAGS) return { kind: 'error', error: `标签最多 ${MAX_TAGS} 个，用空格分开就好～` }
  return { kind: 'query', count, tags }
}

function pruneRecent(raw, now) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [id, value] of Object.entries(raw)) {
    const time = Number(value)
    if (Number.isFinite(time) && now - time < RECENT_TTL_MS) out[id] = time
  }
  return out
}

async function getRecent(ctx, now) {
  return pruneRecent(await ctx.storage.get(RECENT_KEY), now)
}

export async function rememberPids(ctx, pids, now = Date.now()) {
  const ids = [...new Set(pids.map((pid) => String(pid)))]
  if (!ids.length) return
  const apply = (raw) => {
    const out = pruneRecent(raw, now)
    for (const id of ids) out[id] = now
    return out
  }
  if (typeof ctx.storage.update === 'function') await ctx.storage.update(RECENT_KEY, apply, {})
  else await ctx.storage.set(RECENT_KEY, apply(await ctx.storage.get(RECENT_KEY)))
}

function isBlocked(item, settings, recent, blackSet, blockedWords) {
  if (item.r18) return true
  if (recent[String(item.pid)] || recent[`${item.pid}_${item.p}`]) return true
  if (blackSet.has(String(item.pid)) || blackSet.has(`${item.pid}_${item.p}`)) return true
  if (settings.excludeAI && item.aiType > 0) return true
  if (blockedWords.length) {
    const haystack = `${item.title} ${item.tags.join(' ')}`.toLowerCase()
    if (blockedWords.some((word) => haystack.includes(word))) return true
  }
  return false
}

export async function searchAndDownload(ctx, { count, tags = [], settings, now = Date.now() }) {
  const recent = await getRecent(ctx, now)
  const blackSet = new Set((settings.blacklist || []).map((id) => String(id)))
  const blockedWords = (settings.blockWords || []).map((word) => String(word).toLowerCase()).filter(Boolean)
  const images = []
  const errors = []
  const tried = new Set()
  let attempts = 0
  let apiCalls = 0
  while (images.length < count && attempts < SEARCH_ATTEMPTS) {
    attempts += 1
    const num = Math.min(20, Math.max(count + 4, count * 2 + 2))
    let items
    try {
      items = await fetchLolicon(ctx, { tags, num, excludeAI: settings.excludeAI })
      apiCalls += 1
    } catch (err) {
      errors.push(`图源请求失败：${err?.message || err}`)
      continue
    }
    const candidates = []
    for (const item of items) {
      const key = String(item.pid)
      if (tried.has(key)) continue
      if (isBlocked(item, settings, recent, blackSet, blockedWords)) continue
      tried.add(key)
      candidates.push(item)
    }
    if (items.length === 0) break
    if (!candidates.length) continue
    const need = count - images.length
    const results = await downloadBatch(ctx, candidates.slice(0, need + 2), need, errors)
    for (const { item, file } of results) {
      images.push({
        ...item,
        ext: file.ext,
        filename: imageFilename(item, file.ext),
        buffer: file.buffer,
        contentType: file.contentType,
      })
    }
  }
  return { images, attempts, apiCalls, errors }
}

export function helpText() {
  return [
    '「来点二次元」来图用法：',
    '~来3张初音未来　一次来 3 张（1–5 张，也可以写「三张」）',
    '~来5张可莉',
    '~来初音未来　不写张数时默认 1 张（可在设置页调 1–5）',
    '标签用空格分开，最多 3 个，按同时满足匹配；不写标签就随机来图。',
    '10 分钟内同一张作品不会重复发；屏蔽词、作品黑名单、排除 AI 图在控制台「插件 → 来点二次元 → 设置」里改。',
    '图源是 Lolicon 公共接口，不用 Key。',
  ].join('\n')
}

export async function handleQuery(ctx, message, rawArgs, { now = Date.now() } = {}) {
  const settings = await getSettings(ctx)
  const parsed = parseCommandArgs(rawArgs, settings.defaultCount)
  if (parsed.kind === 'help') {
    await ctx.reply(message, helpText())
    return { ok: true, help: true }
  }
  if (parsed.kind === 'error') {
    await ctx.reply(message, parsed.error)
    return { ok: false, error: parsed.error }
  }
  const { images, attempts, apiCalls, errors } = await searchAndDownload(ctx, {
    count: parsed.count,
    tags: parsed.tags,
    settings,
    now,
  })
  if (!images.length) {
    const text = errors.length
      ? `这次没拿到图（${errors[errors.length - 1]}），等会儿再试试吧～`
      : '这次没找到没看过的图（可能被屏蔽词、黑名单或 10 分钟去重挡掉了），换个标签试试吧～'
    await ctx.reply(message, text)
    return { ok: false, requested: parsed.count, sent: 0, attempts, apiCalls, errors }
  }
  const delivered = []
  for (const item of images) {
    try {
      await ctx.sendImage(message, { filename: item.filename, buffer: item.buffer, contentType: item.contentType })
      delivered.push(item)
    } catch (err) {
      errors.push(`发送失败（pid ${item.pid}）：${err?.message || err}`)
    }
  }
  if (delivered.length) await rememberPids(ctx, delivered.map((item) => item.pid), now)
  else {
    ctx.logger?.warn?.(`来点二次元图片发送失败：${errors[errors.length - 1] || 'unknown'}`)
    await ctx.reply(message, '图下好了，但发送失败了，等会儿再试试吧～')
  }
  if (delivered.length && delivered.length < parsed.count) {
    ctx.logger?.warn?.(`来点二次元只发出 ${delivered.length}/${parsed.count} 张：${errors[errors.length - 1] || ''}`)
  }
  return { ok: delivered.length > 0, requested: parsed.count, sent: delivered.length, attempts, apiCalls, errors }
}
