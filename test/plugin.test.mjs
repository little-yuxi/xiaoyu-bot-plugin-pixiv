import test from 'node:test'
import assert from 'node:assert/strict'
import plugin from '../index.mjs'
import { buildLoliconUrl } from '../lib/lolicon.mjs'
import {
  parseCommandArgs,
  extractMessageRest,
  helpText,
  RECENT_KEY,
  RECENT_TTL_MS,
} from '../lib/service.mjs'
import { applySettingsUpdate, normalizeSettings, normalizeProxyUrl, DEFAULT_SETTINGS } from '../lib/settings.mjs'

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
const PIXIV_ONLY = Object.fromEntries(Object.keys(DEFAULT_SETTINGS.sources).map((id) => [id, id === 'pixiv']))
const pixivSettings = (extra = {}) => ({
  defaultCount: 1,
  blockWords: [],
  blacklist: [],
  excludeAI: false,
  allowR18: false,
  sources: PIXIV_ONLY,
  ...extra,
})

function makeItem(pid, extra = {}) {
  return {
    pid,
    p: 0,
    uid: 1,
    title: `作品 ${pid}`,
    author: '作者',
    tags: ['初音ミク'],
    r18: false,
    width: 1000,
    height: 1000,
    aiType: 0,
    ext: 'jpg',
    uploadDate: 1,
    urls: { regular: `https://i.pixiv.re/img/${pid}.jpg` },
    ...extra,
  }
}

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    async json() {
      return payload
    },
  }
}

function imageResponse(buffer, type = 'image/jpeg') {
  return {
    ok: true,
    status: 200,
    headers: {
      get(name) {
        return name === 'content-type' ? type : null
      },
    },
    async arrayBuffer() {
      return buffer
    },
  }
}

function jpegBytes(label) {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(label)])
}

function createFetch({ pages = [[]], failPids = [], timeoutPids = [], failApi = false, apiStatus = 503 } = {}) {
  const calls = []
  let apiIndex = 0
  async function fetchImpl(url, init) {
    calls.push({ url: String(url), init })
    if (String(url).startsWith('https://api.lolicon.app/')) {
      if (failApi) {
        return { ok: false, status: apiStatus, headers: { get: () => null }, async json() { return {} } }
      }
      const data = pages[Math.min(apiIndex, pages.length - 1)] || []
      apiIndex += 1
      return jsonResponse({ error: '', data })
    }
    const match = /img\/(\d+)\.jpg/.exec(String(url))
    const pid = match ? Number(match[1]) : 0
    if (timeoutPids.includes(pid)) {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    }
    if (failPids.includes(pid)) {
      return { ok: false, status: 502, headers: { get: () => null }, async arrayBuffer() { return Buffer.alloc(0) } }
    }
    return imageResponse(jpegBytes(`image-${pid}`))
  }
  return { fetchImpl, calls }
}

function createHarness({ pages = [[]], failPids = [], timeoutPids = [], failApi = false, initial = {} } = {}) {
  const fetch = createFetch({ pages, failPids, timeoutPids, failApi })
  const store = new Map(Object.entries(initial))
  const commands = new Map()
  const listeners = []
  const pagesList = []
  const routes = []
  const replies = []
  const images = []
  const warnings = []
  const ctx = {
    command(name, def) {
      commands.set(name, { name, ...def })
    },
    on(event, handler) {
      if (event === 'message') listeners.push(handler)
    },
    async reply(message, text) {
      replies.push({ message, text })
    },
    async sendImage(message, image) {
      images.push({ message, image })
    },
    storage: {
      async get(key) {
        return store.has(key) ? clone(store.get(key)) : undefined
      },
      async set(key, value) {
        store.set(key, clone(value))
        return value
      },
      async update(key, updater, fallback) {
        const current = store.has(key) ? clone(store.get(key)) : clone(fallback)
        const next = updater(current)
        store.set(key, clone(next))
        return next
      },
    },
    web: {
      page(def) {
        pagesList.push(def)
      },
      route(method, pattern, handler) {
        routes.push({ method: method.toUpperCase(), pattern, handler })
      },
    },
    logger: {
      warn(...args) {
        warnings.push(args.join(' '))
      },
      info() {},
    },
    fetch: fetch.fetchImpl,
  }
  plugin.setup(ctx)
  return { ctx, fetch, store, commands, listeners, pagesList, routes, replies, images, warnings }
}

function route(harness, method, pattern) {
  return harness.routes.find((item) => item.method === method && item.pattern === pattern)
}

