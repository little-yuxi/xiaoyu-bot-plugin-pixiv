// 来点二次元「设置」页面：默认张数、排除 AI 图、屏蔽词、作品黑名单、Key 说明
export function settingsPageHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>来点二次元设置 · 小鱼机器人</title>
<style>
body{margin:0;background:var(--yc-bg,#f4f7fb);color:var(--yc-text,#1f2a3a);font-family:var(--yc-font,system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif);}
header{padding:20px 24px;display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid color-mix(in srgb,var(--yc-text,#1f2a3a) 10%,transparent);background:var(--yc-surface,#fff);position:sticky;top:0;z-index:2;}
h1{margin:0;font-size:20px}.sub{color:var(--yc-muted,#7b8aa0);font-size:13px;margin-top:4px}
a{color:var(--yc-accent,#3b82f6);text-decoration:none;font-weight:600}
main{padding:18px;max-width:820px;margin:0 auto}
.notice{padding:10px 14px;border-radius:12px;font-size:13px;margin:0 0 14px;background:var(--yc-accent-soft,#e8f1ff);color:var(--yc-accent,#3b82f6);word-break:break-word}
.notice.error{background:#fff0f0;color:#c0392b}
.card{background:var(--yc-surface,#fff);border-radius:var(--yc-radius,14px);padding:18px;border:1px solid color-mix(in srgb,var(--yc-text,#1f2a3a) 8%,transparent);box-shadow:0 8px 24px rgba(15,35,70,.06);display:flex;flex-direction:column;gap:14px;margin-bottom:14px}
h2{margin:0;font-size:16px}
.desc{margin:0;color:var(--yc-muted,#7b8aa0);font-size:13px;line-height:1.7}
.row{display:flex;align-items:center;justify-content:space-between;gap:14px}
.row .label b{display:block;font-size:14px}
.row .label small{display:block;color:var(--yc-muted,#7b8aa0);font-size:12px;margin-top:3px}
.field{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.field > span{font-size:13px;color:var(--yc-muted,#7b8aa0);min-width:76px}
.field select{font:inherit;font-size:13px;padding:8px 12px;border-radius:10px;border:1px solid color-mix(in srgb,var(--yc-text,#1f2a3a) 15%,transparent);background:var(--yc-surface,#fff);color:var(--yc-text,#1f2a3a)}
.field textarea{flex:1;min-width:200px;font:inherit;font-size:13px;line-height:1.6;padding:10px 12px;border-radius:10px;border:1px solid color-mix(in srgb,var(--yc-text,#1f2a3a) 15%,transparent);background:var(--yc-surface,#fff);color:var(--yc-text,#1f2a3a);resize:vertical;box-sizing:border-box}
.field textarea:focus{border-color:var(--yc-accent,#3b82f6);outline:none}
.switch{position:relative;display:inline-block;width:46px;height:26px;flex:none}
.switch input{opacity:0;width:0;height:0}
.slider{position:absolute;inset:0;border-radius:999px;background:color-mix(in srgb,var(--yc-text,#1f2a3a) 18%,transparent);transition:.2s;cursor:pointer}
.slider:before{content:"";position:absolute;width:20px;height:20px;left:3px;top:3px;border-radius:50%;background:#fff;transition:.2s;box-shadow:0 1px 3px rgba(0,0,0,.25)}
.switch input:checked + .slider{background:var(--yc-accent,#3b82f6)}
.switch input:checked + .slider:before{transform:translateX(20px)}
.actions{display:flex;gap:10px;flex-wrap:wrap}
button{font:inherit;font-size:13px;padding:8px 16px;border-radius:10px;border:1px solid color-mix(in srgb,var(--yc-text,#1f2a3a) 15%,transparent);background:var(--yc-surface,#fff);color:var(--yc-text,#1f2a3a);cursor:pointer}
button.primary{background:var(--yc-accent,#3b82f6);border-color:var(--yc-accent,#3b82f6);color:#fff;font-weight:600}
button:disabled{opacity:.6;cursor:default}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;background:color-mix(in srgb,var(--yc-text,#1f2a3a) 6%,transparent);padding:2px 5px;border-radius:5px}
</style>
</head>
<body>
<header>
  <div><h1>来点二次元</h1><div class="sub">随机 / 按标签来图 · 去重 · 屏蔽设置</div></div>
  <a href="/console/">返回控制台</a>
</header>
<main>
  <div class="notice" id="notice" hidden></div>

  <section class="card">
    <h2>来图规则</h2>
    <p class="desc">指令：<code>~来3张初音未来</code>、<code>~来5张可莉</code>、<code>~来初音未来</code>（不写张数用下面的默认张数）。最多 5 张，标签最多 3 个。</p>
    <div class="field"><span>默认张数</span>
      <select id="defaultCount">
        <option value="1">1 张</option>
        <option value="2">2 张</option>
        <option value="3">3 张</option>
        <option value="4">4 张</option>
        <option value="5">5 张</option>
      </select>
    </div>
    <div class="row">
      <div class="label"><b>排除 AI 图</b><small>勾上后图源会直接过滤 AI 作品</small></div>
      <label class="switch"><input type="checkbox" id="excludeAI"><span class="slider"></span></label>
    </div>
  </section>

  <section class="card">
    <h2>屏蔽设置</h2>
    <p class="desc">不符合喜好的图直接跳过，不会发出来。</p>
    <div class="field"><span>屏蔽词</span>
      <textarea id="blockWords" rows="4" placeholder="每行一个，如：R-18、暴力、猎奇。标题或标签里包含任意一个就跳过"></textarea>
    </div>
    <div class="field"><span>作品黑名单</span>
      <textarea id="blacklist" rows="3" placeholder="每行一个作品 ID（pid），如：12345678。支持 12345678_2 表示指定第 2 页"></textarea>
    </div>
  </section>

  <section class="card">
    <h2>关于 Key</h2>
    <p class="desc">本插件目前使用 <b>Lolicon 公共接口</b>（<code>api.lolicon.app</code>），<b>不需要 Key</b>，装好就能直接用。</p>
    <p class="desc">如果以后接入需要 Key 的图源（例如 Pixiv 官方搜索），会在这一页写清楚获取方式；通常在浏览器登录 Pixiv 后从开发者工具读取 cookie（PHPSESSID）或使用轮换 token。现在不需要填任何 Key。</p>
  </section>

  <div class="actions">
    <button type="button" class="primary" id="save">保存设置</button>
  </div>
</main>
<script>
(function () {
  var API = '/api/plugins/xiaoyubot.pixiv';
  function $ (id) { return document.getElementById(id); }
  function showNotice (text, isError) {
    var el = $('notice');
    if (!text) { el.hidden = true; return; }
    el.textContent = text;
    el.className = 'notice' + (isError ? ' error' : '');
    el.hidden = false;
  }
  function api (path, opts) {
    var init = { method: (opts && opts.method) || 'GET', headers: { 'Accept': 'application/json' } };
    if (opts && opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return fetch(API + path, init).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || ('请求失败（HTTP ' + res.status + '）'));
        return data;
      });
    });
  }
  function load () {
    return api('/settings').then(function (data) {
      $('defaultCount').value = String(data.defaultCount || 1);
      $('excludeAI').checked = Boolean(data.excludeAI);
      $('blockWords').value = (data.blockWords || []).join('\\n');
      $('blacklist').value = (data.blacklist || []).join('\\n');
    }).catch(function (err) { showNotice('读取失败：' + err.message, true); });
  }
  function save () {
    var btn = $('save');
    btn.disabled = true;
    showNotice('');
    api('/settings', {
      method: 'POST',
      body: {
        defaultCount: Number($('defaultCount').value),
        excludeAI: $('excludeAI').checked,
        blockWords: $('blockWords').value,
        blacklist: $('blacklist').value,
      },
    }).then(function (data) {
      $('blockWords').value = (data.blockWords || []).join('\\n');
      $('blacklist').value = (data.blacklist || []).join('\\n');
      showNotice('已保存');
    }).catch(function (err) {
      showNotice('保存失败：' + err.message, true);
    }).then(function () { btn.disabled = false; });
  }
  $('save').addEventListener('click', save);
  load();
})();
</script>
</body>
</html>`
}
