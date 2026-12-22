// Gera as capturas de tela do README (docs/*.png) a partir da demonstração.
// Uso: com o servidor estático rodando na raiz do repositório,
//   python3 -m http.server 8765 &
//   node tools/screenshots.js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE = process.env.DEMO_URL || 'http://localhost:8765/demo/index.html';
const OUT = path.join(__dirname, '..', 'docs');
fs.mkdirSync(OUT, { recursive: true });

async function open(browser, user, size) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1.5 });
  const p = await ctx.newPage();
  await p.goto(BASE, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#login');
  await p.addStyleTag({ content: '#demobar{display:none!important} body{padding-bottom:0!important}' });
  for (let t = 0; t < 4; t++) { // a lista de pessoas pode demorar um instante
    await p.waitForTimeout(t ? 2000 : 1000);
    await p.fill('#login', user); await p.fill('#senha', 'demo1234'); await p.click('form.login button[type=submit]');
    if (await p.waitForSelector(user === 'admin' ? '#accessbar' : '#btn-send, #btn-mod', { timeout: 6000 }).then(() => true).catch(() => false)) break;
  }
  await p.waitForTimeout(2500);
  return p;
}

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ['--no-sandbox'] });

  // 1) visão de quem marca os turnos: uma pessoa que ainda não enviou
  let p = await open(browser, 'gabi', { width: 1440, height: 900 });
  await p.screenshot({ path: path.join(OUT, 'usuario-mes.png') });
  await p.context().close();

  // 2) administrador: escala geral e botão de alertas
  p = await open(browser, 'admin', { width: 1440, height: 900 });
  await p.screenshot({ path: path.join(OUT, 'admin-alertas.png'), clip: { x: 0, y: 0, width: 1440, height: 330 } });
  await p.getByRole('tab', { name: 'Escala geral' }).click();
  await p.waitForTimeout(1500);
  await p.screenshot({ path: path.join(OUT, 'admin-escala-geral.png') });
  await p.context().close();

  await browser.close();
  console.log('capturas salvas em docs/');
})().catch(e => { console.error(e); process.exit(1); });
