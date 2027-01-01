export const SETTINGS_KEY = 'settings'
export const MAX_DEFAULT_COUNT = 5
export const MAX_BLOCK_WORDS = 100
export const MAX_BLOCK_WORD_LENGTH = 60
export const MAX_BLACKLIST = 200

export const DEFAULT_SETTINGS = Object.freeze({
  defaultCount: 1,
  blockWords: [],
  blacklist: [],
  excludeAI: false,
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

export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    defaultCount: normalizeDefaultCount(source.defaultCount),
    blockWords: parseBlockWords(source.blockWords),
    blacklist: parseBlacklist(source.blacklist),
    excludeAI: source.excludeAI === true,
  }
}

export async function getSettings(ctx) {
  return normalizeSettings(await ctx.storage.get(SETTINGS_KEY))
}

export function applySettingsUpdate(current, input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: '设置格式不对' }
  const next = { ...current }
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
  return { settings: normalizeSettings(next) }
}
