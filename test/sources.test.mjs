import test from 'node:test'
import assert from 'node:assert/strict'
import plugin from '../index.mjs'
import { DEFAULT_SETTINGS, normalizeSettings } from '../lib/settings.mjs'
import { enabledSources, searchSource, shuffle } from '../lib/sources.mjs'
import { searchAndDownload, SOURCE_COOLDOWN_MS } from '../lib/service.mjs'

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('img')])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('img')])

function allSources(...ids) {
  return Object.fromEntries(Object.keys(DEFAULT_SETTINGS.sources).map((id) => [id, ids.includes(id)]))
}

function settingsFor(partial = {}) {
  return normalizeSettings({
    defaultCount: 1,
    blockWords: [],
    blacklist: [],
    excludeAI: false,
    allowR18: false,
    sources: allSources('pixiv'),
    ...partial,
  })
}

function json(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    async json() {
      return payload
    },
  }
}

function image(buffer, type = 'image/jpeg') {
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => (name === 'content-type' ? type : null) },
    async arrayBuffer() {
      return buffer
    },
  }
}

function textResponse(text, status = 200, type = 'application/json') {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name === 'content-type' ? type : null) },
    async text() {
      return text
    },
    async json() {
      return JSON.parse(text)
    },
  }
}

function makeEnv({ routes, initialSettings }) {
  const store = new Map()
  if (initialSettings) store.set('settings', clone(initialSettings))
  const calls = []
  const replies = []
  const images = []
  const warnings = []
  const commands = new Map()
  const listeners = []
  const pages = []
  const webRoutes = []
  const fetchImpl = async (url, init) => {
    const text = String(url)
    calls.push(text)
    return routes(text, init)
  }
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
    async sendImage(message, img) {
      images.push({ message, image: img })
    },
    async download() {
      throw new Error('not used')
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
        pages.push(def)
      },
      route(method, pattern, handler) {
        webRoutes.push({ method: method.toUpperCase(), pattern, handler })
      },
    },
    logger: {
      warn(...args) {
        warnings.push(args.join(' '))
      },
      info() {},
    },
    fetch: fetchImpl,
  }
  plugin.setup(ctx)
  return { ctx, store, calls, replies, images, warnings, commands, listeners, pages, webRoutes }
}

async function deliver(env, text) {
  const message = { text, groupId: 123456, chatId: 999 }
  for (const listener of env.listeners) await listener(message)
  const trimmed = String(text ?? '').trim()
  const prefix = ['~', '～', '/', '！', '!'].find((p) => trimmed.startsWith(p))
  if (!prefix) return message
  const body = trimmed.slice(prefix.length).trim()
  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(body)
  if (match) {
    const cmd = env.commands.get(match[1].toLowerCase())
    if (cmd) await cmd.handler(message, (match[2] || '').trim())
  }
  return message
}

test('图源开关：enabledSources 与设置页默认全开', async () => {
  const all = settingsFor({ sources: undefined })
  assert.equal(enabledSources(all).length, DEFAULT_SETTINGS.sources ? Object.keys(DEFAULT_SETTINGS.sources).length : 10)
  const only = settingsFor({ sources: allSources('wallhaven', 'nekosapi') })
  assert.deepEqual(enabledSources(only).map((s) => s.id), ['wallhaven', 'nekosapi'])
  const env = makeEnv({ routes: () => json({}) })
  const html = env.pages[0].html
  assert.ok(html.includes('data-source="wallhaven"'))
  assert.ok(html.includes('id="allowR18"'))
  assert.ok(html.includes('不需要 Key'))
})

test('Wallhaven：SFW 壁纸按 q 搜索，文件名带源名', async () => {
  const env = makeEnv({
    initialSettings: settingsFor({ sources: allSources('wallhaven') }),
    routes: (url) => {
      if (url.startsWith('https://wallhaven.cc/api/v1/search')) {
        return json({
          data: [
            {
              id: 'abc123',
              purity: 'sfw',
              path: 'https://w.wallhaven.cc/full/abc123.jpg',
              tags: [{ name: 'cosplay' }],
              dimension_x: 1920,
              dimension_y: 1080,
              favorites: 5,
            },
            { id: 'bad', purity: 'nsfw', path: 'https://w.wallhaven.cc/full/bad.jpg' },
          ],
        })
      }
      if (url === 'https://w.wallhaven.cc/full/abc123.jpg') return image(JPEG)
      throw new Error(`unexpected ${url}`)
    },
  })
  await deliver(env, '~来2张cosplay')
  assert.equal(env.images.length, 1)
  assert.equal(env.images[0].image.filename, 'wallhaven-abc123.jpg')
  const search = new URL(env.calls[0])
  assert.equal(search.searchParams.get('q'), 'cosplay')
  assert.equal(search.searchParams.get('purity'), '100')
  assert.equal(search.searchParams.get('categories'), '111')
  assert.deepEqual(Object.keys(env.store.get('recent')), ['wallhaven:abc123'])
})

