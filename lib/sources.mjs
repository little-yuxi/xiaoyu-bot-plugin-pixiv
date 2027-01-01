import { createHash } from 'node:crypto'
import {
  fetchLolicon,
  USER_AGENT,
  SEARCH_TIMEOUT_MS,
} from './lolicon.mjs'

export const SOURCES = Object.freeze([
  { id: 'pixiv', label: 'Pixiv（Lolicon）', note: '支持中文标签', r18: true, defaultOn: true },
  { id: 'danbooru', label: 'Danbooru', note: 'SFW / R18，标签很全', r18: true, defaultOn: true },
  { id: 'safebooru', label: 'Safebooru', note: '仅 SFW', r18: false, defaultOn: true },
  { id: 'yandere', label: 'yande.re', note: 'SFW / R18', r18: true, defaultOn: true },
  { id: 'konachan', label: 'Konachan.net', note: '仅 SFW', r18: false, defaultOn: true },
  { id: 'wallhaven', label: 'Wallhaven', note: '仅 SFW', r18: false, defaultOn: true },
  { id: 'safebooruorg', label: 'Safebooru.org', note: '仅 SFW', r18: false, defaultOn: true },
  { id: 'tbib', label: 'TBIB', note: 'SFW / R18', r18: true, defaultOn: true },
  { id: 'nekosapi', label: 'nekosapi', note: 'SFW / R18，随机', r18: true, defaultOn: true },
  { id: 'nekoslife', label: 'nekos.life', note: 'SFW / R18，随机（不支持标签）', r18: true, defaultOn: true },
])

const SOURCE_BY_ID = new Map(SOURCES.map((source) => [source.id, source]))
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'])
const NEKOS_SFW_TYPES = ['neko', 'waifu', 'kitsune', 'husbando', 'avatar', 'wallpaper']
const NEKOS_R18_TYPE = 'lewd'
const SLOW_IMAGE_TIMEOUT_MS = 12000

export function sourceLabel(id) {
  return SOURCE_BY_ID.get(id)?.label || String(id)
}

export function sourceSupportsR18(id) {
  return SOURCE_BY_ID.get(id)?.r18 === true
}

export function enabledSources(settings) {
  return SOURCES.filter((source) => settings?.sources?.[source.id] !== false)
}

export function shuffle(list, rng = Math.random) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

function parseTags(value) {
  if (Array.isArray(value)) return value.map((tag) => String(tag)).filter(Boolean)
  return String(value ?? '').split(/\s+/).filter(Boolean)
}

function userTags(tags) {
  return (Array.isArray(tags) ? tags : [])
    .map((tag) => String(tag ?? '').trim())
    .filter(Boolean)
    .filter((tag) => !/^rating:/i.test(tag))
}

function joinTags(tags, extra = []) {
  return [...userTags(tags), ...extra].filter(Boolean).join(' ')
}

function looksLikeAi(tags) {
  return tags.some((tag) => /^ai[-_](generated|art)$/i.test(tag))
}

function makeCandidate({
  source,
  id,
  title = '',
  author = '',
  tags = [],
  r18 = false,
  aiType,
  url,
  referer = '',
  width,
  height,
  score,
  page = 0,
  pid,
}) {
  if (!id && id !== 0) return null
  if (!url || !/^https?:\/\//i.test(String(url))) return null
  const tagList = parseTags(tags)
  const isPixiv = source === 'pixiv'
  const idText = String(id)
  return {
    source,
    sourceLabel: sourceLabel(source),
    id: idText,
    recentId: isPixiv ? String(pid ?? idText) : `${source}:${idText}`,
    blacklistIds: isPixiv ? [idText, `${idText}_${page}`] : [idText, `${source}:${idText}`],
    ...(isPixiv ? { pid: Number(pid), p: Number(page) || 0 } : {}),
    title: String(title || ''),
    author: String(author || ''),
    tags: tagList,
    r18: Boolean(r18),
    rating: r18 ? 'r18' : 'sfw',
    aiType: aiType ?? (looksLikeAi(tagList) ? 1 : 0),
    url: String(url),
    referer: String(referer || ''),
    width: Number(width) || 0,
    height: Number(height) || 0,
    score: Number(score) || 0,
    timeoutMs: SLOW_IMAGE_TIMEOUT_MS,
  }
}

async function fetchJson(ctx, url, { timeout = SEARCH_TIMEOUT_MS } = {}) {
  const res = await ctx.fetch(String(url), {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeout),
  })
  if (!res?.ok) throw new Error(`图源返回 HTTP ${res?.status || 'error'}`)
  let data
  try {
    data = await res.json()
  } catch {
    throw new Error('图源返回的不是 JSON')
  }
  return data
}

function wantR18(allowR18, sourceId) {
  return Boolean(allowR18) && sourceSupportsR18(sourceId)
}

