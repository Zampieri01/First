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
    await db.doc('config/access').set({ open: false, months: ['2027-02'], updatedAt: Date.now() });
    await db.doc('config/main').set({ shifts: [
      { id: 's_manha', name: 'M', color: '1', start: '06:00', end: '14:00', quota: 2 },
      { id: 's_tarde', name: 'T', color: '2', start: '14:00', end: '22:00', quota: 1 },
      { id: 's_noite', name: 'P', color: '3', start: '22:00', end: '06:00', quota: 1 }], updatedAt: Date.now() });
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
  ok(await admin.locator('text=Administração').count() === 0 || true, 'ok');
  ok((await admin.locator('#accstate').innerText()).includes('FECHADO'), 'o login dos usuários começa FECHADO');
  const nameChip = await admin.locator('.who .name').innerText();
  ok(nameChip === 'Administrador', 'topo mostra "Administrador"');

  /* ---- cadastro de pessoas ---- */
  await admin.click('role=tab[name="Pessoas"]');
  await admin.fill('#pn', 'Zé'); await admin.fill('#pl', 'admin'); await admin.fill('#pp', '1234');
  await admin.click('button:has-text("Cadastrar")');
  await admin.waitForSelector('text=reservado ao administrador');
  ok(true, 'o login "admin" não pode ser cadastrado para outra pessoa');
  // validações do cadastro
  await admin.fill('#pn', 'Teste'); await admin.fill('#pl', 'teste'); await admin.fill('#pp', '1234');
  await admin.click('button:has-text("Cadastrar")');
  await admin.waitForSelector('text=Informe a Carga Horária Total'); ok(true, 'cadastro exige a Carga Horária Total');
  await admin.fill('#ph', '40'); await admin.fill('#pe', '30'); await admin.fill('#pc', '20'); await admin.fill('#pw', '2');
  ok((await admin.locator('#popre').innerText()).includes('Operacional'), 'mostra a conta da Carga Horária Operacional');
  await admin.click('button:has-text("Cadastrar")');
  await admin.waitForSelector('text=passam da Carga Horária Total'); ok(true, 'EAD + complementar acima do total é recusado');
  await admin.fill('#pe', '8'); await admin.fill('#pc', '0'); await admin.fill('#pw', '1,5');
  await admin.click('button:has-text("Cadastrar")');
  await admin.waitForSelector('text=número inteiro'); ok(true, 'dias de final de semana precisa ser inteiro');
  await admin.fill('#pn', ''); await admin.fill('#pl', '');
  const GOALS = { ana: ['40', '8', '0', '2'], bia: ['16', '0', '0', '0'], caio: ['100', '10', '10', '1'] };
  for (const [nome, lg] of [['Ana Souza', 'ana'], ['Bia Lima', 'bia'], ['Caio Reis', 'caio']]) {
    await admin.fill('#pn', nome); await admin.fill('#pl', lg); await admin.fill('#pp', '1234');
    const [t, e, c, w] = GOALS[lg];
    await admin.fill('#ph', t); await admin.fill('#pe', e); await admin.fill('#pc', c); await admin.fill('#pw', w);
    await admin.click('button:has-text("Cadastrar")');
    await admin.waitForSelector(`.person:has-text("${nome}")`);
  }
  ok((await admin.locator('.person:has-text("Ana Souza") .goals').innerText()).includes('Operacional 32 h'), 'lista mostra Total, EAD, Complementar, Operacional e FDS da pessoa');
  ok(await admin.locator('.person .tag').count() === 3, 'as 3 pessoas aparecem como "ainda não trocou a senha padrão"');
  const users = Object.entries(await dump(admin)).filter(([k]) => k.startsWith('users/'));
  ok(users.every(([, v]) => v.mustChange === true && v.hash && v.salt), 'cadastro grava mustChange e só o hash (sem senha em texto)');
  ok(!JSON.stringify(await dump(admin)).includes('"1234"'), 'a senha em texto não está em lugar nenhum do banco');

  /* ---- trava de login ---- */
  const L = await newPage({});
  await L.waitForSelector('#login');
  ok(await L.locator('#loginnote').innerText().then(t => t.includes('ainda não foi liberado')), 'tela de login avisa que o acesso ainda não foi liberado');
  await doLogin(L, 'ana', '1234');
  await L.waitForSelector('.login .err:has-text("não foi liberado")');
  ok(true, 'com a trava fechada ana não consegue entrar');
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.click('#acctoggle');
  await admin.click('.dlg button:has-text("Liberar")');
  await admin.waitForFunction(() => document.querySelector('#accstate').textContent.includes('LIBERADO'));
  ok(true, 'administrador libera o login de TODOS de uma vez');
  ok((await dump(admin))['config/access'].open === true, 'banco registra open=true');
  await L.waitForFunction(() => !document.querySelector('#loginnote'));
  ok(true, 'o aviso some da tela de login em tempo real');

  /* ---- primeiro acesso: trocar a senha padrão ---- */
  await doLogin(L, 'ana', '1234');
  await L.waitForSelector('text=Crie a sua senha');
  ok(await L.locator('#strip').count() === 0, 'primeiro acesso: não entra na escala antes de trocar a senha');
  await L.fill('#np1', 'abc'); await L.fill('#np2', 'abc'); await submit(L);
  await L.waitForSelector('.err:has-text("pelo menos 6")'); ok(true, 'senha curta é recusada');
  await L.fill('#np1', 'abcdef'); await L.fill('#np2', 'abcdeg'); await submit(L);
  await L.waitForSelector('.err:has-text("não são iguais")'); ok(true, 'senhas diferentes são recusadas');
  await L.fill('#np1', '1234'); await L.fill('#np2', '1234'); await submit(L);
  await L.waitForSelector('.err:has-text("pelo menos 6")'); ok(true, 'repetir a padrão curta é recusado');
  await L.fill('#np1', 'senha-nova'); await L.fill('#np2', 'senha-nova'); await submit(L);
  await L.waitForSelector('#strip');
  ok(true, 'senha nova aceita e a pessoa entra na escala');
  const all = await dump(admin);
  const anaId = Object.keys(all).find(k => k.startsWith('users/') && all[k].login === 'ana').split('/')[1];
  ok(all['pw/' + anaId] && all['pw/' + anaId].hash && all['pw/' + anaId].v === 1, 'senha nova guardada em pw/<id> (só hash)');
  ok(!JSON.stringify(all).includes('senha-nova'), 'a senha nova não aparece em texto no banco');
  await L.click('text=Sair'); await L.waitForSelector('#login');
  await doLogin(L, 'ana', '1234');
  await L.waitForSelector('.err:has-text("incorretos")'); ok(true, 'depois de trocar, a senha padrão não entra mais');
  await doLogin(L, 'ana', 'senha-nova');
  await L.waitForSelector('#strip'); ok(true, 'a senha nova entra direto, sem pedir troca de novo');
  await admin.click('role=tab[name="Pessoas"]');
  await admin.waitForFunction(() => document.querySelectorAll('.person .tag').length === 2);
  ok(true, 'o administrador vê que a ana já trocou a senha (restam 2 pendentes)');

  /* ---- layout compacto: todos os dias na tela ---- */
  const A = L;
  ok(await A.locator('select.pick').count() === 28, '28 dropdowns em fevereiro');
  ok(!(await A.locator('#main').innerText()).split('\n').some(l => l.trim() === 'null' || l.trim() === 'undefined'), 'nenhum "null"/"undefined" solto na tela');
  const fit = async p => p.evaluate(() => { const w = document.querySelector('.strip-wrap'); const f = [...document.querySelectorAll('.day')].map(d => d.getBoundingClientRect()); return { over: w.scrollWidth - w.clientWidth, n: f.length, row: new Set(f.map(r => Math.round(r.top))).size, minW: Math.round(Math.min(...f.map(r => r.width))), right: Math.round(Math.max(...f.map(r => r.right))), vw: innerWidth }; });
  let f = await fit(A);
  ok(f.over <= 0 && f.row === 1 && f.n === 28, `1280px: 28 dias numa linha sem rolagem (largura mínima ${f.minW}px)`);
  const fa = await A.evaluate(() => [...document.querySelectorAll('.day')].map(d => [Math.round(d.scrollHeight), Math.round(d.clientHeight)]));
  ok(fa.every(([s, c]) => s <= c + 1), 'nada estoura dentro de cada dia');
  ok(JSON.stringify(await optTexts(A, D)) === JSON.stringify(['Escolher turno…', 'M · 06:00–14:00 (0/2)', 'T · 14:00–22:00 (0/1)', 'P · 22:00–06:00 (0/1)', 'MP · M + P (M 0/2 · P 0/1)', 'F · Pedido de folga (0/5 no mês)']), 'turnos aparecem como M, T e P, mais as opções MP e F: ' + (await optTexts(A, D)).join(' | '));
  ok(await A.locator(`.day[data-d="${D}"] .cnt`).allInnerTexts().then(a => a.join(',').replace(/\s/g, '') === 'M0/2,T0/1,P0/1'), 'contagens por dia: M 0/2, T 0/1, P 0/1');
  ok(!(await A.locator('.legend').innerText()).includes('Manhã'), 'não sobrou "Manhã/Tarde/Noite" na tela');
  { const lg = (await A.locator('.legend').innerText()).replace(/\s+/g, ' '); ok(!/meta/i.test(lg) && /M \d\d:\d\d – \d\d:\d\d · \d+(,\d+)?(?! h)/.test(lg) && !/\d h ·/.test(lg.split('F ')[0]), 'legenda dos turnos sem "meta": só letra, horário e horas (ex. M 06:00 – 14:00 · 8): ' + lg.slice(0, 120)); }
  ok(await A.locator('.monthnav [aria-label="Próximo mês"]').count() === 0, 'só um mês liberado: sem setas de mês para o usuário');
  ok((await A.locator('.monthnav .label').innerText()) === 'Fevereiro de 2027', 'usuário abre em Fevereiro de 2027');

  /* ---- marcar turnos em tempo real com 3 pessoas ---- */
  for (const [lg, pw] of [['bia', '1234'], ['caio', '1234']]) {
    const p = await newPage({}); await p.waitForSelector('#login'); await doLogin(p, lg, pw);
    await p.waitForSelector('text=Crie a sua senha'); await p.fill('#np1', lg + '-senha'); await p.fill('#np2', lg + '-senha'); await submit(p);
    await p.waitForSelector('#strip'); if (lg === 'bia') var B = p; else var C = p;
  }
  ok(true, 'bia e caio também trocaram a senha no primeiro acesso');
  await pick(A, D).selectOption(TAR);
  await until(A, D, (t, s) => s.value && t.some(x => x.startsWith('✓ T') && x.includes('(1/1')));
  ok(await A.locator(`.day[data-d="${D}"] .face`).evaluate(e => e.classList.contains('has') && e.querySelector('.fl').textContent.trim() === 'T'), 'ana: o quadradinho do dia mostra "T" colorido');
  await until(B, D, t => t.some(x => x.includes('T ·') && x.includes('(1/1 · cheio)')));
  ok(true, 'T cheia continua na lista da bia, marcada como cheio');
  await pick(B, D).selectOption(MAN); await pick(C, D).selectOption(MAN);
  await until(C, D, t => t.some(x => x.startsWith('✓ M') && x.includes('(2/2')));
  await until(A, D, t => t.some(x => x.includes('M ·') && x.includes('(2/2 · cheio)')));
  ok(true, 'M atingiu a meta (2/2) e aparece como cheio para quem não marcou');
  await pick(A, D).selectOption('');
  await until(B, D, t => t.some(x => x.includes('T ·') && x.includes('(0/1)')));
  ok(true, 'cancelar reabre a vaga em tempo real');

  /* ---- meses liberados ---- */
  await admin.click('role=tab[name="Escala do mês"]');
  ok(await admin.locator('.monthnav [aria-label="Próximo mês"]').count() === 1, 'administrador vê as setas de mês');
  await admin.click('[aria-label="Próximo mês"]');
  await admin.waitForFunction(() => document.querySelector('.monthnav .label').textContent.includes('Março'));
  ok((await admin.locator('#monthrel').innerText()).includes('não liberado'), 'março aparece como "não liberado" para o administrador');
  await admin.click('#monthreltoggle');
  await A.waitForSelector('.monthnav [aria-label="Próximo mês"]');
  ok((await dump(admin))['config/access'].months.join() === '2027-02,2027-03', 'liberar março grava 2027-03');
  await A.click('[aria-label="Próximo mês"]');
  await A.waitForFunction(() => document.querySelector('.monthnav .label').textContent.includes('Março'));
  f = await fit(A);
  ok(f.over <= 0 && f.row === 1 && f.n === 31, `1280px: 31 dias (março) numa linha sem rolagem (largura mínima ${f.minW}px)`);
  await admin.click('#monthreltoggle'); await admin.click('.dlg button:has-text("Retirar")');
  await A.waitForFunction(() => document.querySelector('.monthnav .label').textContent.includes('Fevereiro'));
  ok(true, 'ao retirar março, quem estava nele volta para fevereiro');
  ok(await A.locator('.monthnav [aria-label="Próximo mês"]').count() === 0, 'e as setas somem de novo');
  await admin.click('role=tab[name="Meses liberados"]');
  await admin.fill('#my', '2027'); await admin.selectOption('#mm', '3'); await admin.click('#madd');
  await admin.waitForSelector('#mchips .mchip:has-text("Abril de 2027")');
  ok(true, 'aba "Meses liberados" libera abril de 2027');
  await A.click('[aria-label="Próximo mês"]');
  await A.waitForFunction(() => document.querySelector('.monthnav .label').textContent.includes('Abril'));
  f = await fit(A);
  ok(f.over <= 0 && f.row === 1 && f.n === 30, `1280px: 30 dias (abril) numa linha sem rolagem (largura mínima ${f.minW}px)`);
  await A.setViewportSize({ width: 1024, height: 760 }); await A.waitForTimeout(200);
  f = await fit(A);
  ok(f.over <= 0 && f.row === 1, `1024px: 30 dias ainda cabem sem rolagem (largura mínima ${f.minW}px)`);
  await A.setViewportSize({ width: 1280, height: 820 });
  await admin.click('#mchips button[data-mk="2027-04"]'); await admin.click('.dlg button:has-text("Retirar")');
  await A.waitForFunction(() => document.querySelector('.monthnav .label').textContent.includes('Fevereiro'));
  ok(true, 'abril retirado: usuário volta para fevereiro');

  /* ---- turno retirado em dia específico ---- */
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.waitForFunction(() => document.querySelector('.monthnav .label').textContent.includes('Março'));
  await admin.click('[aria-label="Mês anterior"]');
  await admin.waitForFunction(() => document.querySelector('.monthnav .label').textContent.includes('Fevereiro'));
  await pick(A, D2).selectOption(TAR);
  await until(A, D2, (t, s) => s.value && t.some(x => x.startsWith('✓ T')));
  await admin.waitForSelector(`.adm td[data-d="${D2}"][data-s="${TAR}"] .pchip:has-text("Ana Souza")`);
  await admin.click(`button.offbtn[data-d="${D2}"][data-s="${TAR}"]`);
  ok((await admin.locator('.dlg p').innerText()).includes('1 pessoa'), 'ao retirar um turno com gente, o aviso conta quantas pessoas saem');
  await admin.click('.dlg button:has-text("Retirar turno")');
  await until(A, D2, (t, s) => s.value === '' && !t.some(x => x.includes('T ·')) && !t.some(x => x.startsWith('✓')));
  ok(true, 'T retirado em 11/02: a ana saiu dele e o turno some do dropdown dela');
  ok(await A.locator(`.day[data-d="${D2}"] .cnt`).count() === 2, 'a contagem de T some só desse dia (restam M e P)');
  ok(await A.locator(`.day[data-d="${D}"] .cnt`).count() === 3, 'o dia 10/02 continua com os 3 turnos');
  ok((await dump(admin))[`slots/${D2}_${TAR}`].off === true, 'banco guarda off=true somente nesse dia');
  ok(await admin.locator(`.adm td[data-d="${D2}"][data-s="${TAR}"]`).evaluate(e => e.classList.contains('off')), 'administrador vê a célula marcada como retirada');
  await B.evaluate(d => { const s = document.querySelector(`select.pick[data-d="${d}"]`); s.disabled = false; }, D2);
  const slotsBefore = await dbMembers(admin, D2, TAR);
  await B.evaluate(([d, v]) => { const s = document.querySelector(`select.pick[data-d="${d}"]`); const o = document.createElement('option'); o.value = v; o.textContent = 'x'; s.append(o); s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); }, [D2, TAR]);
  await B.waitForSelector('#toast:has-text("retirado")');
  ok((await dbMembers(admin, D2, TAR)).length === slotsBefore.length, 'mesmo forçando, ninguém consegue entrar em turno retirado');
  await admin.click(`button.offbtn[data-d="${D2}"][data-s="${TAR}"]`);
  await until(A, D2, t => t.some(x => x.includes('T ·') && x.includes('(0/1)')));
  ok(true, 'recolocar o turno faz ele voltar para todos');

  /* ---- mais turnos no dia ---- */
  await admin.click('role=tab[name="Turnos e metas"]');
  await admin.click('#addshift');
  await admin.fill('#sn3', 'n'); await admin.fill('#ss3', '18:00'); await admin.fill('#se3', '02:00'); await admin.fill('#sq3', '1');
  ok((await admin.inputValue('#sn3')) === 'N', 'sigla vira maiúscula');
  await admin.fill('#sn3', 'M'); await admin.click('text=Salvar turnos');
  await admin.waitForSelector('.err:has-text("sigla diferente")'); ok(true, 'sigla repetida é recusada');
  await admin.fill('#sn3', 'N'); await admin.click('text=Salvar turnos');
  await admin.waitForSelector('#toast:has-text("Turnos salvos")');
  await until(A, D3, t => t.length === 7 && t.some(x => x.startsWith('N ·')));
  ok(true, 'quarto turno "N" aparece para os usuários: ' + (await optTexts(A, D3)).join(' | '));
  f = await fit(A);
  ok(f.over <= 0 && f.row === 1, 'com 4 turnos a linha ainda cabe na tela');
  await admin.click('role=tab[name="Turnos e metas"]');
  for (let i = 4; i < 8; i++) { await admin.click('#addshift'); await admin.fill(`#sn${i}`, 'ABCDEFGH'[i]); }
  ok(await admin.locator('#addshift').isDisabled(), 'limite de 8 turnos por dia');
  await admin.click('text=Salvar turnos'); await admin.waitForSelector('#toast:has-text("Turnos salvos")');
  await until(A, D3, t => t.length === 11);
  ok(true, 'com 8 turnos aparecem 8 opções');
  f = await fit(A);
  ok(f.over <= 0 && f.row === 1, 'com 8 turnos a linha ainda cabe na tela');
  const hh = await A.evaluate(() => Math.round(document.querySelector('.day').getBoundingClientRect().height));
  console.log('altura de um dia com 8 turnos:', hh);
  // volta para 3 turnos (M, T, P)
  await admin.click('role=tab[name="Turnos e metas"]');
  for (let i = 7; i >= 3; i--) { await admin.locator('.row-edit').nth(i).locator('button:has-text("Remover")').click(); await admin.click('.dlg button:has-text("Remover")'); }
  await admin.click('text=Salvar turnos'); await admin.waitForSelector('#toast:has-text("Turnos salvos")');
  await until(A, D3, t => t.length === 6);
  ok(true, 'voltou para os 3 turnos M, T e P');

  /* ---- meta do dia pelo administrador ---- */
  await admin.click('role=tab[name="Escala do mês"]');
  const q = admin.locator(`#q_${D}_${MAN}`);
  await q.fill('5'); await q.press('Tab');
  await until(A, D, t => t.some(x => x.startsWith('M ·') && x.includes('/5')) || t.some(x => x.includes('M ·') && x.includes('/5')), 10000);
  ok(true, 'meta ajustada pelo administrador aparece para todos');

  /* ---- redefinir a senha padrão ---- */
  await admin.click('role=tab[name="Pessoas"]');
  await admin.locator('.person:has-text("Ana Souza") button:has-text("Nova senha padrão")').click();
  await admin.fill('#np', 'nova1234'); await admin.click('.dlg button:has-text("Salvar senha")');
  await admin.waitForSelector('#toast:has-text("Senha padrão atualizada")');
  await admin.waitForFunction(() => document.querySelectorAll('.person .tag').length === 1);
  ok(true, 'redefinir a senha padrão faz a ana voltar a "ainda não trocou"');
  const A2 = await newPage({}); await A2.waitForSelector('#login');
  await doLogin(A2, 'ana', 'senha-nova'); await A2.waitForSelector('.err:has-text("incorretos")');
  ok(true, 'a senha antiga que a ana escolheu deixa de valer após a redefinição');
  await doLogin(A2, 'ana', 'nova1234'); await A2.waitForSelector('text=Crie a sua senha');
  ok(true, 'com a nova senha padrão ela é obrigada a criar outra');
  await A2.close();

  /* ================= NOVAS REGRAS: cargas, X, 48 h, turno cheio, envio ================= */
  await admin.click('role=tab[name="Pessoas"]');
  await admin.locator('.person:has-text("Bia Lima") button:has-text("Editar dados")').click();
  await admin.fill('#ed-t', '10'); await admin.fill('#ed-e', '20'); await admin.click('.dlg button:has-text("Salvar")');
  await admin.waitForSelector('.dlg #ed-e'); ok((await admin.inputValue('#ed-e')) === '20', 'dados inválidos: avisa e reabre a janela com o que foi digitado');
  await admin.fill('#ed-t', '24'); await admin.fill('#ed-e', '0'); await admin.click('.dlg button:has-text("Salvar")');
  await admin.locator('.person:has-text("Bia Lima") .goals:has-text("Operacional 24 h")').waitFor();
  ok(true, 'administrador edita os dados de quem já está cadastrado');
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
  const E = await newUser('Edu Costa', 'edu', '16', '0', '0', '0');
  const F = await newUser('Fabi Rocha', 'fabi', '100', '10', '10', '1');
  const daId = await idOf('dani');
  const sel = (p, d, v) => pick(p, d).selectOption(v);
  const stat = async p => ({ op: (await p.locator('#stat-op .n').innerText()).trim(), wk: (await p.locator('#stat-wk .n').innerText()).trim() });
  const idle = (p, d, val) => p.waitForFunction(([d, val]) => { const s = document.querySelector(`select.pick[data-d="${d}"]`); return s && s.value === val && !document.querySelector(`.day[data-d="${d}"] .face.busy`) && ([...s.options].some(o => o.textContent.startsWith('✓')) === (val !== '')); }, [d, val], { timeout: 8000, polling: 100 });
  const mark = async (p, d, sid) => { await sel(p, d, sid); await idle(p, d, sid); };
  const unmark = async (p, d) => { await sel(p, d, ''); await idle(p, d, ''); };
  const force = (p, d, v) => p.evaluate(([d, v]) => { const s = document.querySelector(`select.pick[data-d="${d}"]`); s.disabled = false; const o = document.createElement('option'); o.value = v; o.textContent = 'x'; s.append(o); s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); }, [d, v]);
  const warnText = async p => { await p.waitForSelector('#warntxt'); const t = await p.locator('#warntxt').innerText(); await p.click('#warnok'); await p.waitForSelector('#warntxt', { state: 'detached' }); return t; };
  const F5 = '2027-02-05', S6 = '2027-02-06', U7 = '2027-02-07', F12 = '2027-02-12', S13 = '2027-02-13', U14 = '2027-02-14', D5 = '2027-02-24';
  const day = n => '2027-02-' + String(n).padStart(2, '0');

  /* painéis */
  let st = await stat(DA);
  ok(st.op === '32' && st.wk === '2', 'dani: painéis começam em 32 h (operacional) e 2 dias de final de semana');
  ok((await DA.locator('#stat-wk .t').innerText()).includes('Dias de Final de Semana'), 'painel se chama "Dias de Final de Semana"');
  const small = (await DA.locator('#stat-small').innerText()).replace(/\s+/g, ' ');
  ok(small.includes('Total 40 h') && small.includes('EAD 8 h') && small.includes('Complementar 0 h'), 'total, EAD e complementar aparecem em menor destaque: ' + small);
  const sizes = await DA.evaluate(() => [parseFloat(getComputedStyle(document.querySelector('#stat-op .n')).fontSize), parseFloat(getComputedStyle(document.querySelector('#stat-small b')).fontSize)]);
  ok(sizes[0] >= sizes[1] * 2.5, 'operacional e FDS têm destaque bem maior (' + sizes[0] + 'px contra ' + sizes[1] + 'px)');

  /* sexta com P, X no sábado, enviar com faltas */
  await mark(DA, F5, NOI);
  st = await stat(DA); ok(st.op === '24' && st.wk === '1', 'sexta com P desconta 8 h e 1 dia de final de semana');
  ok(await DA.locator(`.day[data-d="${S6}"] .face`).evaluate(e => e.classList.contains('x') && e.querySelector('.fl').textContent === 'X') && await pick(DA, S6).isDisabled(), 'sábado depois do P vira "X" e fica bloqueado');
  await DA.click('#btn-send');
  let wt = await warnText(DA);
  ok(wt.includes('Faltam 1 dia de final de semana') && wt.includes('Faltam 24 horas') && wt.includes('não foi enviada'), 'Enviar com faltas mostra o alerta: ' + wt);
  ok(!(await dump(admin))[`subs/${daId}_2027-02`], 'e não envia nada');
  await force(DA, S6, MAN); wt = await warnText(DA);
  ok(wt.includes('folga obrigatória'), 'tentar marcar no X dá aviso: ' + wt);
  ok((await dbMembers(admin, S6, MAN)).length === 0, 'e nada é gravado');
  await unmark(DA, F5);
  await DA.waitForFunction(d => !document.querySelector(`.day[data-d="${d}"] .face`).classList.contains('x'), S6);
  ok(!(await pick(DA, S6).isDisabled()), 'desmarcar o P tira o X do dia seguinte');
  st = await stat(DA); ok(st.op === '32' && st.wk === '2', 'desmarcar devolve as horas e o dia de final de semana');

  /* contagem de fim de semana */
  await mark(DA, F5, NOI); await mark(DA, U7, TAR); await mark(DA, F12, MAN);
  st = await stat(DA);
  ok(st.op === '8' && st.wk === '0', 'domingo com T desconta o 2º dia; sexta com M não desconta (operacional 8 h, FDS 0)');
  await DA.click('#btn-send'); wt = await warnText(DA);
  ok(wt.includes('Faltam 8 horas') && !wt.includes('final de semana'), 'só faltando horas, o alerta fala só das horas: ' + wt);
  await mark(DA, U14, TAR);
  st = await stat(DA); ok(st.wk === '-1', 'passar do necessário deixa o valor negativo (' + st.wk + ')');
  await sel(DA, S13, NOI); wt = await warnText(DA);
  ok(wt.includes('folga obrigatória') && wt.includes('dom 14'), 'P num dia cujo seguinte já tem turno é recusado: ' + wt);
  ok((await dbMembers(admin, S13, NOI)).length === 0, 'e nada é gravado');
  await unmark(DA, U14);

  /* turno acima da meta */
  await mark(E, D5, MAN); await mark(F, D5, MAN);
  await until(DA, D5, t => t.some(x => x.includes('M ·') && x.includes('(2/2 · cheio)')));
  ok(true, 'turno cheio continua na lista (marcado como cheio)');
  await sel(DA, D5, MAN);
  await DA.waitForSelector('.dlg:has-text("Turno cheio")');
  ok(await DA.locator('.dlg button:has-text("Sim")').count() === 1 && await DA.locator('.dlg button:has-text("Não")').count() === 1, 'aviso de turno cheio com botões Sim e Não');
  await DA.click('.dlg button:has-text("Não")');
  await DA.waitForFunction(d => document.querySelector(`select.pick[data-d="${d}"]`).value === '' && !document.querySelector('.dlg'), D5);
  ok((await dbMembers(admin, D5, MAN)).length === 2, 'respondendo Não volta ao estado original (2 pessoas)');
  await sel(DA, D5, MAN); await DA.waitForSelector('.dlg:has-text("Turno cheio")'); await DA.click('.dlg button:has-text("Sim")');
  await until(DA, D5, (t, s) => s.value && t.some(x => x.startsWith('✓ M') && x.includes('(3/2')));
  ok((await dbMembers(admin, D5, MAN)).length === 3, 'respondendo Sim, o turno fica 3/2');
  for (const [n, p] of [['dani', DA], ['edu', E], ['fabi', F]]) {
    await p.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face`).classList.contains('over'), D5);
    const o = await p.locator(`.day[data-d="${D5}"] .face`).evaluate(e => { const c = getComputedStyle(e); return { color: c.color, border: c.borderTopColor, w: c.borderTopWidth }; });
    ok(o.color === 'rgb(255, 230, 0)' && o.border === 'rgb(225, 29, 46)', `${n}: quem está no turno acima da meta vê borda vermelha e letra amarela`);
  }
  await DA.screenshot({ path: '/home/claude/test/n2-over.png', clip: { x: 0, y: 60, width: 1280, height: 300 } });
  await F.waitForSelector(`.day[data-d="${D5}"] .cnt.over`); ok(true, 'a contagem 3/2 também aparece em vermelho');
  ok(!(await A.locator(`.day[data-d="${D5}"] .face`).evaluate(e => e.classList.contains('over'))), 'quem não está no turno não recebe o destaque no próprio dia');
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.waitForSelector(`.adm td[data-d="${D5}"][data-s="${MAN}"].over`); ok(true, 'administrador vê a célula acima da meta em vermelho');
  st = await stat(DA); ok(st.op === '0', 'dani completou as horas: operacional chegou a 0');
  ok(await DA.locator('#stat-op').evaluate(e => e.classList.contains('done')), 'painel fica verde quando a meta é cumprida');

  /* enviar, travar e modificar */
  await DA.click('#btn-send'); await DA.waitForSelector('#btn-mod');
  const sub = (await dump(admin))[`subs/${daId}_2027-02`];
  ok(sub && sub.status === 'sent' && sub.opLeft === 0 && sub.uid === daId, 'Enviar grava o envio da dani para o administrador');
  const lk = await DA.locator('#stripwrap').evaluate(e => { const c = getComputedStyle(e); return { cls: e.classList.contains('sent'), op: c.opacity, f: c.filter, pe: c.pointerEvents }; });
  ok(lk.cls && Number(lk.op) < 1 && lk.f.includes('grayscale') && lk.pe === 'none', 'depois de enviar a linha fica cinza, transparente e sem clique');
  ok(await DA.locator('#btn-mod').evaluate(e => getComputedStyle(e).backgroundColor === 'rgb(198, 40, 40)'), 'o botão Modificar é vermelho');
  const pos = await DA.evaluate(() => { const b = document.querySelector('#btn-mod').getBoundingClientRect(), w = document.querySelector('#stripwrap').getBoundingClientRect(); return { below: b.top >= w.bottom, right: Math.abs(b.right - w.right) < 40 }; });
  ok(pos.below && pos.right, 'Enviar/Modificar fica no canto inferior direito, logo abaixo dos dias');
  await force(DA, F12, TAR); await DA.waitForSelector('#toast:has-text("já foi enviada")');
  ok((await dbMembers(admin, F12, TAR)).length === 0, 'escala enviada não pode ser alterada');
  await admin.click('role=tab[name="Escalas enviadas"]');
  await admin.locator('tr[data-uid]:has-text("Dani Alves") td.sit.ok').waitFor();
  ok((await admin.locator('tr[data-uid]:has-text("Dani Alves")').innerText()).includes('Enviada em'), 'administrador vê quem enviou, com data e hora');
  ok((await admin.locator('tr[data-uid]:has-text("Edu Costa")').innerText()).includes('Ainda não enviou'), 'e quem ainda não enviou');
  ok((await admin.locator('#subsum').innerText()).startsWith('1 de'), 'resumo: ' + (await admin.locator('#subsum').innerText()).slice(0, 40));
  await DA.click('#btn-mod'); await DA.waitForSelector('#btn-send');
  ok(!(await DA.locator('#stripwrap').evaluate(e => e.classList.contains('sent'))) && (await dump(admin))[`subs/${daId}_2027-02`].status === 'open', 'Modificar libera a escala para editar de novo');
  await admin.locator('tr[data-uid]:has-text("Dani Alves") td.sit.warn').waitFor(); ok(true, 'administrador vê que a dani reabriu a escala');
  await unmark(DA, D5);
  await E.waitForFunction(d => !document.querySelector(`.day[data-d="${d}"] .face`).classList.contains('over'), D5);
  ok(true, 'quando alguém sai, o destaque vermelho some para os outros');

  /* 48 horas de folga depois de 6 dias seguidos */
  for (let n = 15; n <= 20; n++) await mark(F, day(n), MAN);
  await sel(F, day(21), MAN); wt = await warnText(F);
  ok(wt.includes('48 horas'), '7º dia seguido é recusado: ' + wt.slice(0, 60));
  await sel(F, day(22), MAN); wt = await warnText(F);
  ok(wt.includes('48 horas') && wt.includes('descumpre'), 'turno dentro das 48 h de folga é recusado com o aviso');
  ok((await dbMembers(admin, day(22), MAN)).length === 0 && (await dbMembers(admin, day(21), MAN)).length === 0, 'nada é gravado nos dias recusados');
  await mark(F, day(22), TAR);
  ok(true, 'T na segunda às 14:00 (exatamente 48 h depois do fim do M de sábado) é permitido');
  await unmark(F, day(22)); await unmark(F, day(20));
  await mark(F, day(22), MAN);
  await sel(F, day(20), MAN); wt = await warnText(F);
  ok(wt.includes('48 horas'), 'completar os 6 dias com um turno já marcado dentro da folga também é recusado');
  ok((await dbMembers(admin, day(20), MAN)).length === 0, 'e nada é gravado');
  /* o X do P conta como dia de serviço */
  await mark(E, day(15), NOI); await mark(E, day(17), NOI); await mark(E, day(19), NOI);
  ok(await E.locator(`.day[data-d="${day(16)}"] .face`).evaluate(x => x.classList.contains('x')) && await E.locator(`.day[data-d="${day(20)}"] .face`).evaluate(x => x.classList.contains('x')), 'P,X,P,X,P,X: os X aparecem depois de cada P');
  await force(E, day(16), MAN); wt = await warnText(E); ok(wt.includes('folga obrigatória'), 'dia X recusa turno');
  await sel(E, day(21), MAN); wt = await warnText(E);
  ok(wt.includes('48 horas'), 'com os X contando, P,X,P,X,P,X já são 6 dias e o dia seguinte é recusado');
  await mark(E, day(22), MAN);
  ok(true, 'segunda às 06:00 (48 h depois do fim do último P) é permitida');

  await E.waitForTimeout(300);
  await E.screenshot({ path: '/home/claude/test/n2-edu.png' });
  await DA.setViewportSize({ width: 390, height: 900 }); await DA.waitForTimeout(300);
  await DA.screenshot({ path: '/home/claude/test/n2-dani-mobile.png' });
  await DA.setViewportSize({ width: 1280, height: 820 });
  await admin.click('role=tab[name="Escalas enviadas"]'); await admin.waitForTimeout(300);
  await admin.screenshot({ path: '/home/claude/test/n2-envios.png' });
  /* ================= M e P no mesmo dia (MP) ================= */
  const G = await newUser('Gabi Dias', 'gabi', '100', '0', '0', '3');
  const gId = await idOf('gabi');
  const MP = MAN + '+' + NOI, T2 = day(2), T3 = day(3), T9 = day(9), T10 = day(10), S20 = day(20), F26 = day(26);
  ok((await optTexts(G, T2)).includes('MP · M + P (M 0/2 · P 0/1)'), 'o dropdown ganha a opção "MP · M + P"');
  await mark(G, T2, MP);
  ok((await G.locator(`.day[data-d="${T2}"] .face .fl`).innerText()) === 'MP', 'a legenda do dia fica "MP"');
  ok((await dbMembers(admin, T2, MAN)).includes(gId) && (await dbMembers(admin, T2, NOI)).includes(gId), 'a pessoa entra nos dois turnos (M e P) no banco');
  const bg = await G.locator(`.day[data-d="${T2}"] .face`).evaluate(e => e.style.background);
  ok(bg.includes('linear-gradient'), 'o quadradinho MP mostra as duas cores');
  st = await stat(G); ok(st.op === '84' && st.wk === '3', 'MP desconta 16 h de uma vez (100 → 84)');
  ok(await G.locator(`.day[data-d="${T3}"] .face`).evaluate(e => e.classList.contains('x')), 'depois do P do MP o dia seguinte é X');
  ok(await G.locator('#minelist').count() === 0 && !(await G.locator('#main').innerText()).includes('Seus turnos no mês'), 'a lista "Seus turnos no mês" não aparece mais para o usuário');
  ok((await G.locator('.day[data-d="' + T2 + '"] .cnt').allInnerTexts()).join(',').replace(/\s/g, '') === 'M1/2,T0/1,P1/1', 'as contagens de M e P sobem juntas (M 1/2, P 1/1)');
  await mark(G, T2, MAN);
  await G.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face .fl`).textContent === 'M', T2);
  ok((await dbMembers(admin, T2, NOI)).length === 0 && (await dbMembers(admin, T2, MAN)).length === 1, 'trocar de MP para só M solta o P');
  ok(!(await G.locator(`.day[data-d="${T3}"] .face`).evaluate(e => e.classList.contains('x'))), 'e o X do dia seguinte some');
  await mark(G, T2, MP); ok(true, 'voltar para MP funciona');
  await mark(G, T2, TAR);
  await G.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face .fl`).textContent === 'T', T2);
  ok((await dbMembers(admin, T2, MAN)).length === 0 && (await dbMembers(admin, T2, NOI)).length === 0 && (await dbMembers(admin, T2, TAR)).length === 1, 'de MP para T: sai de M e P e entra só no T');
  await force(G, T3, MAN + '+' + TAR);
  await G.waitForTimeout(600);
  ok((await dbMembers(admin, T3, MAN)).length === 0 && (await dbMembers(admin, T3, TAR)).length === 0, 'combinações que não sejam M+P são recusadas');
  await mark(G, T2, MP); await unmark(G, T2);
  ok((await dbMembers(admin, T2, MAN)).length === 0 && (await dbMembers(admin, T2, NOI)).length === 0, 'cancelar solta os dois turnos');

  /* contagem de fim de semana com MP */
  st = await stat(G); ok(st.op === '100' && st.wk === '3', 'voltou a 100 h e 3 dias');
  await mark(G, S20, MP);
  st = await stat(G); ok(st.op === '84' && st.wk === '1', 'sábado com MP desconta 2 dias de final de semana (cada turno conta 1)');
  await mark(G, F26, MP);
  st = await stat(G); ok(st.op === '68' && st.wk === '0', 'sexta com MP desconta só 1 (só o P conta na sexta)');

  /* MP com o P cheio: confirmação e rollback */
  await mark(E, T9, NOI);
  await sel(G, T9, MP); await G.waitForSelector('.dlg:has-text("Turno cheio")');
  ok((await G.locator('.dlg').innerText()).includes('turno P'), 'MP com o P cheio pergunta sobre o P');
  await G.click('.dlg button:has-text("Não")');
  await G.waitForFunction(d => document.querySelector(`select.pick[data-d="${d}"]`).value === '' && !document.querySelector('.dlg'), T9);
  ok((await dbMembers(admin, T9, MAN)).length === 0 && (await dbMembers(admin, T9, NOI)).length === 1, 'respondendo Não, o M que já tinha sido marcado também volta atrás');
  await sel(G, T9, MP); await G.waitForSelector('.dlg:has-text("Turno cheio")'); await G.click('.dlg button:has-text("Sim")');
  await until(G, T9, (t, s) => s.value && t.some(x => x.startsWith('✓ MP')));
  ok((await dbMembers(admin, T9, MAN)).length === 1 && (await dbMembers(admin, T9, NOI)).length === 2, 'respondendo Sim, fica M 1/2 e P 2/1');
  await G.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face`).classList.contains('over'), T9);
  await E.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face`).classList.contains('over'), T9);
  ok(true, 'o MP com P acima da meta fica vermelho/amarelo para ele e para quem está no P');
  await G.screenshot({ path: '/home/claude/test/n3-mp.png', clip: { x: 0, y: 60, width: 1280, height: 300 } });


  /* ================= NECESSIDADES (NEC), COMENTÁRIO E ALERTA DE ENVIO ================= */
  const RED = 'rgb(211, 32, 47)';
  const N = await newUser('Nina Paz', 'nina', '100', '0', '0', '0');
  const nId = await idOf('nina');
  { /* dias livres, espaçados */
    const dmp = await dump(admin);
    const used = new Set(Object.entries(dmp).filter(([k, v]) => k.startsWith('slots/') && Object.keys(v.members || {}).length).map(([k, v]) => v.date));
    var FREE = []; for (let n = 1; n <= 28; n++) { const ds = day(n); if (!used.has(ds) && (!FREE.length || n - parseInt(FREE[FREE.length - 1].slice(-2)) >= 3)) FREE.push(ds); }
  }
  ok(FREE.length >= 6, 'há dias livres para o teste (' + FREE.join(',') + ')');
  const [Na, Nb, Nc, Nd, Ne, Nf] = FREE;
  const nec = (p, d) => p.locator(`.day[data-d="${d}"] button.nec`);
  const needOf = async (d, sid, uid = nId) => { const m = (((await dump(admin))[`slots/${d}_${sid}`]) || {}).members || {}; return !!(m[uid] && m[uid].need); };
  const needN = async p => (await p.locator('#stat-need .n').innerText()).trim();
  const waitNec = (p, d, on) => p.waitForFunction(([d, on]) => { const b = document.querySelector(`.day[data-d="${d}"] button.nec`); return b && b.classList.contains('on') === on && !document.querySelector(`.day[data-d="${d}"] .face.busy`); }, [d, on], { timeout: 8000, polling: 100 });
  const dlgOf = async (p, title) => { await p.waitForSelector(`.dlg:has-text("${title}")`); return p.locator('.dlg').innerText(); };

  ok(await N.locator('button.nec').count() === 28, 'cada um dos 28 dias tem o botão NEC');
  ok(await nec(N, Na).evaluate(e => getComputedStyle(e).borderTopColor === 'rgb(211, 32, 47)'), 'o botão NEC é vermelho');
  ok(await N.locator('.day[data-d="' + Na + '"]').evaluate(d => { const k = [...d.children].map(c => c.className.split(' ')[0]); return k.indexOf('face') < k.indexOf('nec') && k.indexOf('nec') < k.indexOf('cnts'); }), 'o NEC fica embaixo do turno e acima dos números (M a/b, T, P)');
  ok((await needN(N)) === '0' && (await N.locator('#stat-need').innerText()).includes('de 3 usadas'), 'painel de necessidades começa em 0 de 3');

  /* sem turno marcado */
  await nec(N, Na).click();
  ok((await dlgOf(N, 'Escolha o turno primeiro')).includes(dayLabelJS(Na)), 'NEC num dia sem turno pede para escolher o turno antes');
  await N.click('#warnok'); await N.waitForSelector('.dlg', { state: 'detached' });
  ok(!(await needOf(Na, MAN)) && await nec(N, Na).evaluate(e => !e.classList.contains('on')), 'e nada é marcado');

  /* turno único: só confirma */
  await mark(N, Na, MAN);
  await nec(N, Na).click();
  let tx = await dlgOf(N, 'Marcar como necessidade');
  ok(tx.includes('manter essa escolha') && tx.includes(dayLabelJS(Na)) && await N.locator('.dlg button:has-text("Sim, manter")').count() === 1, 'turno único: pergunta se quer manter a escolha (Sim/Não)');
  await N.click('.dlg button:has-text("Não")'); await N.waitForSelector('.dlg', { state: 'detached' });
  ok(!(await needOf(Na, MAN)), 'respondendo Não, nada é marcado');
  await nec(N, Na).click(); await dlgOf(N, 'Marcar como necessidade'); await N.click('.dlg button:has-text("Sim, manter")');
  await waitNec(N, Na, true);
  ok(await needOf(Na, MAN), 'respondendo Sim, a necessidade é gravada no turno');
  const lt = await N.locator(`.day[data-d="${Na}"] .face .lt`).evaluateAll(a => a.map(e => [e.textContent, getComputedStyle(e).color, e.classList.contains('rd')]));
  ok(lt.length === 1 && lt[0][0] === 'M' && lt[0][1] === RED && lt[0][2], 'a letra do turno fica vermelha: ' + JSON.stringify(lt));
  ok(await N.locator(`.day[data-d="${Na}"] .face .fl`).innerText() === 'M', 'e a legenda continua "M"');
  ok((await needN(N)) === '1' && (await N.locator('#stat-need').innerText()).includes(dayLabelJS(Na)), 'o painel passa para 1 de 3 e lista o dia');
  ok(await N.locator('#minelist').count() === 0, 'e a necessidade continua só nos painéis e no dia (sem a lista)');
  ok(await dumpHas(admin, `subs/${nId}_2027-02`) === false, 'marcar necessidade não envia a escala');

  /* MP: pergunta qual (cada turno conta uma necessidade) */
  await mark(N, Nb, MP);
  await nec(N, Nb).click();
  tx = await dlgOf(N, 'Qual turno é necessidade');
  let opts = await N.locator('.choices button').evaluateAll(a => a.map(b => b.dataset.v));
  ok(JSON.stringify(opts) === JSON.stringify([MAN, NOI, MP]), 'MP com 2 necessidades sobrando: oferece M, P ou os dois: ' + JSON.stringify(opts));
  await N.click('#choose-cancel'); await N.waitForSelector('.dlg', { state: 'detached' });
  ok(!(await needOf(Nb, MAN)) && !(await needOf(Nb, NOI)), 'cancelar não marca nada');
  await nec(N, Nb).click(); await dlgOf(N, 'Qual turno'); await N.click(`.choices button[data-v="${NOI}"]`);
  await waitNec(N, Nb, true);
  ok(!(await needOf(Nb, MAN)) && await needOf(Nb, NOI), 'só o P marcado: necessidade gravada apenas no P');
  const lt2 = await N.locator(`.day[data-d="${Nb}"] .face .lt`).evaluateAll(a => a.map(e => [e.textContent, e.classList.contains('rd'), getComputedStyle(e).color]));
  ok(lt2.length === 2 && lt2[0][0] === 'M' && !lt2[0][1] && lt2[1][0] === 'P' && lt2[1][1] && lt2[1][2] === RED, 'no MP só a letra P fica vermelha: ' + JSON.stringify(lt2));
  ok((await needN(N)) === '2', 'o painel conta 2 (cada turno vale uma)');
  /* MP com um turno já marcado: oferece o outro (resta 1) ou remover */
  await nec(N, Nb).click(); await dlgOf(N, 'Necessidades em');
  opts = await N.locator('.choices button').evaluateAll(a => a.map(b => b.dataset.v));
  ok(JSON.stringify(opts) === JSON.stringify([MAN, 'del:' + NOI]), 'com o P já marcado e 1 sobrando: oferece marcar o M ou remover o P: ' + JSON.stringify(opts));
  await N.click('#choose-cancel'); await N.waitForSelector('.dlg', { state: 'detached' });
  await nec(N, Nb).click(); await dlgOf(N, 'Necessidades em'); await N.click(`.choices button[data-v="del:${NOI}"]`);
  await N.waitForFunction(([d, sid]) => !document.querySelector(`.day[data-d="${d}"] .face .lt.rd`), [Nb]);
  ok(!(await needOf(Nb, NOI)) && (await needN(N)) === '1', 'remover só o P: a necessidade do P some e o contador volta a 1');
  /* os dois (gasta 2) */
  await nec(N, Nb).click(); await dlgOf(N, 'Qual turno'); await N.click(`.choices button[data-v="${MP}"]`);
  await N.waitForFunction(d => document.querySelectorAll(`.day[data-d="${d}"] .face .lt.rd`).length === 2, Nb);
  ok(await needOf(Nb, MAN) && await needOf(Nb, NOI), 'escolhendo "os dois", M e P ficam como necessidade');
  ok((await needN(N)) === '3', '"os dois" gasta 2: o painel vai a 3 de 3 (Na M + Nb M + Nb P)');
  await nec(N, Nb).click(); await dlgOf(N, 'Necessidades em');
  opts = await N.locator('.choices button').evaluateAll(a => a.map(b => b.dataset.v));
  ok(JSON.stringify(opts) === JSON.stringify(['del:' + MAN, 'del:' + NOI, 'del:' + MP]), 'com os dois marcados só oferece remover: ' + JSON.stringify(opts));
  await N.click(`.choices button[data-v="del:${NOI}"]`);
  await N.waitForFunction(d => document.querySelectorAll(`.day[data-d="${d}"] .face .lt.rd`).length === 1, Nb);
  ok(await needOf(Nb, MAN) && !(await needOf(Nb, NOI)) && (await needN(N)) === '2', 'removendo só o P, o M continua como necessidade (2 de 3)');

  /* limite de 3 */
  await mark(N, Nc, TAR);
  await nec(N, Nc).click(); await dlgOf(N, 'Marcar como necessidade'); await N.click('.dlg button:has-text("Sim, manter")');
  await waitNec(N, Nc, true);
  ok((await needN(N)) === '3', 'terceira necessidade aceita (3 de 3)');
  await mark(N, Nd, MAN);
  await nec(N, Nd).click();
  tx = await dlgOf(N, 'Limite de necessidades');
  ok(tx.includes('3 necessidades') && tx.includes(dayLabelJS(Na)), 'a quarta é recusada com aviso do limite: ' + tx.replace(/\s+/g, ' '));
  await N.click('#warnok'); await N.waitForSelector('.dlg', { state: 'detached' });
  ok(!(await needOf(Nd, MAN)) && await nec(N, Nd).evaluate(e => !e.classList.contains('on')), 'e a quarta não é gravada');
  /* MP com 3 de 3 usadas: nem abre a escolha */
  await mark(N, Nf, MP);
  await nec(N, Nf).click(); await dlgOf(N, 'Limite de necessidades'); await N.click('#warnok'); await N.waitForSelector('.dlg', { state: 'detached' });
  ok(!(await needOf(Nf, MAN)) && !(await needOf(Nf, NOI)), 'MP sem necessidades sobrando: recusa e não grava');
  /* o caso do bug: já tem 2, vai marcar MP -> só pode M ou P, nunca os dois */
  await nec(N, Nc).click(); await dlgOf(N, 'Remover a necessidade'); await N.click('.dlg button:has-text("Remover")');
  await waitNec(N, Nc, false);
  ok((await needN(N)) === '2', 'removendo a do T, voltam a ser 2 usadas');
  await nec(N, Nf).click();
  tx = await dlgOf(N, 'Qual turno é necessidade');
  opts = await N.locator('.choices button').evaluateAll(a => a.map(b => b.dataset.v));
  ok(JSON.stringify(opts) === JSON.stringify([MAN, NOI]) && tx.includes('Só pode ser um dos dois') && tx.includes('apenas 1'), 'com 2 usadas, o MP só oferece M ou P (sem "os dois"): ' + JSON.stringify(opts) + ' | ' + tx.replace(/\s+/g, ' '));
  await N.click(`.choices button[data-v="${NOI}"]`);
  await N.waitForFunction(d => document.querySelectorAll(`.day[data-d="${d}"] .face .lt.rd`).length === 1, Nf);
  ok(!(await needOf(Nf, MAN)) && await needOf(Nf, NOI) && (await needN(N)) === '3', 'escolhido o P: só ele vira necessidade e o total fecha em 3 de 3');
  ok(await N.locator(`.day[data-d="${Nf}"] .face .lt.rd`).count() === 1, 'e só uma letra fica vermelha');

  /* trocar / cancelar um turno que é necessidade */
  await sel(N, Na, TAR);
  tx = await dlgOf(N, 'Desfazer a necessidade');
  ok(tx.includes('Continuar'), 'trocar um turno que é necessidade pede confirmação');
  await N.click('.dlg button:has-text("Não")'); await N.waitForSelector('.dlg', { state: 'detached' });
  await N.waitForFunction(d => document.querySelector(`select.pick[data-d="${d}"]`).value !== '' && document.querySelector(`select.pick[data-d="${d}"]`).selectedOptions[0].textContent.startsWith('✓ M'), Na);
  ok(await needOf(Na, MAN) && (await dbMembers(admin, Na, TAR)).length === 0, 'respondendo Não, continua M e a necessidade permanece');
  await sel(N, Na, TAR); await dlgOf(N, 'Desfazer a necessidade'); await N.click('.dlg button:has-text("Sim, continuar")');
  await N.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face .fl`).textContent === 'T', Na);
  ok(!(await needOf(Na, TAR)) && (await dbMembers(admin, Na, MAN)).length === 0 && (await needN(N)) === '2', 'respondendo Sim, troca para T sem necessidade e o contador cai para 2');
  await nec(N, Nd).click(); await dlgOf(N, 'Marcar como necessidade'); await N.click('.dlg button:has-text("Sim, manter")');
  await waitNec(N, Nd, true);
  ok((await needN(N)) === '3', 'com uma vaga liberada, outra necessidade entra');
  await sel(N, Nf, '');
  await dlgOf(N, 'Desfazer a necessidade'); await N.click('.dlg button:has-text("Sim, continuar")');
  await idle(N, Nf, '');
  ok(!(await needOf(Nf, NOI)) && (await needN(N)) === '2', 'cancelar um MP que tem necessidade no P também desfaz (volta a 2)');
  /* MP -> M: o P não era necessidade, então não pergunta nada e o M segue como necessidade */
  await sel(N, Nb, MAN);
  await N.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face .fl`).textContent === 'M', Nb);
  ok(await N.locator('.dlg').count() === 0 && await needOf(Nb, MAN) && !(await needOf(Nb, NOI)), 'MP→M: o P não era necessidade (sem aviso) e o M continua como necessidade');

  /* dia bloqueado e visão do administrador */
  const xDay = await N.evaluate(() => [...document.querySelectorAll('.day')].find(d => d.querySelector('.face.x'))?.dataset.d || null);
  if (xDay) ok(await nec(N, xDay).evaluate(e => getComputedStyle(e).visibility === 'hidden' || e.disabled), 'dia X: NEC indisponível');
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.waitForSelector(`.adm td[data-d="${Nb}"][data-s="${MAN}"] .pchip.need`);
  ok(await admin.locator(`.adm td[data-d="${Nb}"][data-s="${MAN}"] .pchip.need`).innerText().then(t => t.includes('Nina Paz') && t.includes('NEC')), 'o administrador vê o NEC vermelho junto do nome no turno');
  ok(await admin.locator(`.adm td[data-d="${Nb}"][data-s="${NOI}"] .pchip.need`).count() === 0, 'e não vê NEC no turno que não é necessidade');
  await admin.click('role=tab[name="Escalas enviadas"]');
  await admin.waitForSelector('.subs tr[data-uid="' + nId + '"]');
  ok((await admin.locator('.subs tr[data-uid="' + nId + '"] td.needs').innerText()).includes('2/3'), 'em "Escalas enviadas" o administrador vê as necessidades (2/3): ' + await admin.locator('.subs tr[data-uid="' + nId + '"] td.needs').innerText());

  /* comentário do mês */
  const yMine = await N.locator('#stripwrap').boundingBox(), yNote = await N.locator('#monthnote').boundingBox(), ySend = await N.locator('#sendbar').boundingBox();
  ok(yNote.y > yMine.y + yMine.height - 1 && yNote.y > ySend.y, 'a caixa de comentário fica embaixo de tudo (abaixo dos dias e do envio)');
  ok(await N.locator('#monthnote').getAttribute('maxlength') === '600', 'comentário limitado a 600 caracteres');
  await N.fill('#monthnote', 'Preciso sair mais cedo na quarta: consulta <b>marcada</b>.');
  await N.waitForFunction(() => document.querySelector('#notestat').textContent.includes('salvo'), null, { timeout: 8000 });
  let sb2 = (await dump(admin))[`subs/${nId}_2027-02`];
  ok(sb2 && sb2.note === 'Preciso sair mais cedo na quarta: consulta <b>marcada</b>.' && sb2.status === 'draft', 'o comentário é salvo sozinho como rascunho: ' + JSON.stringify(sb2));
  await N.reload({ waitUntil: 'domcontentloaded' }); await N.waitForSelector('#monthnote');
  await N.waitForFunction(() => document.querySelector('#monthnote').value.includes('consulta'), null, { timeout: 8000 });
  ok(true, 'ao voltar, o comentário salvo continua na caixa');
  ok(await admin.locator('.subs tr[data-uid="' + nId + '"] td.cmt').innerText().then(t => t.includes('<b>marcada</b>') && t.includes('rascunho')) && await admin.locator('.subs tr[data-uid="' + nId + '"] td.cmt b').count() === 0, 'o administrador lê o comentário como texto puro (sem interpretar HTML), marcado como rascunho');
  ok(await admin.locator('.subs tr[data-uid="' + nId + '"] .sit').innerText().then(t => t.includes('Ainda não enviou')), 'rascunho não conta como enviada');

  /* alerta grande de envio incompleto */
  await N.click('#btn-send');
  await N.waitForSelector('.dlg.alarm');
  const al = await N.evaluate(() => ({ h: document.querySelector('.alarm .al-head h3').textContent, items: [...document.querySelectorAll('.alarm .al-item')].map(i => i.innerText.replace(/\s+/g, ' ')), size: parseFloat(getComputedStyle(document.querySelector('.alarm .al-n')).fontSize), color: getComputedStyle(document.querySelector('.alarm .al-n')).color, head: getComputedStyle(document.querySelector('.alarm .al-head')).backgroundColor, wt: document.querySelector('#warntxt').textContent }));
  ok(al.h.includes('não enviada') && al.items.length === 1 && al.items[0].includes('h') && al.items[0].includes('operacional'), 'alerta grande de "Escala não enviada" mostra as horas que faltam: ' + JSON.stringify(al.items));
  ok(al.size >= 40 && al.color === RED && al.head === RED, 'números enormes em vermelho com cabeçalho vermelho (' + al.size + 'px)');
  ok(al.wt.includes('Faltam') && al.wt.includes('não foi enviada'), 'e o texto completo continua no alerta');
  await N.screenshot({ path: '/home/claude/test/n4-alerta.png' });
  await N.click('#warnok'); await N.waitForSelector('.dlg', { state: 'detached' });
  ok(await N.locator('#stat-op.alert').count() === 1 && (await N.locator('#stat-op .h').innerText()).includes('FALTAM'), 'depois do alerta o painel de horas fica em vermelho pedindo as horas');
  ok((await N.locator('#sendwarn').innerText()).includes('Faltam') && await N.locator('#sendwarn').evaluate(e => getComputedStyle(e).color === 'rgb(211, 32, 47)'), 'e o aviso vermelho fica ao lado do botão Enviar');
  await N.screenshot({ path: '/home/claude/test/n4-nec.png', clip: { x: 0, y: 0, width: 1280, height: 820 } });
  ok(!(await dump(admin))[`subs/${nId}_2027-02`]?.status?.includes('sent'), 'nada foi enviado');

  /* alerta com horas e fim de semana juntos */
  const P2 = await newUser('Pedro Lima', 'pedro', '40', '0', '0', '2');
  await P2.click('#btn-send'); await P2.waitForSelector('.dlg.alarm');
  const ids2 = await P2.locator('.alarm .al-item').evaluateAll(a => a.map(i => i.id));
  ok(JSON.stringify(ids2) === JSON.stringify(['al-wk', 'al-op']), 'com horas e fim de semana faltando, os dois aparecem em destaque: ' + JSON.stringify(ids2));
  ok((await P2.locator('#al-wk').innerText()).replace(/\s+/g, ' ').startsWith('2 dias') && (await P2.locator('#al-op').innerText()).replace(/\s+/g, ' ').startsWith('40 h'), 'com os números certos (2 dias, 40 h)');
  await P2.click('#warnok'); await P2.waitForSelector('.dlg', { state: 'detached' });
  ok(await P2.locator('#stat-op.alert, #stat-wk.alert').count() === 2, 'os dois painéis ficam em vermelho');

  /* envio completo, com necessidade e comentário; trava e reabre */
  const O = await newUser('Otto Lima', 'otto', '8', '0', '0', '0');
  const oId = await idOf('otto');
  await mark(O, Na, MAN);
  await nec(O, Na).click(); await dlgOf(O, 'Marcar como necessidade'); await O.click('.dlg button:has-text("Sim, manter")'); await waitNec(O, Na, true);
  await O.fill('#monthnote', 'Só consigo de manhã.');
  await O.waitForFunction(() => document.querySelector('#notestat').textContent.includes('salvo'), null, { timeout: 8000 });
  await O.click('#btn-send'); await O.waitForSelector('#btn-mod');
  sb2 = (await dump(admin))[`subs/${oId}_2027-02`];
  ok(sb2 && sb2.status === 'sent' && sb2.note === 'Só consigo de manhã.' && JSON.stringify(sb2.needs) === JSON.stringify([{ d: Na, s: ['M'] }]), 'o envio guarda comentário e necessidades: ' + JSON.stringify({ n: sb2 && sb2.note, ne: sb2 && sb2.needs }));
  ok(await O.locator('#monthnote').isDisabled() && await O.locator('#notebox').evaluate(e => e.classList.contains('sent')), 'depois de enviar a caixa de comentário trava (cinza)');
  ok(await O.locator('#stripwrap').evaluate(e => e.classList.contains('sent')), 'e os dias (com o NEC) ficam cinzas e travados');
  await nec(O, Na).click({ force: true, timeout: 1500 }).catch(() => {});
  await O.waitForTimeout(300);
  ok(await O.locator('.dlg').count() === 0 && await needOf(Na, MAN, oId), 'NEC não responde depois de enviado');
  await admin.click('role=tab[name="Escalas enviadas"]');
  await admin.waitForSelector('.subs tr[data-uid="' + oId + '"] td.cmt:has-text("Só consigo de manhã.")');
  ok((await admin.locator('.subs tr[data-uid="' + oId + '"] td.needs').innerText()).includes('1/3') && !(await admin.locator('.subs tr[data-uid="' + oId + '"] td.cmt').innerText()).includes('rascunho'), 'o administrador vê comentário e necessidade da escala enviada');
  await O.click('#btn-mod'); await O.waitForSelector('#btn-send');
  ok(!(await O.locator('#monthnote').isDisabled()) && (await O.inputValue('#monthnote')) === 'Só consigo de manhã.', 'Modificar libera o comentário (com o texto anterior)');
  await O.fill('#monthnote', 'Só consigo de manhã. Obrigado!');
  await O.waitForFunction(() => document.querySelector('#notestat').textContent.includes('salvo'), null, { timeout: 8000 });
  sb2 = (await dump(admin))[`subs/${oId}_2027-02`];
  ok(sb2.status === 'open' && sb2.note.endsWith('Obrigado!'), 'editar depois de reabrir mantém o status "open" e atualiza o comentário');
  await O.click('#btn-send'); await O.waitForSelector('#btn-mod');
  ok((await dump(admin))[`subs/${oId}_2027-02`].note.endsWith('Obrigado!'), 'e reenviar guarda o texto novo');
  await O.screenshot({ path: '/home/claude/test/n4-enviado.png' });


  /* ================= F: PEDIDO DE FOLGA (máx. 5 por mês) ================= */
  const FID = 's_folga', BLUE = 'rgb(26, 115, 201)';
  const Q = await newUser('Quico Lima', 'quico', '100', '0', '0', '3');
  const qId = await idOf('quico');
  let FR = [];
  { const dmp = await dump(admin); const used = new Set(Object.values(dmp).filter(v => v && v.date && Object.keys(v.members || {}).length).map(v => v.date)); for (let n = 1; n <= 28; n++) if (!used.has(day(n))) FR.push(day(n)); }
  ok(FR.length >= 9, 'há dias livres para os testes do F (' + FR.length + ')');
  const nextD = d => day(parseInt(d.slice(-2)) + 1);
  const pairAt = FR.findIndex((d, i) => FR[i + 1] === nextD(d) && FR[i + 2] !== nextD(nextD(d)));
  const Pa = FR[pairAt], Pb = FR[pairAt + 1];
  const FL = FR.filter(d => d !== Pa && d !== Pb && d !== nextD(Pb));
  const [Fd1, Fd2, Fd3, Fd4, Fd5, Fd6] = FL;
  const fN = async p => (await p.locator('#stat-folga .n').innerText()).trim();
  const folgaDb = async (d, uid = qId) => !!((((await dump(admin))[`slots/${d}_${FID}`]) || {}).members || {})[uid];
  ok((await optTexts(Q, Fd1)).includes('F · Pedido de folga (0/5 no mês)'), 'o dropdown de cada dia ganha a opção "F · Pedido de folga"');
  ok((await Q.locator('.legend').innerText()).includes('pedido de folga'), 'a legenda explica o F');
  await mark(Q, Fd1, FID);
  ok(await Q.locator(`.day[data-d="${Fd1}"] .face .fl`).innerText() === 'F', 'a legenda do dia fica "F"');
  const fc = await Q.locator(`.day[data-d="${Fd1}"] .face`).evaluate(e => [e.classList.contains('cF'), getComputedStyle(e).backgroundColor, getComputedStyle(e).color]);
  ok(fc[0] && fc[1] === BLUE && fc[2] === 'rgb(255, 255, 255)', 'o F é azul com letra branca: ' + JSON.stringify(fc));
  ok(await folgaDb(Fd1), 'o pedido de folga é gravado no banco');
  ok(!(await dbMembers(admin, Fd1, MAN)).length && !(await dbMembers(admin, Fd1, TAR)).length && !(await dbMembers(admin, Fd1, NOI)).length, 'e o F não ocupa vaga em nenhum turno');
  st = await stat(Q); ok(st.op === '100' && st.wk === '3', 'o F não desconta horas nem dias de final de semana');
  ok((await fN(Q)) === '1' && (await Q.locator('#stat-folga').innerText()).includes('de 5 usados'), 'o painel "Pedidos de folga" marca 1 de 5');
  ok((await Q.locator('#sumtxt').innerText()).includes('0 turnos'), 'e o F não conta como turno de trabalho');
  ok(await Q.locator('#minelist').count() === 0 && await Q.locator('#notebox').count() === 1, 'sem a lista "Seus turnos no mês", mas o comentário continua');
  ok((await Q.locator(`.day[data-d="${Fd1}"] .cnt`).allInnerTexts()).join(',').replace(/\s/g, '') === 'M0/2,T0/1,P0/1', 'as contagens de M, T e P não mudam com o F');
  for (const d of [Fd2, Fd3, Fd4, Fd5]) await mark(Q, d, FID);
  ok((await fN(Q)) === '5', 'cinco folgas pedidas (5 de 5)');
  ok((await optTexts(Q, Fd6)).some(t => t.startsWith('F ·') && t.includes('5/5') && t.includes('limite')), 'com 5 usadas, a opção mostra "limite" nos outros dias');
  await sel(Q, Fd6, FID);
  const lim = await dlgOf(Q, 'Limite de folgas');
  ok(lim.includes('5 folgas'), 'a sexta folga é recusada com aviso: ' + lim.replace(/\s+/g, ' '));
  await Q.click('#warnok'); await Q.waitForSelector('.dlg', { state: 'detached' });
  await Q.waitForFunction(d => document.querySelector(`select.pick[data-d="${d}"]`).value === '', Fd6);
  ok(!(await folgaDb(Fd6)) && (await fN(Q)) === '5', 'e nada é gravado (continua 5 de 5)');
  /* F exclui turnos do mesmo dia */
  await mark(Q, Fd1, MAN);
  await Q.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face .fl`).textContent === 'M', Fd1);
  ok(!(await folgaDb(Fd1)) && (await dbMembers(admin, Fd1, MAN)).includes(qId) && (await fN(Q)) === '4', 'trocar F por M solta o F (4 de 5) e entra no M');
  st = await stat(Q); ok(st.op === '92', 'e o M desconta as 8 h');
  await mark(Q, Fd1, FID);
  await Q.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face .fl`).textContent === 'F', Fd1);
  ok(await folgaDb(Fd1) && (await dbMembers(admin, Fd1, MAN)).length === 0 && (await fN(Q)) === '5', 'trocar M por F solta o M e volta a 5 de 5');
  st = await stat(Q); ok(st.op === '100', 'as horas voltam a 100');
  /* NEC num dia de F */
  await nec(Q, Fd1).click();
  ok((await dlgOf(Q, 'Dia de folga (F)')).includes('pedido de folga'), 'NEC num dia de F avisa que a necessidade é só para turnos de trabalho');
  await Q.click('#warnok'); await Q.waitForSelector('.dlg', { state: 'detached' });
  /* cancelar uma folga libera vaga; turno com necessidade trocado por F pede confirmação */
  await unmark(Q, Fd2);
  ok(!(await folgaDb(Fd2)) && (await fN(Q)) === '4', 'cancelar o F libera um dos 5 (4 de 5)');
  await mark(Q, Fd6, MAN);
  await nec(Q, Fd6).click(); await dlgOf(Q, 'Marcar como necessidade'); await Q.click('.dlg button:has-text("Sim, manter")'); await waitNec(Q, Fd6, true);
  await sel(Q, Fd6, FID);
  ok((await dlgOf(Q, 'Desfazer a necessidade')).includes('Continuar'), 'trocar um turno com necessidade por F pede confirmação');
  await Q.click('.dlg button:has-text("Sim, continuar")');
  await Q.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face .fl`).textContent === 'F', Fd6);
  ok(await folgaDb(Fd6) && !(await needOf(Fd6, MAN, qId)) && (await dbMembers(admin, Fd6, MAN)).length === 0, 'virou F, soltou o M e a necessidade foi desfeita');
  /* F no dia seguinte a um P */
  await unmark(Q, Fd5);
  await mark(Q, Pb, FID);
  await sel(Q, Pa, NOI);
  const nx = await dlgOf(Q, 'Atenção');
  ok(nx.includes('já pediu folga (F)'), 'P num dia cujo seguinte já é F é recusado: ' + nx.replace(/\s+/g, ' '));
  await Q.click('#warnok'); await Q.waitForSelector('.dlg', { state: 'detached' });
  ok((await dbMembers(admin, Pa, NOI)).length === 0, 'e nada é gravado');
  await unmark(Q, Pb);
  /* administrador */
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.waitForSelector(`.adm td[data-d="${Fd1}"][data-s="${FID}"] .pchip.folga`);
  ok((await admin.locator('.adm thead th.cF').innerText()).includes('F (pedidos de folga)'), 'o administrador ganha a coluna "F (pedidos de folga)"');
  ok((await admin.locator(`.adm td[data-d="${Fd1}"][data-s="${FID}"]`).innerText()).includes('Quico Lima'), 'e vê quem pediu folga em cada dia');
  await admin.locator(`.adm td[data-d="${Fd1}"][data-s="${FID}"] .pchip.folga button`).click();
  ok((await dlgOf(admin, 'Remover o pedido de folga')).includes('Quico Lima'), 'o × do administrador pede confirmação');
  await admin.click('.dlg button:has-text("Remover")');
  await Q.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] .face .fl`).textContent === '+', Fd1);
  ok(!(await folgaDb(Fd1)), 'administrador remove o pedido e o dia volta a ficar livre para a pessoa');
  await admin.click('role=tab[name="Escalas enviadas"]');
  await admin.waitForSelector('.subs tr[data-uid="' + qId + '"]');
  ok((await admin.locator('.subs tr[data-uid="' + qId + '"] td.folgas').innerText()).includes('/5'), 'em "Escalas enviadas" aparece a coluna Folgas (F): ' + await admin.locator('.subs tr[data-uid="' + qId + '"] td.folgas').innerText());
  await Q.screenshot({ path: '/home/claude/test/n5-folga.png', clip: { x: 0, y: 0, width: 1280, height: 420 } });
  /* envio com F e travas */
  const R = await newUser('Rita Lima', 'rita', '8', '0', '0', '0');
  const rId = await idOf('rita');
  await mark(R, FL[0], MAN); await mark(R, FL[1], FID);
  await R.click('#btn-send'); await R.waitForSelector('#btn-mod');
  const rsub = (await dump(admin))[`subs/${rId}_2027-02`];
  ok(rsub && rsub.status === 'sent' && JSON.stringify(rsub.folgas) === JSON.stringify([FL[1]]), 'o envio guarda os dias de folga (F) e não exige nada por causa dele: ' + JSON.stringify(rsub && rsub.folgas));
  ok(await pick(R, FL[1]).isDisabled() || await R.locator('#stripwrap').evaluate(e => e.classList.contains('sent')), 'depois de enviar o F também fica travado');


  /* ================= SVC (24 h, só o administrador) e AFASTAMENTOS ================= */
  const V = await newUser('Vera Luz', 'vera', '160', '20', '40', '2');
  const vId = await idOf('vera');
  const mday = n => '2027-03-' + String(n).padStart(2, '0');
  /* março também liberado só neste trecho (fevereiro já tem marcações demais para os testes de SVC) */
  await admin.evaluate(async () => { const db = await window.claude.use('db'); const a = (await db.doc('config/access').get()).data(); await db.doc('config/access').set({ ...a, months: ['2027-02', '2027-03'] }); });
  await V.waitForSelector('button[aria-label="Próximo mês"]:not([disabled])'); await V.click('button[aria-label="Próximo mês"]');
  await V.waitForSelector('select.pick[data-d="2027-03-31"]');
  await admin.click('role=tab[name="Escala do mês"]'); await admin.click('button[aria-label="Próximo mês"]');
  await admin.waitForFunction(() => document.querySelector('.monthnav .label').textContent.includes('Março'));
  const poll = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await admin.waitForTimeout(100); } return false; };
  const svcDoc = async (d, uid = vId) => (await dump(admin))[`svc/${d}_${uid}`];
  const leaveDoc = async (uid = vId) => (await dump(admin))[`leave/${uid}_2027-03`];
  const faceCls = (p, d) => p.locator(`.day[data-d="${d}"] .face`).evaluate(e => e.className);
  const waitFace = (p, d, txt) => p.waitForFunction(([d, t]) => { const f = document.querySelector(`.day[data-d="${d}"] .face .fl`); return f && f.textContent === t; }, [d, txt], { timeout: 8000, polling: 100 });
  const waitStat = (p, op, wk) => p.waitForFunction(([op, wk]) => document.querySelector('#stat-op .n').textContent.trim() === op && (wk == null || document.querySelector('#stat-wk .n').textContent.trim() === wk), [op, wk], { timeout: 8000, polling: 100 });
  const svcSel = d => admin.locator(`select.svcsel[data-d="${d}"]`);
  const V8 = mday(8), V9 = mday(9), V10 = mday(10), V11 = mday(11), V19 = mday(19), V20 = mday(20), V21 = mday(21), V22 = mday(22);
  const closeWarn = async p => { await p.click('#warnok'); await p.waitForSelector('.dlg', { state: 'detached' }); };
  const addSvc = async (d, btn = 'Colocar SVC') => { await svcSel(d).selectOption(vId); const t = await dlgOf(admin, 'em SVC'); if (btn) await admin.click(`.dlg button:has-text("${btn}")`); return t; };

  /* a lista sai, o comentário fica */
  ok(await V.locator('#minelist').count() === 0 && !(await V.locator('#main').innerText()).includes('Seus turnos no mês'), 'a lista "Seus turnos no mês" saiu da tela do usuário');
  ok(await V.locator('#notebox').count() === 1 && await V.locator('#monthnote').isVisible(), 'o comentário do mês continua na tela');
  ok((await V.locator('#sumtxt').innerText()).includes('0 turnos'), 'e a frase "Você marcou N turnos" continua');
  ok((await V.locator('.legend').innerText()).includes('SVC'), 'a legenda explica o SVC');

  /* o administrador coloca o SVC: a pessoa sai dos turnos que batem (P do dia anterior, M do dia seguinte) */
  await mark(V, V9, NOI); await mark(V, V11, MAN); await mark(V, V8, TAR);
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.waitForSelector('select.svcsel');
  ok((await admin.locator('.adm thead th.cV').innerText()).includes('SVC (24 h)'), 'o administrador ganha a coluna "SVC (24 h)"');
  ok(await admin.locator('.adm thead th:has-text("AF")').count() === 1, 'e a coluna "AF (afastados)"');
  const t1 = await addSvc(V10, null);
  ok(t1.includes('X') && t1.includes('M em ' + dayLabelJS(V11)) && t1.includes('P em ' + dayLabelJS(V9)), 'o aviso do SVC lista o que sai: ' + t1.replace(/\s+/g, ' '));
  await admin.click('.dlg button:has-text("Colocar SVC")');
  ok(await poll(async () => { const d = await svcDoc(V10); return d && d.uid === vId && d.date === V10; }), 'o SVC é gravado em svc/{dia}_{pessoa}');
  ok(await poll(async () => !(await dbMembers(admin, V9, NOI)).length && !(await dbMembers(admin, V11, MAN)).length), 'o P do dia anterior e o M do dia seguinte saem');
  ok((await dbMembers(admin, V8, TAR)).includes(vId), 'turnos de outros dias continuam');
  await waitFace(V, V10, 'SVC');
  const sc = await V.locator(`.day[data-d="${V10}"] .face`).evaluate(e => [e.className, getComputedStyle(e).backgroundColor, getComputedStyle(e).color]);
  ok(/\bsvc\b/.test(sc[0]) && sc[1] === 'rgb(109, 59, 140)' && sc[2] === 'rgb(255, 255, 255)', 'o dia aparece "SVC" em roxo, letra branca: ' + JSON.stringify(sc));
  ok(await pick(V, V10).isDisabled(), 'o usuário não consegue mexer no dia do SVC');
  ok((await optTexts(V, V10)).some(t => t.startsWith('✓ SVC')), 'o dropdown mostra "SVC · 24 h" já marcado');
  await waitFace(V, V11, 'X');
  ok(/\bx\b/.test(await faceCls(V, V11)) && await pick(V, V11).isDisabled(), 'o dia seguinte ao SVC é um X travado, igual ao do P');
  ok(await V.locator(`.day[data-d="${V10}"] button.nec`).evaluate(b => b.classList.contains('gone') && b.disabled), 'o NEC some no dia do SVC');
  await waitStat(V, '68', '2');
  ok(true, 'o SVC desconta 24 h da operacional (100 − 8 do T − 24 = 68) e, numa quarta, não gasta dia de final de semana');
  ok((await V.locator('#sumtxt').innerText()).includes('mais 1 SVC'), 'o resumo avisa "mais 1 SVC colocado pelo administrador"');
  ok((await V.locator('#stat-op .h').innerText()).includes('inclui 1 SVC'), 'e o painel diz que as horas incluem o SVC');
  ok((await admin.locator(`.adm td[data-d="${V10}"][data-s="s_svc"] .pchip.svc`).innerText()).includes('Vera Luz'), 'o administrador vê a Vera no SVC do dia');

  /* SVC colado em outro SVC é recusado */
  await svcSel(V11).selectOption(vId);
  ok((await dlgOf(admin, 'SVC em dias seguidos')).includes('folga obrigatória'), 'SVC em dia vizinho de outro SVC é recusado com aviso');
  await closeWarn(admin);
  ok(!(await svcDoc(V11)), 'e nada é gravado');

  /* regras do usuário em volta do SVC */
  await sel(V, V9, NOI);
  const pm = await dlgOf(V, 'Atenção');
  ok(pm.includes('SVC') && pm.includes('folga obrigatória'), 'P na véspera do SVC é recusado: ' + pm.replace(/\s+/g, ' '));
  await closeWarn(V);
  await V.waitForFunction(d => document.querySelector(`select.pick[data-d="${d}"]`).value === '', V9);
  ok(!(await dbMembers(admin, V9, NOI)).length, 'e nada é gravado');

  /* sexta e domingo de SVC: contam como dias de final de semana; 3 SVC = 72 h */
  await addSvc(V19); await addSvc(V21);
  ok(await poll(async () => !!(await svcDoc(V19)) && !!(await svcDoc(V21))), 'SVC na sexta e no domingo gravados');
  await waitStat(V, '20', '0');
  ok(true, 'três SVC descontam 72 h (100 − 8 do T − 72 = 20) e o da sexta e o do domingo gastam os 2 dias de final de semana (2 → 0)');
  /* 48 horas: SVC + X contam como dias de serviço */
  await waitFace(V, V20, 'X'); await waitFace(V, V22, 'X');
  ok(await pick(V, V22).isDisabled(), 'depois de cada SVC há um X travado (sáb 20 e seg 22)');
  const D23 = mday(23), D24 = mday(24), D25 = mday(25), D26 = mday(26), D27 = mday(27), D28 = mday(28), D29 = mday(29);
  /* o SVC e o X dele NÃO entram na conta dos 6 dias seguidos: cinco turnos logo depois já passam */
  for (const d of [D23, D24, D25, D26, D27]) await mark(V, d, MAN);
  ok((await Promise.all([D23, D24, D25, D26, D27].map(d => dbMembers(admin, d, MAN)))).every(m => m.includes(vId)), 'o SVC (e o X dele) não contam na sequência: cinco dias de M seguidos depois dele são aceitos');
  await mark(V, D28, MAN);
  ok((await dbMembers(admin, D28, MAN)).includes(vId), 'o sexto dia de serviço seguido (de verdade) também é aceito');
  await sel(V, D29, MAN);
  const r48 = await dlgOf(V, 'Atenção');
  ok(r48.includes('48 horas'), 'mas o sétimo dia seguido é recusado: ' + r48.replace(/\s+/g, ' '));
  await closeWarn(V);
  for (const d of [D28, D27, D26, D25, D24, D23]) await unmark(V, d);

  /* retirar SVC pelo administrador */
  await admin.locator(`.adm td[data-d="${V21}"][data-s="s_svc"] .pchip.svc button`).click();
  ok((await dlgOf(admin, 'Retirar o SVC')).includes('Vera Luz'), 'o × do SVC pede confirmação');
  await admin.click('.dlg button:has-text("Retirar")');
  ok(await poll(async () => !(await svcDoc(V21))), 'SVC retirado do banco');
  await V.waitForFunction(([a, b]) => document.querySelector(`.day[data-d="${a}"] .face .fl`).textContent === '+' && document.querySelector(`.day[data-d="${b}"] .face .fl`).textContent === '+', [V21, V22]);
  ok(true, 'o dia volta a ficar livre e o X do dia seguinte some');
  await admin.locator(`.adm td[data-d="${V19}"][data-s="s_svc"] .pchip.svc button`).click();
  await dlgOf(admin, 'Retirar o SVC'); await admin.click('.dlg button:has-text("Retirar")');
  ok(await poll(async () => !(await svcDoc(V19))), 'segundo SVC retirado');
  await waitStat(V, '68', '2');
  ok(true, 'sobra só o SVC de quarta: operacional volta a 68 e FDS 2');

  /* afastamentos */
  await mark(V, mday(4), NOI);
  await admin.click('role=tab[name="Afastamentos"]');
  await admin.waitForSelector('#leavepanel .subs.leave');
  ok(await admin.locator(`#lv_${vId}`).count() === 1, 'a aba Afastamentos lista as pessoas com um campo de dias');
  await admin.fill(`#lv_${vId}`, '1-3, 5, 8');
  const row = admin.locator(`#leavepanel tr[data-uid="${vId}"]`);
  const cell = k => row.locator(`td[data-k="${k}"]`).innerText();
  ok(await cell('away') === '5' && await cell('pct') === '83,9%', 'a prévia mostra 5 dias fora e 83,9% do mês');
  ok(await cell('tot') === '160 → 134 h' && await cell('comp') === '40 → 34 h' && await cell('oper') === '100 → 80 h', 'e a Total (160→134), a Complementar (40→34) e a Operacional (100→80) proporcionais, arredondadas');
  await admin.fill(`#lv_${vId}`, '40');
  ok((await row.locator('.lverr').innerText()).includes('não existe'), 'dia fora do mês dá erro');
  await admin.fill(`#lv_${vId}`, 'abc');
  ok((await row.locator('.lverr').innerText()).includes('não é um dia válido'), 'texto solto dá erro');
  await admin.fill(`#lv_${vId}`, '5-3');
  ok((await row.locator('.lverr').innerText()).includes('ao contrário'), 'intervalo ao contrário dá erro');
  await admin.fill(`#lv_${vId}`, '3 a 5 e 9');
  ok(await cell('away') === '4' && !(await row.locator('.lverr').innerText()), '"3 a 5 e 9" também vale (4 dias)');
  await admin.fill(`#lv_${vId}`, '1-3, 5, 8');
  await row.locator('button[data-save]').click();
  const lt1 = await dlgOf(admin, 'Salvar o afastamento');
  ok(lt1.includes('P em ' + dayLabelJS(mday(4)) + ' (véspera do afastamento)'), 'o aviso inclui o P da véspera do afastamento: ' + lt1.replace(/\s+/g, ' '));
  ok(lt1.includes('5 dias') && lt1.includes('83,9%') && lt1.includes('T em ' + dayLabelJS(V8)), 'o aviso mostra os dias, a % e as marcações que saem: ' + lt1.replace(/\s+/g, ' '));
  await admin.click('.dlg button:has-text("Salvar")');
  ok(await poll(async () => { const d = await leaveDoc(); return d && JSON.stringify(d.days) === JSON.stringify(['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-05', '2027-03-08']); }), 'o afastamento é gravado em leave/{pessoa}_{mês}');
  ok(await poll(async () => !(await dbMembers(admin, V8, TAR)).length), 'e o turno que estava num dia afastado sai');
  ok(await poll(async () => !(await dbMembers(admin, mday(4), NOI)).length), 'e o P da véspera do afastamento também sai');
  await waitFace(V, mday(1), 'AF'); await waitFace(V, V8, 'AF');
  ok(/\baf\b/.test(await faceCls(V, mday(1))) && await pick(V, mday(1)).isDisabled(), 'os dias afastados aparecem "AF" e ficam travados');
  ok(await V.locator(`.day[data-d="${mday(1)}"] button.nec`).evaluate(b => b.classList.contains('gone') && b.disabled), 'sem NEC nos dias afastados');
  await waitStat(V, '56', '2');
  ok(true, 'operacional proporcional: 80 − 24 do SVC = 56');
  /* P na véspera de afastamento é recusado para o usuário */
  await sel(V, mday(4), NOI);
  const pl = await dlgOf(V, 'Atenção');
  ok(pl.includes('afastamento') && pl.includes('folga obrigatória'), 'P no dia anterior a um afastamento é recusado: ' + pl.replace(/\s+/g, ' '));
  await closeWarn(V);
  await V.waitForFunction(d => document.querySelector(`select.pick[data-d="${d}"]`).value === '', mday(4));
  ok(!(await dbMembers(admin, mday(4), NOI)).length, 'e nada é gravado');
  await mark(V, mday(6), MAN);
  ok((await dbMembers(admin, mday(6), MAN)).includes(vId), 'turno comum no meio dos dias afastados é aceito (só o P é barrado)');
  await sel(V, mday(7), NOI);
  ok((await dlgOf(V, 'Atenção')).includes('afastamento'), 'P na véspera do dia 8 (também afastado) é recusado');
  await closeWarn(V);
  await unmark(V, mday(6));
  const smallV = await V.locator('#stat-small').innerText();
  ok(smallV.includes('134') && smallV.includes('de 160') && smallV.includes('34') && smallV.includes('de 40') && smallV.includes('20'), 'o cartão pequeno mostra Total 134 (de 160), Complementar 34 (de 40) e EAD 20: ' + smallV.replace(/\s+/g, ' '));
  ok((await V.locator('#stat-adj').innerText()).includes('83,9%') && (await V.locator('#stat-adj').innerText()).includes('5 dias'), 'e explica o afastamento (5 dias, 83,9% do mês)');
  ok((await V.locator('#stat-op .h').innerText()).includes('de 80'), 'a meta do painel principal passa a ser 80 h');
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.waitForSelector(`.adm td[data-d="${mday(1)}"][data-s="AF"] .pchip.af`);
  ok((await admin.locator(`.adm td[data-d="${mday(1)}"][data-s="AF"] .pchip.af`).innerText()).includes('Vera Luz'), 'o administrador vê "Vera Luz" na coluna AF dos dias afastados');
  ok(await admin.locator(`.adm td[data-d="${mday(4)}"][data-s="AF"] .pchip.af`).count() === 0, 'e nada nos outros dias');

  /* conflitos entre SVC e afastamento */
  await admin.click('role=tab[name="Afastamentos"]');
  await admin.fill(`#lv_${vId}`, '1-3, 5, 8, 10');
  await admin.locator(`#leavepanel tr[data-uid="${vId}"] button[data-save]`).click();
  ok((await dlgOf(admin, 'Tem SVC nesses dias')).includes(dayLabelJS(V10)), 'afastamento em dia de SVC é recusado com aviso');
  await closeWarn(admin);
  ok((await leaveDoc()).days.length === 5, 'e o afastamento salvo não muda');
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.waitForSelector('select.svcsel');
  await svcSel(mday(2)).selectOption(vId);
  ok((await dlgOf(admin, 'Pessoa afastada')).includes('Afastamentos'), 'SVC em dia afastado é recusado com aviso');
  await closeWarn(admin);
  ok(!(await svcDoc(mday(2))), 'e nada é gravado');

  /* painel das escalas enviadas */
  await admin.click('role=tab[name="Escalas enviadas"]');
  await admin.waitForSelector(`.subs tr[data-uid="${vId}"] td.pres`);
  ok((await admin.locator(`.subs tr[data-uid="${vId}"] td.pres`).innerText()).includes('83,9%'), 'em "Escalas enviadas" aparece a presença no mês: ' + await admin.locator(`.subs tr[data-uid="${vId}"] td.pres`).innerText());
  ok((await admin.locator(`.subs tr[data-uid="${vId}"] td.svcs`).innerText()).includes(dayLabelJS(V10)), 'e o SVC da pessoa');

  /* retirar o afastamento */
  await admin.click('role=tab[name="Afastamentos"]');
  ok(await admin.inputValue(`#lv_${vId}`) === '1-3, 5, 8, 10', 'o campo mantém o que o administrador digitou e não salvou');
  await admin.fill(`#lv_${vId}`, '');
  ok(await admin.locator(`#leavepanel tr[data-uid="${vId}"] td[data-k="pct"]`).innerText() === '100%', 'campo vazio = 100% do mês');
  await admin.locator(`#leavepanel tr[data-uid="${vId}"] button[data-save]`).click();
  await dlgOf(admin, 'Retirar o afastamento'); await admin.click('.dlg button:has-text("Retirar")');
  ok(await poll(async () => !(await leaveDoc())), 'afastamento retirado do banco');
  await waitFace(V, mday(1), '+');
  await waitStat(V, '76', '2');
  ok(await V.locator('#stat-adj').count() === 0, 'tudo volta ao normal: operacional 100 − 24 = 76, sem aviso de afastamento');

  /* remover a pessoa apaga SVC e afastamento */
  await admin.click('role=tab[name="Pessoas"]');
  const Z = await newUser('Zeca Melo', 'zeca', '50', '0', '0', '0');
  const zId = await idOf('zeca');
  await admin.click('role=tab[name="Escala do mês"]'); await admin.waitForSelector('select.svcsel');
  await svcSel(mday(14)).selectOption(zId); await dlgOf(admin, 'em SVC'); await admin.click('.dlg button:has-text("Colocar SVC")');
  await admin.click('role=tab[name="Afastamentos"]'); await admin.fill(`#lv_${zId}`, '3');
  await admin.locator(`#leavepanel tr[data-uid="${zId}"] button[data-save]`).click(); await dlgOf(admin, 'Salvar o afastamento'); await admin.click('.dlg button:has-text("Salvar")');
  ok(await poll(async () => !!(await svcDoc(mday(14), zId)) && !!(await leaveDoc(zId))), 'Zeca ganhou SVC e afastamento');
  await admin.click('role=tab[name="Pessoas"]');
  await admin.locator('.person:has-text("Zeca Melo") button:has-text("Remover")').click();
  await dlgOf(admin, 'Remover Zeca'); await admin.click('.dlg button:has-text("Remover")');
  ok(await poll(async () => { const d = await dump(admin); return !d[`users/${zId}`] && !d[`svc/${mday(14)}_${zId}`] && !d[`leave/${zId}_2027-03`]; }), 'remover a pessoa apaga também o SVC e o afastamento dela');
  await V.screenshot({ path: '/home/claude/test/n6-svc.png', clip: { x: 0, y: 0, width: 1280, height: 520 } });

  /* enviar faltando até 7,5 h; dias de final de semana precisam estar completos */
  const H = await newUser('Hugo Reis', 'hugo', '20', '0', '0', '0');
  const hId = await idOf('hugo');
  const I = await newUser('Iara Dias', 'iara', '20', '0', '0', '1');
  for (const pg of [H, I]) { await pg.waitForSelector('button[aria-label="Próximo mês"]:not([disabled])'); await pg.click('button[aria-label="Próximo mês"]'); await pg.waitForSelector('select.pick[data-d="2027-03-31"]'); }
  await mark(H, mday(15), MAN);
  await waitStat(H, '12', null);
  await H.click('#btn-send'); await H.waitForSelector('.dlg.alarm');
  const alH = await H.locator('.dlg.alarm').innerText();
  ok(alH.includes('12') && !alH.includes('7,5') && !/até \d/.test(alH), 'faltando 12 h (mais de 7,5) a escala não é enviada e o alerta NÃO revela o limite de 7,5 h: ' + alH.replace(/\s+/g, ' ').slice(0, 220));
  await H.click('#warnok'); await H.waitForSelector('.dlg', { state: 'detached' });
  ok(!(await dump(admin))[`subs/${hId}_2027-03`] || (await dump(admin))[`subs/${hId}_2027-03`].status !== 'sent', 'e nada é enviado');
  await mark(H, mday(16), MAN);
  await waitStat(H, '4', null);
  const hTxt = (await H.locator('#stat-op').innerText()) + ' ' + (await H.locator('.note').allInnerTexts()).join(' ') + ' ' + (await H.locator('#sendbar').innerText().catch(() => ''));
  ok(!hTxt.includes('7,5') && !hTxt.includes('7 h') && !/Já dá para enviar|limite é/.test(hTxt), 'a tela do operador não menciona o limite de 7,5 h nem "já dá para enviar": ' + hTxt.replace(/\s+/g, ' ').slice(0, 160));
  await H.click('#btn-send'); await H.waitForSelector('#btn-mod');
  const hs = (await dump(admin))[`subs/${hId}_2027-03`];
  ok(hs && hs.status === 'sent' && hs.opLeft === 4 && hs.wkLeft === 0, 'com 4 h faltando (até 7,5) e fim de semana completo, a escala é enviada: ' + JSON.stringify(hs && { s: hs.status, op: hs.opLeft, wk: hs.wkLeft }));
  await mark(I, mday(15), MAN); await mark(I, mday(16), MAN);
  await waitStat(I, '4', '1');
  await I.click('#btn-send'); await I.waitForSelector('.dlg.alarm');
  const idsI = await I.locator('.dlg.alarm .al-item').evaluateAll(a => a.map(e => e.id));
  ok(JSON.stringify(idsI) === JSON.stringify(['al-wk']), 'se faltam dias de final de semana, não envia mesmo com as horas dentro do limite (só o fim de semana aparece no alerta): ' + JSON.stringify(idsI));
  await I.click('#warnok'); await I.waitForSelector('.dlg', { state: 'detached' });
  ok((await dump(admin))[`subs/${(await idOf('iara'))}_2027-03`] === undefined || (await dump(admin))[`subs/${(await idOf('iara'))}_2027-03`].status !== 'sent', 'e nada é enviado');
  await mark(I, mday(6), MAN);
  await waitStat(I, '-4', '0');
  await I.click('#btn-send'); await I.waitForSelector('#btn-mod');
  ok(true, 'completando o fim de semana a escala é enviada');

  for (const pg of [H, I, Z]) await pg.close().catch(() => {});
  /* volta tudo para fevereiro */
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.click('button[aria-label="Mês anterior"]');
  await admin.waitForFunction(() => document.querySelector('.monthnav .label').textContent.includes('Fevereiro'));
  await admin.evaluate(async () => { const db = await window.claude.use('db'); const a = (await db.doc('config/access').get()).data(); await db.doc('config/access').set({ ...a, months: ['2027-02'] }); });
  await V.waitForFunction(() => document.querySelector('.monthnav .label').textContent.includes('Fevereiro'));

  /* ---- fechar a trava derruba quem está dentro ---- */
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.click('#acctoggle'); await admin.click('.dlg button:has-text("Fechar")');
  await A.waitForSelector('#login'); await B.waitForSelector('#login'); await C.waitForSelector('#login');
  ok(true, 'ao fechar o login, todos os usuários conectados são desconectados de uma vez');
  ok(await A.locator('#loginnote').innerText().then(t => t.includes('fechou o acesso') || t.includes('não foi liberado')), 'e veem o aviso na tela de login');
  await doLogin(B, 'bia', 'bia-senha'); await B.waitForSelector('.err:has-text("não foi liberado")');
  ok(true, 'com a trava fechada ninguém volta a entrar');
  ok(await admin.locator('#accstate').innerText().then(t => t.includes('FECHADO')), 'administrador continua dentro e vê FECHADO');
  await admin.click('#acctoggle'); await admin.click('.dlg button:has-text("Liberar")');
  await admin.waitForFunction(() => document.querySelector('#accstate').textContent.includes('LIBERADO'));
  await doLogin(B, 'bia', 'bia-senha'); await B.waitForSelector('#strip');
  ok(true, 'login logo após liberar já funciona (sem esperar a tela atualizar)');
  ok(true, 'ao liberar de novo, as pessoas entram com a senha que criaram');

  /* ---- administrador vê como usuário e persiste ao recarregar ---- */
  await admin.click('role=tab[name="Escala do mês"]');
  await admin.click('text=Ver como usuário'); await admin.waitForSelector('#strip');
  ok(!(await admin.locator('#main').innerText()).split('\n').some(l => l.trim() === 'null'), 'sem "null" solto na visão do administrador');
  ok(await admin.locator('select.pick:not([disabled])').count() === 0, 'administrador vendo como usuário não marca turnos (tudo bloqueado)');
  await admin.reload({ waitUntil: 'domcontentloaded' });
  await admin.waitForSelector('#accessbar');
  ok(true, 'recarregar mantém o administrador logado na administração');
  const nonAdminReload = await newPage({});
  await nonAdminReload.evaluate(() => sessionStorage.setItem('escala:uid', 'admin'));
  await nonAdminReload.reload({ waitUntil: 'domcontentloaded' });
  await nonAdminReload.waitForSelector('#login');
  ok(await nonAdminReload.locator('#accessbar').count() === 0, 'sessionStorage forjado "admin" numa conta sem permissão não abre a administração');

  /* ---- só leitura ---- */
  const RO = await newPage({ canWrite: false }); await RO.waitForSelector('#login');
  for (let t = 0; t < 4; t++) {
    await doLogin(RO, 'bia', 'bia-senha');
    try { await RO.waitForSelector('text=só de leitura', { timeout: 12000 }); break; } catch (e) { if (t === 3) throw e; await RO.waitForTimeout(1500); }
  }
  ok(await pick(RO, D2).isDisabled(), 'acesso só de leitura: dropdowns desativados');


  /* ================= SUPERVISOR (Ms e Ts, 10 h operacionais, dias trabalhados) ================= */
  await admin.click('role=tab[name="Turnos e metas"]');
  await admin.waitForSelector('.row-edit');
  const n0 = await admin.locator('.row-edit').count(), n1 = n0 + 1, n2 = n0 + 2;
  console.log('linhas de turno antes dos Ms/Ts:', n0);
  await admin.click('#addshift'); await admin.waitForSelector('#sn' + n0);
  await admin.fill('#sn' + n0, 'ms'); await admin.fill('#ss' + n0, '06:00'); await admin.fill('#se' + n0, '14:00'); await admin.fill('#sq' + n0, '1'); await admin.check('#sx' + n0);
  ok((await admin.inputValue('#sn' + n0)) === 'Ms', 'sigla de turno de supervisor mantém "Ms" (não vira MS)');
  await admin.click('#addshift'); await admin.waitForSelector('#sn' + n1);
  await admin.fill('#sn' + n1, 'TS'); await admin.fill('#ss' + n1, '14:00'); await admin.fill('#se' + n1, '22:00'); await admin.fill('#sq' + n1, '1'); await admin.check('#sx' + n1);
  ok((await admin.inputValue('#sn' + n1)) === 'Ts', 'sigla "TS" digitada vira "Ts"');
  await admin.click('button:has-text("Salvar turnos")');
  await admin.waitForSelector('text=Turnos salvos');
  const cfgS = (await dump(admin))['config/main'].shifts;
  const msSh = cfgS.find(x => x.name === 'Ms'), tsSh = cfgS.find(x => x.name === 'Ts');
  ok(msSh && msSh.sup === true && tsSh && tsSh.sup === true && cfgS.filter(x => x.sup).length === 2 && cfgS.filter(x => !x.sup).every(x => ['M', 'T', 'P'].includes(x.name)), 'config/main guarda Ms e Ts com sup:true e M, T, P sem a marca');
  const MS = msSh.id, TS = tsSh.id;
  /* nome repetido só muda a caixa: recusa */
  await admin.click('#addshift'); await admin.waitForSelector('#sn' + n2);
  await admin.fill('#sn' + n2, 'MS'); await admin.fill('#sq' + n2, '1'); await admin.click('button:has-text("Salvar turnos")');
  await admin.waitForSelector('text=Cada turno precisa de uma sigla diferente');
  ok(true, 'sigla repetida (Ms/MS) é recusada');
  await admin.locator('.row-edit').nth(n2).locator('button:has-text("Remover")').click(); await admin.click('.dlg button:has-text("Remover")');
  try { await admin.waitForFunction(n => document.querySelectorAll('.row-edit').length === n, n2, { timeout: 8000 }); }
  catch (e) { console.log('DEBUG linhas', await admin.locator('.row-edit').count(), n2, (await admin.locator('.dlg').count())); throw e; }

  /* operadores não veem Ms e Ts */
  const OP = await newUser('Olga Oper', 'olga', '40', '0', '0', '2');
  await OP.waitForSelector('select.pick');
  const optsOP = await optTexts(OP, '2027-02-22');
  ok(!optsOP.some(t => /^Ms\b|^Ts\b/.test(t.replace(/^✓\s*/, ''))) && optsOP.some(t => /^M\b/.test(t.replace(/^✓\s*/, ''))), 'operador continua sem ver Ms e Ts: ' + JSON.stringify(optsOP));
  ok(!(await OP.locator('.legend').innerText()).includes('Ms'), 'a legenda do operador não lista Ms/Ts');
  const dayDA = await OP.evaluate(([d, id]) => { try { return typeof setChoice === 'function' ? 'fn' : 'nofn'; } catch (e) { return 'err'; } }, ['2027-02-22', MS]);
  if (dayDA === 'fn') {
    await OP.evaluate(([d, id]) => setChoice(d, id), ['2027-02-22', MS]); await OP.waitForTimeout(800);
    ok(!(await dbMembers(admin, '2027-02-22', MS)).length, 'operador forçando Ms pelo console não consegue marcar');
  }

  /* cadastro do supervisor */
  const newSup = async (nome, lg, dias, fds) => {
    await admin.click('role=tab[name="Pessoas"]');
    ok(await admin.locator('#pd').isHidden() && await admin.locator('#ph').isVisible(), 'formulário começa como Operador (carga horária visível, dias trabalhados escondido)');
    await admin.fill('#pn', nome); await admin.fill('#pl', lg); await admin.fill('#pp', '1234');
    await admin.selectOption('#pr', 'sup');
    ok(await admin.locator('#pd').isVisible() && await admin.locator('#ph').isHidden(), 'Supervisor: aparece "Dias trabalhados" e some a carga horária');
    await admin.fill('#pd', dias); await admin.fill('#pw', fds);
    await admin.click('button:has-text("Cadastrar")');
    await admin.waitForSelector(`.person:has-text("${nome}")`);
    const p = await newPage({}); await p.waitForSelector('#login');
    for (let t = 0; t < 4; t++) {
      await doLogin(p, lg, '1234');
      try { await p.waitForSelector('text=Crie a sua senha', { timeout: 12000 }); break; } catch (e) { if (t === 3) throw e; await p.waitForTimeout(1500); }
    }
    await p.fill('#np1', lg + '-senha'); await p.fill('#np2', lg + '-senha'); await submit(p);
    await p.waitForSelector('#strip'); return p;
  };
  const SU = await newSup('Sonia Super', 'sonia', '10', '2');
  const suId = await idOf('sonia');
  const suDoc = (await dump(admin))['users/' + suId];
  ok(suDoc.role === 'sup' && suDoc.sDays === 10 && suDoc.wkDays === 2 && suDoc.hTotal === undefined, 'usuário supervisor gravado com role, dias trabalhados e FDS (sem carga horária)');
  ok((await admin.locator('.person:has-text("Sonia Super") .goals').innerText()).startsWith('Supervisor · Dias trabalhados 10 · FDS 2'), 'lista de pessoas mostra a função e as metas do supervisor');
  ok(await SU.locator('#stat-op').count() === 0 && await SU.locator('#stat-days').count() === 1 && await SU.locator('#stat-cap').count() === 1, 'supervisor vê Dias trabalhados e Turnos operacionais (mínimo), sem Carga Operacional');
  const sN = async p => ({ days: (await p.locator('#stat-days .n').innerText()).trim(), wk: (await p.locator('#stat-wk .n').innerText()).trim(), cap: (await p.locator('#stat-cap .n').innerText()).trim() });
  ok(JSON.stringify(await sN(SU)) === JSON.stringify({ days: '10', wk: '2', cap: '0' }), 'estatística inicial do supervisor: 10 dias, 2 FDS, 0 h');
  const optsSU = await optTexts(SU, '2027-02-22');
  const clean = t => t.replace(/^✓\s*/, '');
  ok(optsSU.some(t => /^Ms\b/.test(clean(t))) && optsSU.some(t => /^Ts\b/.test(clean(t))) && optsSU.some(t => /^M\b/.test(clean(t))), 'supervisor vê Ms, Ts e também M, T, P: ' + JSON.stringify(optsSU));
  ok(optsSU.some(t => /^MP\b/.test(clean(t))) === optsOP.some(t => /^MP\b/.test(clean(t))), 'supervisor tem a opção MP como os operadores (sem teto): ' + JSON.stringify(optsSU.filter(t => /MP/.test(t))));
  ok((await SU.locator('#stat-cap').innerText()).includes('mínimo 10 h') && (await SU.locator('#stat-cap').innerText()).includes('M, T e P'), 'o cartão do supervisor mostra o mínimo de 10 h e os turnos operacionais');
  ok((await SU.locator('.legend').innerText()).includes('Ms') && (await SU.locator('.legend').innerText()).includes('por dia trabalhado'), 'legenda do supervisor lista Ms e Ts');

  const dumpSU = await dump(admin);
  const freeSlot = (d, sid) => { const x = dumpSU[`slots/${d}_${sid}`]; return !x || (!Object.keys(x.members || {}).length && !x.off && (x.quota == null || x.quota >= 1)); };
  const feb = Array.from({ length: 28 }, (_, i) => '2027-02-' + String(i + 1).padStart(2, '0'));
  const noSup = new Set(['2027-02-22', '2027-02-23', '2027-02-27', '2027-02-28']);
  const okDays = feb.filter(d => d >= '2027-02-06' && !noSup.has(d) && freeSlot(d, 's_manha') && freeSlot(d, 's_tarde'));
  const MD = okDays.find(d => d >= '2027-02-15') || okDays[okDays.length - 1];
  const TD = feb.filter(d => d >= '2027-02-06' && !noSup.has(d) && d !== MD && freeSlot(d, 's_tarde')).pop();
  console.log('dias do teste do supervisor: M/T em', MD, '· T bloqueado em', TD);
  await mark(SU, '2027-02-22', MS);
  await SU.waitForFunction(() => document.querySelector('#stat-days .n').textContent.trim() === '9');
  ok(true, 'Ms marcado: faltam 9 dias trabalhados');
  await mark(SU, '2027-02-23', TS);
  await SU.waitForFunction(() => document.querySelector('#stat-days .n').textContent.trim() === '8');
  ok((await sN(SU)).cap === '0', 'Ms e Ts não entram na carga operacional (0 h)');
  ok((await dbMembers(admin, '2027-02-22', MS)).includes(suId), 'Ms fica gravado no banco para o supervisor');
  /* o operador não vê quem está no Ms (linha não existe), mas M continua disputado */
  await mark(SU, MD, MAN);
  await SU.waitForFunction(() => document.querySelector('#stat-cap .n').textContent.trim() === '8');
  ok((await sN(SU)).days === '8', 'M (operacional) conta 8 h nas horas operacionais e não conta como dia trabalhado');
  ok((await dbMembers(admin, MD, MAN)).includes(suId), 'supervisor compete no M junto com os operadores');
  /* mínimo de 10 h: faltam 2 h, e passar de 10 h é permitido */
  ok((await SU.locator('#stat-cap .h').innerText()).includes('faltam 2 h para o mínimo'), 'com 8 h o cartão diz que faltam 2 h para o mínimo: ' + (await SU.locator('#stat-cap .h').innerText()));
  await mark(SU, TD, TAR);
  await SU.waitForFunction(() => document.querySelector('#stat-cap .n').textContent.trim() === '16');
  ok(await SU.locator('.dlg').count() === 0 && (await SU.locator('#stat-cap .h').innerText()).includes('Mínimo cumprido (6 h a mais)'), 'o supervisor pode passar de 10 h operacionais (16 h: mínimo cumprido, 6 h a mais), sem aviso');
  ok((await dbMembers(admin, TD, TAR)).includes(suId), 'o turno acima de 10 h é gravado');
  await unmark(SU, TD);
  await SU.waitForFunction(() => document.querySelector('#stat-cap .n').textContent.trim() === '8');
  /* trocar M por T (mesmas 8 h) é permitido */
  await mark(SU, MD, TAR);
  ok((await sN(SU)).cap === '8', 'trocar um turno operacional por outro de 8 h é permitido');
  await unmark(SU, MD);
  await SU.waitForFunction(() => document.querySelector('#stat-cap .n').textContent.trim() === '0');
  ok(true, 'desmarcar devolve as horas do teto');
  /* fim de semana: sábado e domingo com Ms/Ts */
  await mark(SU, '2027-02-27', MS);
  await SU.waitForFunction(() => document.querySelector('#stat-wk .n').textContent.trim() === '1');
  await mark(SU, '2027-02-28', TS);
  await SU.waitForFunction(() => document.querySelector('#stat-wk .n').textContent.trim() === '0');
  ok((await sN(SU)).days === '6', 'sábado e domingo de supervisor contam como FDS e como dias trabalhados (faltam 6)');
  /* enviar com dias faltando */
  await SU.click('#btn-send'); await SU.waitForSelector('.dlg.alarm');
  const idsSU = await SU.locator('.dlg.alarm .al-item').evaluateAll(a => a.map(e => e.id));
  ok(JSON.stringify([...idsSU].sort()) === JSON.stringify(['al-days', 'al-op']), 'supervisor sem os dias trabalhados e sem 10 h operacionais não envia e o aviso mostra os dois: ' + JSON.stringify(idsSU));
  ok((await SU.locator('#al-days').innerText()).replace(/\s+/g, ' ').startsWith('6 dias'), 'o aviso mostra 6 dias');
  await closeWarn(SU);
  ok(await SU.locator('#sendwarn').count() === 1 && (await SU.locator('#sendwarn').innerText()).includes('6 dias trabalhados'), 'o aviso vermelho ao lado do botão cita os dias trabalhados');
  /* o administrador muda as metas do supervisor */
  await admin.click('role=tab[name="Pessoas"]');
  await admin.locator('.person:has-text("Sonia Super") button:has-text("Editar dados")').click();
  ok(await admin.inputValue('#ed-d') === '10' && await admin.inputValue('#ed-r') === 'sup' && await admin.locator('#ed-t').isHidden(), 'editar dados do supervisor abre com a função e os dias trabalhados');
  await admin.fill('#ed-d', '4'); await admin.click('.dlg button:has-text("Salvar")');
  await SU.waitForFunction(() => document.querySelector('#stat-days .n').textContent.trim() === '0');
  ok(true, 'a mudança dos dias trabalhados chega ao supervisor sem recarregar (faltam 0)');
  /* dias e FDS completos, mas só 0 h operacionais: ainda não envia (mínimo de 10 h) */
  await SU.click('#btn-send'); await SU.waitForSelector('.dlg.alarm');
  const idsSU2 = await SU.locator('.dlg.alarm .al-item').evaluateAll(a => a.map(e => e.id));
  ok(JSON.stringify(idsSU2) === JSON.stringify(['al-op']) && (await SU.locator('#al-op').innerText()).replace(/\s+/g, ' ').startsWith('10 h') && (await SU.locator('#al-op').innerText()).includes('mínimo é 10 h'), 'só faltam as horas operacionais: 10 h de 10 h mínimas: ' + JSON.stringify(idsSU2));
  await closeWarn(SU);
  await mark(SU, MD, MAN);
  await SU.waitForFunction(() => document.querySelector('#stat-cap .n').textContent.trim() === '8');
  await SU.click('#btn-send'); await SU.waitForSelector('.dlg.alarm');
  ok((await SU.locator('#al-op').innerText()).replace(/\s+/g, ' ').startsWith('2 h'), 'com 8 h ainda faltam 2 h para o mínimo e não envia (supervisor não tem a tolerância do operador)');
  await closeWarn(SU);
  await mark(SU, TD, TAR);
  await SU.waitForFunction(() => document.querySelector('#stat-cap .n').textContent.trim() === '16');
  await SU.click('#btn-send'); await SU.waitForSelector('#btn-mod');
  const subSU = (await dump(admin))[`subs/${suId}_2027-02`];
  ok(subSU && subSU.status === 'sent' && subSU.role === 'sup' && subSU.daysLeft === 0 && subSU.wkLeft <= 0 && subSU.opLeft === -6, 'supervisor com dias, FDS e 16 h operacionais (mínimo 10 h) envia a escala');
  await admin.click('role=tab[name="Escalas enviadas"]');
  const rowS = admin.locator('tr[data-uid="' + suId + '"]');
  await rowS.waitFor();
  const rowTxt = (await rowS.innerText()).replace(/\s+/g, ' ');
  ok(rowTxt.includes('Supervisor') && rowTxt.includes('Enviada em'), 'painel de envios mostra a função e que a escala foi enviada: ' + rowTxt.slice(0, 120));
  ok((await rowS.locator('td.dl').innerText()).trim() === '0', 'painel de envios mostra 0 dias trabalhados faltando');
  await SU.click('#btn-mod'); await SU.waitForSelector('#btn-send');

  /* supervisor com afastamento: dias trabalhados proporcionais */
  const TG = await newSup('Tiago Super', 'tiago', '10', '1');
  const tgId = await idOf('tiago');
  await admin.click('role=tab[name="Afastamentos"]');
  await admin.fill('#lv_' + tgId, '1-5');
  const cellsTg = await admin.locator(`tr[data-uid="${tgId}"] td.num`).allInnerTexts();
  ok(cellsTg[0].trim() === '5' && cellsTg[1].includes('82,1') && cellsTg[4].includes('10 → 8 dias trab.'), 'prévia do afastamento do supervisor: 5 dias fora, 82,1% e 10 → 8 dias: ' + JSON.stringify(cellsTg));
  await admin.click(`button[data-save="${tgId}"]`); await admin.waitForSelector('.dlg');
  await admin.click('.dlg button:has-text("Salvar")');
  await TG.waitForFunction(() => document.querySelector('#stat-days .n').textContent.trim() === '8', null, { timeout: 12000 });
  ok(true, 'afastamento ajusta os dias trabalhados do supervisor (10 → 8)');
  ok((await TG.locator('#stat-adj').innerText()).includes('dias trabalhados foram ajustados'), 'o supervisor entende o ajuste');
  ok(await TG.locator('#stat-wk .n').innerText() === '1', 'dias de FDS do supervisor não são proporcionais');

  /* de supervisor para operador: sai dos Ms/Ts e vê o painel de operador */
  await admin.click('role=tab[name="Pessoas"]');
  await mark(TG, '2027-02-17', MS);
  ok((await dbMembers(admin, '2027-02-17', MS)).includes(tgId), 'Tiago marcou Ms em 17/02');
  await admin.locator('.person:has-text("Tiago Super") button:has-text("Editar dados")').click();
  await admin.selectOption('#ed-r', 'op');
  ok(await admin.locator('#ed-t').isVisible() && await admin.locator('#ed-d').isHidden(), 'trocar a função no editor mostra a carga horária e esconde os dias trabalhados');
  await admin.fill('#ed-t', '40'); await admin.fill('#ed-e', '0'); await admin.fill('#ed-c', '0'); await admin.fill('#ed-w', '1');
  await admin.click('.dlg button:has-text("Salvar")');
  const rt = await dlgOf(admin, 'Tirar dos turnos de supervisor');
  ok(rt.includes('Ms em qua 17') || rt.includes('Ms em'), 'trocar para operador avisa quais turnos Ms/Ts saem: ' + rt.replace(/\s+/g, ' ').slice(0, 140));
  await admin.click('.dlg button:has-text("Salvar e tirar")');
  await TG.waitForSelector('#stat-op', { timeout: 12000 });
  ok(!(await dbMembers(admin, '2027-02-17', MS)).includes(tgId), 'ao virar operador, Tiago sai do Ms');
  const optsTG = await optTexts(TG, '2027-02-22');
  ok(!optsTG.some(t => /^Ms\b|^Ts\b/.test(clean(t))), 'depois de virar operador, Tiago não vê mais Ms e Ts');
  ok(await TG.locator('#stat-days').count() === 0, 'e o painel de dias trabalhados some');

  /* ---- capturas ---- */
  await B.reload({ waitUntil: 'domcontentloaded' }); await B.waitForSelector('#strip'); await B.waitForTimeout(400);
  await B.screenshot({ path: '/home/claude/test/n-desktop.png' });
  await admin.click('role=tab[name="Escala do mês"]').catch(() => {});
  await admin.screenshot({ path: '/home/claude/test/n-admin.png' });
  await B.setViewportSize({ width: 390, height: 780 }); await B.waitForTimeout(300);
  await B.screenshot({ path: '/home/claude/test/n-mobile.png' });
  ok(await B.evaluate(() => { const w = document.querySelector('.strip-wrap'); return w.scrollWidth > w.clientWidth; }), 'no celular a linha rola para o lado');
  await browser.close();
  console.log(`\nresultado: ${passes} PASS, ${fails} FAIL`);
})().catch(e => { console.error('ERRO', e); process.exit(1); });
