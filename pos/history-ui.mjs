import { escape as e, money, num, today } from "./core.mjs";
import { transactions, cashierTransactions, stockReport, label } from "./reports.mjs";
import { uiIcon } from "./ui-icons.mjs";
import { downloadWorkbook } from "./report-export.mjs";

export function historyRows(s, store, workspace) {
  const a = s.access || {};
  const central = workspace === "backoffice" && a.backoffice;
  const scope = id => !!id && (s.stores || []).some(x => x.id === id) && (central || id === store);
  const rows = [];
  const add = (r) => { if (scope(r.storeId) && r.date) rows.push(r); };
  const sales = a.reports ? transactions(s) : a.sell && store ? cashierTransactions(s, store) : [];
  for (const t of sales) add({ type:"Transaksi", title:"Penjualan POS", date:t.date, time:t.order?.paid_at || t.createdAt || "", storeId:t.storeId, ref:t.id, sub:t.payment || "Pembayaran tidak tercatat", value:money(t.total), tone:"success", details:t.lines.map(l => [l.name, num(l.qty)+" "+(l.unit || "")]) });
  if (a.reports || a.sell) {
    const seen = new Set();
    for (const t of [...(s.orders || []), ...(s.sales || [])]) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      if (!(t.voided || t.status === "cancelled") || !(a.reports || (s.me?.id && t.cashierId === s.me.id))) continue;
      const time = t.voidedAt || t.cancelled_at || "";
      add({type:"Transaksi",title:"Pembatalan transaksi",date:time ? time.slice(0,10) : t.business_date || t.date,time,storeId:t.store_id || t.storeId,ref:t.id,sub:t.voidReason || "Dibatalkan",value:"",tone:"danger",details:[]});
    }
  }
  if (a.trace || a.viewStock || a.stock || a.receive || a.produce || a.waste) {
    const events = new Map((s.events || []).map(x=>[x.id,x]));
    for (const j of stockReport(s,{from:"0000-01-01",to:"9999-12-31",store:central?"":store}).details) {
      const event = events.get(j.event_id);
      const qty = Number(j.qty);
      add({type:"Stok",title:j.label,date:j.date,time:event?.created_at || j.created_at || "",storeId:j.store_id,ref:j.event_id || j.lot_id,sub:j.product,value:(qty>0?"+":"")+num(qty)+" "+j.unit,tone:qty>0?"success":qty<0?"danger":"",details:[["Batch",j.lot_id],["Supplier",j.supplier],["Butir",j.pieces],["Barcode",j.barcode || event?.payload?.barcode]].filter(x=>x[1]!=null)});
    }
  }
  return rows.sort((a,b)=>b.date.localeCompare(a.date)||String(b.time).localeCompare(String(a.time)));
}
let filters = {type:"Semua",from:"",to:"",store:"",query:""};
let scopeKey = "";
export function historyPage(s,store,workspace) {
  const key = [s.me?.id,workspace,store].join(":");
  if(key!==scopeKey){scopeKey=key;filters={type:"Semua",from:"",to:"",store:"",query:""};}
  const locations=(s.stores||[]).filter(x=>workspace==="backoffice"&&s.access?.backoffice||x.id===store);
  return `<section class="activity-history"><header><h2>Riwayat aktivitas</h2><button type="button" id="history-export">Ekspor</button></header><div class="segmented-control history-tabs">${["Semua","Transaksi","Stok"].map(t=>`<button type="button" data-history-type="${t}" aria-pressed="${filters.type===t}">${t}</button>`).join("")}</div><details class="history-filter"><summary>Filter riwayat</summary><div class="history-fields"><label>Dari<input id="history-from" type="date" value="${e(filters.from)}"></label><label>Sampai<input id="history-to" type="date" value="${e(filters.to)}"></label><label>Cabang<select id="history-store"><option value="">Semua cabang yang dapat diakses</option>${locations.map(x=>`<option value="${e(x.id)}" ${filters.store===x.id?"selected":""}>${e(x.name)}</option>`).join("")}</select></label></div></details><input id="history-query" type="search" placeholder="Cari produk, nota, barcode…" value="${e(filters.query)}"><div id="history-list"></div><button type="button" id="history-more">Tampilkan lainnya</button><p class="muted">Riwayat berdasarkan transaksi dan jurnal stok yang tersedia. Data historis yang belum tercatat tidak ditampilkan.</p></section>`;
}
export function bindHistory(s,store,workspace,ctx){
  const root=document.querySelector(".activity-history");
  if(!root)return;
  const rows=historyRows(s,store,workspace);
  let limit=50, visible=[];
  const get=id=>root.querySelector("#history-"+id);
  function draw(){
    const q=filters.query.toLowerCase();
    visible=rows.filter(r=>(filters.type==="Semua"||r.type===filters.type)&&(!filters.from||r.date>=filters.from)&&(!filters.to||r.date<=filters.to)&&(!filters.store||r.storeId===filters.store)&&(!q||[r.title,r.sub,r.ref,label(s,"stores",r.storeId),...r.details.flat()].join(" ").toLowerCase().includes(q)));
    const groups=new Map();
    visible.slice(0,limit).forEach((r,i)=>{if(!groups.has(r.date))groups.set(r.date,[]);groups.get(r.date).push([r,i]);});
    get("list").innerHTML=[...groups].map(([date,items])=>`<section class="history-day"><h3>${date===today()?"Hari ini · ":""}${e(date)}</h3>${items.map(([r,i])=>`<button type="button" class="history-row" data-history-index="${i}"><span class="history-icon">${uiIcon(r.type==="Stok"?"box":"receipt")}</span><span class="history-copy"><b>${e(r.title)}</b><small>${e(label(s,"stores",r.storeId))} · ${e(r.sub)}</small></span><strong data-tone="${r.tone}">${e(r.value)}</strong></button>`).join("")}</section>`).join("")||'<p class="empty">Belum ada riwayat sesuai filter.</p>';
    get("more").hidden=visible.length<=limit;
  }
  root.querySelectorAll("[data-history-type]").forEach(b=>b.onclick=()=>{filters.type=b.dataset.historyType;root.querySelectorAll("[data-history-type]").forEach(x=>x.setAttribute("aria-pressed",String(x===b)));limit=50;draw();});
  for(const k of ["from","to","store","query"])get(k).addEventListener(k==="query"?"input":"change",()=>{filters[k]=get(k).value;limit=50;draw();});
  get("more").onclick=()=>{limit+=50;draw();};
  get("list").onclick=ev=>{const b=ev.target.closest("[data-history-index]");if(!b)return;const r=visible[Number(b.dataset.historyIndex)];if(!r)return;const d=ctx.modal(e(r.title),`<div class="history-detail"><strong>${e(r.value)}</strong>${[["Tanggal",r.date],["Waktu",r.time],["Cabang",label(s,"stores",r.storeId)],["Referensi",r.ref],["Keterangan",r.sub],...r.details].filter(x=>x[1]!=null&&x[1]!=="").map(([k,v])=>`<div><small>${e(k)}</small><b>${e(v)}</b></div>`).join("")}</div>`,"Tutup");d.querySelector("form").onsubmit=ev=>{ev.preventDefault();d.close();};};
  get("export").onclick=()=>downloadWorkbook([{name:"Riwayat",headers:["Tanggal","Waktu","Jenis","Aktivitas","Cabang","Referensi","Keterangan","Nilai"],rows:visible.map(r=>[r.date,r.time,r.type,r.title,label(s,"stores",r.storeId),r.ref,r.sub,r.value])}],"Riwayat-Maniac-Duren");
  draw();
}
