import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import { fetchThroughProxy } from '../lib/proxy.mjs'

test('fetchThroughProxy：图片请求走 CONNECT 隧道，不因 agent 设置绕回直连', async () => {
  const originalHttpRequest = http.request
  const originalHttpsRequest = https.request
  const originalTlsConnect = tls.connect
  let seenOptions
  let tunnelSocket

  http.request = () => {
    const req = new EventEmitter()
    req.destroy = () => {}
    req.end = () => {
      queueMicrotask(() => {
        const socket = new EventEmitter()
        socket.unshift = () => {}
        socket.destroy = () => {}
        req.emit('connect', { statusCode: 200 }, socket, Buffer.alloc(0))
      })
    }
    return req
  }
  tls.connect = () => {
    tunnelSocket = new EventEmitter()
    tunnelSocket.destroy = () => {}
    return tunnelSocket
  }
  https.request = (options, callback) => {
    seenOptions = options
    const req = new EventEmitter()
    req.destroy = () => {}
    req.end = () => {
      const res = new EventEmitter()
      res.statusCode = 200
      res.headers = { 'content-type': 'image/jpeg' }
      queueMicrotask(() => {
        callback(res)
        res.emit('data', Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
        res.emit('end')
      })
    }
    return req
  }

  try {
    const result = await fetchThroughProxy('https://i.pixiv.cat/img/1.jpg', {
      proxyUrl: 'http://127.0.0.1:7897',
      timeoutMs: 1000,
    })
    assert.equal(result.status, 200)
    assert.equal(result.contentType, 'image/jpeg')
    assert.equal(result.buffer.length, 4)
    assert.equal(seenOptions.agent, undefined)
    assert.equal(typeof seenOptions.createConnection, 'function')
    assert.equal(seenOptions.createConnection(), tunnelSocket)
  } finally {
    http.request = originalHttpRequest
    https.request = originalHttpsRequest
    tls.connect = originalTlsConnect
  }
})
