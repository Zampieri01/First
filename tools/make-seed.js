// Gera a semente da demonstração (demo/seed.json): pessoas e turnos INVENTADOS para fevereiro de 2027.
// Os dados são montados em código e depois cada pessoa "envia a escala" pela própria tela do app,
// então os números gravados (horas, metas, avisos) são os que o app realmente calcula.
//
// Uso (a partir da raiz do repositório, com o servidor estático rodando):
//   python3 -m http.server 8765 &
//   node tools/make-seed.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const nodeCrypto = require('crypto');

const URL = process.env.APP_URL || 'http://localhost:8765/app/index.html';
const OUT = path.join(__dirname, '..', 'demo', 'seed.json');
const mockSrc = fs.readFileSync(path.join(__dirname, '..', 'tests', 'mock.js'), 'utf8');
const PASSWORD = 'demo1234';

// mesmo esquema do app: PBKDF2-SHA256, 120000 voltas, sal de 16 bytes, tudo em base64
function cred(pw) {
  const salt = nodeCrypto.randomBytes(16);
  const hash = nodeCrypto.pbkdf2Sync(Buffer.from(pw, 'utf8'), salt, 120000, 32, 'sha256');
  return { salt: salt.toString('base64'), hash: hash.toString('base64'), iter: 120000 };
}

const SH = {
  M: { id: 's_manha', name: 'M', color: '1', start: '06:00', end: '13:30', quota: 4, h: 7.5 },
  T: { id: 's_tarde', name: 'T', color: '2', start: '13:00', end: '20:30', quota: 4, h: 7.5 },
  P: { id: 's_noite', name: 'P', color: '3', start: '20:00', end: '06:00', quota: 3, h: 10 },
  R: { id: 's_reforco', name: 'R', color: '4', start: '17:00', end: '23:00', quota: 2, dq: { 0: 1, 6: 0 }, h: 6 },
  Ms: { id: 's_sup_m', name: 'Ms', color: '8', start: '06:00', end: '13:30', quota: 1, sup: true },
  Ts: { id: 's_sup_t', name: 'Ts', color: '8', start: '13:00', end: '20:30', quota: 1, sup: true },
};
const shiftsCfg = Object.values(SH).map(({ h, ...s }) => s);

const OPS = ['Ana Souza', 'Bruno Lima', 'Carla Dias', 'Diego Rocha', 'Elisa Prado', 'Fábio Nunes', 'Gabi Torres', 'Heitor Melo', 'Isabela Cruz', 'João Pires', 'Karen Alves', 'Lucas Faria'];
const SUPS = ['Marina Costa', 'Nelson Braga'];
const login = n => n.split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const NOTES = {
  ana: 'Prefiro manhãs, mas posso cobrir tardes se precisar.',
  bruno: 'Compromisso pessoal no dia 20: preciso estar de folga.',
  carla: 'Curso de inglês às terças à noite. Evitar P na véspera.',
  diego: '',
  elisa: 'Se der, quero um fim de semana inteiro de folga.',
  fabio: '',
  heitor: 'Aceito reforço (R) em qualquer dia útil.',
  joao: '',
  marina: 'Reunião de planejamento na primeira semana, tarde livre.',
  nelson: '',
};
const SEND = Object.keys(NOTES);

const date = d => `2027-02-${String(d).padStart(2, '0')}`;
const wd = d => d % 7; // 1/fev/2027 é segunda-feira: 0 = domingo ... 6 = sábado
const quotaOn = (s, d) => (s.dq && s.dq[wd(d)] !== undefined ? s.dq[wd(d)] : s.quota);

