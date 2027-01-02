import { fetchThroughProxy } from './proxy.mjs'

export const LOLICON_ENDPOINT = 'https://api.lolicon.app/setu/v2'
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024
export const IMAGE_TIMEOUT_MS = 25000
export const IMAGE_PROXY = process.env.XIAOYU_PIXIV_PROXY || 'i.pixiv.cat'
export const SEARCH_TIMEOUT_MS = 10000
export const PIXIV_IMAGE_HOSTS = Object.freeze(['i.pixiv.cat', 'i.pixiv.re', 'i.pximg.net'])

export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const EXT_CONTENT_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
}

export function buildLoliconUrl({ tags = [], num = 1, excludeAI = false, size = 'regular', r18 = false } = {}) {
  const url = new URL(LOLICON_ENDPOINT)
  const count = Math.max(1, Math.min(20, Number(num) || 1))
  url.searchParams.set('num', String(count))
  url.searchParams.set('size', size)
  url.searchParams.set('r18', r18 ? '1' : '0')
  if (IMAGE_PROXY) url.searchParams.set('proxy', IMAGE_PROXY)
  if (excludeAI) url.searchParams.set('excludeAI', 'true')
  for (const tag of tags) {
    const value = String(tag ?? '').trim()
    if (value) url.searchParams.append('tag', value)
  }
  return url
}

function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null
  const urls = raw.urls && typeof raw.urls === 'object' ? raw.urls : {}
  const url = urls.regular || urls.original || urls.small || urls.thumb || urls.mini
  const pid = Number(raw.pid)
  if (!url || !Number.isInteger(pid)) return null
  const p = Number.isInteger(Number(raw.p)) ? Number(raw.p) : 0
  return {
    source: 'pixiv',
    sourceLabel: 'Pixiv（Lolicon）',
    id: String(pid),
    recentId: String(pid),
    blacklistIds: [String(pid), `${pid}_${p}`],
    pid,
    p,
    title: String(raw.title || ''),
    author: String(raw.author || ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map((tag) => String(tag)) : [],
    r18: raw.r18 === true,
    rating: raw.r18 === true ? 'r18' : 'sfw',
    aiType: Number(raw.aiType) || 0,
    ext: String(raw.ext || 'jpg').toLowerCase(),
    url: String(url),
    referer: 'https://www.pixiv.net/',
  }
}

export async function fetchLolicon(ctx, { tags = [], num = 1, excludeAI = false, r18 = false } = {}) {
  const url = buildLoliconUrl({ tags, num, excludeAI, r18 })
  const res = await ctx.fetch(url.toString(), {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  })
  if (!res?.ok) throw new Error(`图源返回 HTTP ${res?.status || 'error'}`)
  const payload = await readJsonBody(res)
  if (payload?.error) throw new Error(String(payload.error))
  if (!Array.isArray(payload?.data)) return []
  return payload.data.map(normalizeItem).filter(Boolean)
}

export async function readJsonBody(res) {
  if (!res) throw new Error('图源没有返回内容')
  if (typeof res.text === 'function') {
    const text = await res.text()
    if (!String(text).trim()) return null
    try {
      return JSON.parse(text)
    } catch {
      throw new Error('图源返回的不是 JSON')
    }
  }
  try {
    return await res.json()
  } catch {
    throw new Error('图源返回的不是 JSON')
  }
}

export function imageFilename(item, ext = item?.ext) {
  const suffix = String(ext || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg'
  if (item?.source && item.source !== 'pixiv') {
    const id = String(item.id ?? 'img').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80)
    return `${item.source}-${id}.${suffix}`
  }
  return `lolicon-${item.pid}-${item.p}.${suffix}`
}

export function contentTypeForExt(ext) {
  return EXT_CONTENT_TYPES[String(ext || '').toLowerCase()] || 'image/jpeg'
}

