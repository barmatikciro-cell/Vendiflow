// app.js - VendiFlow v2.2 (puro JS) — listino prezzi per cliente + avvisi scadenze (Van + Distributori) + popup all’avvio

// ============ Utils ============ //
const $  = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const todayISO = () => new Date().toISOString().slice(0,10);
const uuid = () =>
  (typeof crypto !== "undefined" && crypto.randomUUID)
    ? crypto.randomUUID()
    : (Math.random().toString(36).slice(2,10) + Math.random().toString(36).slice(2,10));
const onlyDigits = s => (s||"").replace(/\D/g,"");
const fmtEUR = n => '€ ' + (Number(n)||0).toFixed(2).replace('.',',');

function safeFocus(selOrEl, {select=false, delay=120} = {}){
  const el = typeof selOrEl === 'string' ? document.querySelector(selOrEl) : selOrEl;
  if(!el) return;
  const go = () => { el.focus({preventScroll:true}); if(select && ('select' in el)) el.select(); };
  if (delay) setTimeout(go, delay); else { requestAnimationFrame(go); setTimeout(go, 50); }
}

// ============ Scanner wedge focus ============ //
let __ACTIVE_BARCODE_INPUT = null;
function markBarcodeTarget(inputEl){
  __ACTIVE_BARCODE_INPUT = inputEl || null;
  if (!inputEl) return;
  inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); } });
}
(function keyboardScannerSupport(){
  let buf = "", last = 0;
  const GAP_MS = 40, MIN_LEN = 5;
  window.addEventListener("keydown", (e) => {
    const now = Date.now(), gap = now - last; last = now;
    const el = document.activeElement;
    const isTyping = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
    if (isTyping && el !== __ACTIVE_BARCODE_INPUT) return;
    if (e.key.length === 1) { if (gap > GAP_MS) buf = ""; buf += e.key; return; }
    if (e.key === "Enter") {
      if (buf.length >= MIN_LEN && __ACTIVE_BARCODE_INPUT) {
        __ACTIVE_BARCODE_INPUT.focus();
        __ACTIVE_BARCODE_INPUT.value = buf;
        __ACTIVE_BARCODE_INPUT.dispatchEvent(new Event("input", { bubbles:true }));
        if (navigator.vibrate) navigator.vibrate(20);
      }
      buf = "";
      e.preventDefault(); e.stopPropagation();
    }
  }, true);
})();

// ============ Mini dialog ============ //
function ensureDialog(){
  if(document.querySelector('#dlg')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = `<dialog id="dlg"><form method="dialog" style="min-width:320px;max-width:720px">
    <h3 id="dlg-title" style="margin:0 0 8px">Dialog</h3>
    <div id="dlg-body"></div>
    <div class="row" style="margin-top:12px;gap:8px">
      <button class="btn-ghost" value="cancel">Annulla</button>
      <button id="dlg-ok" class="btn-primary" value="ok">OK</button>
    </div>
  </form></dialog>`;
  document.body.appendChild(wrap.firstElementChild);
}
async function openDialog(title, innerHTML, okText="OK"){
  ensureDialog();
  $("#dlg-title").textContent=title;
  $("#dlg-body").innerHTML=innerHTML;
  $("#dlg-ok").textContent=okText;
  const dlg=$("#dlg"); dlg.returnValue="cancel"; dlg.showModal();
  dlg.querySelectorAll("input,select,textarea").forEach(el=>{
    el.addEventListener("keydown",(e)=>{ if(e.key==="Enter"){ e.preventDefault(); e.stopPropagation(); } });
  });
  return new Promise(resolve=> dlg.addEventListener("close", ()=>resolve(dlg.returnValue), {once:true}));
}
const field = (id,label,extra="") => `<label for="${id}">${label}</label><input id="${id}" ${extra}>`;

// ============ IndexedDB ============ //
const DB_NAME="vendiflow-db", DB_VER=13;
let db;
function idb(){
  return new Promise((res,rej)=>{
    const open=indexedDB.open(DB_NAME, DB_VER);
    open.onupgradeneeded = e=>{
      const d=e.target.result;
      if(!d.objectStoreNames.contains("products"))     d.createObjectStore("products",{keyPath:"id"});
      if(!d.objectStoreNames.contains("warehouseStock")) d.createObjectStore("warehouseStock",{keyPath:"id"});
      if(!d.objectStoreNames.contains("batches"))      d.createObjectStore("batches",{keyPath:"id"});
      if(!d.objectStoreNames.contains("vans"))         d.createObjectStore("vans",{keyPath:"id"});
      if(!d.objectStoreNames.contains("vanStock"))     d.createObjectStore("vanStock",{keyPath:"id"});
      if(!d.objectStoreNames.contains("clients"))      d.createObjectStore("clients",{keyPath:"id"});
      if(!d.objectStoreNames.contains("distributors")) d.createObjectStore("distributors",{keyPath:"id"});
      if(!d.objectStoreNames.contains("moves"))        d.createObjectStore("moves",{keyPath:"id"});
      if(!d.objectStoreNames.contains("clientPrices")) d.createObjectStore("clientPrices",{keyPath:"id"});
      if(!d.objectStoreNames.contains("settings"))     d.createObjectStore("settings",{keyPath:"key"});
    };
    open.onsuccess = ()=>{ db=open.result; res(db); };
    open.onerror   = e=>rej(e.target.error);
  });
}
const tx   = (store,mode="readonly") => db.transaction(store,mode).objectStore(store);
const put  = (s,v)=>new Promise((res,rej)=>{const r=tx(s,"readwrite").put(v); r.onsuccess=()=>res(v); r.onerror=e=>rej(e.target.error);});
const del  = (s,k)=>new Promise((res,rej)=>{const r=tx(s,"readwrite").delete(k); r.onsuccess=()=>res(); r.onerror=e=>rej(e.target.error);});
const get  = (s,k)=>new Promise((res,rej)=>{const r=tx(s).get(k); r.onsuccess=()=>res(r.result); r.onerror=e=>rej(e.target.error);});
const getAll = s   =>new Promise((res,rej)=>{const r=tx(s).getAll(); r.onsuccess=()=>res(r.result||[]); r.onerror=e=>rej(e.target.error);});

// ============ Listino cliente ============ //
async function getClientPrice(clientId, productId){
  const all = await getAll("clientPrices").catch(()=>[]);
  const rec = all.find(r=>r.clientId===clientId && r.productId===productId);
  return rec ? +rec.price||0 : 0;
}
async function setClientPrice(clientId, productId, price){
  const all = await getAll("clientPrices").catch(()=>[]);
  let rec = all.find(r=>r.clientId===clientId && r.productId===productId);
  if(!rec){ rec={id:uuid(), clientId, productId, price:+price||0}; }
  else { rec.price = +price||0; }
  await put("clientPrices", rec);
  return rec.price;
}
async function deleteClientPrice(clientId, productId){
  const all = await getAll("clientPrices").catch(()=>[]);
  const rec = all.find(r=>r.clientId===clientId && r.productId===productId);
  if(rec){ await del("clientPrices", rec.id); }
}

// ============ Helpers ============ //
const daysBetween = (d1, d2) => Math.ceil((new Date(d2) - new Date(d1)) / 86400000);
const daysUntil = (dateStr) => daysBetween(todayISO(), dateStr);

async function getDismissedExp(){ return (await get("settings","dismissedExpAlerts")?.catch(()=>null))?.value || []; }
// --- Helpers per retrodatare SOLO il primo inventario del giorno ---
const yesterdayISO = (dStr)=>{
  const d = new Date(dStr || todayISO());
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0,10);
};
async function alreadyBackdatedToday(distId){
  return !!(await get("settings", `backdateInv|${distId}|${todayISO()}`).catch(()=>null));
}
async function markBackdatedToday(distId){
  await put("settings", { key:`backdateInv|${distId}|${todayISO()}`, value:true });
}
async function setDismissedExp(arr){ await put("settings",{key:"dismissedExpAlerts", value: arr || []}); }
async function addDismissedExp(key){ const cur = await getDismissedExp(); if(!cur.includes(key)){ cur.push(key); await setDismissedExp(cur); } }
async function clearDismissedExp(){ await setDismissedExp([]); }

function matchProductByBarcode(list, raw){
  const c = onlyDigits(raw);
  if(!c) return null;
  for(const p of list){
    const pb = onlyDigits(p.barcode||"");
    if(!pb) continue;
    if(pb===c || pb.endsWith(c) || c.endsWith(pb)) return p;
  }
  return null;
}
function matchDistributorByClientBarcode(distributors, clients, raw){
  const c = onlyDigits(raw);
  if(!c) return null;
  for(const d of distributors){
    const cli = clients.find(x=>x.id===d.clientId);
    const bc = onlyDigits(cli?.barcode||"");
    if(!bc) continue;
    if(bc===c || bc.endsWith(c) || c.endsWith(bc)) return d;
  }
  return null;
}
function printTable(title, headerHTML, rowsHTML){
  const w=window.open("","_blank","width=900,height=700");
  const css = `body{font-family:system-ui,Segoe UI,Arial,sans-serif;padding:24px}
    h1{margin:0 0 8px}.muted{color:#555}table{width:100%;border-collapse:collapse;margin-top:10px}
    th,td{border:1px solid #ddd;padding:6px;text-align:left}th{text-transform:uppercase;font-size:12px;background:#f3f4f6}.right{text-align:right}`;
  w.document.write(`<html><head><title>${title}</title><style>${css}</style></head><body>
    <h1>${title}</h1><div class="muted">${headerHTML||""}</div>
    <table><thead>${rowsHTML.thead||""}</thead><tbody>${rowsHTML.tbody||""}</tbody>${rowsHTML.tfoot?`<tfoot>${rowsHTML.tfoot}</tfoot>`:""}</table>
    <script>window.print();</script></body></html>`);
  w.document.close();
}

// ============ Avvisi scadenze VAN ============ //
async function buildVanExpiryAlerts(thresholdDays = 30){
  const [vans, vanStock, batches, dismissed] = await Promise.all([
    getAll("vans"), getAll("vanStock"), getAll("batches"), getDismissedExp()
  ]);
  const bmap = new Map(batches.map(b=>[b.id,b]));
  const vansById = new Map(vans.map(v=>[v.id,v]));
  const alerts = [];
  for(const s of vanStock){
    const b = bmap.get(s.batchId);
    if(!b || !b.expiry || (s.qty||0)<=0) continue;
    const du = daysUntil(b.expiry);
    if(du <= thresholdDays){
      const key = `van|${s.vanId}|${b.id}`;
      if(dismissed.includes(key)) continue;
      alerts.push({
        key,
        kind: (du<=7? "red" : "amber"),
        place: `Furgone: ${vansById.get(s.vanId)?.name||s.vanId}`,
        productId: b.productId,
        lot: b.lot || "",
        expiry: b.expiry,
        qty: s.qty||0,
        vanId: s.vanId,
        batchId: b.id,
        daysLeft: du
      });
    }
  }
  return alerts.sort((a,b)=> (a.daysLeft-b.daysLeft));
}

// ============ Avvisi scadenze DISTRIBUTORI (da ricariche recenti) ============ //
async function buildDistributorExpiryAlerts(thresholdDays = 30, sinceDays = 90){
  const [moves, batches, distributors, clients, products, dismissed] = await Promise.all([
    getAll("moves").catch(()=>[]),
    getAll("batches").catch(()=>[]),
    getAll("distributors").catch(()=>[]),
    getAll("clients").catch(()=>[]),
    getAll("products").catch(()=>[]),
    getDismissedExp().catch(()=>[])
  ]);
  const pmap = new Map(products.map(p=>[p.id,p]));
  const bmap = new Map(batches.map(b=>[b.id,b]));
  const cmap = new Map(clients.map(c=>[c.id,c]));
  const dmap = new Map(distributors.map(d=>[d.id,d]));

  const since = new Date(); since.setDate(since.getDate() - sinceDays);
  const sinceISO = since.toISOString().slice(0,10);

  const alerts = [];
  for(const m of moves){
    if (!m || !m.type) continue;
    const isRefill = (m.type === "refill_fast" || m.type === "refill_slot");
    const isToSlot = m.to && m.to.startsWith("slot:");
    if (!isRefill || !isToSlot) continue;
    if ((m.date||"") < sinceISO) continue;

    const distId = m.to.slice(5);
    const dist   = dmap.get(distId);
    const cli    = dist ? cmap.get(dist.clientId) : null;
    const place  = `Distributore: ${(cli?.name||"Cliente")} — ${(dist?.model||"")} (${dist?.serial||""})`;

    for(const it of (m.items||[])){
      const b = bmap.get(it.batchId);
      if(!b || !b.expiry) continue;
      const du = daysUntil(b.expiry);
      if (du <= thresholdDays){
        const key = `dist|${distId}|${b.id}`;
        if(dismissed.includes(key)) continue;
        alerts.push({
          key,
          kind: (du<=7? "red" : "amber"),
          place,
          productId: b.productId,
          lot: b.lot || "",
          expiry: b.expiry,
          qty: +it.qty || 0,
          distId,
          batchId: b.id,
          daysLeft: du,
          code: pmap.get(b.productId)?.code || "",
          name: pmap.get(b.productId)?.name || ""
        });
      }
    }
  }
  return alerts.sort((a,b)=> a.daysLeft - b.daysLeft);
}