function build() {
  const users = [], assign = new Map(); // `${d}_${shift}` -> [uidIdx]
  const work = new Map(); // login -> Map(d -> shiftName)
  const count = new Map();
  const put = (lg, d, s) => {
    const k = d + '_' + s;
    if ((count.get(k) || 0) >= quotaOn(SH[s], d)) return false;
    count.set(k, (count.get(k) || 0) + 1);
    if (!work.has(lg)) work.set(lg, new Map());
    work.get(lg).set(d, s);
    return true;
  };
  OPS.forEach((nm, i) => {
    const lg = login(nm), g = i % 3;
    for (let d = 1; d <= 28; d++) {
      if (g === 0 && (d + i) % 7 < 4) put(lg, d, i === 3 && wd(d) === 5 ? 'R' : 'M');
      if (g === 1 && (d + 2 * i) % 7 < 4) put(lg, d, i === 4 && wd(d) === 5 ? 'R' : 'T');
      if (g === 2 && (d + i) % 7 < 3) put(lg, d, 'P');
    }
  });
  // supervisores: Ms nos dias ímpares, Ts nos pares, e dois reforços (R) cada um nos dias em que não têm Ms/Ts
  for (let d = 1; d <= 28; d++) put(d % 2 ? 'marina' : 'nelson', d, d % 2 ? 'Ms' : 'Ts');
  for (const d of [4, 18]) put('marina', d, 'R');
  for (const d of [3, 17]) put('nelson', d, 'R');
  return { work, count, put };
}

