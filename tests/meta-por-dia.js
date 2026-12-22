// Teste da versão com login único de administrador, trava de acesso, meses liberados, troca de senha e tela compacta
const { chromium } = require('playwright');
const fs = require('fs');
const nodeCrypto = require('crypto');
const mockSrc = fs.readFileSync(__dirname + '/mock.js', 'utf8');
const URL = process.env.APP_URL || 'http://localhost:8765/app/index.html';
let fails = 0, passes = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) passes++; else { fails++; process.exitCode = 1; } };
const D = '2027-02-10', D2 = '2027-02-11', D3 = '2027-02-15';
const pick = (p, d) => p.locator(`select.pick[data-d="${d}"]`);
const optTexts = (p, d) => pick(p, d).locator('option').allInnerTexts();
const until = async (p, d, cond, timeout = 8000) => {
  try {
    return await p.waitForFunction(({ d, src }) => {
      const s = document.querySelector(`select.pick[data-d="${d}"]`); if (!s) return false;
      return new Function('t', 's', 'return (' + src + ')(t,s)')([...s.options].map(o => o.textContent), s);
    }, { d, src: cond.toString() }, { timeout, polling: 100 });
  } catch (e) {
    const st = await p.evaluate(d => { const s = document.querySelector(`select.pick[data-d="${d}"]`); return s ? { opts: [...s.options].map(o => o.textContent), val: s.value, dis: s.disabled } : 'sem select'; }, d);
    console.log('TIMEOUT cond=' + cond.toString(), JSON.stringify(st));
    throw e;
  }
};
const dayLabelJS = d => { const [y, m, dd] = d.split('-').map(Number); return ['dom','seg','ter','qua','qui','sex','sáb'][new Date(y, m - 1, dd).getDay()] + ' ' + dd; };
const dumpHas = async (p, k) => !!(await dump(p))[k];
const dump = p => p.evaluate(() => window.__dbdump());
const dbMembers = async (p, d, sid) => Object.keys((((await dump(p))[`slots/${d}_${sid}`]) || {}).members || {});