async function deliver(harness, text) {
  const message = { text, groupId: 123456, chatId: 999 }
  for (const listener of harness.listeners) await listener(message)
  const trimmed = String(text || '').trim()
  const prefix = ['~', '～', '/', '！', '!'].find((p) => trimmed.startsWith(p))
  if (!prefix) return message
  const body = trimmed.slice(prefix.length).trim()
  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(body)
  if (!match) return message
  const cmd = harness.commands.get(match[1].toLowerCase())
  if (cmd) await cmd.handler(message, (match[2] || '').trim())
  return message
}

test('setup：注册「来」指令、无空格监听、设置页和设置接口', () => {
  const harness = createHarness()
  assert.ok(harness.commands.has('来'))
  assert.equal(harness.commands.get('来').usage, '~来3张初音未来 / ~来5张可莉')
  assert.equal(harness.listeners.length, 1)
  assert.equal(harness.pagesList.length, 1)
  assert.equal(harness.pagesList[0].slug, 'settings')
  assert.equal(harness.pagesList[0].nav, 'more')
  assert.ok(harness.pagesList[0].html.includes('来点二次元'))
  assert.ok(harness.pagesList[0].html.includes('不需要 Key'))
  assert.ok(route(harness, 'GET', '/settings'))
  assert.ok(route(harness, 'POST', '/settings'))
})

test('无空格「~来3张初音未来」：发 3 张、带 tag、不会重复响应', async () => {
  const items = [makeItem(1001), makeItem(1002, { p: 1 }), makeItem(1003)]
  const harness = createHarness({ pages: [items] })
  await deliver(harness, '~来3张初音未来')
  assert.equal(harness.images.length, 3)
  assert.equal(harness.replies.length, 0)
  assert.equal(harness.images[0].image.filename, 'lolicon-1001-0.jpg')
  assert.equal(harness.images[0].image.contentType, 'image/jpeg')
  assert.equal(harness.images[0].image.buffer.subarray(4).toString(), 'image-1001')
  const apiCall = harness.fetch.calls.find((call) => call.url.startsWith('https://api.lolicon.app/'))
  const url = new URL(apiCall.url)
  assert.equal(url.searchParams.get('num'), '8')
  assert.equal(url.searchParams.get('size'), 'regular')
  assert.equal(url.searchParams.get('r18'), '0')
  assert.equal(url.searchParams.get('proxy'), 'i.pixiv.cat')
  assert.deepEqual(url.searchParams.getAll('tag'), ['初音未来'])
  assert.equal(harness.fetch.calls.length, 4)
  assert.deepEqual(Object.keys(clone(harness.store.get(RECENT_KEY))).sort(), ['1001', '1002', '1003'])
})

test('带空格「~来 2张可莉」走「来」指令；默认张数用于「~来 初音未来」', async () => {
  const harness = createHarness({
    pages: [[makeItem(2001), makeItem(2002), makeItem(2003)]],
    initial: {
      settings: { defaultCount: 2, blockWords: [], blacklist: [], excludeAI: false },
    },
  })
  await deliver(harness, '~来 2张可莉')
  assert.equal(harness.images.length, 2)
  assert.equal(new URL(harness.fetch.calls[0].url).searchParams.get('tag'), '可莉')

  const second = createHarness({
    pages: [[makeItem(2101), makeItem(2102), makeItem(2103)]],
    initial: {
      settings: { defaultCount: 2, blockWords: [], blacklist: [], excludeAI: false },
    },
  })
  await deliver(second, '~来 初音未来')
  assert.equal(second.images.length, 2)
})

test('~来 不带参数：随机来 1 张，不发 tag', async () => {
  const harness = createHarness({
    pages: [[makeItem(2201)]],
    initial: { settings: pixivSettings() },
  })
  await deliver(harness, '~来')
  assert.equal(harness.images.length, 1)
  const url = new URL(harness.fetch.calls[0].url)
  assert.equal(url.searchParams.getAll('tag').length, 0)
  assert.equal(url.searchParams.get('num'), '5')
})

test('10 分钟内同一张作品不重复；过期后可以再发', async () => {
  const item = makeItem(3001)
  const harness = createHarness({ pages: [[item], [item], [item]] })
  await deliver(harness, '~来 初音未来')
  assert.equal(harness.images.length, 1)
  await deliver(harness, '~来 初音未来')
  assert.equal(harness.images.length, 1)
  assert.equal(harness.replies.length, 1)
  assert.ok(harness.replies[0].text.includes('这次没拿到图'))
  harness.store.set(RECENT_KEY, { 3001: Date.now() - RECENT_TTL_MS - 1000 })
  await deliver(harness, '~来 初音未来')
  assert.equal(harness.images.length, 2)
})

