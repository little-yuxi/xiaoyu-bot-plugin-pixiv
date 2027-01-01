import { SOURCES } from './sources.mjs'

export const SETTINGS_KEY = 'settings'
export const MAX_DEFAULT_COUNT = 5
export const MAX_BLOCK_WORDS = 100
export const MAX_BLOCK_WORD_LENGTH = 60
export const MAX_BLACKLIST = 200

export const DEFAULT_SOURCES = Object.freeze(
  Object.fromEntries(SOURCES.map((source) => [source.id, source.defaultOn !== false])),
)

export const DEFAULT_SETTINGS = Object.freeze({
  defaultCount: 1,
  blockWords: [],
  blacklist: [],
  excludeAI: false,
  allowR18: false,
  sources: DEFAULT_SOURCES,
  proxyUrl: '',
})

function cleanList(value, { splitSpaces = false, maxItems, maxLength, accept } = {}) {
  let entries
  if (Array.isArray(value)) entries = value.map((item) => String(item ?? ''))
  else entries = String(value ?? '').split(splitSpaces ? /\r?\n|[\s,，;；]+/ : /\r?\n|[,，;；]+/)
  const out = []
  for (const entry of entries) {
    const item = entry.trim()
    if (!item) continue
    if (maxLength && item.length > maxLength) continue
    if (accept && !accept(item)) continue
    if (!out.includes(item)) out.push(item)
    if (maxItems && out.length >= maxItems) break
  }
  return out
}

export function parseBlockWords(value) {
  return cleanList(value, { maxItems: MAX_BLOCK_WORDS, maxLength: MAX_BLOCK_WORD_LENGTH })
}

export function parseBlacklist(value) {
  return cleanList(value, {
    splitSpaces: true,
    maxItems: MAX_BLACKLIST,
    maxLength: 64,
    accept: (item) => /^\d+(?:_\d+)?$/.test(item),
  })
}

export function normalizeDefaultCount(value, fallback = DEFAULT_SETTINGS.defaultCount) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > MAX_DEFAULT_COUNT) return fallback
  return n
}

export function normalizeProxyUrl(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`)
    if (url.protocol !== 'http:' || !url.hostname) return ''
    const host = url.hostname.includes(':') ? `[${url.hostname}]` : url.hostname
    return `http://${host}${url.port ? `:${url.port}` : ''}`
  } catch {
    return ''
  }
}

export function normalizeSources(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const out = {}
  for (const item of SOURCES) {
    out[item.id] = typeof source[item.id] === 'boolean' ? source[item.id] : item.defaultOn !== false
  }
  return out
}

export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    defaultCount: normalizeDefaultCount(source.defaultCount),
    blockWords: parseBlockWords(source.blockWords),
    blacklist: parseBlacklist(source.blacklist),
    excludeAI: source.excludeAI === true,
    allowR18: source.allowR18 === true,
    sources: normalizeSources(source.sources),
    proxyUrl: normalizeProxyUrl(source.proxyUrl),
  }
}

export async function getSettings(ctx) {
  return normalizeSettings(await ctx.storage.get(SETTINGS_KEY))
}

export function applySettingsUpdate(current, input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: '设置格式不对' }
  const next = { ...current, sources: { ...(current.sources || {}) } }
  if (input.defaultCount !== undefined) {
    const n = Number(input.defaultCount)
    if (!Number.isInteger(n) || n < 1 || n > MAX_DEFAULT_COUNT) return { error: '默认张数只能是 1–5 的整数' }
    next.defaultCount = n
  }
  if (input.excludeAI !== undefined) {
    if (typeof input.excludeAI !== 'boolean') return { error: '排除 AI 图开关格式不对' }
    next.excludeAI = input.excludeAI
  }
  if (input.blockWords !== undefined) next.blockWords = parseBlockWords(input.blockWords)
  if (input.blacklist !== undefined) next.blacklist = parseBlacklist(input.blacklist)
  if (input.allowR18 !== undefined) {
    if (typeof input.allowR18 !== 'boolean') return { error: 'R18 开关格式不对' }
    next.allowR18 = input.allowR18
  }
  if (input.sources !== undefined) {
    if (!input.sources || typeof input.sources !== 'object' || Array.isArray(input.sources)) {
      return { error: '图源开关格式不对' }
    }
    for (const item of SOURCES) {
      if (input.sources[item.id] === undefined) continue
      if (typeof input.sources[item.id] !== 'boolean') {
        return { error: `图源开关「${item.label}」格式不对` }
      }
    }
    for (const item of SOURCES) {
      if (typeof input.sources[item.id] === 'boolean') next.sources[item.id] = input.sources[item.id]
    }
  }
  if (input.proxyUrl !== undefined) {
    if (typeof input.proxyUrl !== 'string') return { error: '代理地址格式不对' }
    if (input.proxyUrl.trim()) {
      const proxyUrl = normalizeProxyUrl(input.proxyUrl)
      if (!proxyUrl) return { error: '代理地址要像 http://127.0.0.1:7897 这样' }
      next.proxyUrl = proxyUrl
    } else {
      next.proxyUrl = ''
    }
  }
  return { settings: normalizeSettings(next) }
}