// ============ Nav ============ //
function setNav(){
  const nav = $("#nav"); if(!nav) return;

  nav.innerHTML = `
    <div class="topbar">
      <button class="tab" data-view="ricarica">🧃 Ricarica Semplice</button>
      <button class="tab" data-view="inventario">📋 Inventario</button>
      <button class="tab" data-view="barcode">▮▮▯ Barcode</button>
      <button class="tab" data-view="dashboard">🏠 Home</button>
    </div>
  `;

  nav.addEventListener("click", e=>{
    const v = e.target.dataset.view;
    if(v) showView(v);
    nav.querySelectorAll("button").forEach(b=>{ if(/sottoscorta/i.test(b.textContent)) b.remove(); });
});

  // CSS stile tab verde
  if(!document.getElementById("css-topbar")){
    const st=document.createElement("style");
    st.id="css-topbar";
    st.textContent=`
      .topbar{display:flex; gap:6px; padding:6px}
      .tab{padding:8px 14px; border-radius:10px; border:1px solid #16a34a; background:#16a34a; color:#fff; cursor:pointer}
      .tab.active{background:#15803d; border-color:#15803d; color:#fff}
    `;
    document.head.appendChild(st);
  }
}
async function showView(v){
  window.location.hash = v;
  if (v === "dashboard") return await VIEWS.dashboard?.();
  if (v === "barcode")              return await VIEWS.barcode?.();
  if (v === "ricarica-standard")    return await VIEWS.ricaricaStandard?.();
  if (v === "sottoscorte-van")      return await VIEWS.sottoscorteVan?.();
  if (v === "vans")                 return await VIEWS.vans?.();
  if (v === "reset")                return await VIEWS.reset?.();
  if (v === "magazzino")            return await VIEWS.magazzino?.();
  if (v === "distributori")         return await VIEWS.distributori?.();
  if (v === "clienti")              return await VIEWS.clienti?.();
  if (v === "prodotti")             return await VIEWS.prodotti?.();
  if (v === "ricarica")             return await VIEWS.ricarica?.();
  if (v === "inventario")           return await VIEWS.inventario?.();
  if (v === "venduto")              return await VIEWS.venduto?.();
  if (v === "listino")              return await VIEWS.listino?.();
  if (v === "van")                  return await VIEWS.vanLoad?.();
  if (v === "giacenza-van")         return await VIEWS.vanStockView?.();
  if (v === "stampa-van")           return await VIEWS.printVan?.();
  if (v === "exp-alerts")           return await VIEWS.expAlerts?.();
  if (v === "deposito")             return await VIEWS.deposito?.();
  if (v === "deposito-van")         return await VIEWS.depositoToVan?.();
}
// ============ VIEWS ============ //
const VIEWS = {
// ----- DASHBOARD (Home) ----- //
async dashboard(){

  // CSS griglia e card (iniettato una sola volta)
  if(!document.getElementById("css-dashboard")){
    const st=document.createElement("style");
    st.id="css-dashboard";
    st.textContent = `
      .grid{display:grid; grid-template-columns:repeat(auto-fit, minmax(260px,1fr)); gap:14px}
      .card{background:#fff; border:1px solid #e5e7eb; border-radius:14px; padding:12px}
      .card h4{margin:0 0 8px; font-size:16px}
      .tilebar{display:flex; flex-wrap:wrap; gap:8px}
      .tile{padding:10px 12px; border-radius:10px; border:1px solid #e5e7eb; background:#f8fafc; cursor:pointer}
      .tile.primary{background:#2563eb; color:#fff; border-color:#2563eb}
      .tile.warn{background:#fee2e2; border-color:#fecaca}
      .tile.neutral{background:#f1f5f9}
      @media (pointer:coarse){ .tile{padding:14px 16px; font-size:15px} }
    `;
    document.head.appendChild(st);
  }

  $("#app").innerHTML = `
    <div class="grid">

      <div class="card">
        <h4>📦 Movimenta Merce</h4>
        <div class="tilebar">
          <button class="tile" data-view="van">Fornitore → Van</button>
          <button class="tile" data-view="deposito-van">Deposito → Van</button>
          <button class="tile" data-view="deposito">Deposito</button>
          <button class="tile" data-view="prodotti">Prodotti</button>
        </div>
      </div>

      <div clas      <div class="card">
        <h4>⏰ Alert</h4>
        <div class="tilebar">
          <button class="tile warn" data-view="sottoscorte-van">Sottoscorta Van</button>
          <button class="tile warn" data-view="sottoscorte-deposito">Sottoscorta Deposito</button>
          <button class="tile warn" data-view="exp-alerts">Avvisi Scadenza</button>
        </div>
      </div>

      <div class="card">
        <h4>🚐 Giacenza Furgone</h4>
        <div class="tilebar">
          <button class="tile" data-view="vans">Furgoni</button>
          <button class="tile" data-view="stampa-van">Stampa</button>
          <button class="tile" data-view="giacenza-van">Giacenza Van</button>
        </div>
      </div>

      <div class="card">
        <h4>🧑🏻‍🤝‍🧑🏼 Clienti / Distributori</h4>
        <div class="tilebar">
          <button class="tile" data-view="clienti">Clienti</button>
          <button class="tile" data-view="distributori">Distributori</button>
          <button class="tile" data-view="ricarica-standard">Ricarica Standard</button>
          <button class="tile" data-view="listino">Listino Prezzi</button>
          <button class="tile" data-view="venduto">Venduto Reale</button>
        </div>
      </div>

      <div class="card">
        <h4>📊 Riepilogo Magazzino</h4>
        <div class="tilebar">
          <button class="tile primary" data-view="magazzino">Apri</button>
        </div>
      </div>

      <div class="card">
        <h4>♻️ Reset Dati</h4>
        <div class="tilebar">
          <button class="tile neutral" data-view="reset">Reset</button>
        </div>
      </div>

    </div>
  `;

  $("#app").addEventListener("click", (e)=>{
    const btn = e.target.closest("[data-view]"); if(!btn) return;
    showView(btn.dataset.view);
  });
},
  // ----- RICARICA SEMPLICE ----- //
  async ricarica(){
    const [distributors, clients, products, vans] = await Promise.all([getAll("distributors"), getAll("clients"), getAll("products"), getAll("vans")]);
    if(!distributors.length || !vans.length){
      $("#app").innerHTML=`<div class="card"><p>Servono almeno un Distributore e un Furgone.</p></div>`; return;
    }
    $("#app").innerHTML = `
      <div class="card">
        <div class="row" style="gap:8px">
          <div class="col">
            <label>Cliente (barcode o lista)</label>
            <input id="rs-cli-bc" placeholder="scansiona/ digita">
            <div style="font-size:12px;color:#666;margin-top:4px">Associare barcode cliente in: <b>Clienti</b> → ✏️</div>
          </div>
          <div class="col">
            <label>Distributore</label>
            <select id="rs-dist">${distributors.map(d=>`<option value="${d.id}">${(clients.find(c=>c.id===d.clientId)?.name||"Cliente")} — ${d.model||""} (${d.serial||""})</option>`).join("")}</select>
          </div>
          <div class="col">
            <label>Furgone</label>
            <select id="rs-van">${vans.map(v=>`<option value="${v.id}">${v.name}</option>`).join("")}</select>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="row" style="gap:8px;align-items:flex-end">
          <div class="col">
            <label>Barcode prodotto</label>
            <input id="rs-bc" data-barcode-target="true" placeholder="scansiona o digita">
          </div>
        </div>
        <div class="row" style="gap:8px;margin-top:8px">
          <div class="col">
            <label>Prodotto</label>
            <select id="rs-prod"><option value="">— Seleziona —</option>
              ${products.map(p=>`<option value="${p.id}">${p.code} — ${p.name}</option>`).join("")}
            </select>
          </div>
          <div class="col">
            <label>Quantità</label>
            <input id="rs-qty" type="number" min="1" value="1">
          </div>
          <div class="col">
            <button id="rs-add" class="btn-secondary" type="button" style="width:100%">Inserisci</button>
          </div>
          <div class="col">
            <button id="rs-finish" class="btn-primary" type="button" style="width:100%">FINE RICARICA (salva)</button>
          </div>
        </div>
        <div id="ric-cat-chips" class="chips"></div>
      </div>
      <div class="card">
        <h4 style="margin:0 0 8px">Righe da ricaricare</h4>
        <table id="rs-table">
          <thead><tr><th>Codice</th><th>Prodotto</th><th style="text-align:right">Q.tà</th><th style="text-align:right">Prezzo</th><th style="text-align:right">Totale</th><th></th></tr></thead>
          <tbody></tbody>
          <tfoot><tr><td colspan="4" style="text-align:right"><b>Incasso presunto</b></td><td style="text-align:right"><b id="rs-total">€ 0,00</b></td><td></td></tr></tfoot>
        </table>
        <div class="row" style="gap:8px;margin-top:8px">
          <button id="rs-reset"   class="btn-ghost col">Svuota lista</button>
        </div>
      </div>
    `;

    const tbody=$("#rs-table tbody"), totalEl=$("#rs-total");
    const bc=$("#rs-bc"), prodSel=$("#rs-prod"), qty=$("#rs-qty");
    const cliBc=$("#rs-cli-bc");

    markBarcodeTarget(bc);

    bc.addEventListener("input", ()=>{
      const val = (bc.value || "").trim();
      if(!val) return;
      const m=matchProductByBarcode(products, val);
      if(m){ prodSel.value=m.id; safeFocus(qty, {delay:120, select:true}); }
    });

    qty.addEventListener("keydown",(e)=>{ if(e.key==="Enter"){ e.preventDefault(); $("#rs-add").click(); }});

    cliBc.addEventListener("input",()=>{
      const d = matchDistributorByClientBarcode(distributors, clients, cliBc.value);
      if(d) $("#rs-dist").value = d.id;
    });

    function recalc(){
      let t=0; tbody.querySelectorAll("tr").forEach(tr=>{
        const q=+tr.dataset.qty||0, pr=+tr.dataset.price||0; t+=q*pr;
        tr.querySelector(".line").textContent=fmtEUR(q*pr);
        tr.querySelector(".q").textContent=q;
      });
      totalEl.textContent=fmtEUR(t);
    }
    function addRow(pid,q,pr){
      const p=products.find(x=>x.id===pid); if(!p) return;
      const ex = Array.from(tbody.querySelectorAll("tr")).find(tr=>tr.dataset.productId===pid && +tr.dataset.price===+pr);
      if(ex){ ex.dataset.qty = (+ex.dataset.qty||0) + q; recalc(); return; }
      const tr=document.createElement("tr"); tr.dataset.productId=pid; tr.dataset.qty=q; tr.dataset.price=+pr||0;
      tr.innerHTML=`<td>${p.code}</td><td>${p.name}</td>
        <td style="text-align:right" class="q">${q}</td>
        <td style="text-align:right">${fmtEUR(+pr||0)}</td>
        <td style="text-align:right" class="line">${fmtEUR(q*(+pr||0))}</td>
        <td style="text-align:right"><button class="btn-ghost rs-del">🗑️</button></td>`;
      tbody.appendChild(tr); recalc();
    }

    async function vanAvailabilityByProduct(vanId){
      const [vanStock, batches] = await Promise.all([ getAll("vanStock"), getAll("batches") ]);
      const bmap = new Map(batches.map(b=>[b.id,b]));
      const agg = new Map();
      for(const s of vanStock){
        if(s.vanId!==vanId || (s.qty||0)<=0) continue;
        const b = bmap.get(s.batchId); if(!b) continue;
        agg.set(b.productId, (agg.get(b.productId)||0) + (s.qty||0));
      }
      return agg;
    }
    async function ensureVanNotEmpty(){
      const vanId = $("#rs-van").value;
      const avail = await vanAvailabilityByProduct(vanId);
      const total = [...avail.values()].reduce((a,b)=>a+b,0);
      const btn = $("#rs-finish");
      const btnIns = $("#rs-add");
      if(total<=0){
        btn.disabled = true; btnIns.disabled = true;
        $("#rs-empty-warn")?.remove();
        const warn = document.createElement("div");
        warn.id="rs-empty-warn"; warn.className="card";
        warn.innerHTML = `<b>Furgone vuoto</b>: carica prima il furgone (Fornitore → Van).`;
        $("#app").insertBefore(warn, $("#app").children[1]);
      }else{
        btn.disabled = false; btnIns.disabled = false; $("#rs-empty-warn")?.remove();
      }
    }
    await ensureVanNotEmpty();
    // --- CHIP categorie con disponibilità del furgone + filtro select prodotto ----

// CSS chip (una sola volta)
if(!document.getElementById("css-prod-chips")){
  const st=document.createElement("style");
  st.id="css-prod-chips";
  st.textContent=`
    .chips{display:flex;gap:.5rem;flex-wrap:wrap;margin:.5rem 0}
    .chip{padding:.35rem .7rem;border-radius:9999px;border:1px solid #d9dde3;background:#f5f7fa;cursor:pointer;user-select:none}
    .chip.active{background:#2b78ff;color:#fff;border-color:#2b78ff}
    .chip small{opacity:.75;margin-left:.35rem}
  `;
document.head.appendChild(st);
}

let ricCurrentCat = ""; // "" = Tutte

// carica categorie da settings
async function ricLoadCats(){
  try{
    const rec = await get("settings","categories");
    const arr = rec?.value || [];
    return Array.isArray(arr) ? arr : [];
  }catch{ return []; }
}

// riempi la select #rs-prod filtrando per cat e per disponibilità sul furgone
function ricFillProductSelect(availMap, categories, catId){
  const opts = ['<option value="">— Seleziona —</option>'];
  for(const p of products){
    const inCat = !catId || p.categoryId === catId;
    const have  = availMap.get(p.id) || 0;
    if(inCat && have>0){
      opts.push(`<option value="${p.id}">${p.code} — ${p.name} (${have})</option>`);
    }
  }
  $("#rs-prod").innerHTML = opts.join("");
}

// disegna i chip e collega i click
async function ricDrawChips(){
  const cats  = await ricLoadCats();
  const vanId = $("#rs-van").value;
  const avail = await (async function(vanId){
    const [vanStock, batches] = await Promise.all([ getAll("vanStock"), getAll("batches") ]);
    const bmap = new Map(batches.map(b=>[b.id,b]));
    const agg  = new Map();
    for(const s of vanStock){
      if(s.vanId!==vanId || (s.qty||0)<=0) continue;
      const b = bmap.get(s.batchId); if(!b) continue;
      agg.set(b.productId, (agg.get(b.productId)||0) + (s.qty||0));
    }
    return agg;
  })(vanId);

  // conteggi per categoria
  const catCount = new Map(); // catId -> totale pezzi
  let totAll = 0;
  for(const p of products){
    const q = avail.get(p.id) || 0;
    if(q<=0) continue;
    totAll += q;
    if(p.categoryId){
      catCount.set(p.categoryId, (catCount.get(p.categoryId)||0) + q);
    }
  }

  const box = $("#ric-cat-chips");
  const chips = [
    `<div class="chip${ricCurrentCat===""?" active":""}" data-id="">
       Tutte <small>${totAll}</small>
     </div>`
  ].concat(
    cats.map(c=>{
      const n = catCount.get(c.id) || 0;
      return `<div class="chip${ricCurrentCat===c.id?" active":""}" data-id="${c.id}">
                ${c.name} <small>${n}</small>
              </div>`;
    })
  ).join("");

  box.innerHTML = chips;

  // riempi subito la select con il filtro corrente
  ricFillProductSelect(avail, cats, ricCurrentCat);

  // click su chip
  box.onclick = (e)=>{
    const chip = e.target.closest(".chip"); if(!chip) return;
    ricCurrentCat = chip.dataset.id || "";
    // ridisegna stato attivo
    box.querySelectorAll(".chip").forEach(x=>x.classList.toggle("active", x===chip));
    // aggiorna select filtrata (riusa disponibilità già calcolata 'avail')
    ricFillProductSelect(avail, cats, ricCurrentCat);
    // reset valore selezionato
    $("#rs-prod").value = "";
  };
}

// primo render chip/select
await ricDrawChips();
// aggiorna chip e filtro quando cambia furgone
$("#rs-van").addEventListener("change", ricDrawChips);
    $("#rs-van").addEventListener("change", ensureVanNotEmpty);

    $("#rs-add").onclick = async ()=>{
      const pid=prodSel.value, q=+qty.value||0; if(!pid||q<=0){ alert("Seleziona prodotto e quantità"); return; }
      const distId=$("#rs-dist").value; const cliId=distributors.find(d=>d.id===distId)?.clientId;
      let pr = await getClientPrice(cliId, pid);
      if(!pr){
        const ok = await openDialog("Prezzo mancante", `${field("p","Prezzo","type='number' step='0.01' min='0'")}`, "Salva");
        if(ok!=="ok") return;
        pr = +$("#p").value||0;
        await setClientPrice(cliId, pid, pr);
      }
      const avail = await vanAvailabilityByProduct($("#rs-van").value);
      const have = avail.get(pid)||0;
      if(have < q){
        const p = products.find(x=>x.id===pid);
        alert(`Scorte furgone insufficienti:\n${p?.code||""} — ${p?.name||""}\nRichiesti: ${q}  |  Disponibili: ${have}`);
        return;
      }
      addRow(pid,q,pr);
      bc.value=""; prodSel.value=""; qty.value=1; safeFocus(bc);
    };
    tbody.addEventListener("click", e=>{ if(e.target.classList.contains("rs-del")){ e.preventDefault(); e.target.closest("tr")?.remove(); recalc(); } });
    $("#rs-reset").onclick = ()=>{ tbody.innerHTML=""; recalc(); };

    $("#rs-finish").onclick = async ()=>{
      const rows = Array.from(tbody.querySelectorAll("tr")).map(tr=>({productId:tr.dataset.productId, qty:+tr.dataset.qty||0, price:+tr.dataset.price||0})).filter(r=>r.productId&&r.qty>0);
      if(!rows.length){ alert("Nessuna riga da caricare."); return; }
      const vanId=$("#rs-van").value, distId=$("#rs-dist").value;

      // precheck globale
      const avail = await vanAvailabilityByProduct(vanId);
      const pmap = new Map(products.map(p=>[p.id,p]));
      const shortages = [];
      for(const r of rows){
        const have = avail.get(r.productId)||0;
        if(have < r.qty){
          const p = pmap.get(r.productId);
          shortages.push(`${p?.code||""} — ${p?.name||""}: richiesti ${r.qty}, disponibili ${have}`);
        }
      }
      if(shortages.length){ alert("Scorte furgone insufficienti:\n\n" + shortages.join("\n")); return; }

      // avviso scadenze lotti coinvolti
      const EXP_THR = 30;
      const [vanStock, batches] = await Promise.all([ getAll("vanStock"), getAll("batches") ]);
      const bmap = new Map(batches.map(b=>[b.id,b]));
      const willUse = [];
      for(const r of rows){
        let need=r.qty;
        const lots=vanStock.filter(s=>s.vanId===vanId && (s.qty||0)>0)
          .map(s=>({s,b:bmap.get(s.batchId)}))
          .filter(x=>x.b && x.b.productId===r.productId)
          .sort((a,b)=>(a.b.expiry||"").localeCompare(b.b.expiry||""));
        for(const it of lots){
          if(need<=0) break;
          const take=Math.min(need, it.s.qty||0);
          if(take>0){ willUse.push({batch:it.b, qty:take}); need -= take; }
        }
      }
      const risky = willUse.filter(u=>u.batch?.expiry).map(u=>({ ...u, du: daysUntil(u.batch.expiry) })).filter(u=> u.du <= EXP_THR).sort((a,b)=> a.du - b.du);
      if(risky.length){
        const list = risky.map(u=>`<li>${u.batch.expiry} (−${u.du}g) — Lotto ${u.batch.lot||""}</li>`).join("");
        const ok = await openDialog("Ricarica: scadenze ravvicinate", `<div class="alert"><div><strong>Attenzione lotti in scadenza ≤${EXP_THR} giorni</strong><ul style="margin:6px 0 0 18px">${list}</ul></div></div><div class="muted" style="margin-top:6px">Procedo lo stesso?</div>`, "Procedi");
        if(ok!=="ok") return;
      }

      // FEFO effettivo
      const [vanStock2, batches2]=await Promise.all([ getAll("vanStock"), getAll("batches") ]);
      const bmap2=new Map(batches2.map(b=>[b.id,b]));
      const itemsRefill=[];
      for(const r of rows){
        let need=r.qty;
        const lots=vanStock2.filter(s=>s.vanId===vanId && (s.qty||0)>0)
          .map(s=>({s,b:bmap2.get(s.batchId)}))
          .filter(x=>x.b && x.b.productId===r.productId)
          .sort((a,b)=>(a.b.expiry||"").localeCompare(b.b.expiry||""));
        for(const it of lots){
          if(need<=0) break;
          const take=Math.min(need,it.s.qty||0); if(take<=0) continue;
          it.s.qty-=take;
          if(it.s.qty<=0) await del("vanStock", it.s.id); else await put("vanStock", it.s);
          itemsRefill.push({batchId:it.b.id, qty:take});
          need-=take;
        }
      }
      if(itemsRefill.length){
        await put("moves",{ id:uuid(), date:todayISO(), type:"refill_fast", from:`van:${vanId}`, to:`slot:${distId}`, items: itemsRefill });
      }
      alert("Carico registrato."); tbody.innerHTML=""; recalc(); safeFocus(bc);
      await ensureVanNotEmpty();
    };
  },

  // ----- INVENTARIO (Iniziale/Finale) ----- //
  async inventario(){
    const [distributors, clients, products] = await Promise.all([getAll("distributors"), getAll("clients"), getAll("products")]);
    if(!distributors.length){ $("#app").innerHTML=`<div class="card"><p>Inserisci un distributore.</p></div>`; return; }
    $("#app").innerHTML = `
      <div class="card">
        <div class="row" style="gap:8px">
          <div class="col">
            <label>Cliente (barcode)</label>
            <input id="iv-cli-bc" placeholder="scansiona/ digita">
          </div>
          <div class="col">
            <label>Distributore</label>
            <select id="iv-dist">${distributors.map(d=>`<option value="${d.id}">${(clients.find(c=>c.id===d.clientId)?.name||"Cliente")} — ${d.model||""} (${d.serial||""})</option>`).join("")}</select>
          </div>
          <div class="col">
            <label>Data inventario</label>
            <input id="iv-date" type="date" value="${todayISO()}">
          </div>
          <div class="col">
            <label>Tipo</label>
            <select id="iv-type">
              <option value="stock_init">Iniziale</option>
              <option value="stocktake">Finale/Intermedio</option>
            </select>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="row" style="gap:8px;align-items:flex-end">
          <div class="col">
            <label>Barcode prodotto</label>
            <input id="iv-bc" data-barcode-target="true" placeholder="scansiona o digita">
          </div>
          <div class="col">
            <label>Prodotto</label>
            <select id="iv-prod"><option value="">— Seleziona —</option>
              ${products.map(p=>`<option value="${p.id}">${p.code} — ${p.name}</option>`).join("")}
            </select>
          </div>
          <div class="col">
            <label>Livello</label>
            <input id="iv-level" type="number" min="0" value="0">
          </div>
          <div class="col"><button id="iv-add" class="btn-secondary" type="button" style="width:100%">Inserisci</button></div>
        </div>
      </div>
      <div class="card">
        <h4 style="margin:0 0 8px">Righe inventario</h4>
        <table id="iv-table"><thead><tr><th>Codice</th><th>Prodotto</th><th style="text-align:right">Livello</th><th></th></tr></thead><tbody></tbody></table>
        <div class="row" style="gap:8px;margin-top:8px">
          <button id="iv-save" class="btn-primary col">Salva inventario</button>
          <button id="iv-reset" class="btn-ghost col">Svuota</button>
        </div>
      </div>
    `;
    const bc=$("#iv-bc"), prod=$("#iv-prod"), level=$("#iv-level"), tbody=$("#iv-table tbody"), cliBc=$("#iv-cli-bc");
    markBarcodeTarget(bc);
    bc.addEventListener("input", ()=>{ const val=(bc.value||"").trim(); if(!val) return; const m=matchProductByBarcode(products, val); if(m){ prod.value=m.id; safeFocus(level, {select:true}); }});
    level.addEventListener("keydown",(e)=>{ if(e.key==="Enter"){ e.preventDefault(); $("#iv-add").click(); }});
    cliBc.addEventListener("input",()=>{ 
      const d=distributors.find(x=> (clients.find(c=>c.id===x.clientId)?.barcode||"").replace(/\D/g,"") === onlyDigits($("#iv-cli-bc").value));
      if(d) $("#iv-dist").value=d.id; 
    });

    function addRow(pid, lvl){
      const p=products.find(x=>x.id===pid); if(!p) return;
      const ex = Array.from(tbody.querySelectorAll("tr")).find(tr=>tr.dataset.productId===pid);
      if(ex){ ex.dataset.level=+lvl||0; ex.querySelector(".lvl").textContent=(+lvl)||0; return; }
      const tr=document.createElement("tr"); tr.dataset.productId=pid; tr.dataset.level=(+lvl)||0;
      tr.innerHTML = `<td>${p.code}</td><td>${p.name}</td><td style="text-align:right" class="lvl">${(+lvl)||0}</td>
        <td style="text-align:right"><button class="btn-ghost iv-del">🗑️</button></td>`;
      tbody.appendChild(tr);
    }
    $("#iv-add").onclick = ()=>{ const pid=prod.value, l=+level.value||0; if(!pid){ alert("Seleziona un prodotto."); return; } addRow(pid, l); bc.value=""; prod.value=""; level.value=0; safeFocus(bc); };
    tbody.addEventListener("click", e=>{ if(e.target.classList.contains("iv-del")) e.target.closest("tr")?.remove(); });
    $("#iv-reset").onclick = ()=> tbody.innerHTML="";
    // Salva inventario: il PRIMO del giorno (per quel distributore) è retrodatato di 1 giorno.
// I successivi restano con data reale. Evita doppi "Iniziale" lo stesso giorno.
$("#iv-save").onclick = async ()=>{
  const rows = Array.from(tbody.querySelectorAll("tr"))
    .map(tr=>({productId:tr.dataset.productId, level:+tr.dataset.level||0}))
    .filter(r=>r.productId);
  if(!rows.length){ alert("Nessuna riga."); return; }

  let type   = $("#iv-type").value;          // "stock_init" | "stocktake"
  const distId = $("#iv-dist").value;
  const chosen = $("#iv-date").value || todayISO();

  let dateToSave = chosen;

  // Se la data scelta è oggi: solo il primo inventario di oggi per quel distributore viene retrodatato
  if (chosen === todayISO()){
    const isFirstToday = !(await alreadyBackdatedToday(distId));
    if (isFirstToday){
      dateToSave = yesterdayISO(chosen);
      await markBackdatedToday(distId);
      // dopo il primo, i successivi devono essere "Finale/Intermedio"
      // (non forzo qui: forzo dopo il salvataggio e nelle chiamate successive)
    } else {
      // NON è il primo del giorno: se l'utente ha lasciato "Iniziale", lo correggo
      if (type === "stock_init") type = "stocktake";
    }
  }

  await put("moves", {
    id: uuid(),
    date: dateToSave,
    type,
    to: `slot:${distId}`,
    items: rows
  });

  alert(`Inventario salvato con data ${dateToSave}.`);

  // Pulizia UI per evitare di salvare ancora con la data retrodatata
  tbody.innerHTML = "";
  // rimetti la data a OGGI e il tipo su "Finale/Intermedio" per i prossimi
  $("#iv-date").value = todayISO();
  $("#iv-type").value = "stocktake";
  safeFocus("#iv-bc");
};
  },

  // ----- VENDUTO REALE ----- //
  async venduto(){
    const [moves, distributors, clients, products, batches] = await Promise.all([
      getAll("moves"), getAll("distributors"), getAll("clients"), getAll("products"), getAll("batches")
    ]);
    if(!distributors.length){ $("#app").innerHTML=`<div class="card"><p>Inserisci un distributore.</p></div>`; return; }
    const prodMap = new Map(products.map(p=>[p.id,p]));
    const distSel = `<label>Distributore</label>
      <select id="vr-dist">${distributors.map(d=>`<option value="${d.id}">${clients.find(c=>c.id===d.clientId)?.name||"Cliente"} — ${d.model||""} (${d.serial||""})</option>`).join("")}</select>`;
    $("#app").innerHTML = `<div class="card"><h3>Venduto Reale</h3>${distSel}</div><div class="card" id="vr-body"><em>Seleziona un distributore…</em></div>`;

    function levelMap(inv){ const m=new Map(); for(const it of (inv.items||[])){ if(!it.productId) continue; m.set(it.productId, +it.level||0); } return m; }
    function loadsByProduct(distId, dFrom, dTo){
      const list = moves.filter(m=> (m.type==="refill_fast"||m.type==="refill_slot") && m.to===`slot:${distId}` && (m.date||"")>=dFrom && (m.date||"")<=dTo);
      const agg=new Map();
      for(const m of list){
        for(const it of (m.items||[])){
          const b = batches.find(bb=>bb.id===it.batchId);
          const pid = b?.productId; if(!pid) continue;
          agg.set(pid, (agg.get(pid)||0) + (+it.qty||0));
        }
      }
      return agg;
    }
    function renderBody(distId){
      const inv = moves.filter(m=> (m.type==="stock_init" || m.type==="stocktake") && m.to===`slot:${distId}`)
                       .sort((a,b)=> (a.date||"").localeCompare(b.date||""));
      if(!inv.length){ return `<p>Nessun inventario per questo distributore.</p>`; }
      const opts=inv.map((v,i)=>`<option value="${i}">${v.date} — ${v.type==="stock_init"?"Iniziale":"Inventario"}</option>`).join("");
      return `
        <div class="row" style="gap:8px">
          <div class="col"><label>Da inventario</label><select id="vr-from">${opts}</select></div>
          <div class="col"><label>A inventario (opz.)</label><select id="vr-to"><option value="">Oggi</option>${opts}</select></div>
          <div class="col"><button id="vr-calc" class="btn-primary" type="button" style="width:100%">Calcola</button></div>
        </div>
        <div class="card" id="vr-res" style="margin-top:8px"></div>`;
    }
    function attach(){
      const distId=$("#vr-dist").value;
      $("#vr-body").innerHTML = renderBody(distId);
      const inv = moves.filter(m=> (m.type==="stock_init" || m.type==="stocktake") && m.to===`slot:${distId}`)
                       .sort((a,b)=> (a.date||"").localeCompare(b.date||""));
      const clientId = distributors.find(d=>d.id===distId)?.clientId;
      const __calcBtn = $("#vr-calc"); if(!__calcBtn) return; __calcBtn.onclick = async ()=>{
        const fi=+$("#vr-from").value; const toVal=$("#vr-to").value; const ti=(toVal===""?null:+toVal);
        const invFrom=inv[fi]; const invTo=(ti==null?null:inv[ti]);
        const d1=invFrom.date; const d2=invTo?invTo.date:todayISO();
        const L0=levelMap(invFrom); const L1=invTo?levelMap(invTo):new Map(); const loads=loadsByProduct(distId,d1,d2);
        const allP=new Set([...L0.keys(),...loads.keys(),...L1.keys()]);
        let total=0; const rows=[];
        for(const pid of allP){
          const p=prodMap.get(pid);
          const sold=Math.max(0,(L0.get(pid)||0)+(loads.get(pid)||0)-(L1.get(pid)||0));
          if(sold<=0) continue;
          const price=await getClientPrice(clientId,pid);
          const line=sold*(price||0); total+=line;
          rows.push(`<tr><td>${p?.code||""}</td><td>${p?.name||""}</td><td style="text-align:right">${sold}</td><td style="text-align:right">${(price||0).toFixed(2)}</td><td style="text-align:right">${line.toFixed(2)}</td></tr>`);
        }
        $("#vr-res").innerHTML = rows.length
          ? `<table>
               <thead><tr><th>Codice</th><th>Prodotto</th><th style="text-align:right">Q.tà venduta</th><th style="text-align:right">Prezzo</th><th style="text-align:right">Totale</th></tr></thead>
               <tbody>${rows.join("")}</tbody>
               <tfoot><tr><td colspan="4" style="text-align:right"><b>Totale</b></td><td style="text-align:right"><b>${total.toFixed(2)}</b></td></tr></tfoot>
             </table>`
          : `<p>Nessuna vendita calcolata nel periodo ${d1} → ${d2}.</p>`;
      };
    }
    $("#vr-dist").onchange = attach; attach();
  },

  // ----- LISTINO PREZZI PER CLIENTE ----- //
  async listino(){
    const [clients, products, clientPrices] = await Promise.all([getAll("clients"), getAll("products"), getAll("clientPrices").catch(()=>[])]);
    const cmap = new Map(clients.map(c=>[c.id, c]));
    const pmap = new Map(products.map(p=>[p.id, p]));

    $("#app").innerHTML = `
      <div class="card">
        <h3 style="margin:0 0 8px">Listino prezzi per cliente</h3>
        <div class="row" style="gap:8px">
          <div class="col">
            <label>Cliente</label>
            <select id="lp-cli">
              ${clients.map(c=>`<option value="${c.id}">${c.code||""} — ${c.name||""}</option>`).join("")}
            </select>
          </div>
          <div class="col">
            <label>Prodotto</label>
            <select id="lp-prod">
              ${products.map(p=>`<option value="${p.id}">${p.code||""} — ${p.name||""}</option>`).join("")}
            </select>
          </div>
          <div class="col">
            <label>Prezzo</label>
            <input id="lp-price" type="number" min="0" step="0.01" placeholder="0.00">
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="lp-add" class="btn-primary" type="button">Salva prezzo</button>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="row" style="gap:8px;align-items:center">
          <div class="col">
            <label>Filtra per cliente</label>
            <select id="lp-filter">
              <option value="">— Tutti —</option>
              ${clients.map(c=>`<option value="${c.id}">${c.code||""} — ${c.name||""}</option>`).join("")}
            </select>
          </div>
          <div class="col" style="text-align:right">
            <button id="lp-export" class="btn-ghost">⬇️ Esporta CSV</button>
          </div>
        </div>
        <div id="lp-table-wrap" style="margin-top:8px"></div>
      </div>
    `;

    function renderTable(){
      const f = $("#lp-filter").value || "";
      const list = clientPrices
        .filter(r=> !f || r.clientId===f)
        .map(r=>({ id:r.id, clientId:r.clientId, productId:r.productId, price:+r.price||0,
                   client:`${cmap.get(r.clientId)?.code||""} — ${cmap.get(r.clientId)?.name||""}`,
                   product:`${pmap.get(r.productId)?.code||""} — ${pmap.get(r.productId)?.name||""}` }))
        .sort((a,b)=> (a.client||"").localeCompare(b.client||"") || (a.product||"").localeCompare(b.product||""));
      const rows = list.map(r=>`
        <tr data-id="${r.id}" data-c="${r.clientId}" data-p="${r.productId}">
          <td>${r.client}</td>
          <td>${r.product}</td>
          <td class="right">${r.price.toFixed(2)}</td>
          <td class="right">
            <button class="btn-ghost lp-edit">✏️</button>
            <button class="btn-ghost lp-del">🗑️</button>
          </td>
        </tr>`).join("");
      $("#lp-table-wrap").innerHTML = `
        <table id="lp-table">
          <thead><tr><th>Cliente</th><th>Prodotto</th><th class="right">Prezzo</th><th class="right">Azioni</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="4" class="muted">Nessun prezzo impostato.</td></tr>`}</tbody>
        </table>`;
    }
    renderTable();

    $("#lp-add").onclick = async ()=>{
      const clientId=$("#lp-cli").value, productId=$("#lp-prod").value, price=+($("#lp-price").value||0);
      if(!clientId||!productId){ alert("Seleziona cliente e prodotto."); return; }
      await setClientPrice(clientId, productId, price);
      const updated = await getAll("clientPrices");
      clientPrices.splice(0, clientPrices.length, ...updated);
      renderTable();
      $("#lp-price").value="";
      alert("Prezzo salvato.");
    };
    $("#lp-filter").onchange = renderTable;

    $("#lp-table-wrap").addEventListener("click", async (e)=>{
      const tr=e.target.closest("tr[data-id]"); if(!tr) return;
      const clientId=tr.dataset.c, productId=tr.dataset.p;
      if(e.target.classList.contains("lp-del")){
        if(confirm("Eliminare il prezzo personalizzato?")){
          await deleteClientPrice(clientId, productId);
          const updated = await getAll("clientPrices");
          clientPrices.splice(0, clientPrices.length, ...updated);
          renderTable();
        }
      }
      if(e.target.classList.contains("lp-edit")){
        const cur = (await getAll("clientPrices")).find(r=>r.clientId===clientId && r.productId===productId);
        const curPrice = cur ? (+cur.price||0) : 0;
        const ok = await openDialog("Modifica prezzo", `${field("pp","Prezzo","type='number' step='0.01' min='0' value='"+curPrice.toFixed(2)+"'")}`, "Salva");
        if(ok==="ok"){
          await setClientPrice(clientId, productId, +$("#pp").value||0);
          const updated = await getAll("clientPrices");
          clientPrices.splice(0, clientPrices.length, ...updated);
          renderTable();
        }
      }
    });

    $("#lp-export").onclick = async ()=>{
      const all = await getAll("clientPrices");
      const lines = [["client_code","client_name","product_code","product_name","price"]];
      for(const r of all){
        const c=cmap.get(r.clientId), p=pmap.get(r.productId);
        lines.push([c?.code||"", c?.name||"", p?.code||"", p?.name||"", (+r.price||0).toFixed(2)]);
      }
      const csv = lines.map(row=> row.map(v=> `"${String(v).replace(/"/g,'""')}"`).join(",")).join("\n");
      const blob = new Blob([csv],{type:"text/csv"});
      const url = URL.createObjectURL(blob);
      const a=document.createElement("a"); a.href=url; a.download=`listino_prezzi_${todayISO()}.csv`; a.click();
      URL.revokeObjectURL(url);
    };
  },

  // ----- PRODOTTI ----- //
  async prodotti(){
    const prods = await getAll("products");
    $("#app").innerHTML = `
      <div class="card"><h3>Gestione Prodotti</h3>
        <button id="btn-add-prod" class="btn-primary">➕ Aggiungi nuovo</button>
      </div>
      <div class="card">
        <table id="tbl-prod">
          <thead><tr><th>Codice</th><th>Nome</th><th>UM</th><th>Barcode</th><th style="text-align:right">Azioni</th></tr></thead>
          <tbody>
            ${prods.map(p=>`
              <tr data-id="${p.id}">
                <td>${p.code}</td><td>${p.name}</td><td>${p.um||""}</td><td>${p.barcode||""}</td>
                <td style="text-align:right"><button class="btn-ghost btn-edit">✏️</button><button class="btn-ghost btn-del">🗑️</button></td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>`;
    $("#btn-add-prod").onclick = async ()=>{
      const html = `${field("pcode","Codice")}${field("pname","Nome")}${field("pum","UM","value='pz'")}${field("pbc","Barcode")}`;
      const ok = await openDialog("Nuovo prodotto", html, "Salva");
      if(ok==="ok"){
        const rec={id:uuid(),code:$("#pcode").value.trim(),name:$("#pname").value.trim(),um:$("#pum").value.trim()||"pz",barcode:$("#pbc").value.trim()};
        if(!rec.code||!rec.name){ alert("Codice e nome obbligatori."); return; }
        await put("products",rec); await VIEWS.prodotti();
      }
    };
    $("#tbl-prod").addEventListener("click", async e=>{
      const tr=e.target.closest("tr[data-id]"); if(!tr) return;
      const id=tr.dataset.id; const p=prods.find(x=>x.id===id);
      if(e.target.classList.contains("btn-del")){ if(confirm(`Eliminare ${p.code}?`)){ await del("products",id); await VIEWS.prodotti(); } }
      if(e.target.classList.contains("btn-edit")){
        const html = `${field("pcode","Codice",`value="${p.code}"`)}${field("pname","Nome",`value="${p.name}"`)}${field("pum","UM",`value="${p.um||'pz'}"`)}${field("pbc","Barcode",`value="${p.barcode||''}"`)} `;
        const ok = await openDialog("Modifica prodotto", html, "Salva");
        if(ok==="ok"){ p.code=$("#pcode").value.trim(); p.name=$("#pname").value.trim(); p.um=$("#pum").value.trim()||"pz"; p.barcode=$("#pbc").value.trim(); await put("products",p); await VIEWS.prodotti(); }
      }
    });
  },

  // ----- CLIENTI (con storico) ----- //
  async clienti(){
    const clients = await getAll("clients");
    $("#app").innerHTML = `
      <div class="card"><h3>Gestione Clienti</h3>
        <button id="btn-add-cli" class="btn-primary">➕ Aggiungi nuovo</button>
      </div>
      <div class="card">
        <table id="tbl-cli">
          <thead><tr><th>Codice</th><th>Nome</th><th>Barcode</th><th style="text-align:right">Azioni</th></tr></thead>
          <tbody>
            ${clients.map(c=>`
              <tr data-id="${c.id}"><td>${c.code||""}</td><td>${c.name||""}</td><td>${c.barcode||""}</td>
                <td style="text-align:right">
                  <button class="btn-ghost btn-hist">📜 Storico</button>
                  <button class="btn-ghost btn-edit">✏️</button>
                  <button class="btn-ghost btn-del">🗑️</button>
                </td></tr>`).join("")}
          </tbody>
        </table>
      </div>`;
    $("#btn-add-cli").onclick = async ()=>{
      const html = `${field("ccode","Codice")}${field("cname","Nome")}${field("cbc","Barcode cliente")}`;
      const ok = await openDialog("Nuovo cliente", html, "Salva");
      if(ok==="ok"){ const rec={id:uuid(),code:$("#ccode").value.trim(),name:$("#cname").value.trim(),barcode:$("#cbc").value.trim()}; if(!rec.code||!rec.name){ alert("Codice e nome obbligatori."); return; } await put("clients",rec); await VIEWS.clienti(); }
    };
    $("#tbl-cli").addEventListener("click", async e=>{
      const tr=e.target.closest("tr[data-id]"); if(!tr) return;
      const id=tr.dataset.id; const c=clients.find(x=>x.id===id);
      if(e.target.classList.contains("btn-del")){ if(confirm(`Eliminare ${c.code}?`)){ await del("clients",id); await VIEWS.clienti(); } }
      if(e.target.classList.contains("btn-edit")){
        const html = `${field("ccode","Codice",`value="${c.code}"`)}${field("cname","Nome",`value="${c.name}"`)}${field("cbc","Barcode",`value="${c.barcode||''}"`)}`;
        const ok = await openDialog("Modifica cliente", html, "Salva");
        if(ok==="ok"){ c.code=$("#ccode").value.trim(); c.name=$("#cname").value.trim(); c.barcode=$("#cbc").value.trim(); await put("clients",c); await VIEWS.clienti(); }
      }
      if(e.target.classList.contains("btn-hist")){
        await VIEWS.storicoCliente(id);
      }
    });
  },

  // ----- STORICO CLIENTE ----- //
  async storicoCliente(clientId){
    const [client, distributors, moves, batches, products] = await Promise.all([
      get("clients", clientId), getAll("distributors"), getAll("moves"), getAll("batches"), getAll("products")
    ]);
    const pmap=new Map(products.map(p=>[p.id,p]));
    const bmap=new Map(batches.map(b=>[b.id,b]));
    const distIds = distributors.filter(d=>d.clientId===clientId).map(d=>d.id);
    const slotKeys = new Set(distIds.map(id=>`slot:${id}`));
    const rows = [];

    for(const m of moves){
      const isClientMove = slotKeys.has(m.to)||slotKeys.has(m.from);
      if(!isClientMove) continue;
      let descr = "";
      if(m.type==="stock_init"||m.type==="stocktake"){
        const kind = m.type==="stock_init"?"Inventario iniziale":"Inventario";
        const items = (m.items||[]).map(it=>`${pmap.get(it.productId)?.code||""} ${pmap.get(it.productId)?.name||""} = ${it.level}`).join(" • ");
        descr = `${kind}: ${items}`;
      }else if(m.type==="refill_fast"||m.type==="refill_slot"){
        const items = (m.items||[]).map(it=>{
          const b=bmap.get(it.batchId); const p=pmap.get(b?.productId);
          return `${p?.code||""} ${p?.name||""} x ${it.qty}${b?.expiry?` (scad. ${b.expiry})`:""}`;
        }).join(" • ");
        descr = `Ricarica: ${items}`;
      }else{
        descr = m.type;
      }
      rows.push({date:m.date||"", descr});
    }
    rows.sort((a,b)=> (a.date||"").localeCompare(b.date||""));

    $("#app").innerHTML = `
      <div class="card"><h3>Storico — ${client?.code||""} ${client?.name||""}</h3></div>
      <div class="card">
        <table><thead><tr><th>Data</th><th>Descrizione</th></tr></thead>
        <tbody>${rows.length?rows.map(r=>`<tr><td>${r.date}</td><td>${r.descr}</td></tr>`).join(""):`<tr><td colspan="2" class="muted">Nessun movimento per questo cliente.</td></tr>`}</tbody>
        </table>
      </div>
      <div class="row" style="gap:8px"><button id="back" class="btn-secondary">← Torna ai clienti</button></div>
    `;
    $("#back").onclick = ()=> VIEWS.clienti();
  },

  // ----- DISTRIBUTORI ----- //
  async distributori(){
    const [clients, distributors] = await Promise.all([getAll("clients"), getAll("distributors")]);
    const cmap = new Map(clients.map(c=>[c.id, c]));
    $("#app").innerHTML = `
      <div class="card"><h3>Gestione Distributori</h3><button id="btn-add-dist" class="btn-primary">➕ Aggiungi nuovo</button></div>
      <div class="card"><table id="tbl-dist"><thead><tr><th>Cliente</th><th>Modello</th><th>Matricola</th><th>Note</th><th style="text-align:right">Azioni</th></tr></thead>
        <tbody>${distributors.map(d=>`<tr data-id="${d.id}"><td>${cmap.get(d.clientId)?.name||"-"}</td><td>${d.model||""}</td><td>${d.serial||""}</td><td>${d.notes||""}</td>
        <td style="text-align:right"><button class="btn-ghost btn-edit">✏️</button><button class="btn-ghost btn-del">🗑️</button></td></tr>`).join("")}</tbody></table></div>`;
    $("#btn-add-dist").onclick = async ()=>{
      const html = `<label>Cliente</label><select id="d-cli">${clients.map(c=>`<option value="${c.id}">${c.code||""} — ${c.name}</option>`).join("")}</select>${field("d-model","Modello")}${field("d-serial","Matricola")}${field("d-notes","Note")}`;
      const ok = await openDialog("Nuovo distributore", html, "Salva");
      if(ok==="ok"){ const rec={id:uuid(),clientId:$("#d-cli").value,model:$("#d-model").value.trim(),serial:$("#d-serial").value.trim(),notes:$("#d-notes").value.trim()}; if(!rec.clientId){ alert("Seleziona cliente."); return; } await put("distributors",rec); await VIEWS.distributori(); }
    };
    $("#tbl-dist").addEventListener("click", async e=>{
      const tr=e.target.closest("tr[data-id]"); if(!tr) return; const id=tr.dataset.id; const d=distributors.find(x=>x.id===id);
      if(e.target.classList.contains("btn-del")){ const used=(await getAll("moves")).some(m=> (m.to===`slot:${id}`||m.from===`slot:${id}`)); if(used){ alert("Hai movimenti collegati, non eliminabile."); return; } if(confirm("Elimino?")){ await del("distributors",id); await VIEWS.distributori(); } }
      if(e.target.classList.contains("btn-edit")){ const html = `<label>Cliente</label><select id="d-cli">${clients.map(c=>`<option value="${c.id}" ${c.id===d.clientId?'selected':''}>${c.code||""} — ${c.name}</option>`).join("")}</select>${field("d-model","Modello",`value="${d.model||''}"`)}${field("d-serial","Matricola",`value="${d.serial||''}"`)}${field("d-notes","Note",`value="${d.notes||''}"`)}`;
        const ok = await openDialog("Modifica distributore", html, "Salva"); if(ok==="ok"){ d.clientId=$("#d-cli").value; d.model=$("#d-model").value.trim(); d.serial=$("#d-serial").value.trim(); d.notes=$("#d-notes").value.trim(); await put("distributors",d); await VIEWS.distributori(); } }
    });
  },

  // ----- FORNITORE → VAN ----- //
  async vanLoad(){
    const [vans, products] = await Promise.all([getAll("vans"), getAll("products")]);
    if(!vans.length || !products.length){ $("#app").innerHTML=`<div class="card"><p>Servono furgone e prodotto.</p></div>`; return; }
    $("#app").innerHTML = `
      <div class="card"><label>Furgone</label><select id="van">${vans.map(v=>`<option value="${v.id}">${v.name}</option>`).join("")}</select></div>
      <div class="card">
        <h4>Inserimento rapido</h4>
        <div class="row" style="gap:8px;align-items:flex-end">
          <div class="col">${field("bc","Barcode prodotto",'data-barcode-target="true" placeholder="scansiona o digita"')}</div>
        </div>
        <div class="row" style="gap:8px;margin-top:8px">
          <div class="col"><label>Prodotto</label><select id="prod">${products.map(p=>`<option value="${p.id}">${p.code} — ${p.name}</option>`).join("")}</select></div>
          <div class="col">${field("lot","Lotto",'placeholder="es. 12345"')}</div>
          <div class="col">${field("exp","Scadenza",'type="date" value="'+todayISO()+'"')}</div>
          <div class="col">${field("q","Quantità",'type="number" min="1" value="1"')}</div>
        </div>
        <div class="row" style="gap:8px;margin-top:8px">
          <button id="btn-add-line" class="btn-secondary col">Aggiungi riga</button>
          <button id="btn-add" class="btn-primary col">Carica sul van</button>
        </div>
      </div>
      <div class="card">
        <h4>Righe pronte per il carico</h4>
        <table id="van-lines"><thead><tr><th>Codice</th><th>Prodotto</th><th>Lotto</th><th>Scadenza</th><th class="right">Q.tà</th><th></th></tr></thead><tbody></tbody></table>
      </div>
    `;
    const bc=$("#bc"); markBarcodeTarget(bc);
    bc.addEventListener("input", ()=>{ const v=(bc.value||"").trim(); getAll("products").then(ps=>{ const m=matchProductByBarcode(ps, v); if(m){ $("#prod").value=m.id; safeFocus("#lot", {select:true}); } }); });
    $("#lot").addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); safeFocus("#exp"); }});
    $("#exp").addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); safeFocus("#q", {select:true}); }});
    $("#q").addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); $("#btn-add-line").click(); }});

    const tbody=$("#van-lines tbody");
    function addPreview(){
      const pid=$("#prod").value, lot=$("#lot").value.trim(), exp=$("#exp").value, qty=+$("#q").value||0;
      if(!pid||!lot||!exp||qty<=0){ alert("Compila prodotto, lotto, scadenza, quantità."); return; }
      const p=products.find(x=>x.id===pid);
      const tr=document.createElement("tr"); tr.dataset.productId=pid; tr.dataset.lot=lot; tr.dataset.exp=exp; tr.dataset.qty=qty;
      tr.innerHTML = `<td>${p.code}</td><td>${p.name}</td><td>${lot}</td><td>${exp}</td><td class="right">${qty}</td><td class="right"><button class="btn-ghost vdel">🗑️</button></td>`;
      tbody.appendChild(tr);
      bc.value=""; $("#lot").value=""; $("#q").value=1; $("#exp").value=todayISO(); safeFocus(bc);
    }
    $("#btn-add-line").onclick = addPreview;
    tbody.addEventListener("click", e=>{ if(e.target.classList.contains("vdel")) e.target.closest("tr")?.remove(); });
    $("#btn-add").onclick = async ()=>{
      const rows = Array.from(tbody.querySelectorAll("tr")).map(tr=>({productId:tr.dataset.productId, lot:tr.dataset.lot, expiry:tr.dataset.exp, qty:+tr.dataset.qty||0}));
      if(!rows.length){ alert("Nessuna riga."); return; }
      const vanId=$("#van").value;
      for(const r of rows){
        const b={id:uuid(),productId:r.productId,lot:r.lot,expiry:r.expiry,qty:0}; await put("batches",b);
        await put("vanStock",{id:uuid(),vanId,batchId:b.id,qty:r.qty});
        await put("moves",{id:uuid(),date:todayISO(),type:"carico_van_fornitore",to:`van:${vanId}`,items:[{batchId:b.id,qty:r.qty}]});
      }
      alert("Caricato sul furgone.");
      tbody.innerHTML=""; safeFocus(bc);
    };
  },

  // ----- GIACENZA VAN ----- //
  async vanStockView(){
    const [vans, vanStock, batches, products] = await Promise.all([ getAll("vans"), getAll("vanStock"), getAll("batches"), getAll("products") ]);
    if(!vans.length){ $("#app").innerHTML=`<div class="card"><p>Nessun furgone.</p></div>`; return; }
    const bmap = new Map(batches.map(b=>[b.id,b]));
    const pmap = new Map(products.map(p=>[p.id,p]));
    $("#app").innerHTML = `
      <div class="card">
        <div class="row" style="gap:8px">
          <div class="col"><label>Furgone</label>
            <select id="gs-van">${vans.map(v=>`<option value="${v.id}">${v.name}</option>`).join("")}</select>
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="gs-refresh" class="btn-secondary" type="button">Aggiorna</button>
          </div>
        </div>
      </div>
      <div class="card">
        <h4 style="margin:0 0 8px">Giacenza</h4>
        <table id="gs-table"><thead>
          <tr><th>Codice</th><th>Prodotto</th><th>Lotto</th><th>Scadenza</th><th class="right">Q.tà</th><th>UM</th></tr>
        </thead><tbody></tbody></table>
      </div>
    `;
    async function render(){
      const vanId = $("#gs-van").value;
      const agg = new Map();
      for(const s of await getAll("vanStock")){
        if(s.vanId!==vanId || (s.qty||0)<=0) continue;
        const b=bmap.get(s.batchId); if(!b) continue;
        const key = `${b.productId}|${b.lot}|${b.expiry}`;
        agg.set(key, (agg.get(key)||0) + (s.qty||0));
      }
      const rows = Array.from(agg.entries()).map(([k,q])=>{
        const [pid,lot,exp] = k.split("|");
        const p = pmap.get(pid);
        return {code:p?.code||"", name:p?.name||"", lot, exp, qty:q, um:p?.um||"pz"};
      }).sort((a,b)=> (a.code||"").localeCompare(b.code||"") || (a.exp||"").localeCompare(b.exp||"") || (a.lot||"").localeCompare(b.lot||""));
      const tbody=$("#gs-table tbody");
      tbody.innerHTML = rows.length
        ? rows.map(r=>`<tr><td>${r.code}</td><td>${r.name}</td><td>${r.lot}</td><td>${r.exp}</td><td class="right">${r.qty}</td><td>${r.um}</td></tr>`).join("")
        : `<tr><td colspan="6" class="muted">Nessuna giacenza.</td></tr>`;
    }
    $("#gs-van").onchange = render;
    $("#gs-refresh").onclick = render;
    render();
  },

  // ----- AVVISI SCADENZE (VAN + DISTRIBUTORI) ----- //
  async expAlerts(){
    const [products, vanAlerts, distAlerts] = await Promise.all([
      getAll("products"),
      buildVanExpiryAlerts(30),
      buildDistributorExpiryAlerts(30, 90)
    ]);
    const alerts = [...vanAlerts, ...distAlerts];
    const pmap = new Map(products.map(p=>[p.id,p]));
    $("#app").innerHTML = `
      <div class="card">
        <div class="row" style="gap:8px;align-items:center">
          <div class="col"><h3 style="margin:0">Avvisi scadenze</h3></div>
          <div class="col" style="text-align:right">
            <button id="exp-reset" class="btn-ghost">Ripristina avvisi ignorati</button>
          </div>
        </div>
        <div class="muted" style="font-size:12px">Mostro lotti su furgone e distributori in scadenza ≤30 giorni (rosso ≤7). Il tasto Ignora nasconde la singola riga.</div>
      </div>
      <div class="card" id="exp-body"></div>
    `;
    function renderRows(list){
      if(!list.length) return `<div class="muted">Nessun avviso.</div>`;
      return `
        <table>
          <thead>
            <tr><th>Luogo</th><th>Codice</th><th>Prodotto</th><th>Lotto</th><th>Scadenza</th><th class="right">Q.tà</th><th class="right">Giorni</th><th class="right">Azioni</th></tr>
          </thead>
          <tbody>
            ${list.map(a=>{
              const p=pmap.get(a.productId);
              const cls = a.kind==="red" ? "exp-red" : "exp-amber";
              return `<tr class="${cls}" data-key="${a.key}">
                <td>${a.place}</td>
                <td>${p?.code||""}</td>
                <td>${p?.name||""}</td>
                <td>${a.lot||""}</td>
                <td>${a.expiry}</td>
                <td class="right">${a.qty}</td>
                <td class="right">${a.daysLeft}</td>
                <td class="right"><button class="btn-secondary exp-dismiss">Ignora</button></td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      `;
    }
    $("#exp-body").innerHTML = renderRows(alerts);
    $("#exp-body").addEventListener("click", async (e)=>{
      if(!e.target.classList.contains("exp-dismiss")) return;
      const tr = e.target.closest("tr[data-key]"); const key=tr?.dataset.key;
      if(!key) return;
      await addDismissedExp(key);
      tr.remove();
      const anyLeft = $("#exp-body tbody")?.querySelector("tr");
      if(!anyLeft) $("#exp-body").innerHTML = `<div class="muted">Nessun avviso.</div>`;
    });
    $("#exp-reset").onclick = async ()=>{
      await clearDismissedExp();
      const [v2, d2] = await Promise.all([ buildVanExpiryAlerts(30), buildDistributorExpiryAlerts(30, 90) ]);
      $("#exp-body").innerHTML = renderRows([...v2, ...d2]);
    };
  },

  // ----- STAMPA VAN ----- //
  async printVan(){
    const vans=await getAll("vans"); if(!vans.length){ alert("Nessun furgone."); return; }
    const sel = `<label>Furgone</label><select id="van">${vans.map(v=>`<option value="${v.id}">${v.name}</option>`).join("")}</select>`;
    const __res = await openDialog("Stampa giacenza furgone", sel, "Stampa");
    if(__res!=="ok") return;
    const vanId = ($("#van")||{}).value;
    const [vanStock, batches, products] = await Promise.all([ getAll("vanStock"), getAll("batches"), getAll("products") ]);
    const pmap = new Map(products.map(p=>[p.id,p]));
    const bmap = new Map(batches.map(b=>[b.id,b]));
    const agg = new Map();
    for(const s of vanStock){
      if(s.vanId!==vanId || (s.qty||0)<=0) continue;
      const b=bmap.get(s.batchId); if(!b) continue;
      const key = `${b.productId}|${b.lot}|${b.expiry}`;
      agg.set(key, (agg.get(key)||0) + (s.qty||0));
    }
    const rows = Array.from(agg.entries()).map(([key,qty])=>{
      const [pid,lot,exp]=key.split("|");
      const p=pmap.get(pid);
      return {code:p?.code||"", name:p?.name||"", lot, expiry:exp, qty, um:p?.um||"pz"};
    }).sort((a,b)=> (a.code||"").localeCompare(b.code||"") || (a.expiry||"").localeCompare(b.expiry||"") || (a.lot||"").localeCompare(b.lot||""));
    if(!rows.length){ alert("Nessuna giacenza su questo furgone."); return; }
    printTable("Giacenza furgone", `Data: ${todayISO()} — Furgone: ${vans.find(v=>v.id===vanId)?.name||""}`, {
      thead: `<tr><th>Codice</th><th>Prodotto</th><th>Lotto</th><th>Scadenza</th><th class="right">Q.tà</th><th>UM</th></tr>`,
      tbody: rows.map(r=>`<tr><td>${r.code}</td><td>${r.name}</td><td>${r.lot}</td><td>${r.expiry}</td><td class="right">${r.qty}</td><td>${r.um}</td></tr>`).join("")
    });
  }
};

// ============ Bootstrap + seed ============ //
(async function init(){
  await idb();
  ensureDialog();
  setNav();
showView("dashboard");
const shouldSeed = localStorage.getItem("skipSeed") !== "1";

  // seed minimi
if (shouldSeed && !(await getAll("products")).length){
  await put("products",{id:uuid(),code:"8023696005458",name:"CROSTATINA CACAO",um:"pz",barcode:"8023696005458"});
  await put("products",{id:uuid(),code:"8003130713378",name:"TORTINA SAN CARLO",um:"pz",barcode:"8003130713378"});
}

if (shouldSeed && !(await getAll("vans")).length){
  await put("vans",{id:uuid(),name:"FIAT DUCATO EH922JG"});
}

if (shouldSeed && !(await getAll("clients")).length){
  await put("clients",{id:uuid(),code:"TFG",name:"TERME VESUVIANE",barcode:"8002580007525"});
}

if (shouldSeed && !(await getAll("distributors")).length){
  const cli=(await getAll("clients"))[0];
  await put("distributors",{id:uuid(),clientId:cli.id,model:"FAS900",serial:"3432"});
}

  // badge avvisi scadenze (van + distributori)
  (async ()=>{
    const [alertsV, alertsD] = await Promise.all([
      buildVanExpiryAlerts(30).catch(()=>[]),
      buildDistributorExpiryAlerts(30, 90).catch(()=>[])
    ]);
    const total = (alertsV?.length||0) + (alertsD?.length||0);
    if(total){
      const btn = [...document.querySelectorAll('[data-view="exp-alerts"]')][0];
      if(btn){
        const span = document.createElement("span");
        span.textContent = ` (${total})`;
        span.style.color = "#b91c1c";
        btn.appendChild(span);
      }
    }
  })();

  // ====== ALERT ALL'AVVIO: scaduti + in scadenza (Van + Distributori) ======
  try {
    const [vanAlerts, distAlerts] = await Promise.all([
      buildVanExpiryAlerts(30).catch(()=>[]),
      buildDistributorExpiryAlerts(30, 90).catch(()=>[])
    ]);
    const all = [...vanAlerts, ...distAlerts];

    const expired = all.filter(a => a.expiry && daysUntil(a.expiry) <= 0);
    const near    = all.filter(a => a.expiry && daysUntil(a.expiry) > 0 && daysUntil(a.expiry) <= 30);

    if (expired.length || near.length){
      const row = (a) => {
        const gg = daysUntil(a.expiry);
        const when = gg<=0 ? `SCADUTO` : `-${gg} gg`;
        return `<tr>
          <td>${a.place||""}</td>
          <td>${a.productId||""}</td>
          <td>${a.lot||""}</td>
          <td>${a.expiry||""}</td>
          <td style="text-align:right">${a.qty||0}</td>
          <td style="text-align:right">${when}</td>
        </tr>`;
      };

      const tbl = (list, title) => list.length
        ? `<h4 style="margin:10px 0 4px">${title}</h4>
           <table style="width:100%;border-collapse:collapse">
             <thead>
              <tr><th>Luogo</th><th>Prodotto</th><th>Lotto</th><th>Scadenza</th><th style="text-align:right">Q.tà</th><th style="text-align:right">Giorni</th></tr>
             </thead>
             <tbody>${list.map(row).join("")}</tbody>
           </table>`
        : "";

      const html = `
        <div class="alert">
          <div><strong>Avvisi scadenze all’avvio</strong></div>
        </div>
        ${tbl(expired, "Prodotti SCADUTI")}
        ${tbl(near,    "Prodotti in scadenza (≤30 giorni)")}
      `;
      await openDialog("Attenzione scadenze", html, "OK");
    }
  } catch(e){
    console.warn("Startup expiry alert error", e);
  }

  const view=(location.hash||"#ricarica").slice(1);
  await showView(view);
})();

// ============ Styles quick ============ //
(()=>{
  const css = `.row{display:flex;gap:8px;flex-wrap:wrap}.col{flex:1 1 240px;min-width:200px}
  .btn-primary{background:#2563eb;color:#fff;border:none;padding:8px 12px;border-radius:8px;cursor:pointer}
  .btn-secondary{background:#e5e7eb;border:none;padding:8px 12px;border-radius:8px;cursor:pointer}
  .btn-ghost{background:transparent;border:1px solid #ddd;padding:6px 10px;border-radius:8px;cursor:pointer}
  .card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:12px;margin:8px 0}
  table{width:100%;border-collapse:collapse}th,td{border:1px solid #eee;padding:6px}th{background:#f9fafb}
  .right{text-align:right}.muted{color:#666}
  .alert{background:#fff7ed;border:1px solid #f59e0b;padding:8px 12px;border-radius:10px;margin:6px 0;display:flex;justify-content:space-between;gap:12px}
  .alert strong{color:#9a3412}.exp-red{background:#ffe5e5}.exp-amber{background:#fff6e0}`;
  const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
})();
// ----- DEPOSITO (carico da fornitore + giacenza deposito) -----
VIEWS.deposito = async function(){
  const products = await getAll("products");

  $("#app").innerHTML = `
    <div class="card">
      <h3 style="margin:0 0 8px">Deposito — Carico da fornitore</h3>
      <div class="row" style="gap:8px;align-items:flex-end">
        <div class="col"><label for="wh-bc">Barcode prodotto</label>
          <input id="wh-bc" data-barcode-target="true" placeholder="scansiona o digita">
        </div>
      </div>
      <div class="row" style="gap:8px;margin-top:8px">
        <div class="col"><label>Prodotto</label>
          <select id="wh-prod">${products.map(p=>`<option value="${p.id}">${p.code} — ${p.name}</option>`).join("")}</select>
        </div>
        <div class="col"><label for="wh-lot">Lotto</label><input id="wh-lot" placeholder="es. 12345"></div>
        <div class="col"><label for="wh-exp">Scadenza</label><input id="wh-exp" type="date" value="${todayISO()}"></div>
        <div class="col"><label for="wh-q">Quantità</label><input id="wh-q" type="number" min="1" value="1"></div>
      </div>
      <div class="row" style="gap:8px;margin-top:8px">
        <button id="wh-add-line" class="btn-secondary col">Aggiungi riga</button>
        <button id="wh-load" class="btn-primary col">Carica su Deposito</button>
      </div>
    </div>

    <div class="card">
      <h4 style="margin:0 0 8px">Righe pronte</h4>
      <table id="wh-lines"><thead><tr><th>Codice</th><th>Prodotto</th><th>Lotto</th><th>Scadenza</th><th class="right">Q.tà</th><th></th></tr></thead><tbody></tbody></table>
    </div>

    <div class="card">
      <h4 style="margin:0 0 8px">Giacenza deposito</h4>
      <table id="wh-table"><thead>
        <tr><th>Codice</th><th>Prodotto</th><th>Lotto</th><th>Scadenza</th><th class="right">Q.tà</th><th>UM</th></tr>
      </thead><tbody></tbody></table>
      <div class="row" style="gap:8px;margin-top:8px">
        <button id="wh-refresh" class="btn-secondary">Aggiorna</button>
      </div>
    </div>
  `;

  const bc=$("#wh-bc"); if (typeof markBarcodeTarget === "function") markBarcodeTarget(bc);
  bc?.addEventListener("input", ()=>{
    const v=(bc.value||"").trim();
    const m=(typeof matchProductByBarcode==="function")? matchProductByBarcode(products, v) : null;
    if(m){ $("#wh-prod").value=m.id; if(typeof safeFocus==="function") safeFocus("#wh-lot",{select:true}); }
  });
  $("#wh-lot").addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); safeFocus("#wh-exp"); }});
  $("#wh-exp").addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); safeFocus("#wh-q",{select:true}); }});
  $("#wh-q").addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); $("#wh-add-line").click(); }});

  const tbody=$("#wh-lines tbody");
  function addPreview(){
    const pid=$("#wh-prod").value, lot=$("#wh-lot").value.trim(), exp=$("#wh-exp").value, qty=+$("#wh-q").value||0;
    if(!pid||!lot||!exp||qty<=0){ alert("Compila prodotto, lotto, scadenza, quantità."); return; }
    const p=products.find(x=>x.id===pid);
    const tr=document.createElement("tr"); tr.dataset.productId=pid; tr.dataset.lot=lot; tr.dataset.exp=exp; tr.dataset.qty=qty;
    tr.innerHTML = `<td>${p.code}</td><td>${p.name}</td><td>${lot}</td><td>${exp}</td><td class="right">${qty}</td><td class="right"><button class="btn-ghost wh-del">🗑️</button></td>`;
    tbody.appendChild(tr);
    bc.value=""; $("#wh-lot").value=""; $("#wh-q").value=1; $("#wh-exp").value=todayISO(); safeFocus(bc);
  }
  $("#wh-add-line").onclick = addPreview;
  tbody.addEventListener("click", e=>{ if(e.target.classList.contains("wh-del")) e.target.closest("tr")?.remove(); });

  $("#wh-load").onclick = async ()=>{
    const rows = Array.from(tbody.querySelectorAll("tr")).map(tr=>({productId:tr.dataset.productId, lot:tr.dataset.lot, expiry:tr.dataset.exp, qty:+tr.dataset.qty||0}));
    if(!rows.length){ alert("Nessuna riga."); return; }
    for(const r of rows){
      // 1) crea/segna il lotto
      const b={id:uuid(),productId:r.productId,lot:r.lot,expiry:r.expiry,qty:0};
      await put("batches",b);
      // 2) aggiungi giacenza deposito per quel lotto
      await put("warehouseStock",{id:uuid(),batchId:b.id,qty:r.qty});
      // 3) log contabile
      await put("moves",{id:uuid(),date:todayISO(),type:"carico_deposito_fornitore",from:"supplier",to:"wh",items:[{batchId:b.id,qty:r.qty}]});
    }
    alert("Caricato in deposito.");
    tbody.innerHTML="";
    await renderWhStock();
    safeFocus(bc);
  };

  async function renderWhStock(){
    const [wh, batches, products] = await Promise.all([ getAll("warehouseStock"), getAll("batches"), getAll("products") ]);
    const bmap = new Map(batches.map(b=>[b.id,b]));
    const pmap = new Map(products.map(p=>[p.id,p]));
    const agg = new Map();
    for(const s of wh){
      if((s.qty||0)<=0) continue;
      const b=bmap.get(s.batchId); if(!b) continue;
      const key = `${b.productId}|${b.lot}|${b.expiry}`;
      agg.set(key, (agg.get(key)||0) + (s.qty||0));
    }
    const rows = Array.from(agg.entries()).map(([k,q])=>{
      const [pid,lot,exp]=k.split("|");
      const p=pmap.get(pid);
      return {code:p?.code||"", name:p?.name||"", lot, exp, qty:q, um:p?.um||"pz"};
    }).sort((a,b)=> (a.code||"").localeCompare(b.code||"") || (a.exp||"").localeCompare(b.exp||"") || (a.lot||"").localeCompare(b.lot||""));
    const t=$("#wh-table tbody");
    t.innerHTML = rows.length
      ? rows.map(r=>`<tr><td>${r.code}</td><td>${r.name}</td><td>${r.lot}</td><td>${r.exp}</td><td class="right">${r.qty}</td><td>${r.um}</td></tr>`).join("")
      : `<tr><td colspan="6" class="muted">Nessuna giacenza in deposito.</td></tr>`;
  }
  $("#wh-refresh").onclick = renderWhStock;
  renderWhStock();
};