test('过滤：排除 AI、作品 pid 黑名单、页码黑名单、R-18、屏蔽词', async () => {
  const items = [
    makeItem(4001, { aiType: 2 }),
    makeItem(4002),
    makeItem(4003, { tags: ['暴力'] }),
    makeItem(4005, { p: 2 }),
    makeItem(4006, { r18: true }),
    makeItem(4004),
  ]
  const harness = createHarness({
    pages: [items],
    initial: {
      settings: {
        defaultCount: 1,
        blockWords: ['暴力'],
        blacklist: ['4002', '4005_2'],
        excludeAI: true,
      },
    },
  })
  await deliver(harness, '~来 初音未来')
  assert.equal(harness.images.length, 1)
  assert.equal(harness.images[0].image.filename, 'lolicon-4004-0.jpg')
  const url = new URL(harness.fetch.calls[0].url)
  assert.equal(url.searchParams.get('excludeAI'), 'true')
})

test('下载失败或返回非图片时换下一张', async () => {
  const harness = createHarness({
    pages: [[makeItem(5001), makeItem(5002), makeItem(5003)]],
    failPids: [5001],
  })
  await deliver(harness, '~来 初音未来')
  assert.equal(harness.images.length, 1)
  assert.equal(harness.images[0].image.filename, 'lolicon-5002-0.jpg')
  // 5001 的图床请求失败后会依次尝试三个镜像，都失败才换下一张作品
  assert.equal(harness.fetch.calls.length, 5)
})

test('Pixiv 图床直连失败给出人话提示；冷却期内下一次直接跳过', async () => {
  const harness = createHarness({
    pages: [[makeItem(9201), makeItem(9202)]],
    timeoutPids: [9201, 9202],
    initial: { settings: pixivSettings() },
  })
  await deliver(harness, '~来 初音未来')
  assert.equal(harness.images.length, 0)
  assert.ok(harness.replies[0].text.includes('直连不了 Pixiv 图床'))
  assert.ok(harness.replies[0].text.includes('图片代理'))
  const apiCalls = () => harness.fetch.calls.filter((call) => call.url.startsWith('https://api.lolicon.app/')).length
  assert.equal(apiCalls(), 1)
  await deliver(harness, '~来 初音未来')
  assert.equal(apiCalls(), 1)
  assert.ok(harness.replies[1].text.includes('先跳过了'))
})

test('图片下载超时时提示真实原因，且不再整套重试 3 轮', async () => {
  const harness = createHarness({
    pages: [[makeItem(5201), makeItem(5202), makeItem(5203)]],
    timeoutPids: [5201, 5202, 5203],
    initial: { settings: pixivSettings() },
  })
  await deliver(harness, '~来 初音未来')
  assert.equal(harness.images.length, 0)
  assert.equal(harness.replies.length, 1)
  assert.ok(harness.replies[0].text.includes('下载超时'))
  assert.ok(harness.replies[0].text.includes('Pixiv'))
  const apiCalls = harness.fetch.calls.filter((call) => call.url.startsWith('https://api.lolicon.app/'))
  assert.equal(apiCalls.length, 1)
})

test('同一图源的作品全在去重期内时不反复请求', async () => {
  const item = makeItem(3002)
  const harness = createHarness({ pages: [[item]], initial: { settings: pixivSettings() } })
  await deliver(harness, '~来 初音未来')
  await deliver(harness, '~来 初音未来')
  assert.equal(harness.images.length, 1)
  assert.equal(harness.replies.length, 1)
  assert.ok(harness.replies[0].text.includes('没找到没看过的图'))
  const apiCalls = harness.fetch.calls.filter((call) => call.url.startsWith('https://api.lolicon.app/'))
  assert.equal(apiCalls.length, 2)
})

test('图片后缀以实际内容为准：API 标 png 但返回 JPEG 时用 .jpg', async () => {
  const harness = createHarness({
    pages: [[makeItem(5101, { ext: 'png' })]],
  })
  await deliver(harness, '~来 初音未来')
  assert.equal(harness.images.length, 1)
  assert.equal(harness.images[0].image.filename, 'lolicon-5101-0.jpg')
  assert.equal(harness.images[0].image.contentType, 'image/jpeg')
})

