// Fake do runtime do Claude: banco em IndexedDB (transações atômicas entre abas) + BroadcastChannel para avisar as outras abas.
(() => {
  const CFG = window.__MOCK || {};
  const bc = new BroadcastChannel('mockdb');
  const dbp = new Promise((res, rej) => { const r = indexedDB.open('mockdb', 1); r.onupgradeneeded = () => r.result.createObjectStore('docs'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  // uma transação; fn recebe o object store e pode usar await em pedidos do próprio IndexedDB
  const tx = async (mode, fn) => {
    const db = await dbp;
    return new Promise((res, rej) => {
      const t = db.transaction('docs', mode); const st = t.objectStore('docs'); let out;
      Promise.resolve(fn(st)).then(v => { out = v; }, e => { try { t.abort(); } catch {} rej(e); });
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('abort'));
    });
  };
  const listeners = new Set();
  const notify = () => listeners.forEach(f => f());
  const changed = () => { notify(); bc.postMessage(1); };
  bc.onmessage = notify;
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  const parent = p => p.split('/').slice(0, -1).join('/');
  const snapOf = (path, data) => ({ id: path.split('/').pop(), exists: data !== undefined, data: () => clone(data), metadata: { fromCache: false, hasPendingWrites: false } });
  const cmp = { '==': (a, b) => a === b, '>=': (a, b) => a >= b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '<': (a, b) => a < b };
  const readAll = () => tx('readonly', async st => { const keys = await req(st.getAllKeys()), vals = await req(st.getAll()); const o = {}; keys.forEach((k, i) => { if (!String(k).startsWith('lease:')) o[k] = vals[i]; }); return o; });
  window.__dbdump = readAll;
  // entrega só resultados mais novos que o último já entregue (evita respostas fora de ordem)
  const feed = (read, next) => { let seq = 0, last = 0; const f = async () => { const my = ++seq; const r = await read(); if (my < last) return; last = my; next(r); }; listeners.add(f); setTimeout(f, 20); return () => listeners.delete(f); };
  function mkQuery(col, filters = []) {
    const run = async () => {
      const d = await readAll();
      const docs = Object.keys(d).filter(k => parent(k) === col).sort().map(k => ({ k, v: d[k] }))
        .filter(({ v }) => filters.every(([f, op, val]) => v[f] !== undefined && cmp[op](v[f], val)));
      return { docs: docs.map(({ k, v }) => snapOf(k, v)), size: docs.length, empty: !docs.length, metadata: { fromCache: false } };
    };
    return {
      where: (f, op, v) => mkQuery(col, [...filters, [f, op, v]]),
      get: async () => run(),
      onSnapshot(next) { (window.__listened = window.__listened || []).push(col); return feed(run, next); },
    };
  }
  const slow = () => new Promise(r => setTimeout(r, 15));
  const db = {
    doc(path) {
      const read = async () => snapOf(path, (await readAll())[path]);
      return {
        id: path.split('/').pop(), path,
        get: async () => { await slow(); return read(); },
        set: async data => { await slow(); await tx('readwrite', st => req(st.put(clone(data), path))); changed(); },
        update: async data => { await tx('readwrite', async st => { const cur = await req(st.get(path)); await req(st.put({ ...(cur || {}), ...clone(data) }, path)); }); changed(); },
        delete: async () => { await tx('readwrite', st => req(st.delete(path))); changed(); },
        onSnapshot(next) { return feed(read, next); },
        acquire: async ({ holder, ttlMs }) => {
          await new Promise(r => setTimeout(r, 10));
          return tx('readwrite', async st => {
            const key = 'lease:' + path, cur = await req(st.get(key)), t = Date.now();
            if (cur && cur.exp > t && cur.holder !== holder) return { acquired: false, expiresAt: new Date(cur.exp).toISOString() };
            await req(st.put({ holder, exp: t + (ttlMs || 30000) }, key));
            return { acquired: true, holder };
          });
        },
      };
    },
    collection(path) { return Object.assign(mkQuery(path), { doc: id => db.doc(path + '/' + id) }); },
  };
  const user = {
    canEdit: async () => !!CFG.admin, isOwner: async () => !!CFG.admin,
    can: async () => CFG.canWrite === undefined ? true : CFG.canWrite,
    id: async () => 'viewer', me: async () => ({ id: 'viewer' }),
  };
  // AgentMail falso: registra as chamadas; CFG.mcpFail simula erro do envio, CFG.noMcp simula conta sem a capacidade
  const mcpCalls = (window.__mcpCalls = []);
  const mcp = {
    callTool: async (server, tool, input) => { mcpCalls.push({ server, tool, input: clone(input) }); await slow(); if (CFG.failTo && (input.to || []).includes(CFG.failTo)) throw Object.assign(new Error('destinatário recusado'), { code: 'tool_error' }); if (CFG.mcpFail) throw Object.assign(new Error('falha simulada'), { code: 'tool_error' }); return { payload: { messageId: 'm' + mcpCalls.length } }; },
    server: async () => { throw new Error('não usado'); },
  };
  window.claude = { use: async name => name === 'db' ? db : name === 'user' ? user : name === 'mcp' ? (CFG.noMcp ? null : mcp) : null };
})();