// ----- DEPOSITO → VAN (trasferimento con FEFO) -----
VIEWS.depositoToVan = async function(){
  const [vans, products] = await Promise.all([ getAll("vans"), getAll("products") ]);
  if(!vans.length){ $("#app").innerHTML=`<div class="card"><p>Serve almeno un furgone.</p></div>`; return; }

  $("#app").innerHTML = `
    <div class="card">
      <div class="row" style="gap:8px">
        <div class="col"><label>Furgone</label>
          <select id="dv-van">${vans.map(v=>`<option value="${v.id}">${v.name}</option>`).join("")}</select>
        </div>
      </div>
    </div>

    <div class="card">
      <h4>Prelievo dal deposito</h4>

      <!-- NUOVO: barcode prodotto -->
      <div class="row" style="gap:8px;align-items:flex-end">
        <div class="col">
          <label for="dv-bc">Barcode prodotto</label>
          <input id="dv-bc" data-barcode-target="true" placeholder="scansiona o digita">
        </div>
      </div>

      <div class="row" style="gap:8px;align-items:flex-end; margin-top:8px">
        <div class="col"><label>Prodotto</label>
          <select id="dv-prod"><option value="">— Seleziona —</option>
            ${products.map(p=>`<option value="${p.id}">${p.code} — ${p.name}</option>`).join("")}
          </select>
        </div>
        <div class="col"><label>Quantità</label>
          <input id="dv-qty" type="number" min="1" value="1">
        </div>
        <div class="col" style="align-self:flex-end">
          <button id="dv-add" class="btn-secondary" type="button" style="width:100%">Inserisci</button>
        </div>
        <div class="col" style="align-self:flex-end">
          <button id="dv-finish" class="btn-primary" type="button" style="width:100%">Trasferisci (salva)</button>
        </div>
      </div>
    </div>

    <div class="card">
      <h4 style="margin:0 0 8px">Righe da trasferire</h4>
      <table id="dv-table">
        <thead><tr><th>Codice</th><th>Prodotto</th><th class="right">Q.tà</th><th></th></tr></thead>
        <tbody></tbody>
      </table>
      <div class="row" style="gap:8px;margin-top:8px">
        <button id="dv-reset" class="btn-ghost col">Svuota lista</button>
      </div>
    </div>

    <div class="card">
      <h4 style="margin:0 0 8px">Giacenza deposito (per controllo)</h4>
      <table id="dv-wh"><thead>
        <tr><th>Codice</th><th>Prodotto</th><th>Lotto</th><th>Scadenza</th><th class="right">Q.tà</th></tr>
      </thead><tbody></tbody></table>
      <div class="row" style="gap:8px;margin-top:8px">
        <button id="dv-refresh" class="btn-secondary">Aggiorna</button>
      </div>
    </div>
  `;

  // === NUOVO: supporto barcode ===
  const bc = $("#dv-bc");
  if (typeof markBarcodeTarget === "function") markBarcodeTarget(bc);
  bc?.addEventListener("input", ()=>{
    const v = (bc.value||"").trim();
    const m = (typeof matchProductByBarcode==="function") ? matchProductByBarcode(products, v) : null;
    if(m){
      $("#dv-prod").value = m.id;
      if (typeof safeFocus==="function") safeFocus("#dv-qty",{select:true});
    }
  });
  // Invio da quantità = aggiungi riga
  $("#dv-qty").addEventListener("keydown",(e)=>{ if(e.key==="Enter"){ e.preventDefault(); $("#dv-add").click(); }});

  const tbody=$("#dv-table tbody");
  function addRow(pid,q){
    const p=products.find(x=>x.id===pid); if(!p) return;
    const ex = Array.from(tbody.querySelectorAll("tr")).find(tr=>tr.dataset.productId===pid);
    if(ex){ ex.dataset.qty = (+ex.dataset.qty||0) + q; ex.querySelector(".q").textContent=(+ex.dataset.qty); return; }
    const tr=document.createElement("tr"); tr.dataset.productId=pid; tr.dataset.qty=q;
    tr.innerHTML=`<td>${p.code}</td><td>${p.name}</td><td class="right q">${q}</td><td class="right"><button class="btn-ghost dv-del">🗑️</button></td>`;
    tbody.appendChild(tr);
  }

  $("#dv-add").onclick = ()=>{
    const pid=$("#dv-prod").value, q=+($("#dv-qty").value||0);
    if(!pid||q<=0){ alert("Seleziona prodotto e quantità"); return; }
    addRow(pid,q);
    // reset rapido per nuovo barcode
    $("#dv-prod").value="";
    $("#dv-qty").value=1;
    if (typeof safeFocus==="function") safeFocus("#dv-bc",{select:true});
  };
  tbody.addEventListener("click", e=>{ if(e.target.classList.contains("dv-del")) e.target.closest("tr")?.remove(); });
  $("#dv-reset").onclick = ()=> tbody.innerHTML="";

  async function renderWh(){
    const [wh, batches, products] = await Promise.all([ getAll("warehouseStock"), getAll("batches"), getAll("products") ]);
    const bmap = new Map(batches.map(b=>[b.id,b]));
    const pmap = new Map(products.map(p=>[p.id,p]));
    const rows = [];
    for(const s of wh){
      if((s.qty||0)<=0) continue;
      const b=bmap.get(s.batchId); if(!b) continue;
      const p=pmap.get(b.productId);
      rows.push({code:p?.code||"", name:p?.name||"", lot:b.lot||"", exp:b.expiry||"", qty:s.qty||0});
    }
    rows.sort((a,b)=> (a.code||"").localeCompare(b.code||"") || (a.exp||"").localeCompare(b.exp||""));
    $("#dv-wh tbody").innerHTML = rows.length
      ? rows.map(r=>`<tr><td>${r.code}</td><td>${r.name}</td><td>${r.lot}</td><td>${r.exp}</td><td class="right">${r.qty}</td></tr>`).join("")
      : `<tr><td colspan="5" class="muted">Deposito vuoto.</td></tr>`;
  }
  $("#dv-refresh").onclick = renderWh;
  renderWh();

  // FEFO: preleva i lotti con scadenza più vicina
  $("#dv-finish").onclick = async ()=>{
    const rows = Array.from(tbody.querySelectorAll("tr")).map(tr=>({productId:tr.dataset.productId, qty:+tr.dataset.qty||0})).filter(r=>r.productId&&r.qty>0);
    if(!rows.length){ alert("Nessuna riga da trasferire."); return; }

    const vanId=$("#dv-van").value;
    const [wh, batches, products] = await Promise.all([ getAll("warehouseStock"), getAll("batches"), getAll("products") ]);
    const bmap = new Map(batches.map(b=>[b.id,b]));

    // Pre-check disponibilità deposito
    const availableByProduct = new Map();
    for(const s of wh){
      const b=bmap.get(s.batchId); if(!b) continue;
      if((s.qty||0)<=0) continue;
      availableByProduct.set(b.productId, (availableByProduct.get(b.productId)||0) + (s.qty||0));
    }
    const shortages=[];
    for(const r of rows){
      const have = availableByProduct.get(r.productId)||0;
      if(have < r.qty){
        const p = products.find(x=>x.id===r.productId);
        shortages.push(`${p?.code||""} — ${p?.name||""}: richiesti ${r.qty}, disponibili ${have}`);
      }
    }
    if(shortages.length){ alert("Scorte deposito insufficienti:\n\n"+shortages.join("\n")); return; }

    const itemsMove=[];
    for(const r of rows){
      let need=r.qty;
      const lots = wh
        .map(s=>({s,b:bmap.get(s.batchId)}))
        .filter(x=>x.b && x.b.productId===r.productId && (x.s.qty||0)>0)
        .sort((a,b)=>(a.b.expiry||"").localeCompare(b.b.expiry||""));
      for(const it of lots){
        if(need<=0) break;
        const take=Math.min(need, it.s.qty||0);
        if(take<=0) continue;
        it.s.qty -= take;
        if(it.s.qty<=0) await del("warehouseStock", it.s.id); else await put("warehouseStock", it.s);
        await put("vanStock", { id:uuid(), vanId, batchId: it.b.id, qty: take });
        itemsMove.push({batchId: it.b.id, qty: take});
        need -= take;
      }
    }

    if(itemsMove.length){
      await put("moves",{ id:uuid(), date:todayISO(), type:"van_da_deposito", from:`wh`, to:`van:${vanId}`, items: itemsMove });
    }
    alert("Trasferimento completato.");
    tbody.innerHTML="";
    await renderWh();
    if (typeof safeFocus==="function") safeFocus("#dv-bc",{select:true});
  };

  // focus iniziale sul barcode
  if (typeof safeFocus==="function") safeFocus("#dv-bc");
};

