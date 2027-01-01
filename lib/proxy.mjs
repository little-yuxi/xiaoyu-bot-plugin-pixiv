import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'

function timeoutError() {
  const err = new Error('下载超时')
  err.name = 'TimeoutError'
  return err
}

/**
 * 通过本机 HTTP 代理（CONNECT 隧道）下载 HTTPS 图片。
 * 不依赖任何第三方包；只接受 http://host:port 形式的代理地址。
 */
export async function fetchThroughProxy(url, { proxyUrl, headers = {}, timeoutMs = 25000, signal, maxBytes = 25 * 1024 * 1024 } = {}) {
  const target = new URL(url)
  const proxy = new URL(proxyUrl)
  if (target.protocol !== 'https:') throw new Error('代理只支持 https 图片地址')
  if (proxy.protocol !== 'http:') throw new Error('代理地址只支持 http://host:port')
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  const targetPort = target.port || '443'
  return await new Promise((resolve, reject) => {
    let settled = false
    let connectReq
    let imageReq
    let tunnel
    const cleanup = () => {
      combined.removeEventListener('abort', onAbort)
      try { connectReq?.destroy() } catch {}
      try { imageReq?.destroy() } catch {}
      try { tunnel?.destroy() } catch {}
    }
    const fail = (err) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }
    const onAbort = () => {
      if (timeoutSignal.aborted) return fail(timeoutError())
      const err = new Error('已取消')
      err.code = 'ABORT_ERR'
      fail(err)
    }
    if (combined.aborted) return onAbort()
    combined.addEventListener('abort', onAbort, { once: true })
    connectReq = http.request({
      host: proxy.hostname,
      port: Number(proxy.port) || 80,
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers: { Host: `${target.hostname}:${targetPort}` },
    })
    connectReq.on('error', (err) => fail(new Error(`代理连接失败：${err?.message || err}`)))
    connectReq.on('connect', (res, socket, head) => {
      if (res.statusCode !== 200) {
        socket.destroy()
        return fail(new Error(`代理返回 HTTP ${res.statusCode}`))
      }
      if (head?.length) socket.unshift(head)
      tunnel = tls.connect({ socket, servername: target.hostname })
      tunnel.on('error', (err) => fail(err))
      imageReq = https.request(
        {
          host: target.hostname,
          port: Number(targetPort),
          path: `${target.pathname}${target.search}`,
          method: 'GET',
          headers: {
            ...headers,
            Host: target.hostname,
            'Accept-Encoding': 'identity',
            Connection: 'close',
          },
          agent: false,
          createConnection: () => tunnel,
        },
        (response) => {
          const status = response.statusCode || 0
          if (status !== 200) {
            response.resume()
            return fail(new Error(`图片返回 HTTP ${status}`))
          }
          const chunks = []
          let size = 0
          response.on('data', (chunk) => {
            size += chunk.length
            if (size > maxBytes) return fail(new Error('图片太大'))
            chunks.push(chunk)
          })
          response.on('end', () => {
            if (settled) return
            settled = true
            cleanup()
            resolve({
              status,
              contentType: String(response.headers['content-type'] || ''),
              buffer: Buffer.concat(chunks),
            })
          })
          response.on('error', (err) => fail(err))
        },
      )
      imageReq.on('error', (err) => fail(err))
      imageReq.end()
    })
    connectReq.end()
  })
}
