import { getSettings } from './settings.mjs'
import { downloadImage, imageFilename } from './lolicon.mjs'
import { enabledSources, searchSource, shuffle } from './sources.mjs'

export const MAX_IMAGES = 5
export const MAX_TAGS = 3
export const RECENT_TTL_MS = 10 * 60 * 1000
export const RECENT_KEY = 'recent'
const UNSAFE_R18_TAG =
  /(^|[_\-: ])(loli|lolicon|lolita|shota|shotacon|child|children|child_only|underage|minor|toddler|infant|baby|aged_down|young|teen|teenage|preteen|preadolescent|childlike|little_girl|little_boy|elementary_school|kindergarten|young_girl|young_boy|female_child|male_child|cub|kids?)(?=$|[_\-: ])/i
const UNSAFE_R18_TERMS = /(ロリ|ショタ|幼女|正太|子供|萝莉|幼齿|未成年|炼铜)/

function itemRef(item) {
  return item?.source === 'pixiv' ? `pid ${item.pid}` : `${item?.source || '图源'} #${item?.id || '?'}`
}

function hasUnsafeR18Tags(tags) {
  return (Array.isArray(tags) ? tags : []).some((tag) => {
    const text = String(tag)
    return UNSAFE_R18_TAG.test(text) || UNSAFE_R18_TERMS.test(text)
  })
}