// ----- RIEPILOGO MAGAZZINO (entrate/uscite/saldi per periodo) -----
VIEWS.magazzino = async function(){
  const [moves, batches, products, vans] = await Promise.all([
    getAll("moves").catch(()=>[]),
    getAll("batches").catch(()=>[]),
    getAll("products").catch(()=>[]),
    getAll("vans").catch(()=>[])
  ]);

  const pmap = new Map(products.map(p=>[p.id,p]));
  const bmap = new Map(batches.map(b=>[b.id,b]));
  const vanOptions = vans.map(v=>`<option value="${v.id}">${v.name}</option>`).join("");

  // UI
  $("#app").innerHTML = `
    <div class="card">
      <h3 style="margin:0 0 8px">📊 Riepilogo magazzino</h3>
      <div class="row" style="gap:8px">
        <div class="col">
          <label>Ambito</label>
          <select id="mr-scope">
            <option value="wh">Deposito</option>
            <option value="vans">Tutti i van</option>
            <option value="van">Van specifico</option>
          </select>
        </div>
        <div class="col">
          <label>Van</label>
          <select id="mr-van">${vanOptions}</select>
        </div>
        <div class="col">
          <label>Dal</label>
          <input type="date" id="mr-from" value="${todayISO()}">
        </div>
        <div class="col">
          <label>Al</label>
          <input type="date" id="mr-to" value="${todayISO()}">
        </div>
        <div class="col" style="align-self:flex-end">
          <button id="mr-run" class="btn-primary" style="width:100%">Calcola</button>
        </div>
        <div class="col" style="align-self:flex-end">
          <button id="mr-csv" class="btn-secondary" style="width:100%">Esporta CSV</button>
        </div>
      </div>
      <div class="muted" style="font-size:12px;margin-top:6px">
        Regole: Deposito = + se <code>to=wh</code>, − se <code>from=wh</code> • Van = + se <code>to=van:…</code>, − se <code>from=van:…</code>
      </div>
    </div>

    <div class="card" id="mr-summ">
      <h4 style="margin:0 0 8px">Saldi per prodotto</h4>
      <div class="muted">Compila i filtri e premi “Calcola”.</div>
    </div>

    <div class="card" id="mr-moves">
      <h4 style="margin:0 0 8px">Movimenti</h4>
      <div class="muted">Nessun dato.</div>
    </div>
  `;

  function updateVanVisibility(){
    const scope=$("#mr-scope").value;
    $("#mr-van").closest(".col").style.display = (scope==="van") ? "" : "none";
  }
  $("#mr-scope").onchange = updateVanVisibility;
  updateVanVisibility();

  const inRange = (d, from, to) => (!from || d>=from) && (!to || d<=to);

  function* iterSignedLines(scope, vanId, dFrom, dTo){
    for(const m of moves){
      const d = m.date || "";
      if(!inRange(d, dFrom, dTo)) continue;
      for(const it of (m.items||[])){
        const b = bmap.get(it.batchId);
        const pid = b?.productId; if(!pid) continue;
        const qty = +it.qty || 0;
        let sign = 0;
        if(scope==="wh"){ if(m.to==="wh") sign=+1; if(m.from==="wh") sign=-1; }
        else if(scope==="vans"){ if((m.to||"").startsWith("van:")) sign=+1; if((m.from||"").startsWith("van:")) sign=-1; }
        else if(scope==="van"){ const key=`van:${vanId}`; if(m.to===key) sign=+1; if(m.from===key) sign=-1; }
        if(!sign) continue;
        yield { date:d, type:m.type||"", from:m.from||"", to:m.to||"", productId:pid, batch:b, qtySigned:sign*qty, qty };
      }
    }
  }

  // lines deve essere visibile anche al CSV
  let lines = [];

  function render(){
    const scope = $("#mr-scope").value;
    const vanId = $("#mr-van").value;
    const dFrom = $("#mr-from").value;
    const dTo   = $("#mr-to").value;

    // reset e ricalcolo
    lines = [];
    const perProd = new Map();

    for(const row of iterSignedLines(scope, vanId, dFrom, dTo)){
      lines.push(row);
      const cur = perProd.get(row.productId) || {in:0, out:0};
      if(row.qtySigned > 0) cur.in += row.qtySigned; else cur.out += -row.qtySigned;
      perProd.set(row.productId, cur);
    }

    // SALDI per prodotto
    const rows = [];
    let totIn=0, totOut=0;
    for(const [pid, agg] of perProd){
      const p = pmap.get(pid);
      const saldo = agg.in - agg.out;
      totIn += agg.in; totOut += agg.out;
      rows.push({code:p?.code||"", name:p?.name||"", um:p?.um||"pz", in:agg.in, out:agg.out, saldo});
    }
    rows.sort((a,b)=> (a.code||"").localeCompare(b.code||""));

    $("#mr-summ").innerHTML = `
      <h4 style="margin:0 0 8px">Saldi per prodotto</h4>
      <table>
        <thead>
          <tr><th>Codice</th><th>Prodotto</th><th>UM</th>
              <th class="right">Entrate</th><th class="right">Uscite</th><th class="right">Saldo</th></tr>
        </thead>
        <tbody>
          ${rows.length ? rows.map(r=>`
            <tr>
              <td>${r.code}</td><td>${r.name}</td><td>${r.um}</td>
              <td class="right">${r.in}</td><td class="right">${r.out}</td><td class="right">${r.saldo}</td>
            </tr>
          `).join("") : `<tr><td colspan="6" class="muted">Nessun movimento nel periodo.</td></tr>`}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="3" class="right"><b>Totali</b></td>
            <td class="right"><b>${totIn}</b></td>
            <td class="right"><b>${totOut}</b></td>
            <td class="right"><b>${totIn - totOut}</b></td>
          </tr>
        </tfoot>
      </table>
    `;

    // MOVIMENTI dettagliati
    lines.sort((a,b)=> (a.date||"").localeCompare(b.date||"") || (a.type||"").localeCompare(b.type||""));
    $("#mr-moves").innerHTML = `
      <h4 style="margin:0 0 8px">Movimenti</h4>
      <table>
        <thead>
          <tr>
            <th>Data</th><th>Tipo</th><th>Da → A</th><th>Codice</th><th>Prodotto</th>
            <th>Lotto</th><th>Scad.</th><th class="right">Segno</th><th class="right">Q.tà</th>
          </tr>
        </thead>
        <tbody>
          ${lines.length ? lines.map(r=>{
            const p=pmap.get(r.productId);
            const segno = r.qtySigned>0 ? "+" : "−";
            return `<tr>
              <td>${r.date}</td>
              <td>${r.type}</td>
              <td>${r.from||""} → ${r.to||""}</td>
              <td>${p?.code||""}</td>
              <td>${p?.name||""}</td>
              <td>${r.batch?.lot||""}</td>
              <td>${r.batch?.expiry||""}</td>
              <td class="right">${segno}</td>
              <td class="right">${Math.abs(r.qtySigned)}</td>
            </tr>`;
          }).join("") : `<tr><td colspan="9" class="muted">Nessun movimento nel periodo.</td></tr>`}
        </tbody>
      </table>
    `;
  } // fine render

  // Esporta CSV (usa "lines" calcolate da render)
  $("#mr-csv").onclick = ()=>{
    const linesCsv = [["date","type","from","to","product_code","product_name","lot","expiry","sign","qty"]];
    for(const r of lines){
      const p=pmap.get(r.productId);
      linesCsv.push([
        r.date, r.type, r.from||"", r.to||"",
        p?.code||"", p?.name||"", r.batch?.lot||"", r.batch?.expiry||"",
        r.qtySigned>0 ? "+" : "-", Math.abs(r.qtySigned)
      ]);
    }
    const csv = linesCsv.map(row=> row.map(v=> `"${String(v).replace(/"/g,'""')}"`).join(",")).join("\n");
    const blob = new Blob([csv],{type:"text/csv"});
    const url = URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=url;
    a.download=`riepilogo_magazzino_${$("#mr-scope").value}_${$("#mr-from").value||"start"}_${$("#mr-to").value||"end"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  $("#mr-run").onclick = render;
}; // fine VIEWS.magazzino


// ----- RESET DATI -----
VIEWS.reset = async function(){
  const html = `
    <div class="alert">
      <div><strong>Attenzione</strong> — quest’azione elimina tutti i dati locali (prodotti, clienti, lotti, giacenze, movimenti, prezzi, impostazioni).</div>
    </div>
    <p>Scegli come vuoi ripartire:</p>
    <label style="display:block;margin:6px 0">
      <input type="radio" name="rst" value="empty" checked> Reset vuoto (nessun dato di esempio)
    </label>
    <label style="display:block;margin:6px 0">
      <input type="radio" name="rst" value="seed"> Reset + dati di esempio (ricrea i seed minimi)
    </label>
  `;
  const ok = await openDialog("Reset dati", html, "Esegui reset");
  if(ok !== "ok") return;

  const mode = document.querySelector('input[name="rst"]:checked')?.value || "empty";

  if(mode === "empty"){
    localStorage.setItem("skipSeed", "1");
  }else{
    localStorage.removeItem("skipSeed");
  }

  await new Promise((res, rej)=>{
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = ()=>res();
    req.onerror  = (e)=>rej(e.target.error);
    req.onblocked= ()=>res();
  });

  alert("Reset completato. L’app verrà ricaricata.");
  location.reload();
};

// ----- FURGONI -----
VIEWS.vans = async function(){
  const vans = await getAll("vans");
  $("#app").innerHTML = `
    <div class="card">
      <h3>Gestione Furgoni</h3>
      <button id="btn-add-van" class="btn-primary">➕ Aggiungi nuovo</button>
    </div>
    <div class="card">
      <table id="tbl-van">
        <thead>
          <tr><th>Nome/Descrizione</th><th style="text-align:right">Azioni</th></tr>
        </thead>
        <tbody>
          ${vans.map(v=>`
            <tr data-id="${v.id}">
              <td>${v.name||""}</td>
              <td style="text-align:right">
                <button class="btn-ghost btn-edit">✏️</button>
                <button class="btn-ghost btn-del">🗑️</button>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;

  // Nuovo furgone
  $("#btn-add-van").onclick = async ()=>{
    const ok = await openDialog("Nuovo furgone", `${field("vname","Nome/Descrizione")}`, "Salva");
    if(ok==="ok"){
      const name = ($("#vname").value||"").trim();
      if(!name){ alert("Il nome è obbligatorio."); return; }
      await put("vans", { id: uuid(), name });
      await VIEWS.vans();
    }
  };

  // Azioni tabella
  $("#tbl-van").addEventListener("click", async (e)=>{
    const tr = e.target.closest("tr[data-id]"); if(!tr) return;
    const id = tr.dataset.id;
    const v  = (await getAll("vans")).find(x=>x.id===id);

    if(e.target.classList.contains("btn-edit")){
      const ok = await openDialog("Modifica furgone", `${field("vname","Nome/Descrizione",`value="${v.name||''}"`)}`, "Salva");
      if(ok==="ok"){
        v.name = ($("#vname").value||"").trim();
        if(!v.name){ alert("Il nome è obbligatorio."); return; }
        await put("vans", v);
        await VIEWS.vans();
      }
    }

    if(e.target.classList.contains("btn-del")){
      // blocco cancellazione se ci sono giacenze o movimenti collegati
      const [vanStock, moves] = await Promise.all([ getAll("vanStock"), getAll("moves") ]);
      const hasStock = vanStock.some(s=> s.vanId === id && (s.qty||0)>0);
      const hasMoves = moves.some(m=> (m.from===`van:${id}` || m.to===`van:${id}`));
      if(hasStock || hasMoves){
        alert("Impossibile eliminare: esistono giacenze o movimenti collegati a questo furgone.");
        return;
      }
      if(confirm("Eliminare il furgone?")){
        await del("vans", id);
        await VIEWS.vans();
      }
    }
  });
};
/* ========= BLOCCO SPECIALE: RICARICA STANDARD ========= */
(function(){

  // --- Helpers per salvare/leggere lo STANDARD del VAN su "settings"
  if (typeof getVanStandard !== "function") {
    window.getVanStandard = async function(vanId){
      return (await get("settings", `vanStd|${vanId}`).catch(()=>null))?.value || [];
    };
  }
  if (typeof setVanStandard !== "function") {
    window.setVanStandard = async function(vanId, list){
      await put("settings", {
        key: `vanStd|${vanId}`,
        value: (list||[]).map(r=>({productId:r.productId, qty:+r.qty||0}))
      });
    };
  }

  // --- VIEW vera e propria
  VIEWS.ricaricaStandard = async function(){
    const [vans, products] = await Promise.all([ getAll("vans"), getAll("products") ]);
    if(!vans.length){
      $("#app").innerHTML = `<div class="card"><p>Serve almeno un furgone.</p></div>`;
      return;
    }

    const pmap = new Map(products.map(p=>[p.id,p]));

    $("#app").innerHTML = `
      <div class="card">
        <h3 style="margin:0 0 8px">Ricarica Standard</h3>
        <div class="row" style="gap:8px">
          <div class="col">
            <label>Furgone</label>
            <select id="rsd-van">${vans.map(v=>`<option value="${v.id}">${v.name}</option>`).join("")}</select>
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="rsd-refresh" class="btn-secondary" style="width:100%">Ricalcola</button>
          </div>
        </div>
      </div>

      <div class="card">
        <h4 style="margin:0 0 8px">Standard per questo furgone</h4>
        <!-- NUOVO: barcode per aggiungere/aggiornare lo standard -->
<div class="row" style="gap:8px;align-items:flex-end">
  <div class="col">
    <label>Barcode prodotto (standard)</label>
    <input id="rsd-bc" data-barcode-target="true" placeholder="scansiona o digita">
  </div>
</div>
        <div class="row" style="gap:8px;align-items:flex-end">
          <div class="col">
            <label>Prodotto</label>
            <select id="rsd-prod"><option value="">— Seleziona —</option>
              ${products.map(p=>`<option value="${p.id}">${p.code} — ${p.name}</option>`).join("")}
            </select>
          </div>
          <div class="col">
            <label>Q.tà standard</label>
            <input id="rsd-qty" type="number" min="0" value="0">
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="rsd-add" class="btn-secondary" type="button" style="width:100%">Aggiungi/Aggiorna</button>
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="rsd-save" class="btn-primary" type="button" style="width:100%">Salva standard</button>
          </div>
        </div>

        <table id="rsd-std" style="margin-top:8px">
          <thead><tr><th>Codice</th><th>Prodotto</th><th class="right">Q.tà standard</th><th class="right">Azioni</th></tr></thead>
          <tbody></tbody>
        </table>
      </div>

      <div class="card">
        <h4 style="margin:0 0 8px">Calcolo ricarica (Deposito → Van)</h4>
        <div class="muted" style="font-size:12px;margin-bottom:6px">
          Calcolo: <code>necessario = standard − giacenza van</code> (min 0). Prelievo limitato a disponibilità deposito. Trasferimento FEFO.
        </div>
        <table id="rsd-calc">
          <thead>
            <tr>
              <th>Codice</th><th>Prodotto</th>
              <th class="right">Standard</th>
              <th class="right">Van</th>
              <th class="right">Da prendere</th>
              <th class="right">Disp. Deposito</th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
        <div class="row" style="gap:8px;margin-top:8px">
          <button id="rsd-transfer" class="btn-primary col">Trasferisci (salva)</button>
        </div>
      </div>
    `;

    let stdList = []; // [{productId, qty}]
    // --- Barcode per lo STANDARD (Ricarica Standard)
const rsdBc = $("#rsd-bc");
if (rsdBc) {
  markBarcodeTarget(rsdBc); // attiva lo scanner “wedge” su questo input

  // quando arriva un barcode → seleziona prodotto e passa alla quantità
  rsdBc.addEventListener("input", () => {
    const v = (rsdBc.value || "").trim();
    const m = matchProductByBarcode(products, v);
    if (m) {
      $("#rsd-prod").value = m.id;
      safeFocus("#rsd-qty", { select: true });
    }
  });
}

// INVIO DALLA QUANTITÀ = click su “Aggiungi/Aggiorna”
$("#rsd-qty").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { 
    e.preventDefault(); 
    $("#rsd-add").click(); 
  }
});

    async function loadStandard(){
      const vanId = $("#rsd-van").value;
      stdList = await getVanStandard(vanId);
      renderStdTable();
    }

    function renderStdTable(){
      const tbody = $("#rsd-std tbody");
      tbody.innerHTML = stdList.length
        ? stdList
          .sort((a,b)=>{
            const pa=pmap.get(a.productId), pb=pmap.get(b.productId);
            return (pa?.code||"").localeCompare(pb?.code||"");
          })
          .map(r=>{
            const p=pmap.get(r.productId);
            return `<tr data-p="${r.productId}">
              <td>${p?.code||""}</td>
              <td>${p?.name||""}</td>
              <td class="right">${r.qty}</td>
              <td class="right"><button class="btn-ghost rsd-del">🗑️</button></td>
            </tr>`;
          }).join("")
        : `<tr><td colspan="4" class="muted">Nessun prodotto nello standard.</td></tr>`;
    }

$("#rsd-add").onclick = ()=>{
  const pid = $("#rsd-prod").value;
  const q   = +($("#rsd-qty").value||0);

  if(!pid){
    alert("Seleziona o scansiona un prodotto.");
    return;
  }

  const ex = stdList.find(x=>x.productId===pid);
  if(ex){
    ex.qty = Math.max(0,q);
  } else {
    stdList.push({productId:pid, qty:Math.max(0,q)});
  }

  renderStdTable();

  // reset e torna subito al barcode
  $("#rsd-prod").value = "";
  $("#rsd-qty").value  = 0;
  if ($("#rsd-bc")) $("#rsd-bc").value = "";
  safeFocus("#rsd-bc", { select:true });
};
      

    $("#rsd-std").addEventListener("click", e=>{
      if(!e.target.classList.contains("rsd-del")) return;
      const pid = e.target.closest("tr[data-p]")?.dataset.p;
      stdList = stdList.filter(x=>x.productId!==pid);
      renderStdTable();
    });

    $("#rsd-save").onclick = async ()=>{
      const vanId = $("#rsd-van").value;
      await setVanStandard(vanId, stdList);
      alert("Standard salvato.");
      await recalc();
    };

    async function vanAvailabilityByProduct(vanId){
      const [vanStock, batches] = await Promise.all([ getAll("vanStock"), getAll("batches") ]);
      const bmap = new Map(batches.map(b=>[b.id,b]));
      const agg = new Map();
      for(const s of vanStock){
        if(s.vanId!==vanId || (s.qty||0)<=0) continue;
        const b = bmap.get(s.batchId); if(!b) continue;
        agg.set(b.productId, (agg.get(b.productId)||0) + (s.qty||0));
      }
      return agg;
    }
    async function whAvailabilityByProduct(){
      const [wh, batches] = await Promise.all([ getAll("warehouseStock"), getAll("batches") ]);
      const bmap = new Map(batches.map(b=>[b.id,b]));
      const agg = new Map();
      for(const s of wh){
        if((s.qty||0)<=0) continue;
        const b=bmap.get(s.batchId); if(!b) continue;
        agg.set(b.productId, (agg.get(b.productId)||0) + (s.qty||0));
      }
      return agg;
    }

    async function recalc(){
      const vanId = $("#rsd-van").value;
      if(!stdList.length) stdList = await getVanStandard(vanId);
      const [vanMap, whMap] = await Promise.all([ vanAvailabilityByProduct(vanId), whAvailabilityByProduct() ]);

      const rows = stdList
        .filter(r=> (r.qty||0)>0)
        .map(r=>{
          const p = pmap.get(r.productId);
          const std = +r.qty||0;
          const van = +(vanMap.get(r.productId)||0);
          const need = Math.max(0, std - van);
          const avail = +(whMap.get(r.productId)||0);
          const take = Math.min(need, avail);
          return { productId:r.productId, code:p?.code||"", name:p?.name||"", std, van, need:take, avail };
        })
        .sort((a,b)=> (a.code||"").localeCompare(b.code||""));

      const tbody = $("#rsd-calc tbody");
      tbody.innerHTML = rows.length
        ? rows.map(r=>`
            <tr data-p="${r.productId}">
              <td>${r.code}</td>
              <td>${r.name}</td>
              <td class="right">${r.std}</td>
              <td class="right">${r.van}</td>
              <td class="right">${r.need}</td>
              <td class="right">${r.avail}</td>
            </tr>
          `).join("")
        : `<tr><td colspan="6" class="muted">Nessun prodotto da prelevare.</td></tr>`;

      $("#rsd-calc").dataset.rows = JSON.stringify(rows.filter(r=>r.need>0));
    }

    $("#rsd-refresh").onclick = recalc;
    $("#rsd-van").onchange = async ()=>{ await loadStandard(); await recalc(); };

    $("#rsd-transfer").onclick = async ()=>{
      const vanId = $("#rsd-van").value;
      const rows = JSON.parse($("#rsd-calc").dataset.rows || "[]");
      if(!rows.length){ alert("Niente da trasferire."); return; }

      const [wh, batches] = await Promise.all([ getAll("warehouseStock"), getAll("batches") ]);
      const bmap = new Map(batches.map(b=>[b.id,b]));
      const itemsMove = [];

      for(const r of rows){
        let need = +r.need || 0;
        const lots = wh
          .map(s=>({s,b:bmap.get(s.batchId)}))
          .filter(x=> x.b && x.b.productId===r.productId && (x.s.qty||0)>0)
          .sort((a,b)=>(a.b.expiry||"").localeCompare(b.b.expiry||"")); // FEFO
        for(const it of lots){
          if(need<=0) break;
          const take = Math.min(need, it.s.qty||0);
          if(take<=0) continue;
          it.s.qty -= take;
          if(it.s.qty<=0) await del("warehouseStock", it.s.id); else await put("warehouseStock", it.s);
          await put("vanStock", { id:uuid(), vanId, batchId: it.b.id, qty: take });
          itemsMove.push({ batchId: it.b.id, qty: take });
          need -= take;
        }
      }

      if(itemsMove.length){
        await put("moves",{ id:uuid(), date:todayISO(), type:"van_da_deposito_std", from:`wh`, to:`van:${vanId}`, items: itemsMove });
        alert("Ricarica standard effettuata.");
      } else {
        alert("Nulla trasferito (deposito insufficiente o standard già raggiunto).");
      }
      await recalc();
    };

    await loadStandard();
    await recalc();
  };

  // --- Patch del menù: aggiunge il bottone se manca
  /* Hook nav sottoscorte-deposito disabilitato: niente bottone in topbar */
// --- Patch del router: gestisce la nuova view
  /* Override showView deposito topbar disabilitato */
})(); 
/* ======== FINE BLOCCO SPECIALE ======== */
/* ===== BLOCCO SPECIALE — Sottoscorte VAN (v1.1) ============================
   - Imposta soglie minime per prodotto per ogni furgone
   - Confronta con la giacenza attuale del van e mostra i “mancano”
   - Salva in IndexedDB -> settings key: "vanMin|<vanId>"
=============================================================================*/
(function(){

  // ---- Helpers salvataggio
  async function MIN_getVanMins(vanId){
    try{
      const rec = await get("settings", `vanMin|${vanId}`).catch(()=>null);
      return (rec?.value || []).map(x=>({productId:x.productId, min:+x.min||0}));
    }catch(_){ return []; }
  }
  async function MIN_setVanMins(vanId, list){
    const clean = (list||[]).map(r=>({productId:r.productId, min:Math.max(0,+r.min||0)}));
    await put("settings", { key:`vanMin|${vanId}`, value: clean });
    return clean;
  }

  // ---- Giacenza VAN aggregata per prodotto
  async function MIN_vanAvailabilityByProduct(vanId){
    const [vanStock, batches] = await Promise.all([ getAll("vanStock"), getAll("batches") ]);
    const bmap = new Map(batches.map(b=>[b.id,b]));
    const agg  = new Map();
    for(const s of vanStock){
      if(s.vanId!==vanId || (s.qty||0)<=0) continue;
      const b=bmap.get(s.batchId); if(!b) continue;
      agg.set(b.productId, (agg.get(b.productId)||0) + (s.qty||0));
    }
    return agg; // Map<productId, qty>
  }

  // ---- View
  if(!window.VIEWS) window.VIEWS = {};
  VIEWS.sottoscorteVan = async function(){
    const [vans, products] = await Promise.all([ getAll("vans"), getAll("products") ]);
    if(!vans.length){
      $("#app").innerHTML = `<div class="card"><p>Serve almeno un furgone.</p></div>`;
      return;
    }
    const pmap = new Map(products.map(p=>[p.id,p]));

    $("#app").innerHTML = `
      <div class="card">
        <h3 style="margin:0 0 8px">Sottoscorte VAN</h3>
        <div class="row" style="gap:8px">
          <div class="col">
            <label>Furgone</label>
            <select id="min-van">${vans.map(v=>`<option value="${v.id}">${v.name}</option>`).join("")}</select>
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="min-save" class="btn-primary" style="width:100%">Salva impostazioni</button>
          </div>
        </div>
      </div>

      <div class="card">
        <h4 style="margin:0 0 8px">Imposta minimo per prodotto</h4>
        <!-- NUOVO: barcode per selezionare il prodotto -->
<div class="row" style="gap:8px; align-items:flex-end">
  <div class="col">
    <label>Barcode prodotto (minimo)</label>
    <input id="min-bc" data-barcode-target="true" placeholder="scansiona o digita">
  </div>
</div>
        <div class="row" style="gap:8px; align-items:flex-end">
          <div class="col">
            <label>Prodotto</label>
            <!-- Barcode per selezionare il prodotto minimo -->
             <select id="min-prod"><option value="">— Seleziona —</option>
              ${products.map(p=>`<option value="${p.id}">${p.code} — ${p.name}</option>`).join("")}
            </select>
          </div>
          <div class="col">
            <label>Q.tà minima</label>
            <input id="min-qty" type="number" min="0" value="0">
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="min-add" class="btn-secondary" style="width:100%">Aggiungi/Aggiorna</button>
          </div>
        </div>

        <table id="min-table" style="margin-top:8px">
          <thead>
            <tr><th>Codice</th><th>Prodotto</th><th class="right">Minimo</th><th class="right">Azioni</th></tr>
          </thead>
          <tbody></tbody>
        </table>
      </div>

      <div class="card">
        <h4 style="margin:0 0 8px">Situazione attuale (Van → Sotto scorta)</h4>
        <div class="muted" style="font-size:12px;margin-bottom:6px">
          Confronto: <code>Giacenza van</code> vs <code>Minimo</code>. “Mancano” = quanto serve per rientrare nella soglia.
        </div>
        <table id="min-calc">
          <thead>
            <tr><th>Codice</th><th>Prodotto</th><th class="right">Minimo</th><th class="right">Van</th><th class="right">Mancano</th></tr>
          </thead>
          <tbody></tbody>
        </table>
        <div class="row" style="gap:8px;margin-top:8px">
          <button id="min-refresh" class="btn-secondary col">Ricalcola</button>
        </div>
      </div>
    `;

    let list = []; // [{productId, min}]
// --- Barcode su Sottoscorte VAN: seleziona il prodotto e passa alla quantità
const minBc = $("#min-bc");
if (minBc) {
  if (typeof markBarcodeTarget === "function") markBarcodeTarget(minBc);
  minBc.addEventListener("input", ()=>{
    const v = (minBc.value || "").trim();
    const m = (typeof matchProductByBarcode === "function") ? matchProductByBarcode(products, v) : null;
    if (m) {
      $("#min-prod").value = m.id;
      if (typeof safeFocus === "function") safeFocus("#min-qty", { select:true });
    }
  });
}

// Invio dalla quantità = aggiungi/aggiorna
$("#min-qty").addEventListener("keydown", (e)=>{
  if (e.key === "Enter") {
    e.preventDefault();
    $("#min-add").click();
  }
});

    async function load(){
      const vanId = $("#min-van").value;
      list = await MIN_getVanMins(vanId);
      renderStd();
      await recalc();
    }

    function renderStd(){
      const tbody = $("#min-table tbody");
      tbody.innerHTML = list.length
        ? list
          .slice()
          .sort((a,b)=> (pmap.get(a.productId)?.code||"").localeCompare(pmap.get(b.productId)?.code||""))
          .map(r=>{
            const p = pmap.get(r.productId);
            return `<tr data-p="${r.productId}">
              <td>${p?.code||""}</td>
              <td>${p?.name||""}</td>
              <td class="right">${+r.min||0}</td>
              <td class="right"><button class="btn-ghost min-del">🗑️</button></td>
            </tr>`;
          }).join("")
        : `<tr><td colspan="4" class="muted">Nessun minimo impostato.</td></tr>`;
    }

    $("#min-add").onclick = ()=>{
      const pid = $("#min-prod").value;
      const q   = +($("#min-qty").value||0);
      if(!pid){ alert("Seleziona un prodotto."); return; }
      const ex = list.find(x=>x.productId===pid);
      if(ex){ ex.min = Math.max(0,q); }
      else  { list.push({productId:pid, min:Math.max(0,q)}); }
      renderStd();
      $("#min-prod").value=""; $("#min-qty").value=0;
    };

    $("#min-table").addEventListener("click",(e)=>{
      if(!e.target.classList.contains("min-del")) return;
      const tr = e.target.closest("tr[data-p]");
      const pid = tr?.dataset.p;
      if(!pid) return;
      list = list.filter(x=>x.productId!==pid);
      renderStd();
    });

    $("#min-save").onclick = async ()=>{
      const vanId = $("#min-van").value;
      await MIN_setVanMins(vanId, list);
      alert("Sottoscorte salvate.");
      await recalc();
    };

    async function recalc(){
      const vanId = $("#min-van").value;
      const avail = await MIN_vanAvailabilityByProduct(vanId);
      const rows = list
        .filter(r=> (+r.min||0)>0)
        .map(r=>{
          const p = pmap.get(r.productId);
          const have = + (avail.get(r.productId)||0);
          const missing = Math.max(0, (+r.min||0) - have);
          return { code:p?.code||"", name:p?.name||"", min:+r.min||0, have, missing };
        })
        .filter(r=> r.missing>0)
        .sort((a,b)=> (a.code||"").localeCompare(b.code||""));

      const tbody = $("#min-calc tbody");
      tbody.innerHTML = rows.length
        ? rows.map(r=>`<tr><td>${r.code}</td><td>${r.name}</td><td class="right">${r.min}</td><td class="right">${r.have}</td><td class="right">${r.missing}</td></tr>`).join("")
        : `<tr><td colspan="5" class="muted">Tutti i prodotti sono sopra la soglia.</td></tr>`;
    }

    $("#min-refresh").onclick = recalc;
    $("#min-van").onchange = load;

    await load();
  };

})();
/* ===== AVVISI AUTOMATICI — Sottoscorte VAN =================================
   - Badge rosso sul bottone "Sottoscorte Van"
   - Popup automatico con l’elenco dei prodotti sotto soglia
=============================================================================*/
(async function(){

  // --- riuso helpers del blocco Sottoscorte (se già definiti, non li tocco)
  async function _getMins(vanId){
    if (typeof MIN_getVanMins === "function") return MIN_getVanMins(vanId);
    const rec = await get("settings", `vanMin|${vanId}`).catch(()=>null);
    return (rec?.value || []).map(x=>({productId:x.productId, min:+x.min||0}));
  }
  async function _vanAvail(vanId){
    if (typeof MIN_vanAvailabilityByProduct === "function") return MIN_vanAvailabilityByProduct(vanId);
    const [vanStock, batches] = await Promise.all([ getAll("vanStock"), getAll("batches") ]);
    const bmap = new Map(batches.map(b=>[b.id,b]));
    const agg  = new Map();
    for(const s of vanStock){
      if(s.vanId!==vanId || (s.qty||0)<=0) continue;
      const b=bmap.get(s.batchId); if(!b) continue;
      agg.set(b.productId, (agg.get(b.productId)||0) + (s.qty||0));
    }
    return agg;
  }

  async function buildUnderstock(vanId){
    const [mins, avail, products] = await Promise.all([
      _getMins(vanId),
      _vanAvail(vanId),
      getAll("products")
    ]);
    const pmap = new Map(products.map(p=>[p.id,p]));
    const out = [];
    for(const r of mins){
      const have = +(avail.get(r.productId)||0);
      const min  = +(r.min||0);
      if(have < min){
        const p = pmap.get(r.productId);
        out.push({
          productId: r.productId,
          code: p?.code||"",
          name: p?.name||"",
          min, have,
          missing: Math.max(0, min - have)
        });
      }
    }
    out.sort((a,b)=> (a.code||"").localeCompare(b.code||""));
    return out;
  }

  // prende un van “corrente” se c’è un select in pagina, altrimenti il primo
  async function getCurrentVanId(){
    const vans = await getAll("vans");
    if(!vans.length) return null;
    const onPage = document.querySelector("#min-van, #gs-van, #rs-van, #dv-van, #rsd-van, #van");
    return onPage?.value || vans[0].id;
  }

  // --- Badge sul bottone
  async function refreshMinBadge(){
    try{
      const btn = document.querySelector('[data-view="sottoscorte-van"]');
      if(!btn) return;
      const vanId = await getCurrentVanId(); if(!vanId) return;
      const list = await buildUnderstock(vanId);
      btn.querySelector(".min-badge")?.remove();
      if(list.length){
        const span = document.createElement("span");
        span.className = "min-badge";
        span.textContent = ` (${list.length})`;
        span.style.color = "#b91c1c";
        btn.appendChild(span);
      }
    }catch(e){ console.warn("refreshMinBadge", e); }
  }

  // --- Popup automatico
  async function maybeShowMinPopup(){
    try{
      const vans = await getAll("vans"); if(!vans.length) return;
      const vanId = await getCurrentVanId();
      if(!vanId) return;
      const vanName = vans.find(v=>v.id===vanId)?.name || "Furgone";
      const list = await buildUnderstock(vanId);
      if(!list.length) return;

      const rows = list.map(r=>`
        <tr>
          <td>${r.code}</td>
          <td>${r.name}</td>
          <td style="text-align:right">${r.min}</td>
          <td style="text-align:right">${r.have}</td>
          <td style="text-align:right"><b>${r.missing}</b></td>
        </tr>`).join("");

      const html = `
        <div class="alert"><div><strong>Sottoscorte rilevate — ${vanName}</strong></div></div>
        <table style="width:100%;border-collapse:collapse">
          <thead>
            <tr><th>Codice</th><th>Prodotto</th><th style="text-align:right">Minimo</th>
                <th style="text-align:right">Van</th><th style="text-align:right">Mancano</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="muted" style="margin-top:6px">Apri la vista “Sottoscorte Van” per aggiornare i minimi o ricaricare.</div>
      `;
      const ok = await openDialog("Avviso sottoscorte", html, "Apri Sottoscorte");
      if(ok==="ok"){ showView("sottoscorte-van"); }
    }catch(e){ console.warn("maybeShowMinPopup", e); }
  }

  // esponi per eventuali richiami dalla view
  window.MIN_refreshMinBadge = refreshMinBadge;
  window.MIN_buildVanMinAlerts = buildUnderstock;

  // avvio + cambio vista
  setTimeout(()=>{ refreshMinBadge(); maybeShowMinPopup(); }, 700);
  window.addEventListener("hashchange", ()=>{ refreshMinBadge(); });

})();
/* ===== BLOCCO SPECIALE — Avviso Sottoscorte (popup stile scadenze) ===== */
(function(){

  // Trova un van “corrente” (select visibile oppure il primo registrato)
  async function MIN_pickCurrentVanId(){
    try{
      const vans = await getAll("vans");
      if(!vans.length) return null;
      const sel = document.querySelector("#rs-van, #dv-van, #rsd-van, #min-van, #gs-van");
      return (sel && sel.value) ? sel.value : vans[0].id;
    }catch(_){ return null; }
  }

  // Mostra popup stile scadenze (non bloccante, bottone OK)
  async function MIN_showMinAlert(context){
    try{
      const vanId = await MIN_pickCurrentVanId();
      if(!vanId) return;
      const alerts = await MIN_buildVanMinAlerts(vanId);   // già definita nel blocco sottoscorte
      if(!alerts.length) return;

      // prepara tabellina
      const products = await getAll("products").catch(()=>[]);
      const pmap = new Map(products.map(p=>[p.id,p]));
      const rows = alerts
        .sort((a,b)=> (pmap.get(a.productId)?.code||"").localeCompare(pmap.get(b.productId)?.code||""))
        .map(a=>{
          const p = pmap.get(a.productId);
          return `<tr>
            <td>${p?.code||""}</td>
            <td>${p?.name||""}</td>
            <td style="text-align:right">${a.min}</td>
            <td style="text-align:right">${a.have}</td>
            <td style="text-align:right">${a.missing}</td>
          </tr>`;
        }).join("");

      const html = `
        <div class="alert">
          <div><strong>Sottoscorte van</strong> — ${alerts.length} prodotto/i sotto soglia.</div>
        </div>
        ${context ? `<div class="muted" style="margin:4px 0 8px">${context}</div>` : ""}
        <table style="width:100%;border-collapse:collapse">
          <thead>
            <tr><th>Codice</th><th>Prodotto</th>
                <th style="text-align:right">Minimo</th>
                <th style="text-align:right">Van</th>
                <th style="text-align:right">Mancano</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      `;
      // usa il mini-dialog già presente in app
      if (typeof openDialog === "function")
        await openDialog("Attenzione sottoscorte", html, "OK");
    }catch(e){ console.warn("MIN_showMinAlert:", e); }
  }

  // 1) Avviso all’avvio (dopo che l’app è pronta e il nav è costruito)
  setTimeout(()=> MIN_showMinAlert("Controlla e rifornisci dal deposito."), 1200);

  // 2) Avviso quando si cambia vista su pagine “operative”
  window.addEventListener("hashchange", ()=>{
    const v = (location.hash||"").toLowerCase();
    if (v.includes("ricarica") || v.includes("deposito-van") || v.includes("ricarica-standard")){
      MIN_showMinAlert();
    }
  });

  // 3) Avviso quando cambia il VAN nei select (anche se i nodi arrivano dopo)
  const attachOnSelects = ()=>{
    const sels = document.querySelectorAll("#rs-van, #dv-van, #rsd-van, #min-van, #gs-van");
    sels.forEach(sel=>{
      if(sel.__minBound) return;
      sel.__minBound = true;
      sel.addEventListener("change", ()=> MIN_showMinAlert());
    });
  };
  // prova ad attaccare ora e riprova qualche volta (elementi creati dinamicamente)
  attachOnSelects();
  const iv = setInterval(()=>{
    attachOnSelects();
    // smetti dopo un po', tanto resterà l’handler su hashchange
    if(document.readyState === "complete") { clearInterval(iv); }
  }, 600);

})();
/* ===== BLOCCO SPECIALE — Sottoscorta DEPOSITO (v1.0) =======================
   - Soglia minima per PRODOTTO nel DEPOSITO (varia per prodotto)
   - Salva su IndexedDB: settings key "whMin" => [{productId, min}]
   - Vista dedicata: "Sottoscorta Deposito"
   - Badge rosso nel menu + Popup automatico all’avvio (come richiesto: opzione C)
   - Supporto barcode per selezionare prodotto e inserire rapidamente il minimo
==============================================================================*/
(function(){

  // ---------- Helpers persistenza minimi deposito ----------
  async function WHMIN_getAll(){
    try{
      const rec = await get("settings", "whMin").catch(()=>null);
      return (rec?.value || []).map(x=>({productId: x.productId, min: Math.max(0, +x.min||0)}));
    }catch(_){ return []; }
  }
  async function WHMIN_setAll(list){
    const clean = (list||[]).map(r=>({productId: r.productId, min: Math.max(0, +r.min||0)}));
    await put("settings", { key: "whMin", value: clean });
    return clean;
  }

  // ---------- Giacenza deposito aggregata per prodotto ----------
  async function WHMIN_whAvailabilityByProduct(){
    const [wh, batches] = await Promise.all([
      getAll("warehouseStock").catch(()=>[]),
      getAll("batches").catch(()=>[])
    ]);
    const bmap = new Map(batches.map(b=>[b.id,b]));
    const agg  = new Map();
    for(const s of wh){
      if((s.qty||0) <= 0) continue;
      const b = bmap.get(s.batchId); if(!b) continue;
      agg.set(b.productId, (agg.get(b.productId)||0) + (s.qty||0));
    }
    return agg; // Map<productId, qty>
  }

  // ---------- Vista: Sottoscorta Deposito ----------
  if(!window.VIEWS) window.VIEWS = {};
  VIEWS.sottoscorteDeposito = async function(){
    const [products] = await Promise.all([ getAll("products").catch(()=>[]) ]);
    const pmap = new Map(products.map(p=>[p.id,p]));

    $("#app").innerHTML = `
      <div class="card">
        <h3 style="margin:0 0 8px">Sottoscorta Deposito</h3>
        <div class="muted" style="font-size:12px">Imposta la soglia minima per prodotto; l'app avvisa quando il deposito scende sotto.</div>
      </div>

      <div class="card">
        <h4 style="margin:0 0 8px">Imposta minimo per prodotto</h4>

        <!-- Barcode per scelta rapida prodotto -->
        <div class="row" style="gap:8px;align-items:flex-end">
          <div class="col">
            <label>Barcode prodotto (minimo deposito)</label>
            <input id="whmin-bc" data-barcode-target="true" placeholder="scansiona o digita">
          </div>
        </div>

        <div class="row" style="gap:8px;align-items:flex-end">
          <div class="col">
            <label>Prodotto</label>
            <select id="whmin-prod"><option value="">— Seleziona —</option>
              ${products.map(p=>`<option value="${p.id}">${p.code||""} — ${p.name||""}</option>`).join("")}
            </select>
          </div>
          <div class="col">
            <label>Q.tà minima (deposito)</label>
            <input id="whmin-qty" type="number" min="0" value="0">
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="whmin-add" class="btn-secondary" type="button" style="width:100%">Aggiungi/Aggiorna</button>
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="whmin-save" class="btn-primary" type="button" style="width:100%">Salva minimi</button>
          </div>
        </div>

        <table id="whmin-table" style="margin-top:8px">
          <thead><tr><th>Codice</th><th>Prodotto</th><th class="right">Minimo</th><th class="right">Azioni</th></tr></thead>
          <tbody><tr><td colspan="4" class="muted">Caricamento…</td></tr></tbody>
        </table>
      </div>

      <div class="card">
        <h4 style="margin:0 0 8px">Situazione attuale deposito</h4>
        <div class="muted" style="font-size:12px;margin-bottom:6px">
          <code>Mancano = max(0, Minimo − Giacenza deposito)</code>
        </div>
        <table id="whmin-calc">
          <thead><tr><th>Codice</th><th>Prodotto</th><th class="right">Minimo</th><th class="right">Deposito</th><th class="right">Mancano</th></tr></thead>
          <tbody><tr><td colspan="5" class="muted">Caricamento…</td></tr></tbody>
        </table>
        <div class="row" style="gap:8px;margin-top:8px">
          <button id="whmin-refresh" class="btn-secondary col">Ricalcola</button>
        </div>
      </div>
    `;

    // Stato locale
    let list = await WHMIN_getAll();

    // Barcode → seleziona prodotto e passa alla quantità
    const bc = $("#whmin-bc");
    if (bc && typeof markBarcodeTarget === "function") markBarcodeTarget(bc);
    bc?.addEventListener("input", ()=>{
      const v = (bc.value || "").trim();
      const m = (typeof matchProductByBarcode === "function") ? matchProductByBarcode(products, v) : null;
      if(m){
        $("#whmin-prod").value = m.id;
        if (typeof safeFocus === "function") safeFocus("#whmin-qty", {select:true});
      }
    });
    $("#whmin-qty").addEventListener("keydown",(e)=>{ if(e.key==="Enter"){ e.preventDefault(); $("#whmin-add").click(); } });

    // Render tabelle
    function renderList(){
      const tbody = $("#whmin-table tbody");
      if(!list.length){ tbody.innerHTML = `<tr><td colspan="4" class="muted">Nessun minimo impostato.</td></tr>`; return; }
      const rows = list
        .slice()
        .sort((a,b)=> (pmap.get(a.productId)?.code||"").localeCompare(pmap.get(b.productId)?.code||""))
        .map(r=>{
          const p = pmap.get(r.productId);
          return `<tr data-p="${r.productId}">
            <td>${p?.code||""}</td>
            <td>${p?.name||""}</td>
            <td class="right">${+r.min||0}</td>
            <td class="right"><button class="btn-ghost whmin-del">🗑️</button></td>
          </tr>`;
        }).join("");
      tbody.innerHTML = rows;
    }

    async function renderCalc(){
      const tbody = $("#whmin-calc tbody");
      const avail = await WHMIN_whAvailabilityByProduct();
      const rows = list
        .filter(r=> (+r.min||0)>0)
        .map(r=>{
          const p = pmap.get(r.productId);
          const have = +(avail.get(r.productId)||0);
          const missing = Math.max(0, (+r.min||0) - have);
          return { code:p?.code||"", name:p?.name||"", min:+r.min||0, have, missing };
        })
        .filter(r=> r.missing>0)
        .sort((a,b)=> (a.code||"").localeCompare(b.code||""));
      tbody.innerHTML = rows.length
        ? rows.map(r=>`<tr><td>${r.code}</td><td>${r.name}</td><td class="right">${r.min}</td><td class="right">${r.have}</td><td class="right"><b>${r.missing}</b></td></tr>`).join("")
        : `<tr><td colspan="5" class="muted">Tutti i prodotti sono sopra la soglia.</td></tr>`;
    }

    // Azioni
    $("#whmin-add").onclick = ()=>{
      const pid = $("#whmin-prod").value;
      const q   = +($("#whmin-qty").value||0);
      if(!pid){ alert("Seleziona o scansiona un prodotto."); return; }
      const ex = list.find(x=>x.productId===pid);
      if(ex){ ex.min = Math.max(0,q); }
      else  { list.push({productId:pid, min:Math.max(0,q)}); }
      renderList();
      // reset rapido & focus barcode
      $("#whmin-prod").value = ""; $("#whmin-qty").value = 0; if(bc) bc.value = "";
      if (typeof safeFocus === "function") safeFocus("#whmin-bc",{select:true});
    };

    $("#whmin-table").addEventListener("click",(e)=>{
      if(!e.target.classList.contains("whmin-del")) return;
      const pid = e.target.closest("tr[data-p]")?.dataset.p;
      if(!pid) return;
      list = list.filter(x=>x.productId!==pid);
      renderList();
    });

    $("#whmin-save").onclick = async ()=>{
      await WHMIN_setAll(list);
      alert("Minimi deposito salvati.");
      await renderCalc();
      if (typeof WHMIN_refreshBadge === "function") WHMIN_refreshBadge();
    };

    $("#whmin-refresh").onclick = renderCalc;

    // Primo render
    renderList();
    await renderCalc();
    if (typeof safeFocus === "function") safeFocus("#whmin-bc");
  };

  // ---------- Badge rosso nel menu ----------
  async function WHMIN_buildUnderstock(){
    const [mins, avail, products] = await Promise.all([
      WHMIN_getAll(),
      WHMIN_whAvailabilityByProduct(),
      getAll("products").catch(()=>[])
    ]);
    const pmap = new Map(products.map(p=>[p.id,p]));
    const out = [];
    for(const r of mins){
      const have = +(avail.get(r.productId)||0);
      const min  = +(r.min||0);
      if(have < min){
        const p = pmap.get(r.productId);
        out.push({ productId: r.productId, code:p?.code||"", name:p?.name||"", min, have, missing: Math.max(0, min-have) });
      }
    }
    out.sort((a,b)=> (a.code||"").localeCompare(b.code||""));
    return out;
  }

  async function WHMIN_refreshBadge(){
    try{
      const btn = document.querySelector('[data-view="sottoscorte-deposito"]');
      if(!btn) return;
      const list = await WHMIN_buildUnderstock();
      btn.querySelector(".whmin-badge")?.remove();
      if(list.length){
        const span = document.createElement("span");
        span.className = "whmin-badge";
        span.textContent = ` (${list.length})`;
        span.style.color = "#b91c1c";
        btn.appendChild(span);
      }
    }catch(e){ console.warn("WHMIN_refreshBadge", e); }
  }
  window.WHMIN_refreshBadge = WHMIN_refreshBadge; // export per richiamo

  // ---------- Popup automatico all’avvio / cambio vista ----------
  async function WHMIN_showMinPopup(context){
    try{
      const alerts = await WHMIN_buildUnderstock();
      if(!alerts.length) return;

      const products = await getAll("products").catch(()=>[]);
      const pmap = new Map(products.map(p=>[p.id,p]));
      const rows = alerts.map(a=>{
        const p = pmap.get(a.productId);
        return `<tr>
          <td>${p?.code||""}</td>
          <td>${p?.name||""}</td>
          <td style="text-align:right">${a.min}</td>
          <td style="text-align:right">${a.have}</td>
          <td style="text-align:right"><b>${a.missing}</b></td>
        </tr>`;
      }).join("");

      const html = `
        <div class="alert"><div><strong>Sottoscorte deposito</strong> — ${alerts.length} prodotto/i sotto soglia.</div></div>
        ${context ? `<div class="muted" style="margin:4px 0 8px">${context}</div>` : ""}
        <table style="width:100%;border-collapse:collapse">
          <thead>
            <tr><th>Codice</th><th>Prodotto</th>
                <th style="text-align:right">Minimo</th>
                <th style="text-align:right">Deposito</th>
                <th style="text-align:right">Mancano</th></tr>
0b65c2           <tbody>${rows}</tbody>
        </table>
      `;
      if (typeof openDialog === "function"){
        const res = await openDialog("Attenzione sottoscorte (Deposito)", html, "Apri Sottoscorta Deposito");
        if(res === "ok"){ showView("sottoscorte-deposito"); }
      }
    }catch(e){ console.warn("WHMIN_showMinPopup:", e); }
  }

  // ---------- Hook: nav & router (aggiungo voce menu + route) ----------
  /* Hook topbar sottoscorta deposito disabilitato */
const _origShowView = typeof window.showView === "function" ? window.showView : null;
  if(_origShowView){
    window.showView = async function(v){
      window.location.hash = v;
      if(v === "sottoscorte-deposito") return await VIEWS.sottoscorteDeposito();
      const out = await _origShowView(v);
      // ogni cambio vista → badge fresco
      setTimeout(()=> WHMIN_refreshBadge(), 200);
      return out;
    };
  }

  // ---------- Avvii automatici ----------
  // 1) badge + popup poco dopo l’avvio
  setTimeout(async ()=>{
    try{
      await WHMIN_refreshBadge();
      await WHMIN_showMinPopup("Controlla e riordina dal fornitore.");
    }catch(e){ console.warn(e); }
  }, 1400);

  // 2) popup quando entri in viste operative (deposito/ricariche)
  window.addEventListener("hashchange", ()=>{
    const v = (location.hash||"").toLowerCase();
    if (v.includes("deposito") || v.includes("ricarica")){
      WHMIN_showMinPopup();
    }
  });

})(); 
/* ===== FINE BLOCCO SPECIALE — Sottoscorta DEPOSITO ======================== */
/* ========= BLOCCO SPECIALE — "Ricariche (reali)" con CSV + PDF ========= */
(function(){

  // Patch: aggiunge il bottone "📦 Ricariche (reali)" nella tabella Clienti (se non presente)
  const _origClienti = VIEWS.clienti;
  VIEWS.clienti = async function(){
    await _origClienti();
    const tbl = document.querySelector("#tbl-cli tbody");
    if(!tbl) return;
    // evita duplicati
    tbl.querySelectorAll("tr").forEach(tr=>{
      if(tr.querySelector(".btn-rr")) return;
      const cell = tr.querySelector("td:last-child");
      const id   = tr.getAttribute("data-id");
      if(cell && id){
        const b = document.createElement("button");
        b.className = "btn-ghost btn-rr";
        b.textContent = "📦 Ricariche (reali)";
        b.addEventListener("click", ()=> VIEWS.ricaricheRealiCliente(id));
        cell.prepend(b);
        // separatore visivo
        if(cell.childNodes.length>1){
          const sep = document.createTextNode(" ");
          cell.insertBefore(sep, b.nextSibling);
        }
      }
    });
  };

  // ---------- Vista principale ----------
  VIEWS.ricaricheRealiCliente = async function(clientId){
    const [
      client, distributors, moves, batches, products
    ] = await Promise.all([
      get("clients", clientId),
      getAll("distributors"),
      getAll("moves"),
      getAll("batches"),
      getAll("products")
    ]);

    const pmap = new Map(products.map(p=>[p.id,p]));
    const bmap = new Map(batches.map(b=>[b.id,b]));
    const dists = distributors.filter(d=> d.clientId === clientId);

    if(!dists.length){
      $("#app").innerHTML = `<div class="card"><h3>${client?.code||""} — ${client?.name||""}</h3><p class="muted">Nessun distributore per questo cliente.</p><button class="btn-secondary" id="rr-back">← Torna ai clienti</button></div>`;
      $("#rr-back").onclick = ()=> VIEWS.clienti();
      return;
    }

    // UI base
    $("#app").innerHTML = `
      <div class="card">
        <h3 style="margin:0 0 8px">📦 Ricariche (reali) — ${client?.code||""} ${client?.name||""}</h3>
        <div class="row" style="gap:8px">
          <div class="col">
            <label>Distributore</label>
            <select id="rr-dist">
              ${dists.map(d=>`<option value="${d.id}">${d.model||"-"} (${d.serial||"-"})</option>`).join("")}
            </select>
          </div>
        </div>
      </div>

      <div class="card" id="rr-body">
        <div class="row" style="gap:8px">
          <div class="col">
            <label>Da inventario</label>
            <select id="rr-from"></select>
          </div>
          <div class="col">
            <label>A inventario (opz.)</label>
            <select id="rr-to"><option value="">Oggi</option></select>
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="rr-calc" class="btn-primary" style="width:100%">CALCOLA</button>
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="rr-csv" class="btn-secondary" style="width:100%">Esporta CSV</button>
          </div>
          <div class="col" style="align-self:flex-end">
            <button id="rr-pdf" class="btn-secondary" style="width:100%">Stampa PDF</button>
          </div>
        </div>
        <div class="card" id="rr-res" style="margin-top:8px">
          <em class="muted">Seleziona gli inventari e premi CALCOLA.</em>
        </div>
        <div class="row" style="gap:8px;margin-top:8px">
          <button class="btn-ghost" id="rr-back">← Torna ai clienti</button>
        </div>
      </div>
    `;

    // Popola tendine inventari per il distributore selezionato
    function getInventories(distId){
      return moves
        .filter(m=> (m.type==="stock_init" || m.type==="stocktake") && m.to===`slot:${distId}`)
        .sort((a,b)=> (a.date||"").localeCompare(b.date||""));
    }
    function levelMap(inv){
      const m=new Map();
      for(const it of (inv.items||[])){ if(!it.productId) continue; m.set(it.productId, +it.level||0); }
      return m;
    }
    function loadsByProduct(distId, dFrom, dTo){
      const list = moves.filter(m=> (m.type==="refill_fast"||m.type==="refill_slot") && m.to===`slot:${distId}` && (m.date||"")>=dFrom && (m.date||"")<=dTo);
      const agg=new Map(); // Map<productId, qty>
      const last=new Map(); // Map<productId, lastDate>
      for(const m of list){
        for(const it of (m.items||[])){
          const b=bmap.get(it.batchId); const pid=b?.productId; if(!pid) continue;
          const q=+it.qty||0; if(q<=0) continue;
          agg.set(pid,(agg.get(pid)||0)+q);
          if(!last.has(pid) || (last.get(pid)||"") < (m.date||"")) last.set(pid, m.date||"");
        }
      }
      return {agg, last};
    }

    async function renderInvOptions(){
      const distId = $("#rr-dist").value;
      const invs = getInventories(distId);
      const opts = invs.map((v,i)=>`<option value="${i}">${v.date} — ${v.type==="stock_init"?"Iniziale":"Inventario"}</option>`).join("");
      $("#rr-from").innerHTML = opts;
      $("#rr-to").innerHTML   = `<option value="">Oggi</option>${opts}`;
    }

    // Stato ultimo calcolo (per export)
    let lastRows = []; // [{code,name,L0,caricato,lastLoad,L1,venduto,price,total}]
    let lastMeta = { from:"", to:"", clientName: client?.name||"", distName:"" , total:0 };

    async function calc(){
      const distId = $("#rr-dist").value;
      const invs   = getInventories(distId);
      const clientId = dists.find(d=>d.id===distId)?.clientId;

      const fi = +$("#rr-from").value;
      const toVal = $("#rr-to").value;
      const ti = (toVal==="" ? null : +toVal);

      if(isNaN(fi) || fi<0 || fi>=invs.length){
        alert("Seleziona un inventario di partenza."); return;
      }
      const invFrom = invs[fi];
      const invTo   = (ti==null ? null : invs[ti]);

      const d1 = invFrom.date;
      const d2 = invTo ? invTo.date : todayISO();

      const L0 = levelMap(invFrom);
      const L1 = invTo ? levelMap(invTo) : new Map();
      const {agg:loaded, last:lastLoadMap} = loadsByProduct(distId, d1, d2);

      const prodIds = new Set([...L0.keys(), ...loaded.keys(), ...L1.keys()]);
      const rows = [];
      let grand = 0;

      for(const pid of prodIds){
        const p = pmap.get(pid);
        const l0 = + (L0.get(pid)||0);
        const ld = + (loaded.get(pid)||0);
        const l1 = + (L1.get(pid)||0);
        const sold = Math.max(0, l0 + ld - l1);
        if(sold<=0 && ld<=0 && l0<=0) continue;

        const price = await getClientPrice(clientId, pid);
        const line  = (price||0) * sold;
        grand += line;

        rows.push({
          productId: pid,
          code: p?.code||"",
          name: p?.name||"",
          L0: l0,
          caricato: ld,
          lastLoad: lastLoadMap.get(pid) || "",
          L1: l1,
          venduto: sold,
          price: +(price||0),
          total: +line
        });
      }
      rows.sort((a,b)=> (a.code||"").localeCompare(b.code||""));

      // salva per export
      lastRows = rows;
      lastMeta = {
        from: d1, to: d2,
        clientName: client?.name||"",
        distName: (dists.find(d=>d.id===$("#rr-dist").value)?.model||"-") + " (" + (dists.find(d=>d.id===$("#rr-dist").value)?.serial||"-") + ")",
        total: grand
      };

      // render tabella
      const body = rows.map(r=>`
        <tr>
          <td>${r.code}</td>
          <td>${r.name}</td>
          <td class="right">${r.L0}</td>
          <td class="right">${r.caricato}</td>
          <td class="right">${r.lastLoad||"-"}</td>
          <td class="right">${r.L1}</td>
          <td class="right"><b>${r.venduto}</b></td>
          <td class="right">${r.price.toFixed(2)}</td>
          <td class="right"><b>${r.total.toFixed(2)}</b></td>
        </tr>
      `).join("");

      $("#rr-res").innerHTML = rows.length
        ? `
          <div class="muted" style="margin-bottom:6px">Periodo: <b>${d1}</b> → <b>${d2}</b> — Distributore: ${lastMeta.distName}</div>
          <table>
            <thead>
              <tr>
                <th>Codice</th><th>Prodotto</th>
                <th class="right">L0</th>
                <th class="right">Caricato</th>
                <th class="right">Ultima ricarica</th>
                <th class="right">L1</th>
                <th class="right">Venduto reale</th>
                <th class="right">Prezzo</th>
                <th class="right">Totale</th>
              </tr>
            </thead>
            <tbody>${body}</tbody>
            <tfoot>
              <tr><td colspan="8" class="right"><b>TOTALE</b></td><td class="right"><b>${lastMeta.total.toFixed(2)}</b></td></tr>
            </tfoot>
          </table>
        `
        : `<em class="muted">Nessun dato calcolato nel periodo ${d1} → ${d2}.</em>`;
    }

    // Export CSV
    function exportCSV(){
      if(!lastRows.length){ alert("Calcola prima i dati."); return; }
      const head = ["client","distributor","from","to","product_code","product_name","L0","loaded","last_load_date","L1","sold_real","price","line_total"];
      const lines = [head];
      for(const r of lastRows){
        lines.push([
          lastMeta.clientName,
          lastMeta.distName,
          lastMeta.from, lastMeta.to,
          r.code, r.name,
          r.L0, r.caricato, r.lastLoad||"",
          r.L1, r.venduto, r.price.toFixed(2), r.total.toFixed(2)
        ]);
      }
      lines.push(["","","","","","","","","","","","TOTAL", lastMeta.total.toFixed(2)]);
      const csv = lines.map(row=> row.map(v=> `"${String(v).replace(/"/g,'""')}"`).join(",")).join("\n");
      const blob = new Blob([csv],{type:"text/csv"});
      const url = URL.createObjectURL(blob);
      const a=document.createElement("a");
      a.href=url; a.download=`ricariche_reali_${(client?.code||"cliente")}_${lastMeta.from}_${lastMeta.to}.csv`;
      a.click(); URL.revokeObjectURL(url);
    }

    // Stampa PDF (usa il printTable già presente)
    function printPDF(){
      if(!lastRows.length){ alert("Calcola prima i dati."); return; }
      const thead = `
        <tr>
          <th>Codice</th><th>Prodotto</th>
          <th class="right">L0</th>
          <th class="right">Caricato</th>
          <th class="right">Ultima ricarica</th>
          <th class="right">L1</th>
          <th class="right">Venduto reale</th>
          <th class="right">Prezzo</th>
          <th class="right">Totale</th>
        </tr>`;
      const tbody = lastRows.map(r=>`
        <tr>
          <td>${r.code}</td>
          <td>${r.name}</td>
          <td class="right">${r.L0}</td>
          <td class="right">${r.caricato}</td>
          <td class="right">${r.lastLoad||"-"}</td>
          <td class="right">${r.L1}</td>
          <td class="right"><b>${r.venduto}</b></td>
          <td class="right">${r.price.toFixed(2)}</td>
          <td class="right"><b>${r.total.toFixed(2)}</b></td>
        </tr>
      `).join("");

      printTable(
        `Ricariche (reali) — ${client?.code||""} ${client?.name||""}`,
        `Periodo: <b>${lastMeta.from}</b> → <b>${lastMeta.to}</b> — Distributore: ${lastMeta.distName}`,
        { thead, tbody, tfoot: `<tr><td colspan="8" class="right"><b>TOTALE</b></td><td class="right"><b>${lastMeta.total.toFixed(2)}</b></td></tr>` }
      );
    }

    // Bind
    $("#rr-dist").onchange = renderInvOptions;
    await renderInvOptions();
    $("#rr-calc").onclick = calc;
    $("#rr-csv").onclick  = exportCSV;
    $("#rr-pdf").onclick  = printPDF;
    $("#rr-back").onclick = ()=> VIEWS.clienti();
  };

})();
/* =========================  VISTA BARCODE — BLOCCO UNICO (con SVG integrato)  ========================= */
(function(){

  // ---------- CSS (bottone verde, link codice, badge leggibili, layout)
  const css = `
  .btn-success{background:#23a55b!important;color:#fff!important;border:0;padding:.55rem .9rem;border-radius:.6rem;cursor:pointer}
  .btn-success:disabled{opacity:.6;cursor:not-allowed}
  .btn-ghost{background:#eef0f3;border:0;border-radius:.5rem;padding:.45rem .7rem;cursor:pointer}
  .btn-ghost:hover{filter:brightness(0.97)}
  .code-link{color:#0b65c2;text-decoration:underline;cursor:pointer;font-weight:600}
  .badge{display:inline-block;padding:.18rem .5rem;border-radius:.5rem;font-size:.85em;border:1px solid #d0d0d0}
  .badge.free{background:#f5f5f5;color:#111}     /* Libero */
  .badge.client{background:#d7f7e6;color:#111}   /* Cliente */
  .badge.prod{background:#f7b359;color:#111}     /* Prodotto (arancione, come richiesto P2) */
  #bc-wrap{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  #bc-left .card, #bc-right .card{background:#fff;border:1px solid #e8e8e8;border-radius:.6rem;padding:.75rem}
  #bc-canvas{margin-top:10px}
  #bc-caption{margin-top:6px;color:#555}
  #bc-table{width:100%;border-collapse:collapse}
  #bc-table th,#bc-table td{padding:.5rem;border-bottom:1px solid #eee;vertical-align:middle}
  #bc-table td.right{text-align:right;white-space:nowrap}
  @media (max-width:920px){ #bc-wrap{grid-template-columns:1fr} }
  `;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  // ---------- utils locali
  const $  = (s, r=document) => r.querySelector(s);
  const todayISO = () => new Date().toISOString().slice(0,10);

  // ====== GENERATORE SVG EAN-13 (integrato) ======
  function renderEAN13SVG_local(code, scale=2, height=100){
    if (!/^\d{13}$/.test(code)) {
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${scale*100}" height="${height}"></svg>`;
    }
    const L={0:"0001101",1:"0011001",2:"0010011",3:"0111101",4:"0100011",5:"0110001",6:"0101111",7:"0111011",8:"0110111",9:"0001011"};
    const G={0:"0100111",1:"0110011",2:"0011011",3:"0100001",4:"0011101",5:"0111001",6:"0000101",7:"0010001",8:"0001001",9:"0010111"};
    const R={0:"1110010",1:"1100110",2:"1101100",3:"1000010",4:"1011100",5:"1001110",6:"1010000",7:"1000100",8:"1001000",9:"1110100"};
    const PAR={0:"LLLLLL",1:"LLGLGG",2:"LLGGLG",3:"LLGGGL",4:"LGLLGG",5:"LGGLLG",6:"LGGGLL",7:"LGLGLG",8:"LGLGGL",9:"LGGLGL"};
    const d = code.split("").map(n=>+n), par = PAR[d[0]];
    let bits="101";
    for(let i=1;i<=6;i++) bits += (par[i-1]==="L"?L[d[i]]:G[d[i]]);
    bits += "01010";
    for(let i=7;i<=12;i++) bits += R[d[i]];
    bits += "101";
    const width = bits.length * scale;
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height+20}"><rect width="100%" height="100%" fill="#fff"/>`;
    for(let i=0;i<bits.length;i++){ if(bits[i]==="1"){ svg += `<rect x="${i*scale}" y="0" width="${scale}" height="${height}" fill="#000"/>`; } }
    svg += `<text x="0" y="${height+16}" font-size="14">${code}</text></svg>`;
    return svg;
  }

  // archivio in localStorage
  const LS_KEY = 'barcode-archive';
  const loadArchive = () => { try{ return JSON.parse(localStorage.getItem(LS_KEY)||'[]'); }catch{ return []; } };
  const saveArchive = a => localStorage.setItem(LS_KEY, JSON.stringify(a));

  // stampa robusta
  function printBarcode(code,label=""){
    if(!code){ alert("Nessun codice da stampare."); return; }
    const svg = renderEAN13SVG_local(code,2,100);
    const html = `<html><head><meta charset="utf-8"><style>
      body{margin:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial}
      .lbl{margin:8px 0 0;font-size:14pt}
      svg{display:block}
    </style></head><body>
      ${svg}
      ${label?`<div class="lbl">${label}</div>`:""}
      <script>window.onload=()=>{window.print();setTimeout(()=>window.close(),300)}<\/script>
    </body></html>`;
    const w = window.open("", "_blank", "width=800,height=600");
    if(!w){ alert("Consenti i popup per questa app."); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }

  // **ANTEPRIMA** con immagine barcode + didascalia (Formato A)
  function drawPreview(code, label="", tipo=""){
    const c = $("#bc-canvas");
    const cap = $("#bc-caption");
    if(!c||!cap) return;
    if(!code){ c.innerHTML = ""; cap.textContent = ""; return; }
    c.innerHTML = renderEAN13SVG_local(code, 2, 80);
    const riga2 = [label, tipo].filter(Boolean).join(" – ");
    cap.innerHTML = `${code}${riga2 ? `<br>${riga2}` : ""}`;
  }

  // rendering tabella archivio
  function drawTable(archive){
    const tb = $("#bc-table tbody"); if(!tb) return;
    tb.innerHTML = archive.length ? archive.map(r=>{
      const badge = r.assigned==="Cliente" ? `<span class="badge client">Cliente</span>` :
                     r.assigned==="Prodotto"? `<span class="badge prod">Prodotto</span>` :
                                              `<span class="badge free">Libero</span>`;
      const lab = (r.label||"").replace(/</g,"&lt;");
      return `<tr data-code="${r.code}" data-label="${lab}" data-assigned="${r.assigned||""}">
        <td><span class="code-link" title="Clicca per anteprima">${r.code}</span></td>
        <td>${lab}</td>
        <td>${r.created||""}</td>
        <td>${badge}</td>
        <td class="right">
          <button class="btn-ghost bc-to-client">→ Cliente</button>
          <button class="btn-ghost bc-to-product">→ Prodotto</button>
          <button class="btn-ghost bc-print" title="Stampa">🖨️</button>
          <button class="btn-ghost bc-del" title="Elimina">🗑️</button>
        </td>
      </tr>`;
    }).join("") : `<tr><td colspan="5" class="muted">Nessun risultato.</td></tr>`;
  }

  // ------------- VISTA
  async function renderBarcodeView(){
    const [clients, products] = await Promise.all([ getAll("clients"), getAll("products") ]);
    const archive = loadArchive();

    $("#app").innerHTML = `
      <div class="row" style="gap:8px;margin-bottom:8px">
        <button class="btn-success" data-view="barcode" id="menu-bc">
          <span style="display:inline-block;width:14px;height:14px;background:
            linear-gradient(90deg,#fff 0 15%,#000 15% 25%,#fff 25% 35%,#000 35% 45%,#fff 45% 60%,#000 60% 70%,#fff 70% 100%);
            margin-right:6px;vertical-align:-2px;border-radius:2px"></span>
          Barcode
        </button>
      </div>

      <div id="bc-wrap">
        <!-- SINISTRA -->
        <div id="bc-left">
          <div class="card">
            <h3 style="margin:.2rem 0">⭐ Barcode</h3>
            <label>Codice EAN-13</label>
            <input id="bc-input" type="text" placeholder="inserisci 12 o 13 cifre, oppure genera">
            <div style="display:flex;gap:8px;margin:.6rem 0">
              <button id="bc-gen" class="btn-success">Genera EAN-13</button>
              <button id="bc-prev" class="btn-ghost">Anteprima</button>
              <button id="bc-save" class="btn-ghost" style="background:#2b78ff;color:#fff">Salva in archivio</button>
              <button id="bc-print" class="btn-ghost">Stampa</button>
            </div>
            <label>Etichetta (facoltativa)</label>
            <input id="bc-label" type="text" placeholder="es. Cliente Rossi / Prodotto Tuc">
            <div id="bc-canvas"></div>
            <div id="bc-caption"></div>
          </div>
        </div>

        <!-- DESTRA -->
        <div id="bc-right">
          <div class="card">
            <h3 style="margin:.2rem 0">📁 Archivio barcode</h3>
            <label>Ricerca</label>
            <input id="bc-search" type="text" placeholder="cerca per codice o etichetta">
            <div style="font-size:.9em;color:#777;margin:.4rem 0">Clicca su una riga per anteprima • Usa i pulsanti per associare</div>
            <table id="bc-table">
              <thead><tr>
                <th>Codice</th><th>Etichetta</th><th>Creato</th><th>Assegnato</th><th class="right">Azioni</th>
              </tr></thead>
              <tbody></tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    drawTable(archive);

    // --- eventi sinistra
    $("#bc-gen").addEventListener("click", ()=>{
      let base = Array.from({length:12},()=>Math.floor(Math.random()*10)).join('');
      const digits = base.split('').map(Number);
      const sum = digits.reduce((acc,d,i)=>acc + d*( (i%2)?3:1 ),0);
      const chk = (10 - (sum % 10)) % 10;
      const code = base + chk;
      $("#bc-input").value = code;
      drawPreview(code, $("#bc-label").value.trim(), "");
    });

    $("#bc-prev").addEventListener("click", ()=>{
      const code = $("#bc-input").value.trim();
      const lbl  = $("#bc-label").value.trim();
      if(!code) return;
      drawPreview(code, lbl, "");
    });

    $("#bc-save").addEventListener("click", ()=>{
      const code = $("#bc-input").value.trim();
      const lbl  = $("#bc-label").value.trim();
      if(!code) return alert("Inserisci un codice.");
      const a = loadArchive();
      const ex = a.find(x=>x.code===code);
      if(ex){ ex.label = lbl; ex.created = ex.created||todayISO(); }
      else  { a.unshift({code, label:lbl, created:todayISO(), assigned:"Libero"}); }
      saveArchive(a);
      drawTable(a);
      drawPreview(code, lbl, "");
    });

    $("#bc-print").addEventListener("click", ()=>{
      const code = $("#bc-input").value.trim();
      const lbl  = $("#bc-label").value.trim();
      if(!code) return alert("Nessun codice da stampare.");
      printBarcode(code, lbl);
    });

    // --- filtro ricerca archivio
    $("#bc-search").addEventListener("input", (e)=>{
      const q = e.target.value.toLowerCase().trim();
      const a = loadArchive().filter(r=>{
        return r.code.includes(q) || (r.label||"").toLowerCase().includes(q);
      });
      drawTable(a);
    });

    // --- click su tabella (anteprima / assegna / stampa / elimina)
    $("#bc-table").addEventListener("click", async (e)=>{
      const tr=e.target.closest("tr[data-code]"); if(!tr) return;
      const code=tr.dataset.code;
      const label=tr.dataset.label||"";
      const a = loadArchive();
      const idx = a.findIndex(x=>x.code===code);
      if(idx<0) return;

      if(e.target.classList.contains("code-link")){
        drawPreview(code, label, a[idx].assigned==="Cliente"?"Cliente":(a[idx].assigned==="Prodotto"?"Prodotto":""));
        return;
      }

      if(e.target.classList.contains("bc-to-client")){
        const cl = await getAll("clients");
        if(!cl.length) return alert("Nessun cliente.");
        const html=`<label>Cliente</label><select id="dlg-client" style="width:100%">
          ${cl.map(c=>`<option value="${c.id}">${(c.code||"")} — ${(c.name||"")}</option>`).join("")}
        </select>`;
        const ok=await openDialog("Assegna a cliente",html,"Assegna");
        if(ok==="ok"){
          const id=$("#dlg-client").value;
          const c=cl.find(x=>x.id===id);
          if(c){ c.barcode=code; await put("clients",c);
            a[idx].assigned="Cliente"; saveArchive(a); drawTable(a);
            drawPreview(code, label || `${c.code||""} — ${c.name||""}`, "Cliente");
          }
        }
        return;
      }

      if(e.target.classList.contains("bc-to-product")){
        const pr = await getAll("products");
        if(!pr.length) return alert("Nessun prodotto.");
        const html=`<label>Prodotto</label><select id="dlg-prod" style="width:100%">
          ${pr.map(p=>`<option value="${p.id}">${(p.code||"")} — ${(p.name||"")}</option>`).join("")}
        </select>`;
        const ok=await openDialog("Assegna a prodotto",html,"Assegna");
        if(ok==="ok"){
          const id=$("#dlg-prod").value;
          const p=pr.find(x=>x.id===id);
          if(p){ p.barcode=code; await put("products",p);
            a[idx].assigned="Prodotto"; saveArchive(a); drawTable(a);
            drawPreview(code, label || `${p.code||""} — ${p.name||""}`, "Prodotto");
          }
        }
        return;
      }

      if(e.target.classList.contains("bc-print")){
        printBarcode(code, label);
        return;
      }

      if(e.target.classList.contains("bc-del")){
        if(confirm("Eliminare questo codice dall’archivio?")){
          a.splice(idx,1); saveArchive(a); drawTable(a);
          drawPreview("", "","");
        }
        return;
      }
    });

    // doppio click riga = stampa veloce
    $("#bc-table").addEventListener("dblclick", (e)=>{
      const tr=e.target.closest("tr[data-code]"); if(!tr) return;
      const code=tr.dataset.code; const label=tr.dataset.label||"";
      printBarcode(code,label);
    });
  }

  // --------- integrazione con router / bottone menu
  (function ensureMenuButton(){
    const holder = document.querySelector('#toolbar, nav, .row, header') || document.body;
    if (!holder.querySelector('[data-view="barcode"]')){
      const btn = document.createElement('button');
      btn.className = 'btn-success';
      btn.setAttribute('data-view','barcode');
      btn.innerHTML = `<span style="display:inline-block;width:14px;height:14px;background:
        linear-gradient(90deg,#fff 0 15%,#000 15% 25%,#fff 25% 35%,#000 35% 45%,#fff 45% 60%,#000 60% 70%,#fff 70% 100%);
        margin-right:6px;vertical-align:-2px;border-radius:2px"></span>Barcode`;
      holder.insertBefore(btn, holder.firstChild);
      holder.addEventListener('click', (e)=>{
        const v=e.target.closest('[data-view]')?.dataset.view;
        if(v==="barcode") { location.hash="#barcode"; renderBarcodeView(); }
      });
    }
  })();

  window.addEventListener('hashchange', ()=>{
    if(location.hash==="#barcode") renderBarcodeView();
  });
  if (location.hash==="#barcode") renderBarcodeView();

  window.VIEWS = window.VIEWS || {};
  window.VIEWS.barcode = async ()=> renderBarcodeView();

})();
/* =================== PRODOTTI PRO + CATEGORIE (CRUD) — con CHIP orizzontali =================== */
(function(){
  // --- helpers categories su "settings"
  async function loadCategories(){
    try{
      const rec = await get("settings","categories");
      const arr = rec?.value || [];
      return Array.isArray(arr) ? arr : [];
    }catch(e){ return []; }
  }
  async function saveCategories(list){
    await put("settings",{key:"categories", value:list});
  }
  function newId(){ return (Math.random().toString(36).slice(2,10)+Math.random().toString(36).slice(2,6)); }

  // --- CSS chip (una sola volta)
  if(!document.getElementById("css-prod-chips")){
    const st=document.createElement("style");
    st.id="css-prod-chips";
    st.textContent = `
      .chips{display:flex;gap:.5rem;flex-wrap:wrap;margin:.25rem 0 .5rem}
      .chip{padding:.35rem .7rem;border-radius:9999px;border:1px solid #d9dde3;background:#f5f7fa;cursor:pointer;user-select:none}
      .chip.active{background:#2b78ff;color:#fff;border-color:#2b78ff}
    `;
    document.head.appendChild(st);
  }

  // --- UI helpers
  const $  = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));
  const normalize = s => (s||"").toString().trim();

  // --- Vista PRODOTTI
  if(!window.VIEWS) window.VIEWS = {};
  VIEWS.prodotti = async function(){
    const app = $("#app");

    // dati iniziali
    let [products, categories] = await Promise.all([ getAll("products"), loadCategories() ]);
    products.sort((a,b)=> (a.code||"").localeCompare(b.code||""));

    // stato UI
    let page = 1;
    const PAGE_SIZE = 50;
    let query = "";
    let currentCatId = sessionStorage.getItem("prod-cat-id") || ""; // "" => Tutte

    // skeleton
    app.innerHTML = `
      <div class="row" style="justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px">
        <div class="row" style="gap:8px; flex-wrap:wrap">
          <h3 style="margin:0">Prodotti</h3>
          <button id="btn-new" class="btn-primary">Nuovo</button>
          <button id="btn-cats" class="btn-ghost">Categorie…</button>
        </div>
        <div class="row" style="gap:8px">
          <input id="prod-search" placeholder="Cerca per codice, nome, categoria" style="min-width:260px">
        </div>
      </div>

      <!-- CHIP CATEGORIE -->
      <div id="cat-chips" class="chips"></div>

      <div class="grid-2" style="display:grid;grid-template-columns:420px 1fr;gap:14px; align-items:start">
        <!-- Scheda -->
        <div class="card" style="background:#fff;border:1px solid #e8e8e8;border-radius:.6rem;padding:.75rem">
          <h4 style="margin:.2rem 0" id="form-title">Nuovo prodotto</h4>
          <div class="row" style="gap:8px;flex-direction:column">
            <label>Codice</label>
            <input id="p-code" placeholder="es. TFG-001">
            <label>Nome</label>
            <input id="p-name" placeholder="es. CORTE CATALANA 0,5L">
            <div class="row" style="gap:12px">
              <div style="flex:1">
                <label>UM</label>
                <input id="p-um" placeholder="pz, conf, latt">
              </div>
              <div style="flex:2">
                <label>Categoria</label>
                <select id="p-cat"></select>
              </div>
            </div>
            <label>Barcode</label>
            <div class="row" style="gap:8px">
              <input id="p-bc" placeholder="EAN-13 (solo numeri)">
              <button id="p-open-bc" class="btn-ghost">Apri Barcode</button>
            </div>
          </div>
          <div class="row" style="gap:8px; margin-top:10px">
            <button id="p-save" class="btn-primary">Salva</button>
            <button id="p-new"  class="btn-ghost">Nuovo</button>
            <button id="p-del"  class="btn-ghost" disabled>Elimina</button>
          </div>
          <div id="p-msg" class="muted" style="margin-top:6px;color:#666"></div>
        </div>

        <!-- Tabella -->
        <div class="card" style="background:#fff;border:1px solid #e8e8e8;border-radius:.6rem;padding:.75rem">
          <div class="row" style="justify-content:space-between; align-items:center">
            <div class="muted">Totale: <span id="tot-count">0</span></div>
            <div class="muted">Pagina <span id="page-now">1</span></div>
          </div>
          <table id="prod-table" style="width:100%; border-collapse:collapse; margin-top:8px">
            <thead>
              <tr>
                <th style="text-align:left">Codice</th>
                <th style="text-align:left">Nome</th>
                <th style="text-align:left">UM</th>
                <th style="text-align:left">Categoria</th>
                <th style="text-align:left">Barcode</th>
                <th style="text-align:right">Azioni</th>
              </tr>
            </thead>
            <tbody></tbody>
          </table>
          <div class="row" style="justify-content:center; margin-top:8px">
            <button id="more" class="btn-ghost">Mostra altri</button>
          </div>
        </div>
      </div>
    `;

    // utils
    function catNameById(id){ return categories.find(c=>c.id===id)?.name || ""; }

    // select categorie (form)
    function fillCatSelect(){
      const sel = $("#p-cat");
      const opts = [`<option value="">— nessuna —</option>`]
        .concat(categories.map(c=>`<option value="${c.id}">${c.name}</option>`));
      sel.innerHTML = opts.join("");
    }

    // CHIP categorie
    function drawChips(){
      const box = $("#cat-chips");
      const html = [
        `<div class="chip${currentCatId===""?" active":""}" data-id="">Tutte</div>`,
        ...categories.map(c => `<div class="chip${currentCatId===c.id?" active":""}" data-id="${c.id}">${c.name}</div>`)
      ].join("");
      box.innerHTML = html;
    }

    // filtri e rendering tabella
    function filtered(){
      const q = (query||"").toLowerCase();
      return products.filter(p=>{
        const catOK = !currentCatId || p.categoryId === currentCatId;
        if(!catOK) return false;
        if(!q) return true;
        const catName = catNameById(p.categoryId).toLowerCase();
        return (p.code||"").toLowerCase().includes(q) ||
               (p.name||"").toLowerCase().includes(q) ||
               (p.um||"").toLowerCase().includes(q) ||
               (p.barcode||"").toLowerCase().includes(q) ||
               catName.includes(q);
      });
    }
    function pageRows(){
      const arr = filtered();
      $("#tot-count").textContent = arr.length;
      const end = page * PAGE_SIZE;
      return arr.slice(0, end);
    }
    function drawTable(){
      const tb = $("#prod-table tbody");
      const rows = pageRows();
      tb.innerHTML = rows.map(p=>{
        const catName = catNameById(p.categoryId);
        return `<tr data-id="${p.id}">
          <td>${p.code||""}</td>
          <td>${p.name||""}</td>
          <td>${p.um||""}</td>
          <td>${catName||""}</td>
          <td>${p.barcode||""}</td>
          <td style="text-align:right">
            <button class="btn-ghost row-edit">✏️</button>
            <button class="btn-ghost row-del">🗑️</button>
          </td>
        </tr>`;
      }).join("");
      $("#page-now").textContent = String(page);
      const hasMore = filtered().length > rows.length;
      $("#more").disabled = !hasMore;
      $("#more").style.opacity = hasMore ? "1" : ".5";
    }

    // primo render
    fillCatSelect();
    drawChips();
    drawTable();

    // handlers: CHIP click  (⚠️ Comportamento A: azzera la ricerca)
    $("#cat-chips").addEventListener("click", (e)=>{
      const chip = e.target.closest(".chip"); if(!chip) return;
      currentCatId = chip.dataset.id || "";
      sessionStorage.setItem("prod-cat-id", currentCatId);
      page = 1;
      query = "";                          // <-- reset ricerca
      const qInput = $("#prod-search");    // svuota input visivo
      if(qInput) qInput.value = "";
      drawChips();
      drawTable();
    });

    // cerca + paginazione
    $("#prod-search").addEventListener("input", e=>{
      query = e.target.value || "";
      page = 1;
      drawTable();
    });
    $("#more").addEventListener("click", ()=>{ page += 1; drawTable(); });

    // scheda
    let editingId = null;
    function loadForm(p){
      $("#form-title").textContent = p?.id ? "Modifica prodotto" : "Nuovo prodotto";
      $("#p-code").value = p?.code || "";
      $("#p-name").value = p?.name || "";
      $("#p-um").value   = p?.um   || "";
      $("#p-cat").value  = p?.categoryId || "";
      $("#p-bc").value   = p?.barcode || "";
      editingId = p?.id || null;
      $("#p-del").disabled = !editingId;
      $("#p-msg").textContent = "";
      setTimeout(()=>$("#p-code").focus(),50);
    }
    (["#btn-new","#p-new"].forEach
      ? ["#btn-new","#p-new"].forEach(s=>$(s).addEventListener("click", ()=>loadForm(null)))
      : $("#p-new").addEventListener("click", ()=>loadForm(null)));
    loadForm(null);

    // Apri Barcode
    $("#p-open-bc").addEventListener("click", ()=>{
      location.hash = "#barcode";
      if (window.VIEWS?.barcode) VIEWS.barcode();
    });

    // Salva
    $("#p-save").addEventListener("click", async ()=>{
      const code = normalize($("#p-code").value);
      const name = normalize($("#p-name").value);
      const um   = normalize($("#p-um").value);
      const categoryId = normalize($("#p-cat").value);
      const barcode = normalize($("#p-bc").value);

      if(!code || !name){
        $("#p-msg").textContent = "Codice e Nome sono obbligatori.";
        return;
      }
      const dup = products.find(p => p.code === code && p.id !== editingId);
      if(dup){
        $("#p-msg").textContent = "Esiste già un prodotto con questo Codice.";
        const tr = $(`#prod-table tr[data-id="${dup.id}"]`);
        tr?.scrollIntoView({block:"center"}); tr?.classList.add("pulse"); setTimeout(()=>tr?.classList.remove("pulse"),800);
        return;
      }

      if (editingId){
        const idx = products.findIndex(p=>p.id===editingId);
        if(idx>=0){
          const cur = products[idx];
          const upd = {...cur, code, name, um, categoryId, barcode};
          await put("products", upd);
          products[idx] = upd;
          $("#p-msg").textContent = "Salvato.";
        }
      } else {
        const rec = { id: (crypto.randomUUID? crypto.randomUUID():newId()), code, name, um, categoryId, barcode };
        await put("products", rec);
        products.push(rec);
        $("#p-msg").textContent = "Creato.";
        // se non c'è barcode proponi subito di aprire la vista dedicata
        if(!barcode){
          const go = confirm("Prodotto creato senza barcode. Vuoi generarlo adesso?");
          if(go){ location.hash = "#barcode"; if(window.VIEWS?.barcode) window.VIEWS.barcode(); }
        }
      }

      products.sort((a,b)=> (a.code||"").localeCompare(b.code||""));
      drawChips();
      drawTable();
      const obj = products.find(p=>p.code===code);
      loadForm(obj||null);
    });

    // Elimina
    $("#p-del").addEventListener("click", async ()=>{
      if(!editingId) return;
      if(!confirm("Eliminare questo prodotto?")) return;
      if (typeof del === "function"){
        await del("products", editingId);
      } else {
        const idx = products.findIndex(p=>p.id===editingId);
        if(idx>=0) products.splice(idx,1);
      }
      drawTable();
      loadForm(null);
    });

    // click riga (edit/elimina)
    $("#prod-table").addEventListener("click", async (e)=>{
      const tr = e.target.closest("tr[data-id]"); if(!tr) return;
      const id = tr.dataset.id;
      if(e.target.classList.contains("row-edit")){
        const p = products.find(x=>x.id===id);
        loadForm(p); return;
      }
      if(e.target.classList.contains("row-del")){
        const p = products.find(x=>x.id===id); if(!p) return;
        if(!confirm(`Eliminare "${p.code} — ${p.name}"?`)) return;
        if (typeof del === "function"){ await del("products", id); }
        else { const idx = products.findIndex(x=>x.id===id); if(idx>=0) products.splice(idx,1); }
        drawTable(); if (editingId===id) loadForm(null);
      }
    });

    // --- Gestione CATEGORIE (CRUD)
    $("#btn-cats").addEventListener("click", async ()=>{
      const html = `
        <div>
          <div class="row" style="gap:8px; margin-bottom:8px">
            <input id="cat-new" placeholder="Nuova categoria" style="flex:1">
            <button id="cat-add" class="btn-primary">Aggiungi</button>
          </div>
          <div id="cat-list" style="max-height:40vh; overflow:auto; border:1px solid #eee; border-radius:.4rem; padding:.4rem"></div>
        </div>`;
      const dialogPromise = openDialog("Categorie", html, "Chiudi");

      const box = $("#cat-list");
      function drawCats(){
        box.innerHTML = categories.map(c=>{
          const used = products.some(p=>p.categoryId===c.id);
          return `<div class="row" data-id="${c.id}" style="justify-content:space-between; align-items:center; padding:.25rem .2rem">
            <div>${c.name}</div>
            <div class="row" style="gap:6px">
              <button class="btn-ghost cat-rename">Rinomina</button>
              <button class="btn-ghost cat-del" ${used?'disabled title="Usata da alcuni prodotti"':''}>Elimina</button>
            </div>
          </div>`;
        }).join("") || `<div class="muted">Nessuna categoria.</div>`;
      }
      drawCats();

      $("#cat-add").addEventListener("click", async ()=>{
        const name = ($("#cat-new").value||"").trim();
        if(!name) return;
        if (categories.some(c=>c.name.toLowerCase()===name.toLowerCase())){
          alert("Categoria già presente."); return;
        }
        categories.push({id:newId(), name});
        await saveCategories(categories);
        $("#cat-new").value="";
        // aggiorna UI ovunque
        fillCatSelect(); drawCats(); drawChips(); drawTable();
      });

      box.addEventListener("click", async (e)=>{
        const row = e.target.closest("[data-id]"); if(!row) return;
        const id = row.dataset.id;
        if(e.target.classList.contains("cat-rename")){
          const old = categories.find(c=>c.id===id);
          const html2 = `<label>Nuovo nome</label><input id="cat-newname" value="${old?.name||""}">`;
          const ok2 = await openDialog("Rinomina categoria", html2, "Salva");
          if(ok2==="ok"){
            const v = ($("#cat-newname").value||"").trim();
            if(!v) return;
            if (categories.some(c=>c.name.toLowerCase()===v.toLowerCase() && c.id!==id)){
              alert("Esiste già una categoria con questo nome."); return;
            }
            const idx = categories.findIndex(c=>c.id===id);
            categories[idx].name = v;
            await saveCategories(categories);
            fillCatSelect(); drawCats(); drawChips(); drawTable();
          }
          return;
        }
        if(e.target.classList.contains("cat-del")){
          if(!confirm("Eliminare la categoria?")) return;
          const idx = categories.findIndex(c=>c.id===id);
          if(idx>=0){
            categories.splice(idx,1);
            await saveCategories(categories);
            if(currentCatId===id){ currentCatId=""; sessionStorage.setItem("prod-cat-id",""); }
            fillCatSelect(); drawCats(); drawChips(); drawTable();
          }
        }
      });

      await dialogPromise; // chiusura
      // safety: ricarica da storage nel dubbio
      categories = await loadCategories();
      fillCatSelect(); drawChips(); drawTable();
    });
  };
})();
// === CHIP categorie ricarica semplice (Nome (Q.tà) nella select) ===
{
  // stato locale
  let ricCurCatId = ""; // "" = Tutte

  // carica categorie da settings
  async function ricLoadCats(){
    try {
      const rec = await get("settings","categories");
      const arr = rec?.value || [];
      return Array.isArray(arr) ? arr : [];
    } catch { return []; }
  }

  // riempi select dei prodotti in base a: van selezionato, categoria attiva e scorte > 0
  function ricFillProductSelect(availMap, categories){
    const sel = $("#rs-prod");
    const catId = ricCurCatId;
    // prendi prodotti con qty > 0 e (se selezionata) categoria coincidente
    const usable = products
      .map(p => ({ p, qty: availMap.get(p.id) || 0 }))
      .filter(x => x.qty > 0 && (!catId || x.p.categoryId === catId))
      .sort((a,b) => (a.p.name||"").localeCompare(b.p.name||""));

    const opts = ['<option value="">— Seleziona —</option>']
      .concat(usable.map(x => `<option value="${x.p.id}">${(x.p.name||"")} (${x.qty})</option>`));

    sel.innerHTML = opts.join("");
  }

  // disegna i chip delle categorie (solo quelle con almeno un prodotto disponibile nel van)
  function ricDrawChips(availMap, categories){
    const box = $("#ric-cat-chips");
    // categorie effettivamente presenti nel van (qty>0)
    const present = new Map(); // catId -> true
    for (const p of products){
      const q = availMap.get(p.id) || 0;
      if (q > 0){
        const cid = p.categoryId || "";
        present.set(cid, true);
      }
    }

    const chips = [];
    chips.push(`<div class="chip${ricCurCatId==="" ? " active":""}" data-id="">Tutte</div>`);
    for (const c of categories){
      if (present.has(c.id)){
        chips.push(`<div class="chip${ricCurCatId===c.id ? " active":""}" data-id="${c.id}">${c.name}</div>`);
      }
    }
    box.innerHTML = chips.join("");
  }

  // refresh completo (chiamato all'avvio e quando cambia il van o i chip)
  async function ricRefresh(){
    const [categories, availMap] = await Promise.all([
      ricLoadCats(),
      vanAvailabilityByProduct($("#rs-van").value)
    ]);
    ricDrawChips(availMap, categories);
    ricFillProductSelect(availMap, categories);
  }

  // click sui chip
  const __chipsWrap = $("#ric-cat-chips"); if(__chipsWrap) __chipsWrap.addEventListener("click", async (e)=>{
    const chip = e.target.closest(".chip");
    if(!chip) return;
    ricCurCatId = chip.dataset.id || "";
    await ricRefresh();
  });

  // cambia van → ricalcola chip e select
  const __rsVan = $("#rs-van"); if(__rsVan) __rsVan.addEventListener("change", ricRefresh);

  // primo render
   ricRefresh();
}
// === /CHIP categorie ricarica semplice ===