export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { ext: 'jpg', contentType: 'image/jpeg' }
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return { ext: 'png', contentType: 'image/png' }
  if (buffer.subarray(0, 4).toString('ascii') === 'GIF8') return { ext: 'gif', contentType: 'image/gif' }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', contentType: 'image/webp' }
  }
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return { ext: 'bmp', contentType: 'image/bmp' }
  return null
}

export function pixivMirrorUrls(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return [url]
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return [url]
  const hosts = [parsed.hostname, ...PIXIV_IMAGE_HOSTS]
  const seen = new Set()
  const urls = []
  for (const host of hosts) {
    if (!host || seen.has(host)) continue
    seen.add(host)
    const next = new URL(parsed.href)
    next.hostname = host
    urls.push(next.href)
  }
  return urls
}

function isProxyLevelError(err) {
  return /^代理(连接失败|返回 HTTP)/.test(String(err?.message || err))
}

function shouldTryNextMirror(err) {
  if (isProxyLevelError(err)) return false
  const message = String(err?.message || err)
  if (err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') return true
  if (/下载超时|fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket/i.test(message)) return true
  if (/^图片返回 HTTP (403|408|425|429|5\d\d)\b/.test(message)) return true
  if (/返回的不是图片|图片是空的/.test(message)) return true
  return false
}

async function downloadFromUrl(ctx, url, item, stopSignal, options, timeoutMs) {
  const headers = {
    'User-Agent': USER_AGENT,
    Referer: item.referer || 'https://www.pixiv.net/',
    Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
  }
  let status
  let header
  let buffer
  if (options.proxyUrl) {
    const res = await fetchThroughProxy(url, {
      proxyUrl: options.proxyUrl,
      headers,
      timeoutMs,
      signal: stopSignal,
      maxBytes: MAX_IMAGE_BYTES,
    })
    status = res.status
    header = res.contentType
    buffer = res.buffer
  } else {
    const timeout = AbortSignal.timeout(timeoutMs)
    const res = await ctx.fetch(url, {
      headers,
      signal: stopSignal ? AbortSignal.any([stopSignal, timeout]) : timeout,
    })
    status = res?.status
    if (!res?.ok) throw new Error(`图片返回 HTTP ${status || 'error'}`)
    header = res.headers?.get?.('content-type') || ''
    buffer = Buffer.from(await res.arrayBuffer())
  }
  if (!status || status < 200 || status >= 300) throw new Error(`图片返回 HTTP ${status || 'error'}`)
  if (header && !/^image\//i.test(header) && !/octet-stream/i.test(header)) throw new Error('返回的不是图片')
  if (!buffer.length) throw new Error('图片是空的')
  if (buffer.length > MAX_IMAGE_BYTES) throw new Error('图片太大')
  const detected = detectImageType(buffer)
  if (!detected) throw new Error('返回的不是图片')
  return { buffer, contentType: detected.contentType, ext: detected.ext }
}

export async function downloadImage(ctx, item, stopSignal, options = {}) {
  if (typeof item?.url !== 'string' || !/^https?:\/\//i.test(item.url)) throw new Error('图片地址不对')
  const timeoutMs = item.timeoutMs || IMAGE_TIMEOUT_MS
  const urls = item.source === 'pixiv' ? pixivMirrorUrls(item.url) : [item.url]
  let lastError
  for (let index = 0; index < urls.length; index += 1) {
    if (stopSignal?.aborted) {
      const err = new Error('已取消')
      err.code = 'ABORT_ERR'
      throw err
    }
    const attemptTimeout = index === 0 ? timeoutMs : Math.min(timeoutMs, 10000)
    try {
      return await downloadFromUrl(ctx, urls[index], item, stopSignal, options, attemptTimeout)
    } catch (err) {
      lastError = err
      if (index === urls.length - 1 || stopSignal?.aborted || !shouldTryNextMirror(err)) throw err
    }
  }
  throw lastError
}
