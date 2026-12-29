// Botão "Enviar alertas": turno acima da meta depois de a pessoa enviar a escala (marcador vermelho/cinza, envio por AgentMail)
const { chromium } = require('playwright');
const fs = require('fs');
const nodeCrypto = require('crypto');
const mockSrc = fs.readFileSync(__dirname + '/mock.js', 'utf8');
const URL = process.env.APP_URL || 'http://localhost:8765/app/index.html';
let fails = 0, passes = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) passes++; else { fails++; process.exitCode = 1; } };
const DOW = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const lab = d => { const [y, m, dd] = d.split('-').map(Number); return DOW[new Date(y, m - 1, dd).getDay()] + ' ' + String(dd).padStart(2, '0') + '/' + String(m).padStart(2, '0'); };
const dump = p => p.evaluate(() => window.__dbdump());
function seedCred(pw) {
  const salt = nodeCrypto.randomBytes(16);
  const hash = nodeCrypto.pbkdf2Sync(Buffer.from(pw, 'utf8'), salt, 120000, 32, 'sha256');
  return { salt: salt.toString('base64'), hash: hash.toString('base64'), iter: 120000 };
}
const btnState = p => p.evaluate(() => { const b = document.querySelector('#alertbtn'); return b ? { cls: b.className, dis: b.disabled, txt: b.textContent, n: b.dataset.n, hint: (document.querySelector('#alerthint') || {}).textContent } : null; });
const until = async (p, fn, arg, t = 8000) => { try { await p.waitForFunction(fn, arg, { timeout: t, polling: 80 }); return true; } catch { return false; } };

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  async function newPage(cfg) {
    const p = await ctx.newPage();
    await p.addInitScript(`window.__MOCK=${JSON.stringify(cfg)};`);
    await p.addInitScript(mockSrc);
    p.on('console', m => { if (m.type() === 'error' && !/fonts|ERR_|net::|404/.test(m.text())) { console.log('[console]', m.text()); fails++; process.exitCode = 1; } });
    p.on('pageerror', e => { console.log('[pageerror]', e.message); fails++; process.exitCode = 1; });
    await p.goto(URL, { waitUntil: 'domcontentloaded' });
    return p;
  }
  const admin = await newPage({ admin: true });
  await admin.waitForSelector('#login');
  const cred = seedCred('123456');
  const M = 's_manha', T = 's_tarde', P = 's_noite', R = 's_r';
  const slot = (date, sid, mem, extra = {}) => ({ date, shiftId: sid, members: Object.fromEntries(mem.map(([u, nm, ts]) => [u, { name: nm, ts }])), ...extra });
  await admin.evaluate(async ({ cred, M, T, P, R }) => {
    const db = await window.claude.use('db');
    await db.doc('config/admin').set({ login: 'admin', ...cred });
    await db.doc('config/access').set({ open: true, months: ['2027-02'], updatedAt: Date.now() });
    await db.doc('config/main').set({ shifts: [
      { id: M, name: 'M', color: '1', start: '06:00', end: '14:00', quota: 2 },
      { id: T, name: 'T', color: '2', start: '14:00', end: '22:00', quota: 1 },
      { id: P, name: 'P', color: '3', start: '22:00', end: '06:00', quota: 1 },
      { id: R, name: 'R', color: '4', start: '17:30', end: '23:00', quota: 2, dq: { '6': 0, '0': 1 } }], updatedAt: Date.now() });
    for (const [id, nm] of [['u1', 'Ana'], ['u2', 'Bia'], ['u3', 'Carla'], ['u4', 'Davi'], ['u5', 'Eva']]) await db.doc('users/' + id).set({ name: nm, login: id, ...cred, role: 'op', hTotal: 100 });
    for (const [id, nm, st] of [['u1', 'Ana', 'sent'], ['u2', 'Bia', 'sent'], ['u3', 'Carla', 'sent'], ['u4', 'Davi', 'sent'], ['u5', 'Eva', 'draft']]) await db.doc('subs/' + id + '_2027-02').set({ uid: id, name: nm, ym: '2027-02', status: st, at: 1 });
  }, { cred, M, T, P, R });
  const put = (p, id, data) => p.evaluate(async ({ id, data }) => { const db = await window.claude.use('db'); await db.doc(id).set(data); }, { id, data });
  const del = (p, id) => p.evaluate(async id => { const db = await window.claude.use('db'); await db.doc(id).delete(); }, id);
  const setSt = (p, id, st) => p.evaluate(async ({ id, st }) => { const db = await window.claude.use('db'); const d = (await db.doc('subs/' + id + '_2027-02').get()).data(); await db.doc('subs/' + id + '_2027-02').set({ ...d, status: st }); }, { id, st });
  // A: 3 em M (meta 2) -> Carla passou (última). B: 2 em T (meta 1) -> Davi. C: Eva passou mas só tem rascunho. D: meta do dia 3. E: turno tirado. F: dia que já passou
  await put(admin, `slots/2027-02-10_${M}`, slot('2027-02-10', M, [['u1', 'Ana', 1], ['u2', 'Bia', 2], ['u3', 'Carla', 3]]));
  await put(admin, `slots/2027-02-11_${T}`, slot('2027-02-11', T, [['u2', 'Bia', 1], ['u4', 'Davi', 2]]));
  await put(admin, `slots/2027-02-12_${P}`, slot('2027-02-12', P, [['u1', 'Ana', 1], ['u5', 'Eva', 2]]));
  await put(admin, `slots/2027-02-13_${M}`, slot('2027-02-13', M, [['u1', 'Ana', 1], ['u2', 'Bia', 2], ['u3', 'Carla', 3]], { quota: 3 }));
  await put(admin, `slots/2027-02-14_${M}`, slot('2027-02-14', M, [['u1', 'Ana', 1], ['u2', 'Bia', 2], ['u3', 'Carla', 3]], { off: true }));
  await put(admin, `slots/2020-01-05_${M}`, slot('2020-01-05', M, [['u1', 'Ana', 1], ['u2', 'Bia', 2], ['u3', 'Carla', 3]]));
  await put(admin, 'alerts/main', { to: 'destino@exemplo.com', from: 'escala@exemplo.com', sent: {} });
  await admin.reload({ waitUntil: 'domcontentloaded' });
  await admin.waitForSelector('#login');
  await admin.fill('#login', 'admin'); await admin.fill('#senha', '123456'); await admin.click('form.login button[type=submit]');
  await admin.waitForSelector('#alertbtn');

  /* ---- marcador ---- */
  ok(await until(admin, () => document.querySelector('#alertbtn') && document.querySelector('#alertbtn').dataset.n === '2'), 'botão conta 2 alertas (Carla em M e Davi em T; Eva só rascunho, dia com meta 3, turno tirado e dia passado ficam de fora)');
  let st = await btnState(admin);
  ok(/alert-red/.test(st.cls) && !st.dis && st.txt === 'Enviar alertas (2)', 'com pendência o botão fica vermelho, habilitado e escrito "Enviar alertas (2)": ' + JSON.stringify(st));
  ok(/2 turnos acima da meta esperando aviso \(1 resumo para você\)/.test(st.hint), 'texto ao lado diz quantos turnos esperam aviso: ' + st.hint);
  ok(await admin.locator('#accessbar #alertwrap').count() === 1, 'o botão fica na barra do administrador, em qualquer aba');
  await admin.click('button[role=tab]:has-text("Pessoas")');
  ok(await admin.locator('#alertbtn.alert-red').count() === 1, 'o botão continua visível e vermelho ao trocar de aba');

  /* ---- envio ---- */
  await admin.click('#alertbtn');
  ok(await until(admin, () => window.__mcpCalls.length === 1 && document.querySelector('#alertbtn').dataset.n === '0'), 'clique envia 1 e-mail e zera os pendentes');
  const c1 = (await admin.evaluate(() => window.__mcpCalls))[0] || {};
  ok(c1.server === 'AgentMail' && c1.tool === 'send_message', 'usa o AgentMail send_message');
  ok(c1.input && c1.input.inboxId === 'escala@exemplo.com' && JSON.stringify(c1.input.to) === '["destino@exemplo.com"]', 'sai da caixa cadastrada e vai só para o destinatário cadastrado: ' + JSON.stringify(c1.input && [c1.input.inboxId, c1.input.to]));
  ok(c1.input && /2 turnos acima da meta/.test(c1.input.subject), 'assunto: ' + (c1.input && c1.input.subject));
  const t1 = (c1.input && c1.input.text) || '';
  ok(/Carla\n {2}- /.test(t1) && t1.includes(lab('2027-02-10') + ' · M (3 marcados, meta 2)'), 'texto traz Carla, dia, turno, marcados e meta');
  ok(t1.includes('Davi') && t1.includes(lab('2027-02-11') + ' · T (2 marcados, meta 1)'), 'texto traz Davi com T');
  ok(!t1.includes('Eva') && !t1.includes('Ana') && !t1.includes('Bia'), 'quem não passou da meta (ou não enviou) não aparece');
  ok(/Total: 2 turnos de 2 pessoas\./.test(t1), 'texto traz o total');
  await until(admin, () => /Último envio: /.test((document.querySelector('#alerthint') || {}).textContent || '')); /* o texto do último envio chega junto com o documento gravado */
  st = await btnState(admin);
  ok(/alert-gray/.test(st.cls) && st.dis && st.txt === 'Enviar alertas', 'depois de enviar fica cinza, desabilitado e escrito "Enviar alertas": ' + JSON.stringify(st));
  ok(/Nenhum alerta pendente\. Último envio: /.test(st.hint), 'texto mostra que não há pendência e o último envio: ' + st.hint);
  let d = await dump(admin); let a = d['alerts/main'] || {};
  ok(Object.keys(a.sent || {}).sort().join() === `u3|2027-02-10|${M},u4|2027-02-11|${T}` && a.lastSentCount === 2 && a.to === 'destino@exemplo.com' && a.from === 'escala@exemplo.com', 'banco guarda os 2 avisos feitos e mantém destino/caixa: ' + JSON.stringify(a));
  await admin.click('#alertbtn', { force: true, timeout: 1500 }).catch(() => {});
  await admin.waitForTimeout(400);
  ok((await admin.evaluate(() => window.__mcpCalls.length)) === 1, 'cinza não envia de novo (sem duplicar)');

  /* ---- nova pendência só avisa o novo ---- */
  await put(admin, `slots/2027-02-15_${P}`, slot('2027-02-15', P, [['u1', 'Ana', 1], ['u3', 'Carla', 2]]));
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '1'), 'novo turno acima da meta volta a deixar o botão vermelho (1)');
  st = await btnState(admin);
  ok(/alert-red/.test(st.cls) && !st.dis && st.txt === 'Enviar alertas (1)', 'vermelho de novo: ' + st.txt);
  await admin.click('#alertbtn');
  ok(await until(admin, () => window.__mcpCalls.length === 2 && document.querySelector('#alertbtn').dataset.n === '0'), 'segundo clique envia só o novo');
  const t2 = ((await admin.evaluate(() => window.__mcpCalls))[1] || { input: {} }).input.text || '';
  ok(t2.includes('Carla') && t2.includes(lab('2027-02-15') + ' · P') && !t2.includes('Davi') && !/Total: 2/.test(t2) && /Total: 1 turno de 1 pessoa\./.test(t2), 'segundo e-mail só traz o turno novo (singular)');
  ok(/acima da meta/.test(((await admin.evaluate(() => window.__mcpCalls))[1].input.subject)) && !/turnos acima/.test(((await admin.evaluate(() => window.__mcpCalls))[1].input.subject)), 'assunto no singular');

  /* ---- Eva passa a contar quando enviar a escala ---- */
  await setSt(admin, 'u5', 'sent');
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '1'), 'quando Eva envia a escala, o turno dela vira alerta');
  await setSt(admin, 'u5', 'open');
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '0'), 'se ela volta para Modificar (aberta), o alerta some');
  await setSt(admin, 'u5', 'sent');
  await until(admin, () => document.querySelector('#alertbtn').dataset.n === '1');

  /* ---- ajustes do administrador também apagam o alerta ---- */
  await put(admin, `slots/2027-02-12_${P}`, slot('2027-02-12', P, [['u1', 'Ana', 1], ['u5', 'Eva', 2]], { quota: 2 }));
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '0'), 'meta do dia aumentada pelo administrador apaga o alerta');
  await put(admin, `slots/2027-02-12_${P}`, slot('2027-02-12', P, [['u1', 'Ana', 1], ['u5', 'Eva', 2]]));
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '1'), 'voltando a meta, o alerta volta');

  /* ---- sábado sem R (regra por dia da semana): turno fora de oferta não gera alerta ---- */
  await put(admin, `slots/2027-02-20_${R}`, slot('2027-02-20', R, [['u1', 'Ana', 1], ['u2', 'Bia', 2], ['u4', 'Davi', 3]]));
  await admin.waitForTimeout(500);
  ok((await btnState(admin)).n === '1', 'R num sábado (turno não oferecido) não conta como alerta');
  /* domingo com R meta 1 */
  await put(admin, `slots/2027-02-21_${R}`, slot('2027-02-21', R, [['u1', 'Ana', 1], ['u4', 'Davi', 2]]));
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '2'), 'R no domingo (meta 1) com 2 pessoas gera alerta para o último');

  /* ---- falha no envio: continua vermelho, nada marcado ---- */
  await admin.evaluate(() => { window.__MOCK.mcpFail = true; });
  const before = Object.keys(((await dump(admin))['alerts/main'] || {}).sent || {}).length;
  await admin.click('#alertbtn');
  await admin.waitForSelector('#warnok');
  const wt = await admin.locator('#warntxt').innerText(), wh = await admin.locator('.dlg.warn h3').innerText();
  ok(/não foi enviado/i.test(wh) && /falha simulada/.test(wt), 'falha mostra aviso "O e-mail não foi enviado" com o motivo: ' + wh + ' / ' + wt);
  await admin.click('#warnok');
  st = await btnState(admin);
  ok(/alert-red/.test(st.cls) && !st.dis && st.n === '2', 'depois da falha o botão continua vermelho com as pendências');
  ok(Object.keys(((await dump(admin))['alerts/main'] || {}).sent || {}).length === before, 'falha não marca nada como enviado');
  await admin.evaluate(() => { window.__MOCK.mcpFail = false; });
  await admin.click('#alertbtn');
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '0' && window.__mcpCalls.length === 4), 'tentando de novo depois da falha, envia (4 chamadas no total: 2 antes + 1 falha + 1 certa)');

  /* ---- sem destinatário cadastrado ---- */
  await del(admin, 'alerts/main');
  await put(admin, `slots/2027-02-22_${M}`, slot('2027-02-22', M, [['u1', 'Ana', 1], ['u2', 'Bia', 2], ['u4', 'Davi', 3]]));
  await until(admin, () => document.querySelector('#alertbtn').dataset.n !== '0');
  const calls = await admin.evaluate(() => window.__mcpCalls.length);
  await admin.click('#alertbtn');
  await admin.waitForSelector('#warnok');
  ok(/endereços de e-mail/.test(await admin.locator('.dlg.warn h3').innerText()), 'sem destinatário no banco: avisa que faltam os endereços e não envia');
  await admin.click('#warnok');
  ok((await admin.evaluate(() => window.__mcpCalls.length)) === calls, 'não chamou o AgentMail sem destinatário');

  /* ---- conta sem a capacidade mcp ---- */
  const adm2 = await newPage({ admin: true, noMcp: true });
  await adm2.waitForSelector('#login');
  await adm2.fill('#login', 'admin'); await adm2.fill('#senha', '123456'); await adm2.click('form.login button[type=submit]');
  await adm2.waitForSelector('#alertbtn');
  await put(adm2, 'alerts/main', { to: 'destino@exemplo.com', from: 'escala@exemplo.com', sent: {} });
  ok(await until(adm2, () => document.querySelector('#alertbtn') && document.querySelector('#alertbtn').dataset.n !== '0'), 'segunda aba também mostra pendências');
  await adm2.click('#alertbtn');
  await adm2.waitForSelector('#warnok');
  ok(/Não consegui usar o e-mail/.test(await adm2.locator('.dlg.warn h3').innerText()), 'conta sem AgentMail liberado: avisa e não quebra');
  await adm2.click('#warnok');
  ok(/alert-red/.test((await btnState(adm2)).cls), 'e o botão continua vermelho');

  /* ---- usuário comum não vê nada disso ---- */
  const op = await newPage({});
  await op.waitForSelector('#login');
  ok(await op.locator('#alertbtn, #alertwrap').count() === 0, 'tela de login/usuário não tem o botão de alertas');

  console.log(`\n${passes} PASS / ${fails} FAIL`);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