// ===== Badge Avvisi Scadenza (Van + Distributori) =====
async function EXP_refreshExpiryBadge(){
  try{
    const btn = document.querySelector('[data-view="exp-alerts"]');
    if(!btn) return;
    const [alertsV, alertsD] = await Promise.all([
      (typeof buildVanExpiryAlerts==="function" ? buildVanExpiryAlerts(30) : Promise.resolve([])).catch(()=>[]),
      (typeof buildDistributorExpiryAlerts==="function" ? buildDistributorExpiryAlerts(30,90) : Promise.resolve([])).catch(()=>[])
    ]);
    const total = (alertsV?.length||0) + (alertsD?.length||0);
    btn.querySelector(".exp-badge")?.remove();
    if(total){
      const span = document.createElement("span");
      span.className = "exp-badge";
      span.textContent = ` (${total})`;
      span.style.color = "#b91c1c";
      btn.appendChild(span);
    }
  }catch(e){ console.warn("EXP_refreshExpiryBadge", e); }
}

async function refreshAlertCounters(){
  try{ await (window.MIN_refreshMinBadge?.()); }catch(_){}
  try{ await (window.WHMIN_refreshBadge?.()); }catch(_){}
  try{ await EXP_refreshExpiryBadge?.(); }catch(_){}
}