function describeDownloadError(err) {
  if (err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') return '下载超时'
  return String(err?.message || err)
}

const DOWNLOAD_CONCURRENCY = 2

function downloadBatch(ctx, items, need, errors, options = {}) {
  return new Promise((resolve) => {
    if (!items.length || need <= 0) return resolve([])
    const stop = new AbortController()
    const successes = []
    let next = 0
    let active = 0
    let settled = false
    const concurrency = Math.max(1, Math.min(DOWNLOAD_CONCURRENCY, need))
    const finish = () => {
      if (settled) return
      settled = true
      stop.abort()
      resolve(successes.sort((a, b) => a.index - b.index).slice(0, need))
    }
    const launch = () => {
      while (!settled && active < concurrency && next < items.length && successes.length + active < need) {
        const index = next
        const item = items[next]
        next += 1
        active += 1
        downloadImage(ctx, item, stop.signal, options)
          .then((file) => {
            if (!settled) successes.push({ index, item, file })
          })
          .catch((err) => {
            if (!settled && !stop.signal.aborted) {
              errors.push(
                `图片下载失败（${item.sourceLabel || item.source} ${itemRef(item)}）：${describeDownloadError(err)}`,
              )
            }
          })
          .finally(() => {
            active -= 1
            if (settled) return
            if (successes.length >= need || (active === 0 && next >= items.length)) finish()
            else launch()
          })
      }
    }
    launch()
  })
}

function summaryErrors(errors) {
  const unique = []
  for (const item of errors || []) {
    const text = String(item || '').trim()
    if (text && !unique.includes(text)) unique.push(text)
  }
  if (!unique.length) return ''
  const shown = unique.slice(-2)
  return `${shown.join('；')}${unique.length > 2 ? ` 等 ${unique.length} 个错误` : ''}`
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

export async function rememberPids(ctx, ids, now = Date.now()) {
  const list = [...new Set(ids.filter((id) => id !== undefined && id !== null).map((id) => String(id)))]
  if (!list.length) return
  const apply = (raw) => {
    const out = pruneRecent(raw, now)
    for (const id of list) out[id] = now
    return out
  }
  if (typeof ctx.storage.update === 'function') await ctx.storage.update(RECENT_KEY, apply, {})
  else await ctx.storage.set(RECENT_KEY, apply(await ctx.storage.get(RECENT_KEY)))
}

function isBlocked(item, settings, recent, blackSet, blockedWords) {
  const recentKey = item.recentId ?? String(item.pid ?? item.id ?? '')
  if (recentKey && recent[recentKey]) return true
  const ids = item.blacklistIds || [String(item.pid ?? item.id ?? '')]
  if (ids.some((id) => blackSet.has(String(id)))) return true
  if (item.r18 && !settings.allowR18) return true
  if (item.r18 && hasUnsafeR18Tags(item.tags)) return true
  if (settings.excludeAI && item.aiType > 0) return true
  if (blockedWords.length) {
    const haystack = `${item.sourceLabel || ''} ${item.title || ''} ${(item.tags || []).join(' ')}`.toLowerCase()
    if (blockedWords.some((word) => haystack.includes(word))) return true
  }
  return false
}

export async function searchAndDownload(ctx, { count, tags = [], settings, now = Date.now(), rng = Math.random }) {
  const recent = await getRecent(ctx, now)
  const blackSet = new Set((settings.blacklist || []).map((id) => String(id)))
  const blockedWords = (settings.blockWords || []).map((word) => String(word).toLowerCase()).filter(Boolean)
  const images = []
  const errors = []
  const tried = new Set()
  let attempts = 0
  let apiCalls = 0
  let successfulSources = 0
  const enabled = enabledSources(settings)
  if (!enabled.length) {
    return { images, attempts, apiCalls, errors, successfulSources, noSources: true }
  }
  const orderedSources = tags.length ? enabled : shuffle(enabled, rng)
  for (const source of orderedSources) {
    if (images.length >= count) break
    attempts += 1
    const need = count - images.length
    let items
    try {
      items = await searchSource(ctx, source.id, {
        tags,
        count,
        allowR18: settings.allowR18,
        excludeAI: settings.excludeAI,
        num: Math.min(20, Math.max(count + 4, count * 2 + 2)),
      })
      apiCalls += 1
      successfulSources += 1
    } catch (err) {
      errors.push(`${source.label} 请求失败：${err?.message || err}`)
      continue
    }
    if (!Array.isArray(items) || !items.length) continue
    const pool = []
    for (const item of items) {
      if (!item || !item.url) continue
      const key = item.recentId || String(item.pid ?? item.id ?? '')
      if (!key || tried.has(key)) continue
      if (isBlocked(item, settings, recent, blackSet, blockedWords)) continue
      tried.add(key)
      pool.push(item)
    }
    if (!pool.length) continue
    const ordered = source.id === 'pixiv' ? pool : shuffle(pool, rng)
    const results = await downloadBatch(ctx, ordered.slice(0, need + 2), need, errors, {
      proxyUrl: settings.proxyUrl,
    })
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
  return { images, attempts, apiCalls, errors, successfulSources }
}

export function helpText() {
  return [
    '「来点二次元」来图用法：',
    '~来3张初音未来　一次来 3 张（1–5 张，也可以写「三张」）',
    '~来5张可莉',
    '~来初音未来　不写张数时默认 1 张（可在设置页调 1–5）',
    '标签用空格分开，最多 3 个，按同时满足匹配；不写标签就随机挑一个开启的图源。',
    'cosplay 也可以直接搜：~来3张 cosplay',
    '中文标签主要靠 Pixiv（Lolicon），其他图源用英文标签；图源开关、R18 开关、屏蔽词在控制台「插件 → 来点二次元 → 设置」里改。',
    '10 分钟内同一张作品不会重复发；所有图源都不用 Key。',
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
  const search = await searchAndDownload(ctx, {
    count: parsed.count,
    tags: parsed.tags,
    settings,
    now,
  })
  const { images, attempts, apiCalls, errors, successfulSources, noSources } = search
  if (noSources) {
    const text = '设置里还没有开启任何图源，去「插件 → 来点二次元 → 设置」打开一个吧～'
    await ctx.reply(message, text)
    return { ok: false, requested: parsed.count, sent: 0, attempts, apiCalls, errors }
  }
  if (!images.length) {
    const detail = summaryErrors(errors)
    const text = detail
      ? `这次没拿到图～${detail}。可能是下载超时或图源暂时抽风，等会儿再试试；也可能是被屏蔽词、黑名单或 10 分钟去重挡掉了。`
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
      errors.push(`发送失败（${itemRef(item)}）：${err?.message || err}`)
    }
  }
  if (delivered.length) await rememberPids(ctx, delivered.map((item) => item.recentId ?? item.pid), now)
  else {
    ctx.logger?.warn?.(`来点二次元图片发送失败：${errors[errors.length - 1] || 'unknown'}`)
    await ctx.reply(message, '图下好了，但发送失败了，等会儿再试试吧～')
  }
  if (delivered.length && delivered.length < parsed.count) {
    ctx.logger?.warn?.(`来点二次元只发出 ${delivered.length}/${parsed.count} 张：${errors[errors.length - 1] || ''}`)
  }
  return { ok: delivered.length > 0, requested: parsed.count, sent: delivered.length, attempts, apiCalls, errors }
}