function normalizeDanbooruPost(raw, source, r18) {
  if (!raw || typeof raw !== 'object') return null
  const rating = String(raw.rating || '').toLowerCase()
  if (r18) {
    if (rating !== 'e') return null
  } else if (rating !== 'g' && rating !== 's') {
    return null
  }
  const ext = String(raw.file_ext || '').toLowerCase()
  if (ext && !IMAGE_EXTS.has(ext)) return null
  const url = raw.file_url || raw.large_file_url || ''
  if (!url) return null
  const tags = parseTags(raw.tag_string)
  return makeCandidate({
    source,
    id: raw.id,
    author: raw.tag_string_artist || '',
    tags,
    r18,
    url,
    referer: source === 'danbooru' ? 'https://danbooru.donmai.us/' : 'https://safebooru.donmai.us/',
    width: raw.image_width,
    height: raw.image_height,
    score: raw.score,
  })
}

async function searchDanbooru(ctx, sourceId, { tags, allowR18 }) {
  const host = sourceId === 'danbooru' ? 'https://danbooru.donmai.us' : 'https://safebooru.donmai.us'
  const r18 = wantR18(allowR18, sourceId)
  const url = new URL(`${host}/posts.json`)
  url.searchParams.set('limit', '50')
  url.searchParams.set('tags', joinTags(tags, [r18 ? 'rating:explicit' : 'rating:general', 'order:score']))
  const data = await fetchJson(ctx, url)
  if (!Array.isArray(data)) return []
  return data.map((raw) => normalizeDanbooruPost(raw, sourceId, r18)).filter(Boolean)
}

function normalizeYandePost(raw, source, r18) {
  if (!raw || typeof raw !== 'object') return null
  const rating = String(raw.rating || '').toLowerCase()
  if (r18) {
    if (rating !== 'e') return null
  } else if (rating !== 's') {
    return null
  }
  const ext = String(raw.file_ext || '').toLowerCase()
  if (ext && !IMAGE_EXTS.has(ext)) return null
  const url = raw.file_url || raw.sample_url || ''
  if (!url) return null
  return makeCandidate({
    source,
    id: raw.id,
    author: raw.author || '',
    tags: parseTags(raw.tags),
    r18,
    url,
    referer: source === 'yandere' ? 'https://yande.re/' : 'https://konachan.net/',
    width: raw.width,
    height: raw.height,
    score: raw.score,
  })
}

async function searchYande(ctx, sourceId, { tags, allowR18 }) {
  const host = sourceId === 'yandere' ? 'https://yande.re' : 'https://konachan.net'
  const r18 = wantR18(allowR18, sourceId)
  const url = new URL(`${host}/post.json`)
  url.searchParams.set('limit', '50')
  url.searchParams.set('tags', joinTags(tags, [r18 ? 'rating:explicit' : 'rating:safe']))
  const data = await fetchJson(ctx, url)
  if (!Array.isArray(data)) return []
  return data.map((raw) => normalizeYandePost(raw, sourceId, r18)).filter(Boolean)
}

async function searchWallhaven(ctx, { tags }) {
  const clean = userTags(tags)
  const url = new URL('https://wallhaven.cc/api/v1/search')
  url.searchParams.set('purity', '100')
  url.searchParams.set('categories', clean.length ? '111' : '010')
  url.searchParams.set('limit', '24')
  if (clean.length) url.searchParams.set('q', clean.join(' '))
  const data = await fetchJson(ctx, url)
  const list = Array.isArray(data?.data) ? data.data : []
  return list
    .map((raw) => {
      if (!raw || raw.purity !== 'sfw') return null
      const foundTags = Array.isArray(raw.tags)
        ? raw.tags.map((tag) => (typeof tag === 'string' ? tag : tag?.name || '')).filter(Boolean)
        : []
      return makeCandidate({
        source: 'wallhaven',
        id: raw.id,
        tags: foundTags,
        r18: false,
        url: raw.path || raw.thumbs?.original,
        referer: 'https://wallhaven.cc/',
        width: raw.dimension_x,
        height: raw.dimension_y,
        score: raw.favorites,
      })
    })
    .filter(Boolean)
}

function normalizeGelbooruPost(raw, source, r18) {
  if (!raw || typeof raw !== 'object') return null
  const rating = String(raw.rating || '').toLowerCase()
  if (r18) {
    if (rating !== 'explicit') return null
  } else if (rating !== 'safe' && rating !== 's') {
    return null
  }
  const host = source === 'tbib' ? 'https://tbib.org' : 'https://safebooru.org'
  let url = raw.file_url || ''
  if (!url && raw.directory && raw.image) url = `${host}/images/${raw.directory}/${raw.image}`
  if (!url) return null
  const extMatch = /\.([a-z0-9]+)(?:\?|$)/i.exec(url)
  if (extMatch && !IMAGE_EXTS.has(extMatch[1].toLowerCase())) return null
  return makeCandidate({
    source,
    id: raw.id,
    author: raw.owner || '',
    tags: parseTags(raw.tags),
    r18,
    url,
    referer: `${host}/`,
    width: raw.width,
    height: raw.height,
    score: raw.score,
  })
}

