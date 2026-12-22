// Monta demo/index.html: o app (app/index.html) + um "Claude de mentira" (tests/mock.js, banco no IndexedDB do navegador)
// + a semente de dados fictícios (demo/seed.json). O resultado roda sozinho, sem login no Claude, por exemplo no GitHub Pages.
//
// Uso: node tools/build-demo.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

let html = read('app/index.html');
const mock = read('tests/mock.js');
const seed = read('demo/seed.json').replace(/</g, '\\u003c');

const clock = `
/* relógio da demonstração: "hoje" é 22/12/2026, para que fevereiro de 2027 continue aberto para marcar turnos, e o tempo segue passando */
(function () {
  const RD = Date, off = RD.UTC(2026, 11, 22, 15, 0, 0) - RD.now();
  class DemoDate extends RD { constructor(...a) { if (a.length) super(...a); else super(RD.now() + off); } static now() { return RD.now() + off; } }
  window.Date = DemoDate;
  window.__MOCK = { admin: true }; /* na demonstração todo mundo pode abrir a administração com o login do administrador */
})();`;

const loader = `
/* carrega a semente no banco do navegador na primeira visita (ou depois de "Reiniciar demonstração") */
window.__demoReady = (async () => {
  try {
    const SEED = JSON.parse(document.getElementById('demo-seed').textContent);
    const open = indexedDB.open('mockdb', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('docs');
    const db = await new Promise((res, rej) => { open.onsuccess = () => res(open.result); open.onerror = () => rej(open.error); });
    const has = await new Promise(res => { const r = db.transaction('docs').objectStore('docs').get('demo/seeded'); r.onsuccess = () => res(!!r.result); r.onerror = () => res(false); });
    if (!has) await new Promise((res, rej) => {
      const t = db.transaction('docs', 'readwrite'), st = t.objectStore('docs');
      for (const [k, v] of Object.entries(SEED)) st.put(v, k);
      st.put({ at: Date.now() }, 'demo/seeded');
      t.oncomplete = res; t.onerror = () => rej(t.error);
    });
    db.close();
  } catch (e) { console.error('semente da demonstração', e); }
})();
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('demoreset').addEventListener('click', () => {
    try { Object.keys(localStorage).filter(k => k.startsWith('escala:')).forEach(k => localStorage.removeItem(k)); } catch {}
    const r = indexedDB.deleteDatabase('mockdb');
    r.onsuccess = r.onerror = r.onblocked = () => location.reload();
  });
});`;

const bar = `
<style>
body{padding-bottom:84px}
#demobar{position:fixed;left:0;right:0;bottom:0;z-index:99;background:#15202b;color:#e6ecf1;font:13px/1.45 system-ui,sans-serif;padding:9px 14px;display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;justify-content:center;border-top:3px solid #f2b705}
#demobar code{background:#2c3945;padding:1px 6px;border-radius:4px;font:12.5px ui-monospace,monospace}
#demobar button{font:inherit;background:#f2b705;color:#15202b;border:0;border-radius:6px;padding:4px 10px;cursor:pointer;font-weight:600}
</style>
<div id="demobar" role="note">
  <span><b>Demonstração com dados fictícios.</b> Tudo fica só no seu navegador e nenhum e-mail é enviado de verdade.</span>
  <span>Administrador: <code>admin</code> · Usuários: <code>ana</code>, <code>bruno</code>, <code>carla</code>, <code>marina</code> (supervisora)… · Senha de todos: <code>demo1234</code></span>
  <button id="demoreset" type="button">Reiniciar demonstração</button>
</div>`;

const i0 = html.lastIndexOf('<script>'), i1 = html.lastIndexOf('</script>');
if (i0 < 0 || i1 < i0) throw new Error('script principal não encontrado');
const appJs = html.slice(i0 + '<script>'.length, i1);
html = html.slice(0, i0)
  + `<script type="application/json" id="demo-seed">${seed}</script>\n`
  + `<script>${clock}</script>\n<script>${mock}</script>\n<script>${loader}</script>\n`
  + `<script>window.__demoReady.then(() => {${appJs}});</script>`
  + html.slice(i1 + '</script>'.length);
html = html.replace('</body>', bar + '\n</body>').replace('<title>Escala operacional</title>', '<title>Escala operacional (demonstração)</title>\n<link rel="icon" href="data:,">');
fs.writeFileSync(path.join(root, 'demo', 'index.html'), html);

fs.writeFileSync(path.join(root, 'index.html'), `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Escala operacional</title>
<meta http-equiv="refresh" content="0; url=demo/"><link rel="canonical" href="demo/"></head>
<body><p>Abrindo a <a href="demo/">demonstração da Escala operacional</a>…</p></body></html>
`);
console.log('demo/index.html:', fs.statSync(path.join(root, 'demo', 'index.html')).size, 'bytes');