(async () => {
  const { work, count, put } = build();
  // um turno acima da meta (de propósito, para mostrar o alerta): enche o P de um dia útil até a meta
  // com gente que está de folga na véspera e no dia seguinte, e coloca o Heitor por último, acima da meta
  const over = { lg: 'heitor', d: 0 };
  const free = (lg, d) => !work.get(lg).has(d - 1) && !work.get(lg).has(d) && !work.get(lg).has(d + 1);
  for (let d = 9; d <= 20 && !over.d; d++) {
    if (wd(d) === 0 || wd(d) === 6 || !free(over.lg, d)) continue;
    const cand = OPS.map(login).filter(lg => lg !== over.lg && free(lg, d));
    let n = count.get(d + '_P') || 0;
    const add = [];
    for (const lg of cand) { if (n >= SH.P.quota) break; add.push(lg); n++; }
    if (n < SH.P.quota) continue;
    for (const lg of add) put(lg, d, 'P');
    over.d = d;
  }
  if (!over.d) throw new Error('não achei dia para o turno acima da meta');
  work.get(over.lg).set(over.d, 'P');
  console.log('turno acima da meta de propósito:', over.lg, 'dia', over.d);

  // F (folga): alguns pedidos, em dias sem turno
  const FOLGAS = { bruno: [20, 21], elisa: [13, 14], carla: [10], diego: [24, 25, 26] };
  for (const [lg, ds] of Object.entries(FOLGAS)) for (const d of ds) work.get(lg).delete(d); // a folga pedida tira o turno desse dia
  // NEC (necessidade): marcada em turnos já existentes
  const firstDays = (lg, n) => [...work.get(lg).keys()].filter(d => d >= 8 && !(lg === over.lg && d === over.d)).sort((a, b) => a - b).slice(0, n);
  const NEC = { ana: firstDays('ana', 2), carla: firstDays('carla', 1) };

  const hoursOf = lg => [...work.get(lg).values()].reduce((a, s) => a + (SH[s].h || 0), 0);
  const wkOf = lg => [...work.get(lg).keys()].filter(d => wd(d) === 0 || wd(d) === 6).length;

  const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  async function newPage() {
    const p = await ctx.newPage();
    await p.addInitScript('window.__MOCK={admin:true};');
    await p.addInitScript(mockSrc);
    p.on('pageerror', e => console.log('[pageerror]', e.message));
    await p.goto(URL, { waitUntil: 'domcontentloaded' });
    return p;
  }
  const admin = await newPage();
  await admin.waitForSelector('#login');

  // ---- documentos iniciais ----
  const docs = {};
  docs['config/admin'] = { login: 'admin', ...cred(PASSWORD) };
  docs['config/access'] = { open: true, months: ['2027-02'], updatedAt: Date.now() };
  docs['config/main'] = { shifts: shiftsCfg, updatedAt: Date.now() };
  docs['alerts/main'] = { to: 'alertas@example.com', from: 'escala@example.com', sent: {}, notified: {} };
  const ids = {};
  const all = [...OPS.map((n, i) => ({ n, sup: false, i })), ...SUPS.map((n, i) => ({ n, sup: true, i }))];
  for (const { n, sup, i } of all) {
    const lg = login(n), id = 'u_' + lg;
    ids[lg] = { id, name: n };
    // e-mail fictício (domínio reservado example.com); Lucas e Karen ficam sem e-mail de propósito, para a demonstração mostrar esse caso
    if (!['lucas', 'karen'].includes(lg)) docs['contacts/' + id] = { email: lg + '@example.com', updatedAt: Date.now() };
    const base = { name: n, login: lg, ...cred(PASSWORD), createdAt: Date.now(), mustChange: false, pwv: 1, num: i + 1 };
    if (sup) docs['users/' + id] = { ...base, role: 'sup', sDays: 14, wkDays: 4 };
    else {
      const h = hoursOf(lg), ead = i % 4 === 0 ? 8 : 0, comp = i === 5 ? 12 : 0;
      docs['users/' + id] = { ...base, role: 'op', hTotal: Math.ceil(h) + ead + comp, hEad: ead, hComp: comp, wkDays: Math.min(4, wkOf(lg)) };
    }
  }
  // turnos: um documento por dia e turno
  let ts = 1797000000000;
  const slots = new Map();
  const addMember = (d, sid, lg, extra = {}) => {
    const k = `slots/${date(d)}_${sid}`;
    if (!slots.has(k)) slots.set(k, { date: date(d), shiftId: sid, members: {} });
    slots.get(k).members[ids[lg].id] = { name: ids[lg].name, ts: (ts += 1000), ...extra };
  };
  const orderLg = [...OPS, ...SUPS].map(login);
  for (let d = 1; d <= 28; d++) for (const lg of orderLg) {
    const s = work.get(lg) && work.get(lg).get(d); if (!s) continue;
    const need = NEC[lg] && NEC[lg].includes(d) ? { need: true } : {};
    addMember(d, SH[s].id, lg, lg === over.lg && d === over.d ? { ts: 1797900000000 } : need);
  }
  for (const [lg, ds] of Object.entries(FOLGAS)) for (const d of ds) { if (work.get(lg).has(d)) throw new Error('F em dia de turno: ' + lg + d); addMember(d, 's_folga', lg); }
  // todos os dias do mês existem como documento vazio quando ninguém marcou (como no app)
  for (const [k, v] of slots) docs[k] = v;
  await admin.evaluate(async docs => {
    const db = await window.claude.use('db');
    for (const [k, v] of Object.entries(docs)) await db.doc(k).set(v);
  }, docs);
  console.log('documentos semeados:', Object.keys(docs).length);

  // ---- cada pessoa envia a escala pela tela ----
  for (const lg of SEND) {
    const p = await newPage();
    await p.waitForSelector('#login');
    // a tela pode abrir antes de a lista de pessoas chegar do banco: tenta de novo se o login falhar
    let entrou = false;
    for (let t = 0; t < 4 && !entrou; t++) {
      await p.waitForTimeout(t ? 2000 : 800);
      await p.fill('#login', lg); await p.fill('#senha', PASSWORD); await p.click('form.login button[type=submit]');
      entrou = await p.waitForSelector('#btn-send', { timeout: 6000 }).then(() => true).catch(() => false);
    }
    if (!entrou) { console.log(lg, 'não entrou. Tela:', (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 500)); throw new Error('login de ' + lg); }
    if (NOTES[lg]) { await p.fill('#monthnote', NOTES[lg]); await p.waitForTimeout(1200); }
    // espera os turnos chegarem do banco antes de enviar; se o aviso aparecer por isso, volta e tenta de novo
    let r = '';
    for (let t = 0; t < 3; t++) {
      await p.waitForTimeout(2500);
      await p.click('#btn-send');
      r = await Promise.race([
        p.waitForSelector('#btn-mod', { timeout: 15000 }).then(() => 'ok'),
        p.waitForSelector('.dlg.alarm', { timeout: 15000 }).then(async () => 'ALERTA: ' + (await p.locator('.dlg.alarm').innerText()).replace(/\s+/g, ' ').slice(0, 400)),
      ]).catch(e => 'ERRO ' + e.message);
      if (r === 'ok') break;
      await p.locator('.dlg.alarm button').last().click().catch(() => {});
    }
    console.log(lg.padEnd(8), r);
    await p.close();
  }

  const dump = await admin.evaluate(() => window.__dbdump());
  const seed = {};
  for (const [k, v] of Object.entries(dump)) if (!k.startsWith('pw/')) seed[k] = v;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(seed));
  console.log('seed.json:', Object.keys(seed).length, 'documentos,', fs.statSync(OUT).size, 'bytes');
  console.log('subs enviadas:', Object.values(seed).filter(v => v && v.status === 'sent').length);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