// Attende che i bottoni del riquadro Alert esistano poi aggiorna i badge
function ensureAlertBadges(){
  const hasAll = ()=>
    document.querySelector('[data-view="sottoscorte-van"]') &&
    document.querySelector('[data-view="sottoscorte-deposito"]') &&
    document.querySelector('[data-view="exp-alerts"]');
  if(hasAll()){ refreshAlertCounters(); return; }
  const root = document.getElementById('app') || document.body;
  const obs = new MutationObserver(()=>{ if(hasAll()){ refreshAlertCounters(); obs.disconnect(); } });
  obs.observe(root, {childList:true, subtree:true});
}
window.addEventListener('load', ensureAlertBadges);
window.addEventListener('hashchange', ensureAlertBadges);
setTimeout(ensureAlertBadges, 800);


// Pulizia eventuali bottoni "sottoscorta" rimasti nella topbar
(function(){
  try{
    const nav = document.getElementById('nav');
    if(!nav) return;
    nav.querySelectorAll('button').forEach(b=>{
      if(/sottoscorta/i.test(b.textContent)) b.remove();
    });
  }catch(_){}
})();

// ====== ALERT BADGES — stabile ======
async function __badge_van(){
  try{
    if (typeof MIN_refreshMinBadge === "function") return await MIN_refreshMinBadge();
    if (typeof refreshMinBadge   === "function")   return await refreshMinBadge();
    const btn = document.querySelector('[data-view="sottoscorte-van"]'); if(!btn) return;
    const vanId = (typeof getCurrentVanId==="function") ? await getCurrentVanId() : null; if(!vanId) return;
    const list = (typeof buildUnderstock==="function") ? await buildUnderstock(vanId) : [];
    btn.querySelector(".min-badge")?.remove();
    if(list && list.length){
      const span = document.createElement("span"); span.className="min-badge"; span.textContent=` (${list.length})`; span.style.color="#b91c1c"; btn.appendChild(span);
    }
  }catch(e){ console.warn("__badge_van", e); }
}
async function __badge_deposito(){
  try{
    if (typeof WHMIN_refreshBadge === "function") return await WHMIN_refreshBadge();
    const btn = document.querySelector('[data-view="sottoscorte-deposito"]'); if(!btn) return;
    const list = (typeof WHMIN_buildUnderstock==="function") ? await WHMIN_buildUnderstock() : [];
    btn.querySelector(".whmin-badge")?.remove();
    if(list && list.length){
      const span = document.createElement("span"); span.className="whmin-badge"; span.textContent=` (${list.length})`; span.style.color="#b91c1c"; btn.appendChild(span);
    }
  }catch(e){ console.warn("__badge_deposito", e); }
}
async function __badge_expiry(){
  try{
    const btn = document.querySelector('[data-view="exp-alerts"]'); if(!btn) return;
    const [av, ad] = await Promise.all([
      (typeof buildVanExpiryAlerts==="function" ? buildVanExpiryAlerts(30) : Promise.resolve([])).catch(()=>[]),
      (typeof buildDistributorExpiryAlerts==="function" ? buildDistributorExpiryAlerts(30,90) : Promise.resolve([])).catch(()=>[])
    ]);
    const total = (av?.length||0) + (ad?.length||0);
    btn.querySelector(".exp-badge")?.remove();
    if(total){
      const span = document.createElement("span"); span.className="exp-badge"; span.textContent=` (${total})`; span.style.color="#b91c1c"; btn.appendChild(span);
    }
  }catch(e){ console.warn("__badge_expiry", e); }
}
async function refreshAlertCounters(){ await __badge_van(); await __badge_deposito(); await __badge_expiry(); }
function ensureAlertBadges(){
  const have = ()=> document.querySelector('[data-view="sottoscorte-van"]') && document.querySelector('[data-view="sottoscorte-deposito"]') && document.querySelector('[data-view="exp-alerts"]');
  if(have()){ refreshAlertCounters(); return; }
  const root=document.getElementById('app')||document.body;
  const obs=new MutationObserver(()=>{ if(have()){ refreshAlertCounters(); obs.disconnect(); } });
  obs.observe(root,{childList:true,subtree:true});
}
window.addEventListener('load', ensureAlertBadges);
window.addEventListener('hashchange', ensureAlertBadges);
setTimeout(ensureAlertBadges, 600);
/* ===== DDT da GIACENZA VAN (prefill mini-app) ===== */
window.DDT_fromVanStock = async function(){
  try{
    // carica dati necessari
    const [vans, vanStock, batches, products] = await Promise.all([
      getAll("vans"), getAll("vanStock"), getAll("batches"), getAll("products")
    ]);
    if(!vans.length){ alert("Nessun furgone presente."); return; }

    // scegli VAN (se ce n'è uno solo, lo uso)
    let vanId = (vans.length===1 ? vans[0].id : null);
    if(!vanId){
      const opts = vans.map(v=>`<option value="${v.id}">${v.name}</option>`).join("");
      ensureDialog();
      const html = `<label for="vanpick">Furgone</label><select id="vanpick">${opts}</select>`;
      const ok = await openDialog("Seleziona furgone", html, "OK");
      if(ok!=="ok") return;
      vanId = document.getElementById("vanpick").value;
    }

    // somma Q.tà per PRODOTTO (solo righe >0 del VAN scelto)
    const bmap = new Map(batches.map(b=>[b.id,b]));
    const pmap = new Map(products.map(p=>[p.id,p]));
    const agg  = new Map(); // productId -> qty
    for(const s of vanStock){
      if(s.vanId!==vanId || (s.qty||0)<=0) continue;
      const b = bmap.get(s.batchId); if(!b) continue;
      const pid = b.productId;
      agg.set(pid, (agg.get(pid)||0) + (s.qty||0));
    }
    if(agg.size===0){ alert("Nessun prodotto trovato in Giacenza Van."); return; }

    // costruisci righe per mini-app DDT (codice, descrizione, q.tà)
    const rows = [];
    for(const [pid,qty] of agg.entries()){
      const p = pmap.get(pid); if(!p) continue;
      rows.push({ code: p.code||"", name: p.name||"", qty: +qty||0, um: p.um||"pz" });
    }
    rows.sort((a,b)=> (a.code||"").localeCompare(b.code||""));

    // payload semplice per Index.html (mini-app)
    const payload = {
      date: todayISO(),
      number: "", // la mini-app può auto-numerare
      mittente: { ragione:"", indirizzo:"", piva:"" },
      destinatario: { ragione:"", indirizzo:"", piva:"" },
      causale: "Tentata Vendita",
      porto: "Franco",
      vettore: "Automezzo proprio",
      trasporto: "Furgone aziendale",
      rows
    };
    localStorage.setItem("DDT_PREFILL_SIMPLE", JSON.stringify(payload));

    // apri la mini-app in PREFILL
    window.open("DDT_AUTONOMO/Index.html#prefill","_blank");
  }catch(err){
    console.error(err);
    alert("Errore durante la preparazione del DDT: " + err.message);
  }
};
/* ===== Pulsanti DDT in topbar (safe) ===== */
(function(){
  function addDDTButtons(){
    const bar =
      document.querySelector(".topbar") ||
      document.querySelector("#nav .topbar") ||
      document.querySelector("#nav");
    if(!bar) return;

    // evita duplicati
    if(bar.querySelector("[data-cmd='ddt-open']")) return;

    const b1 = document.createElement("button");
    b1.className = "tab";
    b1.dataset.cmd = "ddt-open";
    b1.textContent = "DDT";

    const b2 = document.createElement("button");
    b2.className = "tab";
    b2.dataset.cmd = "ddt-print-day";
    b2.textContent = "Stampa DDT Giornaliero";

    bar.appendChild(b1);
    bar.appendChild(b2);

    // apri la mini-app semplice
    b1.addEventListener("click", (e)=>{
      e.preventDefault();
      window.open("DDT_AUTONOMO/Index.html","_blank");
    });

    // genera DDT auto da Giacenza Van
    b2.addEventListener("click", async (e)=>{
      e.preventDefault();
      try{
        await window.DDT_fromVanStock();
      }catch(err){
        alert("Errore stampa DDT da VAN: " + err.message);
      }
    });
  }

  // inietta quando possibile e sui cambi vista
  document.addEventListener("DOMContentLoaded", addDDTButtons);
  window.addEventListener("hashchange", ()=> setTimeout(addDDTButtons, 50));
  setTimeout(addDDTButtons, 200);
})();
/* ===== AUTO-DDT da Ricarica Semplice — v2 robust ===== */
(function AUTO_DDT_RICARICA_V2(){
  const ARCH_KEY = "DDT_ARCHIVE_V1";

  function text(el){ return (el?.textContent || el?.value || "").trim(); }
  function getSelText(sel){
    if(!sel) return "";
    const opt = sel.selectedOptions && sel.selectedOptions[0];
    return text(opt) || text(sel);
  }

  function findButton(){
    return [...document.querySelectorAll("button, .btn, [role=button]")]
      .find(b => /FINE\s*RICARICA/i.test(b.textContent||""));
  }

  function findByLabel(label){
    // cerca un select/input vicino a una label che contiene 'label'
    label = label.toLowerCase();
    for(const lab of document.querySelectorAll("label")){
      if(text(lab).toLowerCase().includes(label)){
        const c = lab.closest("div") || lab.parentElement;
        const sel = c.querySelector("select,input");
        if(sel) return sel;
      }
    }
    return null;
  }

  function parseRowsFromTable(){
    // trova la tabella che ha thead con colonne “Codice/Prodotto/Q.tà”
    const tables = document.querySelectorAll("table");
    for(const t of tables){
      const heads = [...t.querySelectorAll("thead th")].map(th => text(th).toLowerCase());
      if(!heads.length) continue;
      const iCode = heads.findIndex(h => h.includes("codice"));
      const iName = heads.findIndex(h => h.includes("prodotto"));
      const iQty  = heads.findIndex(h => h.includes("q.tà") || h.includes("qta") || h.includes("quantità"));
      if(iCode<0 || iName<0 || iQty<0) continue;
      const rows = [];
      t.querySelectorAll("tbody tr").forEach(tr=>{
        const cells = tr.querySelectorAll("td");
        const code = text(cells[iCode]);
        const desc = text(cells[iName]);
        const qty  = +(text(cells[iQty]).replace(",",".") || "0");
        if(code && qty>0) rows.push({code, desc, qty, um:"pz"});
      });
      if(rows.length) return rows;
    }
    return [];
  }

  function guessCliente(){
    // 1) prova campo Cliente
    const selCliente = findByLabel("cliente");
    const cliente = getSelText(selCliente);
    if(cliente) return cliente;

    // 2) prova tendina Distributore: prendi la parte prima di “—”
    const selDist = findByLabel("distributore") || document.querySelector("#distributore, select[name='distributore']");
    const distText = getSelText(selDist);
    if(distText && distText.includes("—")) return distText.split("—")[0].trim();

    return "Cliente";
  }

  function guessVan(){
    const selVan = findByLabel("furgone") || document.querySelector("#van, select[name='van']");
    return getSelText(selVan) || "-";
  }

  function saveArchive(doc){
    try{
      const arr = JSON.parse(localStorage.getItem(ARCH_KEY)||"[]");
      const i = arr.findIndex(d => d.number===doc.number && d.date===doc.date);
      if(i>=0) arr[i]=doc; else arr.unshift(doc);
      localStorage.setItem(ARCH_KEY, JSON.stringify(arr));
    }catch(e){ console.warn("Archivio DDT save error", e); }
  }

  async function handleClick(){
    // dai tempo alla pagina di salvare la ricarica
    await new Promise(r=>setTimeout(r, 350));

    const rows = parseRowsFromTable();
    if(!rows.length) return; // niente righe => non genero

    const date = new Date();
    const payload = {
      date: date.toISOString().slice(0,10),
      number: `${date.getFullYear()}-AUTO`,
      colli: rows.reduce((a,x)=>a+(+x.qty||0),0),
      ora_partenza: new Date(Date.now()+60000).toTimeString().slice(0,5), // ora attuale ~
      mittente: { ragione: "BARMATIK di Ciro Dota" },
      destinatario: { ragione: guessCliente() },
      note: `Ricarica semplice • Van: ${guessVan()}`,
      rows
    };

    // archivia
    saveArchive(payload);

    // passa alla mini-app DDT
    try{ localStorage.setItem("DDT_PREFILL_SIMPLE", JSON.stringify(payload)); }catch{}
    const url = "DDT_AUTONOMO/Index.html#prefill";
    const w = window.open(url, "_blank");
    if(!w) alert("Abilita i popup per aprire il DDT.");
  }

  function wireOnce(){
    const btn = findButton();
    if(btn && !btn.__autoDDT){
      btn.__autoDDT = true;
      btn.addEventListener("click", handleClick);
    }
  }

  // osserva la pagina per quando compaiono i controlli
  const obs = new MutationObserver(wireOnce);
  obs.observe(document.documentElement, {subtree:true, childList:true});
  // primo tentativo
  wireOnce();
  // spegnilo dopo 3 minuti per sicurezza
  setTimeout(()=>obs.disconnect(), 180000);
})();
/* ========= BRIDGE → DDT (Ricarica Semplice) =========
   Chiama vaiAlDDT() sul click del bottone DDT/Fine Ricarica.
   Adatta i selettori se i tuoi sono diversi.
===================================================== */