test('TBIB：R18 开关控制 rating 与条目过滤', async () => {
  const posts = [
    { id: 701, rating: 'explicit', file_url: 'https://tbib.org/images/a/701.jpg', tags: 'cosplay 1girl', width: 1000, height: 1000, score: 3 },
    { id: 702, rating: 'safe', file_url: 'https://tbib.org/images/a/702.jpg', tags: 'cosplay', width: 1000, height: 1000, score: 2 },
  ]
  const routes = (url) => {
    if (url.startsWith('https://tbib.org/index.php')) return json(posts)
    if (url.startsWith('https://tbib.org/images/')) return image(JPEG)
    throw new Error(`unexpected ${url}`)
  }
  const r18 = makeEnv({
    initialSettings: settingsFor({ allowR18: true, sources: allSources('tbib') }),
    routes,
  })
  await deliver(r18, '~来2张cosplay')
  assert.equal(r18.images.length, 1)
  assert.equal(r18.images[0].image.filename, 'tbib-701.jpg')
  assert.match(new URL(r18.calls[0]).searchParams.get('tags'), /rating:explicit/)

  const safe = makeEnv({
    initialSettings: settingsFor({ allowR18: false, sources: allSources('tbib') }),
    routes,
  })
  await deliver(safe, '~来2张cosplay')
  assert.equal(safe.images.length, 1)
  assert.equal(safe.images[0].image.filename, 'tbib-702.jpg')
  assert.match(new URL(safe.calls[0]).searchParams.get('tags'), /rating:safe/)
})

test('Danbooru：R18 图带幼态标签会被过滤，普通 R18 图放行', async () => {
  const env = makeEnv({
    initialSettings: settingsFor({ allowR18: true, sources: allSources('danbooru') }),
    routes: (url) => {
      if (url.startsWith('https://danbooru.donmai.us/posts.json')) {
        return json([
          { id: 801, rating: 'e', file_ext: 'jpg', file_url: 'https://cdn.donmai.us/original/801.jpg', tag_string: 'loli cosplay', image_width: 1000, image_height: 1000, score: 3 },
          { id: 802, rating: 'e', file_ext: 'jpg', file_url: 'https://cdn.donmai.us/original/802.jpg', tag_string: 'cosplay 1girl', image_width: 1000, image_height: 1000, score: 2 },
          { id: 803, rating: 'g', file_ext: 'jpg', file_url: 'https://cdn.donmai.us/original/803.jpg', tag_string: 'cosplay', image_width: 1000, image_height: 1000, score: 1 },
        ])
      }
      if (url.startsWith('https://cdn.donmai.us/original/')) return image(JPEG)
      throw new Error(`unexpected ${url}`)
    },
  })
  await deliver(env, '~来3张cosplay')
  assert.equal(env.images.length, 1)
  assert.equal(env.images[0].image.filename, 'danbooru-802.jpg')
  const tags = new URL(env.calls[0]).searchParams.get('tags')
  assert.match(tags, /rating:explicit/)
  assert.match(tags, /order:score/)
})

test('nekosapi：按 rating 请求并过滤返回条目', async () => {
  const routes = (url) => {
    if (url.startsWith('https://api.nekosapi.com/v4/images/random')) {
      return json([
        { id: 901, url: 'https://cdn.nekosapi.com/x/901.webp', rating: 'safe', tags: [{ name: 'catgirl' }], artist_name: 'A' },
        { id: 902, url: 'https://cdn.nekosapi.com/x/902.webp', rating: 'explicit', tags: [{ name: 'catgirl' }], artist_name: 'B' },
      ])
    }
    if (url.startsWith('https://cdn.nekosapi.com/')) return image(JPEG)
    throw new Error(`unexpected ${url}`)
  }
  const safe = makeEnv({ initialSettings: settingsFor({ sources: allSources('nekosapi') }), routes })
  await deliver(safe, '~来2张catgirl')
  assert.equal(safe.images.length, 1)
  assert.equal(safe.images[0].image.filename, 'nekosapi-901.jpg')
  const safeUrl = new URL(safe.calls[0])
  assert.equal(safeUrl.searchParams.get('rating'), 'safe')
  assert.equal(safeUrl.searchParams.get('tags'), 'catgirl')
  assert.equal(safeUrl.searchParams.get('limit'), '6')

  const adult = makeEnv({
    initialSettings: settingsFor({ allowR18: true, sources: allSources('nekosapi') }),
    routes,
  })
  await deliver(adult, '~来2张catgirl')
  assert.equal(adult.images.length, 1)
  assert.equal(adult.images[0].image.filename, 'nekosapi-902.jpg')
  assert.equal(new URL(adult.calls[0]).searchParams.get('rating'), 'explicit')
})

