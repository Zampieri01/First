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

  /* cadastro do supervisor */
  const newSup = async (nome, lg, dias, fds, numero) => {
    await admin.click('role=tab[name="Pessoas"]');
    ok(await admin.locator('#pd').isHidden() && await admin.locator('#ph').isVisible(), 'formulário começa como Operador (carga horária visível, dias trabalhados escondido)');
    await admin.fill('#pn', nome); await admin.fill('#pl', lg); await admin.fill('#pp', '1234');
    await admin.selectOption('#pr', 'sup');
    ok(await admin.locator('#pd').isVisible() && await admin.locator('#ph').isHidden(), 'Supervisor: aparece "Dias trabalhados" e some a carga horária');
    await admin.fill('#pd', dias); await admin.fill('#pw', fds); if (numero != null) await admin.fill('#pnum', String(numero));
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

  /* ================= ESCALA GERAL, EXCEL E MINHA ESCALA ================= */
  const RED_ = 'rgb(211, 32, 47)', WE_ = 'rgb(255, 232, 168)', WHITE_ = 'rgb(255, 255, 255)';
  const SB = await newSup('Bia Super', 'bia', '0', '0', 5);
  const SA = await newSup('Ana Super', 'ana', '0', '0', 20);
  const OD = await newUser('Dora Oper', 'dora', '7', '0', '0', '0');
  const OG = await newUser('Gil Oper', '07', '7', '0', '0', '0');
  const OC = await newUser('Caio Oper', 'caio', '7', '0', '0', '0');
  const OE = await newUser('Eva Oper', 'eva', '7', '0', '0', '0');
  const OF = await newUser('Fred Pend', 'fred', '7', '0', '0', '0');
  const ids = {}; for (const lg of ['bia', 'ana', 'dora', '07', 'caio', 'eva', 'fred']) ids[lg] = await idOf(lg);
  const setNum = async (nome, n) => {
    await admin.click('role=tab[name="Pessoas"]');
    await admin.locator(`.person:has-text("${nome}") button:has-text("Editar dados")`).click();
    await admin.fill('#ed-n', String(n)); await admin.click('.dlg button:has-text("Salvar")');
    await admin.waitForSelector(`.person:has-text("${nome}"):has-text("nº ${n}")`);
  };
  await setNum('Dora Oper', 2); await setNum('Caio Oper', 30);
  ok((await admin.locator('.person:has-text("Bia Super") .lg').innerText()).includes('nº 5'), 'o número cadastrado no cadastro aparece na lista de pessoas (nº 5)');
  /* número inválido */
  await admin.locator('.person:has-text("Eva Oper") button:has-text("Editar dados")').click();
  await admin.fill('#ed-n', 'abc'); await admin.click('.dlg button:has-text("Salvar")');
  await admin.waitForSelector('text=O número da pessoa precisa ser inteiro');
  ok(await admin.inputValue('#ed-n') === 'abc', 'número inválido: avisa e reabre a janela com o que foi digitado');
  await admin.click('.dlg button:has-text("Cancelar")');
  const numDoc = (await dump(admin))['users/' + ids.dora];
  ok(numDoc.num === 2 && (await dump(admin))['users/' + ids.bia].num === 5 && (await dump(admin))['users/' + ids.eva].num === undefined, 'o número fica gravado em users (nº 2, nº 5) e quem não tem fica sem');

  const D = n => '2027-02-' + String(n).padStart(2, '0');
  const sendP = async p => { await p.click('#btn-send'); await p.waitForSelector('#btn-mod'); };
  const needYes = async (p, d) => { await p.locator(`.day[data-d="${d}"] button.nec`).click(); await p.waitForSelector('.dlg:has-text("Marcar como necessidade")'); await p.click('.dlg button:has-text("Sim, manter")'); await p.waitForFunction(d => { const b = document.querySelector(`.day[data-d="${d}"] button.nec`); return b && b.classList.contains('on') && !document.querySelector(`.day[data-d="${d}"] .face.busy`); }, d, { timeout: 8000, polling: 100 }); };
  /* Bia (supervisora, nº 5): Ms, M (necessidade), T, Ms no sábado */
  await mark(SB, D(9), MS); await mark(SB, D(10), MAN); await needYes(SB, D(10)); await mark(SB, D(11), TAR); await mark(SB, D(13), MS);
  await sendP(SB);
  /* Ana (supervisora, nº 20): T, M, Ts no domingo */
  await mark(SA, D(9), TAR); await mark(SA, D(12), MAN); await mark(SA, D(14), TS);
  await sendP(SA);
  /* Dora (operadora, nº 2): MP com necessidade só no P, e um F */
  await mark(OD, D(12), MAN + '+' + NOI);
  await OD.locator(`.day[data-d="${D(12)}"] button.nec`).click(); await OD.waitForSelector('.dlg:has-text("Qual turno")'); await OD.click(`.choices button[data-v="${NOI}"]`);
  await OD.waitForFunction(d => document.querySelector(`.day[data-d="${d}"] button.nec`).classList.contains('on') && !document.querySelector(`.day[data-d="${d}"] .face.busy`), D(12), { timeout: 8000, polling: 100 });
  await mark(OD, D(15), 's_folga');
  await sendP(OD);
  /* Gil (login 07, sem número cadastrado), Caio (nº 30), Eva (sem nada) */
  await mark(OG, D(8), MAN); await sendP(OG);
  await mark(OC, D(9), NOI); await sendP(OC);
  await sendP(OE);
  /* Fred marca, mas não envia */
  await mark(OF, D(16), MAN);

  await admin.click('role=tab[name="Escala geral"]');
  await admin.waitForSelector('#geraltbl');
  const names = async () => admin.locator('#geraltbl tbody tr[data-uid] th.c-nm').evaluateAll(a => a.map(e => e.textContent));
  const want6 = ['Bia Super', 'Ana Super', 'Dora Oper', 'Gil Oper', 'Caio Oper', 'Eva Oper'];
  let got = await names();
  ok(JSON.stringify(got) === JSON.stringify(want6), 'supervisores primeiro (nº 5, nº 20); depois operadores por número (2, login 07, 30) e quem não tem número por último: ' + JSON.stringify(got));
  ok(JSON.stringify(await admin.locator('#geraltbl tr.sec td').evaluateAll(a => a.map(e => e.textContent))) === JSON.stringify(['Supervisores', 'Operadores']), 'a grade tem as faixas "Supervisores" e "Operadores"');
  ok(JSON.stringify(await admin.locator('#geraltbl tbody tr[data-uid] td.c-num').evaluateAll(a => a.map(e => e.textContent))) === JSON.stringify(['5', '20', '2', '7', '30', '']), 'coluna Nº: número cadastrado, login numérico como número, em branco sem nenhum');
  ok(!got.includes('Fred Pend') && (await admin.locator('#geralpend').innerText()).includes('Fred Pend'), 'quem não enviou (Fred) fica fora da grade e aparece na lista de pendentes');
  ok((await admin.locator('#geralsum').innerText()).startsWith('6 de ') && (await admin.locator('#geralsum').innerText()).includes('pessoas enviaram'), 'resumo: 6 pessoas enviaram');
  const hd = await admin.locator('#geraltbl thead tr:nth-child(1) th.dn').evaluateAll(a => a.map(e => [e.textContent, e.classList.contains('we')]));
  ok(hd.length === 28 && JSON.stringify(hd.filter(x => x[1]).map(x => x[0])) === JSON.stringify(['6', '7', '13', '14', '20', '21', '27', '28']), 'cabeçalho com 28 dias e fim de semana marcado (6, 7, 13, 14, 20, 21, 27, 28)');
  const dw = await admin.locator('#geraltbl thead tr:nth-child(2) th.dw').evaluateAll(a => a.slice(0, 7).map(e => e.textContent));
  ok(JSON.stringify(dw) === JSON.stringify(['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']), 'segunda linha do cabeçalho tem os dias da semana: ' + JSON.stringify(dw));
  const cell = async (lg, n) => admin.locator(`#geraltbl tr[data-uid="${ids[lg]}"] td[data-d="${D(n)}"]`).evaluate(e => ({ t: e.textContent, we: e.classList.contains('we'), bg: getComputedStyle(e).backgroundColor, sp: [...e.children].map(c => [c.textContent, getComputedStyle(c).color, c.classList.contains('need')]) }));
  let c = await cell('bia', 9);
  ok(c.t === 'Ms' && c.sp[0][1] === 'rgb(17, 17, 17)' && c.bg === WHITE_ && !c.we, 'Bia dia 9: "Ms", letra preta, fundo branco (dia útil)');
  c = await cell('bia', 10);
  ok(c.t === 'M' && c.sp[0][1] === RED_ && c.sp[0][2], 'Bia dia 10: "M" em vermelho (pediu necessidade)');
  c = await cell('bia', 13);
  ok(c.t === 'Ms' && c.we && c.bg === WE_, 'Bia dia 13 (sábado): fundo diferente do dia útil');
  c = await cell('ana', 14);
  ok(c.t === 'Ts' && c.we && c.bg === WE_, 'Ana dia 14 (domingo): "Ts" no fundo de fim de semana');
  c = await cell('dora', 12);
  ok(c.t === 'MP' && JSON.stringify(c.sp.map(x => [x[0], x[1] === RED_])) === JSON.stringify([['M', false], ['P', true]]), 'Dora dia 12: "MP" com só o P em vermelho: ' + JSON.stringify(c.sp));
  c = await cell('dora', 13); ok(c.t === 'X' && c.we, 'Dora dia 13: X depois do P, em sábado');
  c = await cell('dora', 15); ok(c.t === 'F', 'Dora dia 15: F (pedido de folga)');
  c = await cell('caio', 9); ok(c.t === 'P', 'Caio dia 9: P');
  c = await cell('caio', 10); ok(c.t === 'X', 'Caio dia 10: X de descanso depois do P');
  c = await cell('07', 8); ok(c.t === 'M', 'Gil (login 07) dia 8: M');
  c = await cell('eva', 20); ok(c.t === '' && c.we, 'dia sem nada fica em branco (fim de semana colorido)');
  ok(await admin.locator(`#geraltbl td[data-d="${D(16)}"]:has-text("M")`).count() === 0, 'o M do Fred (que não enviou) não aparece');
  ok(await admin.locator('#geraltbl').evaluate(t => getComputedStyle(t).backgroundColor === 'rgb(255, 255, 255)'), 'fundo da grade é branco');

  /* Excel */
  const [dl] = await Promise.all([admin.waitForEvent('download'), admin.click('#btn-xlsx')]);
  ok(dl.suggestedFilename() === 'escala-2027-02.xlsx', 'baixa "escala-2027-02.xlsx"');
  await dl.saveAs('/tmp/escala-test.xlsx');
  const py = `
import openpyxl, sys
wb = openpyxl.load_workbook('/tmp/escala-test.xlsx', rich_text=True)
ws = wb.active
assert ws.title == 'Fevereiro de 2027', ws.title
assert ws.freeze_panes == 'D3', ws.freeze_panes
assert [ws.cell(1, i).value for i in (1, 2, 3, 4, 31)] == ['Nº', 'Nome', 'Função', 1, 28]
assert [ws.cell(2, i).value for i in (4, 5, 9, 10)] == ['seg', 'ter', 'sáb', 'dom']
names = [ws.cell(r, 2).value for r in range(3, 9)]
assert names == ['Bia Super', 'Ana Super', 'Dora Oper', 'Gil Oper', 'Caio Oper', 'Eva Oper'], names
assert [ws.cell(r, 1).value for r in range(3, 9)] == [5, 20, 2, None, 30, None] or [ws.cell(r, 1).value for r in range(3, 9)] == [5, 20, 2, 7, 30, None]
assert [ws.cell(r, 3).value for r in range(3, 9)] == ['Supervisor'] * 2 + ['Operador'] * 4
assert ws.max_row == 8, ws.max_row
def txt(c):
    v = c.value
    return v if isinstance(v, str) or v is None else ''.join(x if isinstance(x, str) else x.text for x in v)
assert txt(ws.cell(3, 3 + 9)) == 'Ms'
assert txt(ws.cell(3, 3 + 10)) == 'M'
assert txt(ws.cell(5, 3 + 12)) == 'MP' and txt(ws.cell(5, 3 + 13)) == 'X' and txt(ws.cell(5, 3 + 15)) == 'F'
assert txt(ws.cell(7, 3 + 9)) == 'P' and txt(ws.cell(7, 3 + 10)) == 'X'
assert ws.cell(8, 3 + 20).value is None
# vermelho só onde há necessidade
v = ws.cell(3, 3 + 10).value
assert not isinstance(v, str)
cols = [(x.text, x.font.color.rgb if x.font and x.font.color else None) for x in v if not isinstance(x, str)]
assert cols == [('M', 'FFD3202F')], cols
v = ws.cell(5, 3 + 12).value
cols = [(x.text, x.font.color.rgb) for x in v if not isinstance(x, str)]
assert cols == [('M', 'FF000000'), ('P', 'FFD3202F')], cols
# fim de semana com cor
assert ws.cell(1, 3 + 6).fill.fgColor.rgb == 'FFFFD978' and ws.cell(1, 3 + 5).fill.fgColor.rgb == 'FFE7E9ED'
assert ws.cell(3, 3 + 6).fill.fgColor.rgb == 'FFFFE8A8' and ws.cell(3, 3 + 5).fill.fill_type is None
print('XLSX-OK')
`;
  let pyOut = ''; try { pyOut = require('child_process').execFileSync('python3', ['-c', py], { encoding: 'utf8' }); } catch (e) { pyOut = 'ERRO ' + (e.stderr || e.message); }
  ok(pyOut.trim() === 'XLSX-OK', 'a planilha baixada abre no openpyxl com ordem, cores, necessidade em vermelho, fim de semana colorido e painel congelado: ' + pyOut.slice(0, 300));
  /* abre no LibreOffice (arquivo válido) */
  let lo = ''; try { require('child_process').execFileSync('soffice', ['--headless', '--convert-to', 'csv', '--outdir', '/tmp/xl', '/tmp/escala-test.xlsx'], { encoding: 'utf8', timeout: 90000 }); lo = require('fs').readFileSync('/tmp/xl/escala-test.csv', 'utf8'); } catch (e) { lo = 'ERRO ' + e.message; }
  ok(lo.split('\n')[2] && lo.split('\n')[2].startsWith('5,Bia Super,Supervisor,') && lo.includes('MP'), 'o LibreOffice abre a planilha e lê as linhas: ' + lo.split('\n')[2]);

  /* copiar linhas */
  await admin.evaluate(() => { window.__clip = ''; navigator.clipboard.writeText = async t => { window.__clip = t; }; });
  await admin.click('#btn-copy');
  let copied = '';
  try { await admin.waitForSelector('#copytxt', { timeout: 2500 }); copied = await admin.inputValue('#copytxt'); await admin.click('.dlg button:has-text("Cancelar")'); }
  catch (e) { copied = await admin.evaluate(() => window.__clip); }
  const lines = copied.split('\n'); console.log('DEBUG copiado:', lines.length, lines.map(l => l.split('\t').length).join(','), JSON.stringify(lines[0]).slice(0, 200));
  ok(lines.length === 6 && lines.every(l => l.split('\t').length === 31) && lines[0].startsWith('5\tBia Super\tSupervisor\t') && lines[0].split('\t')[3 + 8] === 'Ms' && lines[2].split('\t')[3 + 11] === 'MP', 'copiar linhas: 6 linhas com 31 colunas separadas por tabulação (Nº, Nome, Função e 28 dias)');

  /* atualização ao vivo: Fred envia e a linha aparece depois dos outros sem número */
  await sendP(OF);
  await admin.waitForFunction(() => document.querySelectorAll('#geraltbl tbody tr[data-uid]').length === 7);
  got = await names(); console.log('DEBUG apos Fred:', JSON.stringify(got), await admin.locator('#geralpend').count());
  ok(got[6] === 'Fred Pend' && !(await admin.locator('#geralpend').innerText()).includes('Fred'), 'quando o Fred envia, a linha entra na grade ao vivo (por último, sem número) e some dos pendentes');
  /* o administrador muda o número e a ordem muda */
  await setNum('Eva Oper', 1);
  await admin.click('role=tab[name="Escala geral"]'); await admin.waitForSelector('#geraltbl');
  got = await names();
  ok(got[2] === 'Eva Oper' && JSON.stringify(got.slice(0, 2)) === JSON.stringify(['Bia Super', 'Ana Super']), 'dar o número 1 à Eva a coloca no topo dos operadores');
  /* mês sem envios */
  await admin.click('button[aria-label="Próximo mês"]');
  await admin.waitForSelector('#geralsum:has-text("Ninguém enviou")');
  ok(await admin.locator('#btn-xlsx').isDisabled() && await admin.locator('#geraltbl').count() === 0, 'mês sem escalas enviadas: aviso e botões desligados');
  await admin.click('button[aria-label="Mês anterior"]'); await admin.waitForSelector('#geraltbl');

  /* ===== Minha escala (usuário) ===== */
  { const lgO = (await OD.locator('.legend').innerText()).replace(/\s+/g, ' '), lgS = (await SB.locator('.legend').innerText()).replace(/\s+/g, ' ');
    ok(!/meta/i.test(lgO) && /M \d\d:\d\d – \d\d:\d\d · 8(?! h)/.test(lgO) && /P 22:00 – 06:00 · 8/.test(lgO), 'legenda do operador sem "meta": ' + lgO.slice(0, 110));
    ok(!/meta/i.test(lgS) && /Ms \d\d:\d\d – \d\d:\d\d · supervisor, conta por dia trabalhado/.test(lgS) && /M \d\d:\d\d – \d\d:\d\d · 8/.test(lgS), 'legenda do supervisor sem "meta": ' + lgS.slice(0, 160)); }
  ok(await SB.locator('#btn-mine').isVisible() && await SB.locator('#btn-mod').isVisible(), 'depois de enviar aparecem "Minha escala" e "Modificar"');
  ok(await SB.locator('#btn-mine').count() === 1 && await OD.locator('#btn-mine').count() === 1, 'cada usuário que enviou tem o botão');
  await SB.click('#btn-mine'); await SB.waitForSelector('#myscale');
  const rowsMs = await SB.locator('#myscale .ms-row').evaluateAll(a => a.map(e => [e.dataset.d, e.innerText.replace(/\s+/g, ' ').trim(), e.classList.contains('we'), !!e.querySelector('.ms-sh.need')]));
  ok(JSON.stringify(rowsMs.map(r => r[0])) === JSON.stringify([D(9), D(10), D(11), D(13)]), 'Minha escala lista na vertical só os dias escolhidos: ' + JSON.stringify(rowsMs.map(r => r[0])));
  ok(/^Ter 09\/02/i.test(rowsMs[0][1]) && rowsMs[0][1].includes('Ms') && /\d\d:\d\d–\d\d:\d\d/.test(rowsMs[0][1]), 'cada linha mostra o dia da semana, a data, o turno e o horário: ' + rowsMs[0][1]);
  ok(rowsMs[1][3] && rowsMs[1][1].includes('necessidade') && !rowsMs[0][3], 'a necessidade aparece marcada só no dia 10');
  ok(rowsMs[3][2] && !rowsMs[0][2], 'fim de semana tem fundo diferente na lista');
  await SB.click('#ms-close'); await SB.waitForSelector('#myscale', { state: 'detached' });
  ok(await SB.locator('#btn-mod').isVisible() && (await dump(admin))[`subs/${ids.bia}_2027-02`].status === 'sent', 'ver a escala não reabre a escala: continua enviada');
  await OD.click('#btn-mine'); await OD.waitForSelector('#myscale');
  const rowsD = await OD.locator('#myscale .ms-row').evaluateAll(a => a.map(e => [e.dataset.d, e.innerText.replace(/\s+/g, ' ').trim()]));
  ok(JSON.stringify(rowsD.map(r => r[0])) === JSON.stringify([D(12), D(15)]) && rowsD[0][1].includes('M') && rowsD[0][1].includes('P') && rowsD[1][1].includes('pedido de folga'), 'operadora: MP no dia 12 e F no dia 15, sem listar o X: ' + JSON.stringify(rowsD));
  await OD.keyboard.press('Escape'); await OD.waitForSelector('#myscale', { state: 'detached' });
  await OD.screenshot({ path: '/tmp/shot-user-sent.png' });
  await admin.screenshot({ path: '/tmp/shot-geral.png', fullPage: true });

  await browser.close();
  console.log(`\nresultado: ${passes} PASS, ${fails} FAIL`);
})().catch(e => { console.error('ERRO', e.message); process.exit(1); });