test('图源接口失败后给出提示；参数不合法时直接提示不请求', async () => {
  const fail = createHarness({ failApi: true, initial: { settings: pixivSettings() } })
  await deliver(fail, '~来 初音未来')
  assert.equal(fail.images.length, 0)
  assert.equal(fail.replies.length, 1)
  assert.ok(fail.replies[0].text.includes('HTTP 503'))
  assert.equal(fail.fetch.calls.length, 1)

  for (const [text, expected] of [
    ['~来6张初音未来', '一次最多来 5 张哦～'],
    ['~来0张初音未来', '至少来 1 张哦～'],
    ['~来a b c d', '标签最多 3 个'],
  ]) {
    const harness = createHarness()
    await deliver(harness, text)
    assert.equal(harness.images.length, 0)
    assert.equal(harness.replies.length, 1)
    assert.ok(harness.replies[0].text.includes(expected), `${text} => ${harness.replies[0].text}`)
    assert.equal(harness.fetch.calls.length, 0)
  }
})

test('帮助：~来帮助 与 ~来 帮助 都能回复用法', async () => {
  for (const text of ['~来帮助', '~来 帮助']) {
    const harness = createHarness()
    await deliver(harness, text)
    assert.equal(harness.replies.length, 1)
    assert.ok(harness.replies[0].text.includes('~来3张初音未来'))
    assert.ok(harness.replies[0].text.includes('Lolicon'))
    assert.equal(harness.images.length, 0)
    assert.equal(harness.fetch.calls.length, 0)
  }
  assert.ok(helpText().includes('~来5张可莉'))
})

test('无前缀或没有匹配到指令的消息不响应', async () => {
  const harness = createHarness()
  await deliver(harness, '来3张初音未来')
  await deliver(harness, '普通聊天')
  assert.equal(harness.replies.length, 0)
  assert.equal(harness.images.length, 0)
  assert.equal(harness.fetch.calls.length, 0)
})

test('设置接口：读取默认值、保存归一化、校验错误', async () => {
  const harness = createHarness()
  const getRoute = route(harness, 'GET', '/settings')
  const postRoute = route(harness, 'POST', '/settings')
  const initial = await getRoute.handler({})
  assert.deepEqual(initial, { ok: true, ...DEFAULT_SETTINGS })

  const invalid = await postRoute.handler({ body: { defaultCount: 9 } })
  assert.deepEqual(invalid, { ok: false, error: '默认张数只能是 1–5 的整数' })
  const invalidBool = await postRoute.handler({ body: { excludeAI: 'yes' } })
  assert.deepEqual(invalidBool, { ok: false, error: '排除 AI 图开关格式不对' })

  const saved = await postRoute.handler({
    body: {
      defaultCount: 4,
      blockWords: 'R-18\n暴力, 猎奇\n暴力',
      blacklist: '123\nabc\n456_2\n123',
      excludeAI: true,
    },
  })
  const savedExpected = {
    ...DEFAULT_SETTINGS,
    defaultCount: 4,
    blockWords: ['R-18', '暴力', '猎奇'],
    blacklist: ['123', '456_2'],
    excludeAI: true,
  }
  assert.deepEqual(saved, {
    ok: true,
    ...savedExpected,
  })
  const reread = await getRoute.handler({})
  assert.deepEqual(reread, saved)
  assert.deepEqual(harness.store.get('settings'), savedExpected)

  const r18 = await postRoute.handler({ body: { allowR18: true, sources: { pixiv: false, wallhaven: true } } })
  assert.equal(r18.ok, true)
  assert.equal(r18.allowR18, true)
  assert.equal(r18.sources.pixiv, false)
  assert.equal(r18.sources.wallhaven, true)
  assert.equal(r18.sources.danbooru, true)
  const badSources = await postRoute.handler({ body: { sources: [] } })
  assert.deepEqual(badSources, { ok: false, error: '图源开关格式不对' })
  const badSource = await postRoute.handler({ body: { sources: { pixiv: 'yes' } } })
  assert.deepEqual(badSource, { ok: false, error: '图源开关「Pixiv（Lolicon）」格式不对' })
  const badR18 = await postRoute.handler({ body: { allowR18: 'yes' } })
  assert.deepEqual(badR18, { ok: false, error: 'R18 开关格式不对' })

  const proxySaved = await postRoute.handler({ body: { proxyUrl: '127.0.0.1:7897' } })
  assert.equal(proxySaved.ok, true)
  assert.equal(proxySaved.proxyUrl, 'http://127.0.0.1:7897')
  const badProxy = await postRoute.handler({ body: { proxyUrl: 'socks5://127.0.0.1:1080' } })
  assert.deepEqual(badProxy, { ok: false, error: '代理地址要像 http://127.0.0.1:7897 这样' })
  const badProxyType = await postRoute.handler({ body: { proxyUrl: 123 } })
  assert.deepEqual(badProxyType, { ok: false, error: '代理地址格式不对' })
  const proxyCleared = await postRoute.handler({ body: { proxyUrl: '' } })
  assert.equal(proxyCleared.proxyUrl, '')
})

