// Quem marcou o turno como necessidade (NEC) não recebe o e-mail de "turno cheio"; o resumo do administrador lista quem ficou de fora
const { chromium } = require('playwright');
const fs = require('fs');
const nodeCrypto = require('crypto');
const mockSrc = fs.readFileSync(__dirname + '/mock.js', 'utf8');
const URL = process.env.APP_URL || 'http://localhost:8765/app/index.html';
let fails = 0, passes = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) passes++; else { fails++; process.exitCode = 1; } };
const dump = p => p.evaluate(() => window.__dbdump());
function seedCred(pw) {
  const salt = nodeCrypto.randomBytes(16);
  const hash = nodeCrypto.pbkdf2Sync(Buffer.from(pw, 'utf8'), salt, 120000, 32, 'sha256');
  return { salt: salt.toString('base64'), hash: hash.toString('base64'), iter: 120000 };
}
const btn = p => p.evaluate(() => { const b = document.querySelector('#alertbtn'); return b ? { n: b.dataset.n, mails: b.dataset.mails, hint: (document.querySelector('#alerthint') || {}).textContent || '', title: b.title } : null; });
const until = async (p, fn, arg, t = 8000) => { try { await p.waitForFunction(fn, arg, { timeout: t, polling: 80 }); return true; } catch { return false; } };
const calls = p => p.evaluate(() => window.__mcpCalls);
const conf = p => p.evaluate(() => [...document.querySelectorAll('#conflist .conf')].map(li => ({ date: li.dataset.date, st: li.dataset.st, txt: li.innerText.replace(/\s+/g, ' ') })));

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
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
  const M = 's_manha', T = 's_tarde', P = 's_noite';
  const NAMES = { u1: 'Ana Souza', u2: 'Bia Lima', u3: 'Carla Reis', u4: 'Davi Neto', u5: 'Eva Costa', u6: 'Fábio Dias', u7: 'Gabi Torres', u8: 'Heitor Melo', u9: 'Isa Cruz' };
  const slot = (date, sid, mem) => ({ date, shiftId: sid, members: Object.fromEntries(mem.map(([u, ts, need]) => [u, { name: NAMES[u], ts, ...(need ? { need: true } : {}) }])) });
  await admin.evaluate(async ({ cred, M, T, P, NAMES }) => {
    const db = await window.claude.use('db');
    await db.doc('config/admin').set({ login: 'admin', ...cred });
    await db.doc('config/access').set({ open: true, months: ['2027-02'], updatedAt: Date.now() });
    await db.doc('config/main').set({ shifts: [
      { id: M, name: 'M', color: '1', start: '06:00', end: '14:00', quota: 2 },
      { id: T, name: 'T', color: '2', start: '14:00', end: '22:00', quota: 1 },
      { id: P, name: 'P', color: '3', start: '22:00', end: '06:00', quota: 1 }], updatedAt: Date.now() });
    for (const [id, nm] of Object.entries(NAMES)) {
      await db.doc('users/' + id).set({ name: nm, login: id, ...cred, role: 'op', hTotal: 100, hEad: 0, hComp: 0, wkDays: 4 });
      await db.doc('subs/' + id + '_2027-02').set({ uid: id, name: nm, ym: '2027-02', status: 'sent', at: Date.now(), role: 'op', hours: 100, opLeft: 0, wkLeft: 0, shifts: 1, needs: [], folgas: [] });
    }
    for (const id of ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7']) await db.doc('contacts/' + id).set({ email: id + '@exemplo.com', updatedAt: Date.now() });
  }, { cred, M, T, P, NAMES });
  const put = (p, id, data) => p.evaluate(async ({ id, data }) => { const db = await window.claude.use('db'); await db.doc(id).set(data); }, { id, data });
  // M 10/02 (meta 2): Ana, Bia(NEC), Carla, Davi(NEC), Eva  -> acima da meta: Carla, Davi, Eva
  await put(admin, `slots/2027-02-10_${M}`, slot('2027-02-10', M, [['u1', 1], ['u2', 2, true], ['u3', 3], ['u4', 4, true], ['u5', 5]]));
  // T 11/02 (meta 1): Fábio, Gabi(NEC)
  await put(admin, `slots/2027-02-11_${T}`, slot('2027-02-11', T, [['u6', 1], ['u7', 2, true]]));
  // P 12/02 (meta 1): Heitor (sem e-mail), Isa (sem e-mail, NEC)
  await put(admin, `slots/2027-02-12_${P}`, slot('2027-02-12', P, [['u8', 1], ['u9', 2, true]]));
  await put(admin, 'alerts/main', { to: 'destino@exemplo.com', from: 'escala@exemplo.com', link: 'https://exemplo.com/escala', sent: {} });
  await admin.reload({ waitUntil: 'domcontentloaded' });
  await admin.waitForSelector('#login'); await admin.fill('#login', 'admin'); await admin.fill('#senha', '123456'); await admin.click('form.login button[type=submit]');
  await admin.waitForSelector('#alertbtn');

  /* ---- painel e botão ---- */
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '3' && document.querySelector('#alertbtn').dataset.mails === '4'), 'botão (3 turnos) com 4 e-mails para pessoas (Ana, Carla, Eva e Fábio; as 3 pessoas com NEC ficam de fora): ' + JSON.stringify(await btn(admin)));
  ok(/4 e-mails para as pessoas dos turnos \+ 1 resumo para você/.test((await btn(admin)).hint), 'texto ao lado: ' + (await btn(admin)).hint);
  ok(/necessidade \(NEC\)/.test((await btn(admin)).title), 'a dica do botão explica que quem marcou NEC não recebe');
  let cf = await conf(admin);
  ok(cf.length === 3 && /necessidade \(NEC\), não recebem aviso: Bia Lima, Davi Neto/.test(cf[0].txt), 'painel (M): mostra quem marcou NEC e não recebe: ' + cf[0].txt);
  ok(/necessidade \(NEC\), não recebem aviso: Gabi Torres/.test(cf[1].txt), 'painel (T): ' + cf[1].txt);
  ok(((cf[2].txt.match(/sem e-mail cadastrado: (.*?) necessidade/) || [])[1]) === 'Heitor Melo' && /necessidade \(NEC\), não recebem aviso: Isa Cruz/.test(cf[2].txt), 'painel (P): sem e-mail só quem receberia (Heitor); Isa (NEC) aparece só como NEC: ' + cf[2].txt);

  /* ---- confirmação ---- */
  await admin.click('#alertbtn');
  await admin.waitForSelector('.dlg h3');
  const h3 = await admin.locator('.dlg h3').innerText(), li = await admin.locator('.confirm-list li').allInnerTexts(), dlg = await admin.locator('.dlg').innerText();
  ok(/Enviar aviso para 4 pessoas\?/.test(h3), 'confirmação fala em 4 pessoas: ' + h3);
  ok(li.length === 4 && !li.some(x => /Bia|Davi|Gabi|Isa/.test(x)), 'a lista de confirmação não tem ninguém que marcou NEC: ' + li.join(' | '));
  ok(/Quem marcou o turno como necessidade \(NEC\) não recebe: .*Bia Lima.*Davi Neto.*Gabi Torres.*Isa Cruz/.test(dlg.replace(/\s+/g, ' ')), 'a confirmação diz quem não vai receber por causa do NEC');
  await admin.getByRole('button', { name: 'Enviar e-mails' }).click();
  ok(await until(admin, () => window.__mcpCalls.length === 5 && document.querySelector('#alertbtn').dataset.n === '0', null, 15000), 'envia 5 e-mails (4 pessoas + resumo) e zera os pendentes');
  let cs = await calls(admin);
  const to = cs.map(c => c.input.to.join());
  ok(['u1', 'u3', 'u5', 'u6'].every(u => to.includes(u + '@exemplo.com')), 'recebem: Ana, Carla, Eva e Fábio: ' + to.join());
  ok(!to.some(x => /u2@|u4@|u7@/.test(x)), 'quem marcou NEC (Bia, Davi, Gabi) NÃO recebe e-mail');
  ok(to.filter(x => x === 'destino@exemplo.com').length === 1 && to[to.length - 1] === 'destino@exemplo.com', 'o resumo vai por último e uma só vez para o administrador');
  const sum = cs[cs.length - 1].input;
  ok(/Marcaram o turno como necessidade \(NEC\) e por isso não receberam o aviso:/.test(sum.text), 'o resumo tem o bloco de quem marcou NEC');
  ok(/qua 10\/02 · M: Bia Lima, Davi Neto/.test(sum.text) && /qui 11\/02 · T: Gabi Torres/.test(sum.text) && /sex 12\/02 · P: Isa Cruz/.test(sum.text), 'o resumo lista por turno quem ficou de fora: ' + sum.text.split('\n').filter(l => /NEC|Bia Lima, Davi|Gabi|Isa Cruz/.test(l)).join(' | '));
  ok(/Sem e-mail cadastrado \(não foram avisadas\): Heitor Melo\b/.test(sum.text) && !/Sem e-mail cadastrado[^\n]*Isa/.test(sum.text), 'sem e-mail: só Heitor (Isa tem NEC, então não entra nessa lista)');
  ok(!/@/.test(sum.text.replace(/destino@exemplo\.com/g, '')), 'o resumo não traz e-mail de ninguém');
  ok(!cs.slice(0, 4).some(c => /Bia|Davi|Gabi|Isa/.test(c.input.text)), 'os e-mails das pessoas não citam quem marcou NEC');
  let d = await dump(admin);
  const nk = Object.keys(d['alerts/main'].notified || {}).sort();
  ok(nk.join() === ['u1|2027-02-10|s_manha', 'u3|2027-02-10|s_manha', 'u5|2027-02-10|s_manha', 'u6|2027-02-11|s_tarde'].join(), 'só quem recebeu fica marcado em notified: ' + nk.join());
  const sk = Object.keys(d['alerts/main'].sent || {}).sort();
  ok(sk.includes('u4|2027-02-10|s_manha') && sk.includes('u9|2027-02-12|s_noite') && sk.length === 5, 'o resumo do administrador continua marcando todos os que passaram da meta (inclusive os com NEC): ' + sk.join());

  /* ---- sem repetir, mesmo recarregando ---- */
  await admin.reload({ waitUntil: 'domcontentloaded' });
  await admin.waitForSelector('#alertbtn');
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '0' && /Nenhum alerta pendente/.test(document.querySelector('#alerthint').textContent)), 'depois de recarregar, nada pendente: ' + (await btn(admin)).hint);

  /* ---- quem tira o NEC passa a ser avisado; quem põe NEC depois de avisado não gera nada ---- */
  await put(admin, `slots/2027-02-10_${M}`, slot('2027-02-10', M, [['u1', 1, true], ['u2', 2], ['u3', 3], ['u4', 4, true], ['u5', 5]]));
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '1' && document.querySelector('#alertbtn').dataset.mails === '1'), 'a Bia tirou o NEC: passa a ter 1 aviso pendente (e a Ana, que já tinha sido avisada e agora pôs NEC, não gera nada): ' + JSON.stringify(await btn(admin)));
  await admin.click('#alertbtn');
  await admin.getByRole('button', { name: 'Enviar e-mails' }).click();
  ok(await until(admin, () => window.__mcpCalls.length === 2 && document.querySelector('#alertbtn').dataset.n === '0', null, 15000), 'envia 1 e-mail para a Bia + o resumo');
  cs = await calls(admin);
  ok(cs[0].input.to.join() === 'u2@exemplo.com' && cs[1].input.to.join() === 'destino@exemplo.com', 'destinos: Bia e administrador: ' + cs.map(c => c.input.to.join()).join());
  ok(/qua 10\/02 · M: Davi Neto/.test(cs[1].input.text) && !/Ana/.test(cs[1].input.text), 'o resumo lista só o Davi como NEC (a Ana já tinha sido avisada antes de pôr NEC)');
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '0'), 'nada pendente no fim: ' + (await btn(admin)).hint);
  await browser.close();
  console.log(`\n${passes} PASS, ${fails} FAIL`);
})().catch(e => { console.error(e); process.exit(1); });