// mesmo esquema do app: PBKDF2-SHA256, 120000 voltas, sal de 16 bytes, tudo em base64
function seedCred(pw) {
  const salt = nodeCrypto.randomBytes(16);
  const hash = nodeCrypto.pbkdf2Sync(Buffer.from(pw, 'utf8'), salt, 120000, 32, 'sha256');
  return { salt: salt.toString('base64'), hash: hash.toString('base64'), iter: 120000 };
}

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  async function newPage(cfg, path = '') {
    const p = await ctx.newPage();
    await p.addInitScript(`window.__MOCK=${JSON.stringify(cfg)};`);
    await p.addInitScript(mockSrc);
    p.on('console', m => { if (m.type() === 'error' && !/fonts|ERR_|net::|404/.test(m.text())) { console.log('[console]', m.text()); fails++; process.exitCode = 1; } });
    p.on('pageerror', e => { console.log('[pageerror]', e.message); fails++; process.exitCode = 1; });
    await p.goto(URL + path, { waitUntil: 'domcontentloaded' });
    return p;
  }
  const submit = p => p.click('form.login button[type=submit]');
  async function doLogin(p, lg, pw) { await p.fill('#login', lg); await p.fill('#senha', pw); await submit(p); }

  /* ---- semente do banco (igual à que vai para a produção) ---- */
  const seed = newPage({ admin: true });
  const admin = await seed;
  await admin.waitForSelector('#login');
  const cred = seedCred('123456');
  await admin.evaluate(async cred => {
    const db = await window.claude.use('db');
    await db.doc('config/admin').set({ login: 'admin', ...cred });
    await db.doc('config/access').set({ open: true, months: ['2027-02'], updatedAt: Date.now() });
    await db.doc('config/main').set({ shifts: [
      { id: 's_manha', name: 'M', color: '1', start: '06:00', end: '14:00', quota: 2 },
      { id: 's_tarde', name: 'T', color: '2', start: '14:00', end: '22:00', quota: 1 },
      { id: 's_noite', name: 'P', color: '3', start: '22:00', end: '06:00', quota: 1 },
      { id: 's_r', name: 'R', color: '4', start: '05:30', end: '23:00', quota: 2 }], updatedAt: Date.now() });
  }, cred);
  await admin.reload({ waitUntil: 'domcontentloaded' });
  await admin.waitForSelector('#login');
  const MAN = 's_manha', TAR = 's_tarde', NOI = 's_noite';

  /* ---- login do administrador ---- */
  ok(await admin.locator('text=Abrir administração').count() === 0, 'tela de login NÃO tem o botão "Abrir administração" (mesmo para a conta dona)');
  await doLogin(admin, 'admin', 'errada');
  await admin.waitForSelector('text=Login ou senha incorretos');
  ok(true, 'admin com senha errada é recusado');
  const outsider = await newPage({});
  await outsider.waitForSelector('#login'); await doLogin(outsider, 'admin', '123456');
  await outsider.waitForSelector('text=não tem permissão para administrar');
  ok(true, 'admin/123456 numa conta Claude sem permissão de edição não entra na administração');
  await doLogin(admin, 'ADMIN', '123456');
  await admin.waitForSelector('#accessbar');
  ok(await admin.locator('role=tab[name="Escala do mês"]').count() === 1, 'admin/123456 abre a administração');
  await admin.click('role=tab[name="Pessoas"]');
  const idOf = async lg => { const a = await dump(admin); return Object.keys(a).find(k => k.startsWith('users/') && a[k].login === lg).split('/')[1]; };
  const newUser = async (nome, lg, t, e, c, w) => {
    await admin.click('role=tab[name="Pessoas"]');
    await admin.fill('#pn', nome); await admin.fill('#pl', lg); await admin.fill('#pp', '1234');
    await admin.fill('#ph', t); await admin.fill('#pe', e); await admin.fill('#pc', c); await admin.fill('#pw', w);
    await admin.click('button:has-text("Cadastrar")');
    await admin.waitForSelector(`.person:has-text("${nome}")`);
    const p = await newPage({}); await p.waitForSelector('#login');
    for (let t = 0; t < 4; t++) {
      await doLogin(p, lg, '1234');
      try { await p.waitForSelector('text=Crie a sua senha', { timeout: 12000 }); break; } catch (e) { if (t === 3) { console.log('DEBUG newUser', lg, (await p.locator('body').innerText()).slice(0, 700)); throw e; } await p.waitForTimeout(1500); }
    }
    await p.fill('#np1', lg + '-senha'); await p.fill('#np2', lg + '-senha'); await submit(p);
    await p.waitForSelector('#strip'); return p;
  };
  const DA = await newUser('Dani Alves', 'dani', '40', '8', '0', '2');
  const sel = (p, d, v) => pick(p, d).selectOption(v);
  const stat = async p => ({ op: (await p.locator('#stat-op .n').innerText()).trim(), wk: (await p.locator('#stat-wk .n').innerText()).trim() });
  const idle = (p, d, val) => p.waitForFunction(([d, val]) => { const s = document.querySelector(`select.pick[data-d="${d}"]`); return s && s.value === val && !document.querySelector(`.day[data-d="${d}"] .face.busy`) && ([...s.options].some(o => o.textContent.startsWith('✓')) === (val !== '')); }, [d, val], { timeout: 8000, polling: 100 });
  const mark = async (p, d, sid) => { await sel(p, d, sid); await idle(p, d, sid); };
  const unmark = async (p, d) => { await sel(p, d, ''); await idle(p, d, ''); };
  const dlgOf = async (p, title) => { await p.waitForSelector(`.dlg:has-text("${title}")`); return p.locator('.dlg').innerText(); };
  const closeWarn = async p => { await p.click('#warnok'); await p.waitForSelector('.dlg', { state: 'detached' }); };

  /* ================= REGRA POR DIA DA SEMANA: turno R ================= */
  const R = 's_r', Dd = n => '2027-02-' + String(n).padStart(2, '0');
  const AN = await newUser('Ana Reg', 'anareg', '40', '0', '0', '0');
  const BE = await newUser('Beto Reg', 'betoreg', '40', '0', '0', '0');
  const idsR = { ana: await idOf('anareg'), beto: await idOf('betoreg') };
  const opts = async (p, d) => (await optTexts(p, d)).map(t => t.replace(/\s+/g, ' '));
  const hasR = async (p, d) => (await opts(p, d)).some(t => /^(✓ )?R ·/.test(t));
  ok(await hasR(AN, Dd(6)) && await hasR(AN, Dd(7)), 'antes da regra o R aparece no sábado e no domingo');
  ok((await opts(AN, Dd(7))).some(t => /R · .*\(0\/2\)/.test(t)), 'antes da regra o R do domingo tem meta 2: ' + (await opts(AN, Dd(7))).find(t => /R ·/.test(t)));
  await mark(AN, Dd(6), R);                 // sábado 6: Ana no R
  await mark(AN, Dd(7), R); await mark(BE, Dd(7), R);   // domingo 7: Ana e Beto no R
  ok((await dbMembers(admin, Dd(6), R)).length === 1 && (await dbMembers(admin, Dd(7), R)).length === 2, 'marcações de R antes da regra: 1 no sábado 6 e 2 no domingo 7');

  /* ---- editor: Meta no sábado / no domingo ---- */
  await admin.click('role=tab[name="Turnos e metas"]');
  await admin.waitForSelector('#sqs3');
  ok(await admin.locator('#sqs3').getAttribute('placeholder') === 'igual' && await admin.inputValue('#sqs3') === '' && await admin.inputValue('#sqd3') === '', 'cada turno tem "Meta no sábado" e "Meta no domingo", em branco = igual à meta do turno');
  await admin.fill('#sqs3', '100');
  await admin.click('button:has-text("Salvar turnos")');
  await admin.waitForSelector('.err:has-text("entre 0 e 99")');
  ok(true, 'valor fora de 0 a 99 é recusado com aviso');
  await admin.fill('#sqs3', '0'); await admin.fill('#sqd3', '1');
  await admin.click('button:has-text("Salvar turnos")');
  const cf = await dlgOf(admin, 'Tirar o turno desses dias');
  ok(cf.includes('1 marcação está em 1 dia'), 'a regra pede confirmação quando já há marcação num dia que perde o turno: ' + cf.replace(/\s+/g, ' ').slice(0, 160));
  await admin.click('.dlg button:has-text("Cancelar")'); await admin.waitForSelector('.dlg', { state: 'detached' });
  ok((await dbMembers(admin, Dd(6), R)).length === 1 && !((await dump(admin))['config/main'].shifts.find(s => s.id === R).dq), 'respondendo Não nada muda (marcação e config intactas)');
  await admin.click('button:has-text("Salvar turnos")');
  await dlgOf(admin, 'Tirar o turno desses dias'); await admin.click('.dlg button:has-text("Sim, tirar o turno")');
  await admin.waitForSelector('text=Turnos salvos');
  let cfg = (await dump(admin))['config/main'].shifts.find(s => s.id === R);
  ok(cfg.dq && cfg.dq['6'] === 0 && cfg.dq['0'] === 1 && cfg.quota === 2, 'config guarda a regra do R: sábado 0, domingo 1, meta geral 2: ' + JSON.stringify(cfg.dq));
  await admin.waitForFunction(async d => { const db = await window.claude.use('db'); const s = await db.doc('slots/' + d).get(); return !s.exists || !Object.keys(s.data().members || {}).length; }, Dd(6) + '_s_r', { timeout: 8000 });
  ok((await dbMembers(admin, Dd(6), R)).length === 0, 'a marcação de R no sábado 6 saiu ao confirmar');
  ok((await dbMembers(admin, Dd(7), R)).length === 2, 'no domingo 7 as 2 marcações continuam (ficam acima da meta 1, sem apagar ninguém)');
  /* regra valendo para os demais turnos não mexe */
  const others = (await dump(admin))['config/main'].shifts.filter(s => s.id !== R);
  ok(others.every(s => !s.dq), 'M, T e P ficam sem regra');

  /* ---- visão do usuário ---- */
  await AN.waitForFunction(d => { const s = document.querySelector(`select.pick[data-d="${d}"]`); return s && ![...s.options].some(o => /R ·/.test(o.textContent)); }, Dd(6), { timeout: 8000 });
  ok(!(await hasR(AN, Dd(6))) && !(await hasR(BE, Dd(13))) && !(await hasR(BE, Dd(20))) && !(await hasR(BE, Dd(27))), 'nenhum sábado oferece o R');
  ok(await hasR(BE, Dd(5)) && await hasR(BE, Dd(8)), 'sexta e segunda continuam com o R');
  ok((await opts(BE, Dd(14))).some(t => /R · .*\(0\/1\)/.test(t)), 'domingo 14 mostra o R com meta 1: ' + (await opts(BE, Dd(14))).find(t => /R ·/.test(t)));
  await mark(AN, Dd(14), R);
  await BE.waitForFunction(d => { const s = document.querySelector(`select.pick[data-d="${d}"]`); return s && [...s.options].some(o => /R · .*\(1\/1 · cheio\)/.test(o.textContent)); }, Dd(14), { timeout: 8000 });
  ok(true, 'com 1 pessoa no R do domingo 14, o turno aparece cheio (1/1) para o outro');
  const cnt = await BE.locator(`.day[data-d="${Dd(14)}"] .cnts`).innerText().catch(() => '');
  ok(/R\s*1\/1/.test(cnt.replace(/\s+/g, ' ')), 'o contador do dia mostra R 1/1: ' + cnt.replace(/\s+/g, ' '));
  ok(!(await BE.locator(`.day[data-d="${Dd(6)}"] .cnts`).innerText()).includes('R'), 'o contador do sábado não mostra R');

  /* ---- visão do administrador ---- */
  await admin.click('role=tab[name="Escala do mês"]');
  const cell = (d) => admin.locator(`.adm td[data-d="${d}"][data-s="${R}"]`);
  await admin.waitForSelector(`.adm td[data-d="${Dd(6)}"][data-s="${R}"].off`);
  ok(await cell(Dd(6)).evaluate(e => e.classList.contains('off')) && (await cell(Dd(6)).locator('.offbtn').innerText()) === 'Recolocar turno', 'a grade do administrador mostra o R do sábado como retirado, com botão "Recolocar turno"');
  ok(await cell(Dd(13)).evaluate(e => e.classList.contains('off')) && await cell(Dd(27)).evaluate(e => e.classList.contains('off')), 'todos os sábados ficam retirados');
  ok(!(await cell(Dd(5)).evaluate(e => e.classList.contains('off'))) && (await cell(Dd(5)).locator('input').inputValue()) === '2', 'sexta segue com meta 2');
  ok((await cell(Dd(14)).locator('input').inputValue()) === '1' && !(await cell(Dd(14)).evaluate(e => e.classList.contains('off'))), 'domingo mostra meta 1 (sem "ajustada")');
  ok(await cell(Dd(7)).evaluate(e => e.classList.contains('over')), 'domingo 7 (2 pessoas, meta 1) aparece como acima da meta');
  /* recolocar o R num sábado só nesse dia */
  await cell(Dd(13)).locator('.offbtn').click();
  await admin.waitForSelector(`.adm td[data-d="${Dd(13)}"][data-s="${R}"]:not(.off)`);
  const slot13 = (await dump(admin))[`slots/${Dd(13)}_${R}`];
  ok(slot13 && slot13.quota === 2 && !slot13.off, 'recolocar o R num sábado grava a meta do dia (2) sem retirar: ' + JSON.stringify(slot13));
  ok(await hasR(BE, Dd(13)) && !(await hasR(BE, Dd(20))), 'o usuário passa a ver o R só nesse sábado');
  await mark(BE, Dd(13), R);
  ok((await dbMembers(admin, Dd(13), R)).length === 1, 'e consegue marcar o R nesse sábado');
  /* retirar e recolocar de novo (dia com "retirado" explícito e regra) */
  await cell(Dd(13)).locator('.offbtn').click(); await dlgOf(admin, 'Retirar o turno R'); await admin.click('.dlg button:has-text("Retirar turno")');
  await admin.waitForSelector(`.adm td[data-d="${Dd(13)}"][data-s="${R}"].off`);
  ok((await dbMembers(admin, Dd(13), R)).length === 0, 'retirar o R do sábado 13 tira quem estava nele');
  await cell(Dd(13)).locator('.offbtn').click();
  await admin.waitForSelector(`.adm td[data-d="${Dd(13)}"][data-s="${R}"]:not(.off)`);
  const s13 = (await dump(admin))[`slots/${Dd(13)}_${R}`];
  ok(s13 && !s13.off && s13.quota === 2, 'recolocar de novo funciona mesmo com a regra: ' + JSON.stringify(s13));
  /* domingo: ajustar a meta do dia volta a valer só nesse dia */
  await cell(Dd(21)).locator('input').fill('2'); await cell(Dd(21)).locator('input').press('Enter');
  await admin.waitForFunction(async d => { const db = await window.claude.use('db'); const s = await db.doc('slots/' + d).get(); return s.exists && s.data().quota === 2; }, Dd(21) + '_s_r', { timeout: 8000 });
  await BE.waitForFunction(d => { const s = document.querySelector(`select.pick[data-d="${d}"]`); return s && [...s.options].some(o => /R · .*\(0\/2\)/.test(o.textContent)); }, Dd(21), { timeout: 8000 }).catch(() => {});
  ok((await opts(BE, Dd(21))).some(t => /R · .*\(0\/2\)/.test(t)) && (await opts(BE, Dd(28))).some(t => /R · .*\(0\/1\)/.test(t)), 'meta ajustada num domingo só vale nesse dia (21 = 2; 28 continua 1): ' + JSON.stringify([(await opts(BE, Dd(21))).find(t => /R ·/.test(t)), (await opts(BE, Dd(28))).find(t => /R ·/.test(t))]));

  /* ---- tirar a regra (campos em branco) ---- */
  await admin.click('role=tab[name="Turnos e metas"]'); await admin.waitForSelector('#sqs3');
  ok(await admin.inputValue('#sqs3') === '0' && await admin.inputValue('#sqd3') === '1', 'o editor reabre mostrando a regra salva (0 e 1)');
  await admin.fill('#sqs3', ''); await admin.fill('#sqd3', '');
  await admin.click('button:has-text("Salvar turnos")'); await admin.waitForSelector('text=Turnos salvos');
  cfg = (await dump(admin))['config/main'].shifts.find(s => s.id === R);
  ok(!cfg.dq, 'campos em branco removem a regra do banco');
  ok(await hasR(BE, Dd(20)) && (await opts(BE, Dd(28))).some(t => /R · .*\(0\/2\)/.test(t)), 'sem regra o R volta aos sábados e o domingo volta à meta 2');

  await browser.close();
  console.log(`\nresultado: ${passes} PASS, ${fails} FAIL`);
})().catch(e => { console.error('ERRO', e.message); process.exit(1); });
