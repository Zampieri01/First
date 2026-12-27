// E-mail no cadastro + aviso para todas as pessoas do turno cheio (sem repetir) + lista de turnos acima da meta abaixo do botão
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
const btn = p => p.evaluate(() => { const b = document.querySelector('#alertbtn'); return b ? { cls: b.className, dis: b.disabled, txt: b.textContent, n: b.dataset.n, mails: b.dataset.mails, hint: (document.querySelector('#alerthint') || {}).textContent } : null; });
const until = async (p, fn, arg, t = 8000) => { try { await p.waitForFunction(fn, arg, { timeout: t, polling: 80 }); return true; } catch { return false; } };
const calls = p => p.evaluate(() => window.__mcpCalls);
const conf = p => p.evaluate(() => [...document.querySelectorAll('#conflist .conf')].map(li => ({ date: li.dataset.date, sid: li.dataset.sid, st: li.dataset.st, txt: li.innerText.replace(/\s+/g, ' ') })));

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
  const login = async (p, lg) => { await p.waitForSelector('#login'); await p.fill('#login', lg); await p.fill('#senha', '123456'); await p.click('form.login button[type=submit]'); };
  const admin = await newPage({ admin: true });
  await admin.waitForSelector('#login');
  const cred = seedCred('123456');
  const M = 's_manha', T = 's_tarde', P = 's_noite';
  const slot = (date, sid, mem, extra = {}) => ({ date, shiftId: sid, members: Object.fromEntries(mem.map(([u, nm, ts]) => [u, { name: nm, ts }])), ...extra });
  await admin.evaluate(async ({ cred, M, T, P }) => {
    const db = await window.claude.use('db');
    await db.doc('config/admin').set({ login: 'admin', ...cred });
    await db.doc('config/access').set({ open: true, months: ['2027-02'], updatedAt: Date.now() });
    await db.doc('config/main').set({ shifts: [
      { id: M, name: 'M', color: '1', start: '06:00', end: '14:00', quota: 2 },
      { id: T, name: 'T', color: '2', start: '14:00', end: '22:00', quota: 1 },
      { id: P, name: 'P', color: '3', start: '22:00', end: '06:00', quota: 1 }], updatedAt: Date.now() });
    for (const [id, nm] of [['u1', 'Ana Souza'], ['u2', 'Bia Lima'], ['u3', 'Carla Reis'], ['u4', 'Davi Neto'], ['u5', 'Eva Costa']]) await db.doc('users/' + id).set({ name: nm, login: id, ...cred, role: 'op', hTotal: 100, hEad: 0, hComp: 0, wkDays: 4 });
    for (const [id, nm, st] of [['u1', 'Ana Souza', 'sent'], ['u2', 'Bia Lima', 'sent'], ['u3', 'Carla Reis', 'sent'], ['u4', 'Davi Neto', 'sent'], ['u5', 'Eva Costa', 'draft']]) await db.doc('subs/' + id + '_2027-02').set({ uid: id, name: nm, ym: '2027-02', status: st, at: 1 });
  }, { cred, M, T, P });
  const put = (p, id, data) => p.evaluate(async ({ id, data }) => { const db = await window.claude.use('db'); await db.doc(id).set(data); }, { id, data });
  const setSt = (p, id, st) => p.evaluate(async ({ id, st }) => { const db = await window.claude.use('db'); const d = (await db.doc('subs/' + id + '_2027-02').get()).data(); await db.doc('subs/' + id + '_2027-02').set({ ...d, status: st }); }, { id, st });
  // M 10/02: Ana, Bia, Carla (meta 2, Carla acima). T 11/02: Bia, Davi (meta 1, Davi acima). P 12/02: Ana, Eva (meta 1, Eva acima mas só rascunho)
  await put(admin, `slots/2027-02-10_${M}`, slot('2027-02-10', M, [['u1', 'Ana Souza', 1], ['u2', 'Bia Lima', 2], ['u3', 'Carla Reis', 3]]));
  await put(admin, `slots/2027-02-11_${T}`, slot('2027-02-11', T, [['u2', 'Bia Lima', 1], ['u4', 'Davi Neto', 2]]));
  await put(admin, `slots/2027-02-12_${P}`, slot('2027-02-12', P, [['u1', 'Ana Souza', 1], ['u5', 'Eva Costa', 2]]));
  await put(admin, 'alerts/main', { to: 'destino@exemplo.com', from: 'escala@exemplo.com', link: 'https://exemplo.com/escala', sent: {} });
  await admin.reload({ waitUntil: 'domcontentloaded' });
  await login(admin, 'admin');
  await admin.waitForSelector('#alertbtn');

  /* ---- lista de turnos acima da meta, abaixo do botão ---- */
  ok(await until(admin, () => document.querySelector('#confsum') && /3 turnos acima da meta em 3 dias/.test(document.querySelector('#confsum').textContent)), 'sob o botão: "3 turnos acima da meta em 3 dias": ' + await admin.locator('#confsum').innerText());
  let cf = await conf(admin);
  ok(cf.length === 3 && cf.map(c => c.date).join() === '2027-02-10,2027-02-11,2027-02-12', 'lista os 3 dias em ordem');
  ok(cf[0].txt.includes(lab('2027-02-10') + ' · M') && /3 marcados, meta 2/.test(cf[0].txt) && /acima da meta: Carla Reis/.test(cf[0].txt), 'cada linha traz dia, turno, marcados, meta e quem passou: ' + cf[0].txt);
  ok(cf[0].st === 'pend' && cf[1].st === 'pend' && cf[2].st === 'wait', 'M e T com aviso pendente; P esperando a Eva enviar a escala: ' + cf.map(c => c.st));
  ok(/esperando a pessoa enviar a escala/.test(cf[2].txt), 'a linha do P explica que espera o envio da escala');
  ok(await admin.locator('#confbox').count() === 1 && await admin.locator('#alertwrap #alertbtn ~ #confbox').count() === 1, 'a lista fica logo abaixo do botão de alertas');
  ok(await admin.locator('#confnote').count() === 1, 'sem nenhum e-mail cadastrado, a lista avisa que só o resumo é enviado');
  let b = await btn(admin);
  ok(b.n === '2' && b.mails === '0' && /\(1 resumo para você\)/.test(b.hint), 'sem e-mails: botão (2) e só o resumo: ' + b.hint);

  /* ---- cadastro: campo de e-mail ---- */
  await admin.click('button[role=tab]:has-text("Pessoas")');
  await admin.waitForSelector('#pmail');
  ok(await admin.locator('label[for=pmail]').count() === 1, 'o cadastro tem o campo de e-mail');
  const fillNew = async (nome, lg, mail) => { await admin.fill('#pn', nome); await admin.fill('#pl', lg); await admin.fill('#pp', 'abcd'); await admin.fill('#ph', '100'); await admin.fill('#pw', '4'); await admin.fill('#pmail', mail); await admin.click('form.people-form button[type=submit]'); };
  await fillNew('Fábio Dias', 'fabio', 'fabio@');
  ok(/e-mail parece inválido/.test(await admin.locator('[role=alert]').first().innerText()), 'e-mail inválido é recusado com mensagem');
  ok(!Object.keys(await dump(admin)).some(k => k.startsWith('users/') && (k !== 'users/u1' && k !== 'users/u2' && k !== 'users/u3' && k !== 'users/u4' && k !== 'users/u5')), 'cadastro recusado não cria a pessoa');
  await fillNew('Fábio Dias', 'fabio', '  FABIO@Exemplo.COM ');
  ok(await until(admin, () => !!document.querySelector('.person')) && await until(admin, () => [...document.querySelectorAll('.person')].some(x => /Fábio/.test(x.innerText))), 'pessoa cadastrada com e-mail válido');
  let d = await dump(admin);
  const fid = Object.keys(d).find(k => k.startsWith('users/') && d[k].login === 'fabio');
  const fuid = fid && fid.split('/')[1];
  ok(fuid && d['contacts/' + fuid] && d['contacts/' + fuid].email === 'fabio@exemplo.com', 'e-mail guardado em contacts/{id}, em minúsculas e sem espaços: ' + JSON.stringify(d['contacts/' + fuid]));
  ok(!JSON.stringify(d[fid]).includes('@') && !JSON.stringify(d[fid]).toLowerCase().includes('mail'), 'o cadastro público (users) NÃO leva o e-mail');
  ok(await admin.locator('.person:has-text("Fábio") .mail').innerText() === '✉ fabio@exemplo.com', 'a lista de pessoas mostra o e-mail');
  ok(await admin.locator('.person:has-text("Ana Souza") .mail').innerText() === 'sem e-mail', 'quem não tem e-mail aparece como "sem e-mail"');

  /* ---- editar dados: colocar, trocar e apagar o e-mail ---- */
  const editMail = async (nome, mail, expectToast) => {
    await admin.locator(`.person:has-text("${nome}") button:has-text("Editar dados")`).click();
    await admin.waitForSelector('#ed-m');
    await admin.fill('#ed-m', mail);
    await admin.getByRole('button', { name: 'Salvar' }).click();
  };
  for (const [nome, mail] of [['Ana Souza', 'ana@exemplo.com'], ['Bia Lima', 'bia@exemplo.com'], ['Carla Reis', 'carla@exemplo.com'], ['Davi Neto', 'davi@exemplo.com']]) {
    await editMail(nome, mail);
    await until(admin, m => [...document.querySelectorAll('.person')].some(x => x.innerText.includes(m)), mail);
  }
  d = await dump(admin);
  ok(d['contacts/u1'] && d['contacts/u1'].email === 'ana@exemplo.com' && d['contacts/u4'].email === 'davi@exemplo.com', 'Editar dados grava o e-mail');
  await editMail('Eva Costa', 'eva-sem-arroba');
  ok(await until(admin, () => !!document.querySelector('#ed-m')) && /e-mail parece inválido/.test(await admin.evaluate(() => document.querySelector('.toast, #toast') ? document.querySelector('.toast, #toast').textContent : document.body.innerText)), 'Editar dados recusa e-mail inválido e reabre a janela com o que foi digitado');
  ok(await admin.inputValue('#ed-m') === 'eva-sem-arroba', 'a janela reaberta mantém o texto digitado');
  await admin.fill('#ed-m', 'eva@exemplo.com'); await admin.getByRole('button', { name: 'Salvar' }).click();
  await until(admin, () => [...document.querySelectorAll('.person')].some(x => x.innerText.includes('eva@exemplo.com')));
  await editMail('Eva Costa', '');
  await until(admin, () => ![...document.querySelectorAll('.person')].some(x => x.innerText.includes('eva@exemplo.com')));
  d = await dump(admin);
  ok(!d['contacts/u5'], 'esvaziar o campo apaga o e-mail');
  ok(!Object.keys(d).filter(k => k.startsWith('users/')).some(k => JSON.stringify(d[k]).includes('@')), 'nenhum documento de users tem e-mail');

  /* ---- botão: agora com e-mails ---- */
  b = await btn(admin);
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '2' && document.querySelector('#alertbtn').dataset.mails === '4'), 'com e-mails: 2 turnos pendentes e 4 pessoas a avisar: ' + JSON.stringify(await btn(admin)));
  ok(/4 e-mails para as pessoas dos turnos \+ 1 resumo para você/.test((await btn(admin)).hint), 'texto ao lado: ' + (await btn(admin)).hint);
  ok(await admin.locator('#confnote').count() === 0, 'a nota "nenhum e-mail" some');

  /* ---- cancelar não envia nada ---- */
  await admin.click('#alertbtn');
  await admin.waitForSelector('.dlg h3');
  const h3 = await admin.locator('.dlg h3').innerText(), li = await admin.locator('.confirm-list li').allInnerTexts();
  ok(/Enviar aviso para 4 pessoas\?/.test(h3), 'pede confirmação antes de mandar e-mail às pessoas: ' + h3);
  ok(li.length === 4 && li.some(x => /Bia Lima: .*M.*T/.test(x)), 'a confirmação lista cada pessoa com os turnos: ' + li.join(' | '));
  await admin.getByRole('button', { name: 'Cancelar' }).click();
  await admin.waitForTimeout(300);
  ok((await calls(admin)).length === 0 && (await btn(admin)).n === '2', 'cancelar não envia nada');

  /* ---- enviar: 4 e-mails para as pessoas (uma por pessoa) + 1 resumo ---- */
  await admin.click('#alertbtn');
  await admin.getByRole('button', { name: 'Enviar e-mails' }).click();
  ok(await until(admin, () => window.__mcpCalls.length === 5 && document.querySelector('#alertbtn').dataset.n === '0', null, 15000), 'envia 5 e-mails (4 pessoas + resumo) e zera os pendentes');
  let cs = await calls(admin);
  const to = cs.map(c => c.input.to.join());
  ok(['ana@exemplo.com', 'bia@exemplo.com', 'carla@exemplo.com', 'davi@exemplo.com'].every(a => to.includes(a)) && to.filter(x => x === 'bia@exemplo.com').length === 1, 'cada pessoa do turno recebe 1 e-mail (Bia está em 2 turnos e recebe só 1): ' + to.join());
  ok(!to.includes('eva@exemplo.com') && !to.includes('fabio@exemplo.com'), 'quem não está em turno cheio (ou ainda só em rascunho) não recebe');
  ok(cs.every(c => c.server === 'AgentMail' && c.tool === 'send_message' && c.input.inboxId === 'escala@exemplo.com'), 'tudo sai pelo AgentMail, da caixa cadastrada');
  const mb = cs.find(c => c.input.to[0] === 'bia@exemplo.com').input, mc = cs.find(c => c.input.to[0] === 'carla@exemplo.com').input;
  ok(/2 turnos seus estão cheios/.test(mb.subject) && mb.text.includes(lab('2027-02-10') + ' · M (06:00 às 14:00): 3 pessoas marcadas, meta 2') && mb.text.includes(lab('2027-02-11') + ' · T (14:00 às 22:00): 2 pessoas marcadas, meta 1'), 'e-mail da Bia junta os 2 turnos cheios dela: ' + mb.subject);
  ok(/^Olá, Bia\./.test(mb.text) && mb.text.includes('https://exemplo.com/escala') && /Não responda/.test(mb.text), 'e-mail chama pela primeira palavra do nome, traz o link e pede para não responder');
  ok(/turno cheio \(/.test(mc.subject) && !/Ana|Bia|Davi/.test(mc.text), 'e-mail da Carla (1 turno) no singular e sem nomes de outras pessoas: ' + mc.subject);
  const sm = cs[cs.length - 1].input;
  ok(sm.to.join() === 'destino@exemplo.com' && /2 turnos acima da meta/.test(sm.subject), 'o último é o resumo para o administrador: ' + sm.subject);
  ok(/Aviso por e-mail enviado para 4 pessoas dos turnos cheios:/.test(sm.text) && /Carla Reis\n {2}- /.test(sm.text) && /Total: 2 turnos de 2 pessoas\./.test(sm.text), 'resumo traz quem passou da meta e quem foi avisado');
  d = await dump(admin);
  let a = d['alerts/main'];
  ok(Object.keys(a.notified || {}).sort().join() === [`u1|2027-02-10|${M}`, `u2|2027-02-10|${M}`, `u2|2027-02-11|${T}`, `u3|2027-02-10|${M}`, `u4|2027-02-11|${T}`].sort().join(), 'banco guarda 5 avisos (pessoa|dia|turno): ' + Object.keys(a.notified || {}).join());
  ok(Object.keys(a.sent).length === 2 && a.lastSentCount === 2 && a.lastSentPeople === 4 && a.link === 'https://exemplo.com/escala' && a.to === 'destino@exemplo.com', 'resumo marcado e destino/link preservados');
  cf = await conf(admin);
  ok(cf[0].st === 'done' && cf[1].st === 'done' && /avisado/.test(cf[0].txt), 'na lista, M e T passam a "avisado"');
  b = await btn(admin);
  ok(/alert-gray/.test(b.cls) && b.dis && b.txt === 'Enviar alertas', 'botão volta a cinza');

  /* ---- não repete: nem clicando, nem recarregando ---- */
  await admin.click('#alertbtn', { force: true, timeout: 1500 }).catch(() => {});
  await admin.waitForTimeout(500);
  ok((await calls(admin)).length === 5, 'cinza não envia de novo');
  await admin.reload({ waitUntil: 'domcontentloaded' });
  await admin.waitForSelector('#alertbtn, #login'); if (await admin.locator('#login').count()) await login(admin, 'admin');
  await admin.waitForSelector('#alertbtn');
  await admin.waitForTimeout(1200);
  b = await btn(admin);
  ok(b.n === '0' && /alert-gray/.test(b.cls), 'depois de recarregar a página (memória limpa) continua sem pendência: o banco lembra quem foi avisado');

  /* ---- entra mais uma pessoa no turno cheio: só ela é avisada ---- */
  await put(admin, `slots/2027-02-10_${M}`, slot('2027-02-10', M, [['u1', 'Ana Souza', 1], ['u2', 'Bia Lima', 2], ['u3', 'Carla Reis', 3], ['u4', 'Davi Neto', 4]]));
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '1' && document.querySelector('#alertbtn').dataset.mails === '1'), 'Davi entra no M cheio: 1 turno pendente e só 1 pessoa para avisar');
  await admin.click('#alertbtn');
  await admin.waitForSelector('.confirm-list');
  ok((await admin.locator('.confirm-list li').allInnerTexts()).join('|').startsWith('Davi Neto'), 'a confirmação lista só o Davi');
  await admin.getByRole('button', { name: 'Enviar e-mails' }).click();
  ok(await until(admin, () => window.__mcpCalls.length === 2 && document.querySelector('#alertbtn').dataset.n === '0', null, 15000), 'envia 2 e-mails (Davi + resumo)');
  if (process.env.DEBUG) console.log(JSON.stringify(await calls(admin)).slice(0, 1500), JSON.stringify(await btn(admin)), await admin.locator('.dlg').allInnerTexts());
  cs = await calls(admin);
  ok(cs[0].input.to.join() === 'davi@exemplo.com' && /4 pessoas marcadas, meta 2/.test(cs[0].input.text) && cs[1].input.to.join() === 'destino@exemplo.com', 'só o Davi recebe; Ana, Bia e Carla não recebem de novo');
  ok(/Aviso por e-mail enviado para 1 pessoa dos turnos cheios:/.test(cs[1].input.text), 'resumo no singular');

  /* ---- pessoa sem e-mail aparece no resumo e na lista ---- */
  await put(admin, `slots/2027-02-16_${T}`, slot('2027-02-16', T, [['u5', 'Eva Costa', 1], ['u3', 'Carla Reis', 2]]));
  await setSt(admin, 'u5', 'sent');
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '2' || document.querySelector('#alertbtn').dataset.n === '3'), 'Eva (sem e-mail) envia a escala: turno 16/02 e o P 12/02 viram pendentes');
  cf = await conf(admin);
  const c16 = cf.find(c => c.date === '2027-02-16');
  ok(c16 && /sem e-mail cadastrado: Eva Costa/.test(c16.txt), 'a lista mostra quem está sem e-mail: ' + (c16 && c16.txt));
  await admin.click('#alertbtn');
  await admin.getByRole('button', { name: 'Enviar e-mails' }).click();
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '0' && window.__mcpCalls.length > 2, null, 15000), 'envia e zera');
  cs = await calls(admin);
  const sm2 = cs[cs.length - 1].input;
  ok(/Sem e-mail cadastrado \(não foram avisadas\): Eva Costa/.test(sm2.text), 'o resumo lista quem ficou sem aviso por falta de e-mail');
  ok(!cs.slice(2).some(c => c.input.to.join() === 'eva@exemplo.com'), 'ninguém recebe aviso em endereço inventado');

  /* ---- falha em um destinatário: o resto vai, quem falhou continua pendente e não duplica ---- */
  await put(admin, `slots/2027-02-17_${M}`, slot('2027-02-17', M, [['u1', 'Ana Souza', 1], ['u2', 'Bia Lima', 2], ['u3', 'Carla Reis', 3]]));
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '1' && document.querySelector('#alertbtn').dataset.mails === '3'), 'novo turno cheio: 3 pessoas para avisar');
  const before = (await calls(admin)).length;
  await admin.evaluate(() => { window.__MOCK.failTo = 'bia@exemplo.com'; });
  await admin.click('#alertbtn');
  await admin.getByRole('button', { name: 'Enviar e-mails' }).click();
  await admin.waitForSelector('#warnok');
  ok(/Alguns e-mails não foram enviados/.test(await admin.locator('.dlg.warn h3').innerText()) && /Bia Lima/.test(await admin.locator('#warntxt').innerText()), 'aviso diz quem não recebeu: ' + await admin.locator('#warntxt').innerText());
  await admin.click('#warnok');
  d = await dump(admin); a = d['alerts/main'];
  ok(a.notified[`u1|2027-02-17|${M}`] && a.notified[`u3|2027-02-17|${M}`] && !a.notified[`u2|2027-02-17|${M}`], 'quem recebeu foi marcado; a Bia não');
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '1' && document.querySelector('#alertbtn').dataset.mails === '1'), 'botão continua vermelho só para a Bia');
  await admin.evaluate(() => { window.__MOCK.failTo = ''; });
  await admin.click('#alertbtn');
  await admin.getByRole('button', { name: 'Enviar e-mails' }).click();
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '0', null, 15000), 'tentando de novo, envia');
  cs = (await calls(admin)).slice(before);
  const toNow = cs.map(c => c.input.to.join());
  ok(toNow.filter(x => x === 'ana@exemplo.com').length === 1 && toNow.filter(x => x === 'carla@exemplo.com').length === 1 && toNow.filter(x => x === 'bia@exemplo.com').length === 2, 'Ana e Carla receberam 1 vez só; Bia 2 tentativas (a 1ª falhou)');

  /* ---- falha total: nada é marcado ---- */
  await put(admin, `slots/2027-02-18_${M}`, slot('2027-02-18', M, [['u1', 'Ana Souza', 1], ['u2', 'Bia Lima', 2], ['u3', 'Carla Reis', 3]]));
  await until(admin, () => document.querySelector('#alertbtn').dataset.n === '1');
  const nBefore = Object.keys((await dump(admin))['alerts/main'].notified).length;
  await admin.evaluate(() => { window.__MOCK.mcpFail = true; });
  await admin.click('#alertbtn');
  await admin.getByRole('button', { name: 'Enviar e-mails' }).click();
  await admin.waitForSelector('#warnok');
  ok(/O e-mail não foi enviado/.test(await admin.locator('.dlg.warn h3').innerText()), 'se tudo falha, avisa "O e-mail não foi enviado"');
  await admin.click('#warnok');
  ok(Object.keys((await dump(admin))['alerts/main'].notified).length === nBefore && (await btn(admin)).n === '1', 'nada foi marcado e o botão segue vermelho');
  await admin.evaluate(() => { window.__MOCK.mcpFail = false; });

  /* ---- outra aba (ou a tarefa das 8h) já avisou: não repete ---- */
  const adm2 = await newPage({ admin: true });
  await login(adm2, 'admin'); await adm2.waitForSelector('#alertbtn');
  await until(adm2, () => document.querySelector('#alertbtn').dataset.n === '1');
  const c0 = (await calls(admin)).length;
  await admin.click('#alertbtn');
  await admin.getByRole('button', { name: 'Enviar e-mails' }).click();
  ok(await until(admin, () => document.querySelector('#alertbtn').dataset.n === '0', null, 15000), 'a primeira aba envia');
  await until(adm2, () => document.querySelector('#alertbtn').dataset.n === '0');
  ok((await btn(adm2)).n === '0', 'a segunda aba enxerga na hora que já foi avisado');
  await adm2.click('#alertbtn', { force: true, timeout: 1500 }).catch(() => {});
  await adm2.waitForTimeout(500);
  ok((await calls(adm2)).length === 0 && (await calls(admin)).length > c0, 'a segunda aba não enviou nada em duplicado');

  /* ---- remover a pessoa apaga o e-mail ---- */
  await admin.click('button[role=tab]:has-text("Pessoas")');
  await admin.waitForSelector('.person');
  await admin.locator('.person:has-text("Fábio") button:has-text("Remover")').click();
  await admin.getByRole('button', { name: 'Remover' }).last().click();
  ok(await until(admin, () => ![...document.querySelectorAll('.person')].some(x => /Fábio/.test(x.innerText))), 'Fábio removido');
  ok(!(await dump(admin))['contacts/' + fuid], 'remover a pessoa apaga o e-mail dela');

  /* ---- operador não assina a coleção de e-mails ---- */
  const op = await newPage({});
  await login(op, 'u1');
  await op.waitForSelector('#btn-send, #btn-mod, .cell, select', { timeout: 10000 }).catch(() => {});
  await op.waitForTimeout(1000);
  const listened = await op.evaluate(() => window.__listened || []);
  const listenedAdmin = await admin.evaluate(() => window.__listened || []);
  ok(!listened.includes('contacts') && !listened.includes('alerts'), 'tela do operador não lê contacts nem alerts: ' + [...new Set(listened)].join());
  ok(listenedAdmin.includes('contacts'), 'só o administrador assina contacts');
  ok(await op.locator('#alertbtn, #confbox, #pmail').count() === 0, 'operador não vê botão, lista nem campo de e-mail');

  console.log(`\n${passes} PASS / ${fails} FAIL`);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