function _text(el){
  if(!el) return "";
  if("value" in el && el.value) return String(el.value).trim();
  return String(el.textContent||"").trim();
}
function _num(v, d=1){
  const n = Number(v); return isFinite(n) && n>0 ? n : d;
}

// >>> ADATTA QUI I SELETTORI SE SERVE <<<
const SEL_BTN_DDT        = "#btnDDT";          // pulsante per generare DDT
const SEL_DISTRIBUTORE   = "#distributore";    // campo/spazio con il nome distributore/cliente
const SEL_RIGHE_CONTAINER= "#listaRicarica";   // contenitore righe
const SEL_RIGHE_ITEM     = ".riga";            // singola riga
const SEL_CODE           = '[data-col="code"], .code, input[placeholder*="codice" i], input[name*="code" i]';
const SEL_DESC           = '[data-col="name"], [data-col="desc"], .name, input[placeholder*="descr" i]';
const SEL_QTY            = '[data-col="qty"], .qty, input[name*="qty" i], input[placeholder*="q" i]';
// >>> FINE AREA DA ADATTARE <<<

function _parseRowsFromTable(){
  const root = document.querySelector(SEL_RIGHE_CONTAINER);
  if(!root) return [];
  return Array.from(root.querySelectorAll(SEL_RIGHE_ITEM)).map(r => {
    const code = _text(r.querySelector(SEL_CODE));
    const name = _text(r.querySelector(SEL_DESC)) || code;
    const qty  = _num(_text(r.querySelector(SEL_QTY)), 1);
    return (code || name) ? {code, name, qty} : null;
  }).filter(Boolean);
}