async function searchGelbooru(ctx, sourceId, { tags, allowR18 }) {
  const host = sourceId === 'tbib' ? 'https://tbib.org' : 'https://safebooru.org'
  const r18 = wantR18(allowR18, sourceId)
  const url = new URL(`${host}/index.php`)
  url.searchParams.set('page', 'dapi')
  url.searchParams.set('s', 'post')
  url.searchParams.set('q', 'index')
  url.searchParams.set('json', '1')
  url.searchParams.set('limit', '50')
  url.searchParams.set('tags', joinTags(tags, [r18 ? 'rating:explicit' : 'rating:safe']))
  const data = await fetchJson(ctx, url)
  let list = []
  if (Array.isArray(data)) list = data
  else if (data && Array.isArray(data.post)) list = data.post
  return list.map((raw) => normalizeGelbooruPost(raw, sourceId, r18)).filter(Boolean)
}

async function searchNekosapi(ctx, { tags, count, allowR18 }) {
  const rating = allowR18 ? 'explicit' : 'safe'
  const url = new URL('https://api.nekosapi.com/v4/images/random')
  url.searchParams.set('limit', String(Math.min(20, Math.max(count + 4, count * 2 + 2))))
  url.searchParams.set('rating', rating)
  const clean = userTags(tags)
  if (clean.length) url.searchParams.set('tags', clean.join(' '))
  const data = await fetchJson(ctx, url)
  if (!Array.isArray(data)) return []
  return data
    .map((raw) => {
      if (!raw || typeof raw !== 'object') return null
      if (String(raw.rating || '').toLowerCase() !== rating) return null
      const tagList = Array.isArray(raw.tags)
        ? raw.tags.map((tag) => (typeof tag === 'string' ? tag : tag?.name || '')).filter(Boolean)
        : []
      return makeCandidate({
        source: 'nekosapi',
        id: raw.id,
        author: raw.artist_name || raw.artist?.name || '',
        tags: tagList,
        r18: rating === 'explicit',
        url: raw.url,
        referer: 'https://nekosapi.com/',
      })
    })
    .filter(Boolean)
}

async function searchNekoslife(ctx, { tags, count, allowR18 }) {
  if (userTags(tags).length) return []
  const requests = Math.min(8, Math.max(count + 2, count))
  const jobs = []
  for (let i = 0; i < requests; i += 1) {
    const type = allowR18
      ? NEKOS_R18_TYPE
      : NEKOS_SFW_TYPES[Math.floor(Math.random() * NEKOS_SFW_TYPES.length)]
    jobs.push(
      fetchJson(ctx, `https://nekos.life/api/v2/img/${type}`)
        .then((data) => ({ type, data }))
        .catch((err) => ({ type, error: err })),
    )
  }
  const results = await Promise.all(jobs)
  const out = []
  const seen = new Set()
  let lastError = null
  for (const result of results) {
    if (result.error) {
      lastError = result.error
      continue
    }
    const url = result.data?.url
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue
    seen.add(url)
    const id = createHash('sha1').update(url).digest('hex').slice(0, 16)
    const candidate = makeCandidate({
      source: 'nekoslife',
      id,
      tags: [result.type],
      r18: result.type === NEKOS_R18_TYPE,
      url,
      referer: 'https://nekos.life/',
    })
    if (candidate) out.push(candidate)
  }
  if (!out.length && lastError) throw lastError
  return out
}

export async function searchSource(ctx, sourceId, { tags = [], count = 1, allowR18 = false, excludeAI = false, num } = {}) {
  switch (sourceId) {
    case 'pixiv':
      return fetchLolicon(ctx, {
        tags,
        num: num || Math.min(20, Math.max(count + 4, count * 2 + 2)),
        excludeAI,
        r18: Boolean(allowR18),
      })
    case 'danbooru':
    case 'safebooru':
      return searchDanbooru(ctx, sourceId, { tags, allowR18 })
    case 'yandere':
    case 'konachan':
      return searchYande(ctx, sourceId, { tags, allowR18 })
    case 'wallhaven':
      return searchWallhaven(ctx, { tags })
    case 'safebooruorg':
    case 'tbib':
      return searchGelbooru(ctx, sourceId, { tags, allowR18 })
    case 'nekosapi':
      return searchNekosapi(ctx, { tags, count, allowR18 })
    case 'nekoslife':
      return searchNekoslife(ctx, { tags, count, allowR18 })
    default:
      return []
  }
}