test('nekos.life：支持无标签随机，不支持标签', async () => {
  let n = 0
  const env = makeEnv({
    initialSettings: settingsFor({ sources: allSources('nekoslife') }),
    routes: (url) => {
      if (url.startsWith('https://nekos.life/api/v2/img/')) {
        n += 1
        return json({ url: `https://cdn.nekos.life/neko/${n}.png` })
      }
      if (url.startsWith('https://cdn.nekos.life/')) return image(PNG, 'image/png')
      throw new Error(`unexpected ${url}`)
    },
  })
  await deliver(env, '~来2张')
  assert.equal(env.images.length, 2)
  assert.equal(env.images[0].image.filename.endsWith('.png'), true)
  assert.equal(env.images[0].image.filename.startsWith('nekoslife-'), true)
  assert.equal(env.calls.length, 4 + 2)

  const tagged = makeEnv({
    initialSettings: settingsFor({ sources: allSources('nekoslife') }),
    routes: (url) => {
      if (url.startsWith('https://nekos.life/api/v2/img/')) return json({ url: 'https://cdn.nekos.life/neko/1.png' })
      return image(PNG, 'image/png')
    },
  })
  await deliver(tagged, '~来2张catgirl')
  assert.equal(tagged.images.length, 0)
  assert.ok(tagged.replies[0].text.includes('没找到没看过的图'))
  assert.equal(tagged.calls.length, 0)
})

test('Pixiv：允许 R18 时请求 r18=1', async () => {
  const env = makeEnv({
    initialSettings: settingsFor({ allowR18: true, sources: allSources('pixiv') }),
    routes: (url) => {
      if (url.startsWith('https://api.lolicon.app/')) {
        return json({
          error: '',
          data: [
            {
              pid: 950,
              p: 0,
              uid: 1,
              title: 'R18 图',
              author: '作者',
              tags: ['cosplay'],
              r18: true,
              width: 1000,
              height: 1000,
              aiType: 0,
              ext: 'jpg',
              urls: { regular: 'https://i.pixiv.re/img/950.jpg' },
            },
          ],
        })
      }
      if (url === 'https://i.pixiv.re/img/950.jpg') return image(JPEG)
      throw new Error(`unexpected ${url}`)
    },
  })
  await deliver(env, '~来1张cosplay')
  assert.equal(env.images.length, 1)
  assert.equal(new URL(env.calls[0]).searchParams.get('r18'), '1')
})

test('没有任何图源开启时直接提示，不发请求', async () => {
  const env = makeEnv({
    initialSettings: settingsFor({ sources: allSources() }),
    routes: () => {
      throw new Error('should not fetch')
    },
  })
  await deliver(env, '~来初音未来')
  assert.equal(env.calls.length, 0)
  assert.equal(env.images.length, 0)
  assert.ok(env.replies[0].text.includes('还没有开启任何图源'))
})

test('多源回退：一个源失败后继续下一个源', async () => {
  const settings = settingsFor({ sources: allSources('pixiv', 'wallhaven') })
  const env = makeEnv({
    initialSettings: settings,
    routes: (url) => {
      if (url.startsWith('https://api.lolicon.app/')) {
        return { ok: false, status: 503, headers: { get: () => null }, async json() { return {} } }
      }
      if (url.startsWith('https://wallhaven.cc/api/v1/search')) {
        return json({ data: [{ id: 'wall9', purity: 'sfw', path: 'https://w.wallhaven.cc/full/wall9.jpg' }] })
      }
      if (url === 'https://w.wallhaven.cc/full/wall9.jpg') return image(JPEG)
      throw new Error(`unexpected ${url}`)
    },
  })
  const result = await searchAndDownload(env.ctx, {
    count: 1,
    tags: ['初音未来'],
    settings,
    now: Date.now(),
  })
  assert.equal(result.images.length, 1)
  assert.equal(result.images[0].source, 'wallhaven')
  assert.ok(result.errors[0].includes('Pixiv（Lolicon） 请求失败'))
})