function _readDestinatario(){
  // prova ID/CLASS standard
  let d = _text(document.querySelector(SEL_DISTRIBUTORE));
  if(!d){
    // fallback: qualunque elemento con data-field="distributore"
    d = _text(document.querySelector('[data-field="distributore"]'));
  }
  return d;
}

function vaiAlDDT(){
  const rows = _parseRowsFromTable();
  if(!rows.length){
    alert("Nessuna riga da spedire al DDT."); return;
  }
  const destinatario = _readDestinatario();

  const payload = {
    date: new Date().toISOString().slice(0,10),
    destinatario,              // STRINGA — così il DDT la legge sempre
    rows
  };

  try { localStorage.setItem("DDT_PREFILL_SIMPLE", JSON.stringify(payload)); } catch {}
  // apro il DDT in modo SINCRONO (nessun popup bloccato)
  window.location.href = "DDT/index.html"; // cambia path se il tuo file ha nome/percorso diverso
}

// Attacco automatico al bottone, se esiste
document.querySelector(SEL_BTN_DDT)?.addEventListener("click", (e)=>{
  e.preventDefault();
  vaiAlDDT();
});
/* ===================== BARMATIK — CONFIG DISTRIBUTORI + LISTINI (ISOLATO v2.1) ===================== */
(function(){
  "use strict";

  const store = {
    cfg: "BKT_CFG_DISTR_v1",
    cli: "BKT_CFG_CLIENTS_v1",
    idx: "BKT_CFG_BARINDEX_v1",
    sup: "BKT_LISTINI_v1",
  };

  const $  = (s,r=document)=>r.querySelector(s);
  const $$ = (s,r=document)=>Array.from(r.querySelectorAll(s));
  const norm = s => (s||"").toString().trim().toLowerCase();
  const uid  = ()=> crypto.randomUUID?.() || (Date.now().toString(36)+Math.random().toString(36).slice(2));
  const load = (k,def)=>{ try{return JSON.parse(localStorage.getItem(k))??def}catch{return def} };
  const save = (k,v)=> localStorage.setItem(k, JSON.stringify(v));

  /* ============= MODAL CORE ============= */
  function makeModal(shellHTML){
    const wrap = document.createElement("div");
    wrap.className="bm-modal";
    wrap.innerHTML = `<div class="bm-card">${shellHTML}</div>`;
    Object.assign(wrap.style,{position:"fixed",inset:0,background:"rgba(0,0,0,.38)",zIndex:99999,display:"flex",alignItems:"center",justifyContent:"center"});
    const card = wrap.firstElementChild;
    Object.assign(card.style,{width:"min(980px,96vw)",maxHeight:"92vh",overflow:"auto",background:"#fff",border:"1px solid #dcdcdc",borderRadius:"14px",boxShadow:"0 12px 40px rgba(0,0,0,.18)"});
    wrap.addEventListener("click",e=>{ if(e.target===wrap) wrap.remove(); });
    document.body.appendChild(wrap);
    return wrap;
  }

  /* ============= CONFIG DISTRIBUTORI (con ricerca cliente) ============= */
  function openCfg(){
    const clients = load(store.cli, []);
    const cfg = load(store.cfg, {});
    const idx = load(store.idx, {});

    const w = makeModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-bottom:1px solid #eee;position:sticky;top:0;background:#fff;zIndex:1">
        <b>Configurazione Distributori</b>
        <button class="bm-x" style="padding:6px 10px;border:1px solid #cfd3d7;background:#fff;border-radius:8px">Chiudi</button>
      </div>
      <div style="padding:12px">
        <label style="font-size:12px;color:#555">Cliente</label>
        <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:8px;align-items:end;margin:6px 0 10px">
          <input class="c-search" placeholder="🔎 Cerca cliente… (Invio per creare)" style="padding:10px;border:1px solid #dcdcdc;border-radius:10px">
          <select class="c-sel" style="padding:10px;border:1px solid #dcdcdc;border-radius:10px;"></select>
          <button class="c-add" style="padding:8px 12px;border-radius:10px;border:0;background:#2ea44f;color:#fff;font-weight:700">+ Cliente</button>
        </div>

        <table class="c-tb" style="width:100%;border-collapse:collapse">
          <thead>
            <tr style="background:#fbfbfb">
              <th style="text-align:left;padding:8px;border-bottom:1px solid #eee;width:140px">N°/Slot</th>
              <th style="text-align:left;padding:8px;border-bottom:1px solid #eee;width:220px">Barcode</th>
              <th style="text-align:left;padding:8px;border-bottom:1px solid #eee">Prodotto</th>
              <th style="text-align:center;padding:8px;border-bottom:1px solid #eee;width:70px"></th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>

        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
          <button class="c-newrow" style="padding:8px 12px;border:1px solid #cfd3d7;background:#fff;border-radius:10px">+ Riga</button>
          <button class="c-save" style="padding:8px 12px;border-radius:10px;border:0;background:#2ea44f;color:#fff;font-weight:700">Salva</button>
        </div>
      </div>
    `);

    const sel = $('.c-sel', w);
    const search = $('.c-search', w);

    function ensureDefault(){
      if(!clients.length){ const c0={id:uid(), name:"Cliente 1"}; clients.push(c0); save(store.cli,clients); }
    }
    function fillSel(filter=""){
      ensureDefault();
      const f=norm(filter);
      const list = f ? clients.filter(c=>norm(c.name).includes(f)) : clients;
      sel.innerHTML = list.map(c=>`<option value="${c.id}">${c.name}</option>`).join('');
    }
    fillSel('');

    function cur(){
      const id = sel.value || clients[0]?.id;
      if(!id) return {id:null, slots:[]};
      cfg[id] = cfg[id] || {id, slots:[]};
      return cfg[id];
    }

    function render(){
      const tb = $('.c-tb tbody', w);
      tb.innerHTML = (cur().slots||[]).map(r=>`
        <tr>
          <td style="padding:6px;border-bottom:1px solid #eee"><input class="n" value="${r.num||''}" style="width:100%;padding:8px;border:1px solid #dcdcdc;border-radius:8px"></td>
          <td style="padding:6px;border-bottom:1px solid #eee"><input class="b" value="${r.barcode||''}" style="width:100%;padding:8px;border:1px solid #dcdcdc;border-radius:8px"></td>
          <td style="padding:6px;border-bottom:1px solid #eee"><input class="p" value="${r.product||''}" style="width:100%;padding:8px;border:1px solid #dcdcdc;border-radius:8px"></td>
          <td style="padding:6px;border-bottom:1px solid #eee;text-align:center"><button class="del" style="padding:6px 10px;border:1px solid #cfd3d7;background:#fff;border-radius:8px">X</button></td>
        </tr>
      `).join('');
    }
    render();

    // Ricerca live + crea con Invio
    search.addEventListener('input', ()=> fillSel(search.value));
    search.addEventListener('keydown', e=>{
      if(e.key==='Enter'){
        e.preventDefault();
        const name=(search.value||'').trim(); if(!name) return;
        let hit = clients.find(c=>norm(c.name)===norm(name));
        if(!hit){ hit={id:uid(), name}; clients.push(hit); save(store.cli,clients); }
        fillSel(''); sel.value = hit.id; render(); search.value='';
      }
    });

    $('.c-add', w).onclick = ()=>{
      const name = prompt("Nome cliente:"); if(!name) return;
      const c={id:uid(), name};
      clients.push(c); save(store.cli,clients);
      fillSel(''); sel.value=c.id; render();
    };
    $('.c-newrow', w).onclick = ()=>{ cur().slots.push({num:"",barcode:"",product:""}); render(); };
    $('.c-tb', w).onclick = e=>{
      if(e.target.classList.contains('del')){
        const i=[...$('.c-tb tbody',w).children].indexOf(e.target.closest('tr'));
        cur().slots.splice(i,1); render();
      }
    };
    $('.c-save', w).onclick = ()=>{
      const rows = [...$('.c-tb tbody',w).children].map(tr=>({
        num: $('.n',tr).value.trim(),
        barcode: $('.b',tr).value.trim(),
        product: $('.p',tr).value.trim()
      })).filter(r=>r.num);
      const c = cur(); c.slots = rows; save(store.cfg,cfg);
      const map = load(store.idx,{}); rows.forEach(r=>{ if(r.barcode && r.product){ map[r.barcode]=r.product; }}); save(store.idx,map);
      alert("Salvato ✔");
    };

    $('.bm-x', w).onclick = ()=> w.remove();
    sel.onchange = render;
  }

  /* ============= FORNITORI & LISTINI (aggiunta: Confronto prezzi) ============= */
  function openVendors(){
    const data = load(store.sup,{suppliers:[], prices:[]});
    if(!data.suppliers.length){ data.suppliers.push({id:uid(), name:"Fornitore 1"}); save(store.sup,data); }

    const w = makeModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-bottom:1px solid #eee;position:sticky;top:0;background:#fff;zIndex:1">
        <b>Fornitori & Listini</b>
        <button class="bm-x" style="padding:6px 10px;border:1px solid #cfd3d7;background:#fff;border-radius:8px">Chiudi</button>
      </div>
      <div style="padding:12px">
        <div style="display:grid;grid-template-columns:1fr auto auto;gap:8px;align-items:end">
          <select class="s-sel" style="padding:10px;border:1px solid #dcdcdc;border-radius:10px"></select>
          <input class="s-new" placeholder="Nuovo fornitore" style="padding:10px;border:1px solid #dcdcdc;border-radius:10px">
          <button class="s-add" style="padding:8px 12px;border-radius:10px;border:1px solid #cfd3d7;background:#fff">+</button>
        </div>

        <div style="display:grid;grid-template-columns:160px 1fr 140px auto;gap:8px;align-items:end;margin-top:10px">
          <input class="bar"  placeholder="Barcode"  style="padding:10px;border:1px solid #dcdcdc;border-radius:10px">
          <input class="prod" placeholder="Prodotto" style="padding:10px;border:1px solid #dcdcdc;border-radius:10px">
          <input class="price" type="number" step="0.001" placeholder="Prezzo" style="padding:10px;border:1px solid #dcdcdc;border-radius:10px">
          <button class="addp" style="padding:8px 12px;border-radius:10px;border:0;background:#2ea44f;color:#fff;font-weight:700">Aggiungi/Aggiorna</button>
        </div>

        <div style="display:flex;gap:8px;align-items:center;margin:12px 0">
          <input class="cmp-q" placeholder="Confronta prezzi — cerca barcode o prodotto…" style="flex:1;padding:10px;border:1px solid #dcdcdc;border-radius:10px">
          <button class="cmp-clear" style="padding:6px 10px;border:1px solid #cfd3d7;background:#fff;border-radius:8px">Svuota</button>
        </div>

        <div class="view-normal">
          <table class="p-tb" style="width:100%;border-collapse:collapse;margin-top:4px">
            <thead>
              <tr style="background:#fbfbfb">
                <th style="text-align:left;padding:8px;border-bottom:1px solid #eee">Fornitore</th>
                <th style="text-align:left;padding:8px;border-bottom:1px solid #eee">Barcode</th>
                <th style="text-align:left;padding:8px;border-bottom:1px solid #eee">Prodotto</th>
                <th style="text-align:right;padding:8px;border-bottom:1px solid #eee">Prezzo</th>
                <th style="text-align:center;padding:8px;border-bottom:1px solid #eee;width:70px"></th>
              </tr>
            </thead>
            <tbody></tbody>
          </table>
        </div>

        <div class="view-compare" style="display:none">
          <table class="c-tb" style="width:100%;border-collapse:collapse;margin-top:4px">
            <thead>
              <tr style="background:#fbfbfb">
                <th style="text-align:left;padding:8px;border-bottom:1px solid #eee">Articolo (barcode / nome)</th>
                <th style="text-align:left;padding:8px;border-bottom:1px solid #eee">Fornitore</th>
                <th style="text-align:right;padding:8px;border-bottom:1px solid #eee">Prezzo</th>
              </tr>
            </thead>
            <tbody></tbody>
          </table>
        </div>
      </div>
    `);

    const sel = $('.s-sel',w);
    function fillSup(){ sel.innerHTML = data.suppliers.map(s=>`<option value="${s.id}">${s.name}</option>`).join(''); }
    fillSup();

    function renderNormal(){
      const tb = $('.p-tb tbody',w);
      const by = Object.fromEntries(data.suppliers.map(s=>[s.id,s.name]));
      tb.innerHTML = data.prices.map((r,i)=>`
        <tr>
          <td style="padding:6px;border-bottom:1px solid #eee">${by[r.supplierId]||''}</td>
          <td style="padding:6px;border-bottom:1px solid #eee">${r.barcode||''}</td>
          <td style="padding:6px;border-bottom:1px solid #eee">${r.product||''}</td>
          <td style="padding:6px;border-bottom:1px solid #eee;text-align:right">${Number(r.price||0).toFixed(3)}</td>
          <td style="padding:6px;border-bottom:1px solid #eee;text-align:center"><button data-i="${i}" class="del" style="padding:6px 10px;border:1px solid #cfd3d7;background:#fff;border-radius:8px">X</button></td>
        </tr>
      `).join('');
    }
    renderNormal();

    $('.s-add',w).onclick = ()=>{
      const name = $('.s-new',w).value.trim(); if(!name) return;
      const s={id:uid(), name}; data.suppliers.push(s); save(store.sup,data);
      fillSup(); sel.value=s.id; $('.s-new',w).value='';
    };

    $('.addp',w).onclick = ()=>{
      const row={ supplierId: sel.value, barcode:$('.bar',w).value.trim(), product:$('.prod',w).value.trim(), price:Number($('.price',w).value||0) };
      if(!row.supplierId || (!row.barcode && !row.product)) return;
      const hit = data.prices.find(p=>p.supplierId===row.supplierId && norm(p.product)===norm(row.product) && norm(p.barcode||"")===norm(row.barcode||""));
      if(hit) Object.assign(hit,row); else data.prices.push(row);
      save(store.sup,data); renderNormal(); renderCompare($('.cmp-q',w).value||"");
      $('.bar',w).value=''; $('.prod',w).value=''; $('.price',w).value='';
    };

    $('.p-tb',w).onclick = e=>{
      if(e.target.classList.contains('del')){
        data.prices.splice(Number(e.target.dataset.i),1);
        save(store.sup,data); renderNormal(); renderCompare($('.cmp-q',w).value||"");
      }
    };

    // -------- Vista confronto prezzi
    function renderCompare(q){
      const f = norm(q||"");
      const areaN = $('.view-normal',w);
      const areaC = $('.view-compare',w);
      if(!f){ areaC.style.display='none'; areaN.style.display='block'; return; }

      const rows = data.prices.filter(p=> norm(p.product).includes(f) || norm(p.barcode||"").includes(f) );
      const key = r => norm(r.barcode||"") || norm(r.product);
      const groups = {};
      for(const r of rows){ (groups[key(r)] ||= []).push(r); }

      const by = Object.fromEntries(data.suppliers.map(s=>[s.id,s.name]));
      const tb = $('.c-tb tbody',w);
      tb.innerHTML = Object.entries(groups).map(([k,arr])=>{
        const ordered = arr.slice().sort((a,b)=> (a.price||0)-(b.price||0));
        return ordered.map((r,i)=>`
          <tr>
            <td style="padding:6px;border-bottom:1px solid #eee">${r.barcode||''}${r.barcode&&r.product?' — ':''}${r.product||''}</td>
            <td style="padding:6px;border-bottom:1px solid #eee">${by[r.supplierId]||''}</td>
            <td style="padding:6px;border-bottom:1px solid #eee;text-align:right;${i===0?'font-weight:700;background:#eef8f0':''}">${Number(r.price||0).toFixed(3)}</td>
          </tr>
        `).join('');
      }).join('');

      areaN.style.display='none';
      areaC.style.display='block';
    }
    $('.cmp-q',w).addEventListener('input', e=> renderCompare(e.target.value));
    $('.cmp-clear',w).onclick = ()=>{ $('.cmp-q',w).value=''; renderCompare(''); };

    $('.bm-x', w).onclick = ()=> w.remove();
  }

  /* ---- esporta per sicurezza (usabile da fuori) ---- */
  window.BKT_openCfg = openCfg;
  window.BKT_openVendors = openVendors;

  /* ============= PULSANTI IN ALTO (robusti, non toccano il resto) ============= */
  function findHost(){
    return ($('#nav .topbar') || $('#nav') || $('header .wrap') || $('header') || $('.wrap') || $('#app') || document.body);
  }
  function ensureButtons(){
    if($('#btnCfgDistr') && $('#btnVendors')) return;
    let host = findHost();
    if(!host || host===document.body){
      if(!$('#bkt-topline')){
        const bar = document.createElement('div');
        bar.id = 'bkt-topline';
        Object.assign(bar.style,{position:'sticky',top:'0',zIndex:'8888',background:'#fff',padding:'8px 12px',borderBottom:'1px solid #e5e7eb'});
        document.body.insertBefore(bar, document.body.firstChild);
      }
      host = $('#bkt-topline');
    }
    const mkBtn = (id, label, onClick)=>{
      const b=document.createElement('button');
      b.id=id; b.textContent=label; b.className="btn btn-green"; b.type='button';
      Object.assign(b.style,{marginLeft:"6px",borderRadius:"10px",fontWeight:"700",cursor:"pointer"});
      b.addEventListener('click', onClick); return b;
    };
    host.appendChild(mkBtn('btnCfgDistr', 'Configurazione Distributori', openCfg));
    host.appendChild(mkBtn('btnVendors',  'Fornitori & Listini',        openVendors));
  }
  let tries = 0, iv;
  function startRetry(){
    if(iv) clearInterval(iv); tries = 0;
    iv = setInterval(()=>{
      tries++; ensureButtons();
      if($('#btnCfgDistr') && $('#btnVendors')) clearInterval(iv);
      if(tries>30) clearInterval(iv);
    }, 400);
  }
  document.addEventListener('DOMContentLoaded', startRetry);
  window.addEventListener('pageshow', startRetry);
  window.addEventListener('focus', startRetry);
  window.addEventListener('hashchange', startRetry);
})();