test('同一聊天上一波图还没发完时，再来一条会提示稍等', async () => {
  const harness = createHarness({
    pages: [[makeItem(7101), makeItem(7102)]],
    initial: { settings: pixivSettings() },
  })
  const first = deliver(harness, '~来2张初音未来')
  const second = deliver(harness, '~来2张初音未来')
  await Promise.all([first, second])
  assert.equal(harness.images.length, 2)
  assert.equal(harness.replies.length, 1)
  assert.ok(harness.replies[0].text.includes('上一波图还在来'))
})

test('设置页包含图片代理输入框', () => {
  const harness = createHarness()
  const html = harness.pagesList[0].html
  assert.ok(html.includes('图片代理'))
  assert.ok(html.includes('id="proxyUrl"'))
})

test('解析与归一化单元测试', () => {
  assert.deepEqual(parseCommandArgs('3张初音未来', 1), { kind: 'query', count: 3, tags: ['初音未来'] })
  assert.deepEqual(parseCommandArgs('5张可莉', 1), { kind: 'query', count: 5, tags: ['可莉'] })
  assert.deepEqual(parseCommandArgs('3张', 1), { kind: 'query', count: 3, tags: [] })
  assert.deepEqual(parseCommandArgs('3张 初音未来 蓝色', 1), { kind: 'query', count: 3, tags: ['初音未来', '蓝色'] })
  assert.deepEqual(parseCommandArgs('初音未来', 2), { kind: 'query', count: 2, tags: ['初音未来'] })
  assert.deepEqual(parseCommandArgs('帮助', 1), { kind: 'help' })
  assert.equal(parseCommandArgs('6张初音未来').kind, 'error')
  assert.equal(parseCommandArgs('0张初音未来').kind, 'error')
  assert.equal(parseCommandArgs('a b c d').kind, 'error')

  assert.equal(extractMessageRest('~来3张初音未来'), '3张初音未来')
  assert.equal(extractMessageRest('～来5张可莉'), '5张可莉')
  assert.equal(extractMessageRest('!来帮助'), '帮助')
  assert.equal(extractMessageRest('/来初音未来'), '初音未来')
  assert.equal(extractMessageRest('~来 3张初音未来'), null)
  assert.equal(extractMessageRest('~来'), null)
  assert.equal(extractMessageRest('来3张初音未来'), null)
  assert.equal(extractMessageRest('随便聊聊'), null)

  const url = buildLoliconUrl({ tags: ['初音未来', '初音ミク'], num: 3, excludeAI: true })
  assert.equal(url.searchParams.get('num'), '3')
  assert.equal(url.searchParams.get('r18'), '0')
  assert.equal(url.searchParams.get('excludeAI'), 'true')
  assert.deepEqual(url.searchParams.getAll('tag'), ['初音未来', '初音ミク'])
  assert.equal(buildLoliconUrl({ num: 0 }).searchParams.get('num'), '1')
  assert.equal(buildLoliconUrl({ num: 99 }).searchParams.get('num'), '20')
  assert.equal(buildLoliconUrl({ r18: true }).searchParams.get('r18'), '1')

  assert.deepEqual(normalizeSettings({ defaultCount: 8, blockWords: 'a\n\nb,a ', blacklist: 'x 123 123', excludeAI: 1 }), {
    defaultCount: 1,
    blockWords: ['a', 'b'],
    blacklist: ['123'],
    excludeAI: false,
    allowR18: false,
    proxyUrl: '',
    sources: DEFAULT_SETTINGS.sources,
  })
  assert.equal(normalizeProxyUrl('127.0.0.1:7897'), 'http://127.0.0.1:7897')
  assert.equal(normalizeProxyUrl('http://127.0.0.1:7897/'), 'http://127.0.0.1:7897')
  assert.equal(normalizeProxyUrl(''), '')
  assert.equal(normalizeProxyUrl('socks5://127.0.0.1:1080'), '')
  assert.deepEqual(applySettingsUpdate(normalizeSettings({}), { defaultCount: 5 }), {
    settings: { ...pixivSettings({ defaultCount: 1 }), defaultCount: 5, proxyUrl: '', sources: DEFAULT_SETTINGS.sources },
  })
  assert.equal(applySettingsUpdate(normalizeSettings({}), []).error, '设置格式不对')
})