test('无标签时随机排序；shuffle 与 searchSource 单元测试', async () => {
  assert.deepEqual(shuffle([1, 2, 3], () => 0), [2, 3, 1])
  const settings = settingsFor({ sources: allSources('wallhaven') })
  const env = makeEnv({ routes: () => json({ data: [] }), initialSettings: settings })
  const result = await searchSource(env.ctx, 'wallhaven', { tags: [], count: 2, allowR18: false })
  assert.deepEqual(result, [])
})

test('图源 200 空响应当作没结果，不误报不是 JSON；HTML 仍报错', async () => {
  const empty = makeEnv({
    initialSettings: settingsFor({ sources: allSources('safebooruorg', 'tbib') }),
    routes: () => textResponse(''),
  })
  await deliver(empty, '~来 初音未来')
  assert.equal(empty.images.length, 0)
  assert.equal(empty.calls.length, 2)
  assert.ok(empty.replies[0].text.includes('没找到没看过的图'))
  assert.ok(!empty.replies[0].text.includes('不是 JSON'))

  const html = makeEnv({
    initialSettings: settingsFor({ sources: allSources('tbib') }),
    routes: () => textResponse('<html><body>Just a moment...</body></html>', 200, 'text/html'),
  })
  await deliver(html, '~来 初音未来')
  assert.ok(html.replies[0].text.includes('图源返回的不是 JSON'))
})

test('图源失败后冷却跳过，冷却结束会重新尝试', async () => {
  const settings = settingsFor({ sources: allSources('pixiv', 'wallhaven') })
  const env = makeEnv({
    initialSettings: settings,
    routes: (url) => {
      if (url.startsWith('https://api.lolicon.app/')) {
        return { ok: false, status: 503, headers: { get: () => null }, async text() { return '' } }
      }
      if (url.startsWith('https://wallhaven.cc/api/v1/search')) return json({ data: [] })
      throw new Error(`unexpected ${url}`)
    },
  })
  const now = 1_800_000_000_000
  const first = await searchAndDownload(env.ctx, { count: 1, tags: ['x'], settings, now })
  assert.ok(first.errors.some((line) => line.startsWith('Pixiv（Lolicon） 请求失败')))
  const pixivCalls = () => env.calls.filter((url) => url.startsWith('https://api.lolicon.app/')).length
  assert.equal(pixivCalls(), 1)

  const second = await searchAndDownload(env.ctx, { count: 1, tags: ['x'], settings, now: now + 1000 })
  assert.deepEqual(second.skippedSources, ['Pixiv（Lolicon）'])
  assert.equal(second.errors.length, 0)
  assert.equal(pixivCalls(), 1)

  await searchAndDownload(env.ctx, { count: 1, tags: ['x'], settings, now: now + SOURCE_COOLDOWN_MS + 1 })
  assert.equal(pixivCalls(), 2)
})

test('Pixiv 图床超时自动换镜像，成功一个就停', async () => {
  const settings = settingsFor({ sources: allSources('pixiv') })
  const env = makeEnv({
    initialSettings: settings,
    routes: (url) => {
      if (url.startsWith('https://api.lolicon.app/')) {
        return json({
          error: '',
          data: [
            {
              pid: 9301,
              p: 0,
              uid: 1,
              title: '换镜像测试',
              author: '作者',
              tags: ['cosplay'],
              r18: false,
              width: 1000,
              height: 1000,
              aiType: 0,
              ext: 'jpg',
              urls: { regular: 'https://i.pixiv.cat/img/9301.jpg' },
            },
          ],
        })
      }
      if (url === 'https://i.pixiv.cat/img/9301.jpg') {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      }
      if (url === 'https://i.pixiv.re/img/9301.jpg') return image(JPEG)
      throw new Error(`unexpected ${url}`)
    },
  })
  await deliver(env, '~来 初音未来')
  assert.equal(env.images.length, 1)
  assert.equal(env.images[0].image.filename, 'lolicon-9301-0.jpg')
  assert.deepEqual(
    env.calls.filter((url) => url.includes('/img/9301.jpg')),
    ['https://i.pixiv.cat/img/9301.jpg', 'https://i.pixiv.re/img/9301.jpg'],
  )
})
