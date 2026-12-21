// ===== Konfiguration: byt ut mot era värden (Supabase > Project Settings > API) =====
// Använd anon public-nyckeln. Lägg aldrig in service_role-nyckeln här.
const SUPABASE_URL = "https://omcscpfuchezmqmhxvbc.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_CDcUUGTn8J-6brknh_pbgw_qWXjoKhq";

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ===== Läkemedel =====
const MEDS = {
  "Alvedon": { forms: ["Tablett", "Flytande", "Supp"], suppMg: [60, 125] },
  "Ipren":   { forms: ["Flytande", "Supp"], suppMg: [60, 125] },
  "Microlax":{ forms: ["Klyster"] },
  "Makrogol":{ forms: ["Påse"] },
  "Bisolvon":{ forms: ["Mixtur"] }
};
const MED_COLORS = ["#8b5cf6", "#ec4899", "#d97706", "#0ea5e9", "#64748b"];
function medColor(n) { return MED_COLORS[Object.keys(MEDS).indexOf(n) % MED_COLORS.length]; }
const KID_COLORS = ["#6d97f0", "#c98ae0"];
function kidColor(k) { return KID_COLORS[k % KID_COLORS.length]; }
let GIVERS = ["Person 1", "Person 2"];
const CONSISTENCIES = ["Lös", "Mjuk", "Fast", "Hård"];
const AMOUNTS = ["Lite", "Medel", "Mycket"];

// ===== Tillstånd (speglar databasen) =====
let kids = ["Barn 1", "Barn 2"];
let intervals = { "Alvedon": 4, "Ipren": 6, "Microlax": null, "Makrogol": 12, "Bisolvon": 8 };
let diaperEnabled = [true, true];
let feverThreshold = 38.0;
let settingsId = 1;
let events = [];
let state = { kid: -1, page: "main" };
let sel = { med: null, form: null, dose: null, ml: 0, giver: 0, consistency: null, amount: null, diaperGiver: 0 };
let timeTouched = { fever: false, med: false, diaper: false };
let timelineFilter = { fever: true, med: true, diaper: true };
let editingId = null;
let lastSaved = null;
let toastTimer, channel;

// ===== Hjälpfunktioner =====
const fmtTime = d => d.toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
const fmtFever = v => Number(v).toFixed(1).replace(".", ",");
const fmtMl = v => String(v).replace(".", ",") + " ml";
const clean = s => String(s).replace(/[<>"&]/g, "");
const esc = s => clean(s);
const dayWord = d => d.toDateString() === new Date().toDateString() ? "idag" : "igår";
function ago(d) {
  const m = Math.round((Date.now() - d) / 60000);
  if (m < 1) return "nu";
  if (m < 60) return `för ${m} min sedan`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `för ${h} tim ${r} min sedan` : `för ${h} tim sedan`;
}
function until(d) {
  const m = Math.round((d - Date.now()) / 60000);
  if (m <= 0) return "0 min";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} tim ${r} min` : `${h} tim`;
}
function nowHHMM() { const d = new Date(); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); }
function resolveTime(w) {
  const v = document.getElementById("time_" + w).value || nowHHMM();
  const [h, m] = v.split(":").map(Number);
  const d = new Date(); d.setHours(h, m, 0, 0);
  if (d > new Date(Date.now() + 60000)) d.setDate(d.getDate() - 1);
  return d;
}
function updateTimeHints() {
  ["fever", "med", "diaper"].forEach(w => {
    const inp = document.getElementById("time_" + w);
    if (!timeTouched[w]) inp.value = nowHHMM();
    const d = resolveTime(w);
    document.getElementById("hint_" + w).textContent = dayWord(d) + " kl " + fmtTime(d) + " (" + ago(d) + ")";
  });
}
function onTimeInput(w) { timeTouched[w] = true; updateTimeHints(); }
function setNow(w) { timeTouched[w] = false; updateTimeHints(); }
const toLocalInput = d => { const p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

function getMyGiver() {
  try { const v = localStorage.getItem("myGiverName"); if (v && GIVERS.includes(v)) return v; } catch (e) {}
  return GIVERS[0];
}
function setMyGiver(name) {
  try { localStorage.setItem("myGiverName", name); } catch (e) {}
  renderSettings();
}
function flashSave(btnId) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  const card = btn.closest("details.card") || btn.closest(".card");
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = "✓ Sparat";
  if (card) card.classList.add("card-saved");
  setTimeout(() => {
    btn.disabled = false;
    btn.textContent = old;
    if (card) card.classList.remove("card-saved");
  }, 900);
}

function toast(msg, undo) {
  const t = document.getElementById("toast");
  t.innerHTML = "<span>" + esc(msg) + "</span>";
  if (undo) {
    const b = document.createElement("button");
    b.textContent = "Ångra";
    b.onclick = () => { t.classList.add("hidden"); undo(); };
    t.appendChild(b);
  }
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 5000);
  try { navigator.vibrate && navigator.vibrate(30); } catch (e) {}
}

// ===== Inloggning med e-post och lösenord =====
async function signIn() {
  const email = document.getElementById("loginEmail").value.trim();
  const password = document.getElementById("loginPassword").value;
  const msg = document.getElementById("loginMsg");
  if (!email || !password) { msg.textContent = "Skriv in e-post och lösenord."; return; }
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    msg.textContent = "Det gick inte att logga in. Kontrollera uppgifterna.";
    return;
  }
  document.getElementById("loginPassword").value = "";
}
async function signOut() {
  await sb.auth.signOut();
}
let currentEmail = null;
sb.auth.onAuthStateChange((_event, session) => {
  if (session) { currentEmail = session.user.email; showApp(); } else { currentEmail = null; showLogin(); }
});
function renderAvatar() {
  const el = document.getElementById("whoAvatar");
  if (!el || !currentEmail) return;
  const letter = currentEmail.trim().charAt(0).toUpperCase();
  el.textContent = letter;
  el.title = "Inloggad som " + currentEmail;
  el.onclick = () => showPage("settings");
}
function showLogin() {
  document.getElementById("app").classList.add("hidden");
  document.getElementById("login").classList.remove("hidden");
}
async function showApp() {
  document.getElementById("login").classList.add("hidden");
  document.getElementById("app").classList.remove("hidden");
  await loadAll();
  subscribe();
}

// ===== Data: läsa, spara och synka =====
function toLocal(r) {
  return { id: r.id, kid: r.kid, kind: r.kind, value: r.value === null ? null : Number(r.value), name: r.name, form: r.form, dose: r.dose, giver: r.giver, issue: r.issue, counts: r.counts, edited: r.edited, consistency: r.consistency, amount: r.amount, at: new Date(r.at) };
}
async function loadAll() {
  const [evRes, stRes] = await Promise.all([
    sb.from("events").select("*").order("at", { ascending: false }).limit(1000),
    sb.from("settings").select("*").eq("id", 1).single()
  ]);
  if (evRes.error || stRes.error) {
    const err = evRes.error || stRes.error;
    toast("Fel: " + err.message + (err.code ? " (kod: " + err.code + ")" : ""));
    return;
  }
  events = evRes.data.map(toLocal);
  if (stRes.data) {
    kids = stRes.data.kid_names;
    intervals = stRes.data.intervals;
    GIVERS = stRes.data.giver_names || GIVERS;
    diaperEnabled = stRes.data.diaper_enabled || diaperEnabled;
    if (stRes.data.fever_threshold != null) feverThreshold = Number(stRes.data.fever_threshold);
    settingsId = stRes.data.id;
  }
  renderAll();
}
async function loadEvents() {
  const { data, error } = await sb.from("events").select("*").order("at", { ascending: false }).limit(1000);
  if (error) { toast("Kunde inte uppdatera: " + error.message); return; }
  events = data.map(toLocal);
  renderAll();
}
function subscribe() {
  if (channel) return;
  channel = sb.channel("familj")
    .on("postgres_changes", { event: "*", schema: "public", table: "events" }, () => loadEvents())
    .on("postgres_changes", { event: "*", schema: "public", table: "settings" }, () => loadAll())
    .subscribe();
}
async function insertEvent(row) {
  const { data, error } = await sb.from("events").insert(row).select().single();
  if (error) { toast("Kunde inte spara: " + error.message); return null; }
  await loadEvents();
  return data;
}
async function deleteEvent(id) {
  const { error } = await sb.from("events").delete().eq("id", id);
  if (error) { toast("Kunde inte ta bort: " + error.message); return; }
  await loadEvents();
}
async function saveSettings(patch) {
  const row = Object.assign({ id: settingsId, kid_names: kids, intervals: intervals, giver_names: GIVERS, diaper_enabled: diaperEnabled, fever_threshold: feverThreshold }, patch);
  const { error } = await sb.from("settings").upsert(row);
  if (error) { toast("Kunde inte spara inställningen: " + error.message); return; }
  await loadAll();
}

// ===== Feber =====
function lastFever(k) { return events.filter(e => e.kind === "fever" && e.kid === k).sort((a, b) => b.at - a.at)[0]; }
function updateFeverPlaceholder() {
  const el = document.getElementById("feverValue");
  if (!el) return;
  const last = lastFever(state.kid);
  el.placeholder = last ? fmtFever(last.value) : "37,8";
}
function stepFever(d) {
  const el = document.getElementById("feverValue");
  let v = parseFloat(el.value.replace(",", "."));
  if (isNaN(v)) {
    const last = lastFever(state.kid);
    v = last ? last.value : 37.0;
  } else v = Math.round((v + d) * 10) / 10;
  el.value = fmtFever(v);
}
async function logFever() {
  const hint = document.getElementById("hint_fever");
  const v = parseFloat(document.getElementById("feverValue").value.replace(",", "."));
  if (isNaN(v) || v < 30 || v > 45) { hint.textContent = "Skriv in en temperatur, till exempel 37,8."; return; }
  const k = state.kid;
  const saved = await insertEvent({ kid: k, kind: "fever", value: v, at: resolveTime("fever").toISOString() });
  if (!saved) return;
  lastSaved = saved.id;
  flashSave("feverSaveBtn");
  document.getElementById("feverValue").value = "";
  timeTouched.fever = false;
  renderAll();
  toast(`Temperatur ${fmtFever(v)} °C sparad för ${kids[k]}`, () => deleteEvent(saved.id));
}

// ===== Blöja =====
function renderDiaperChips() {
  chips("consistencyChips", CONSISTENCIES, CONSISTENCIES.indexOf(sel.consistency), i => { sel.consistency = CONSISTENCIES[i]; renderDiaperChips(); });
  chips("amountChips", AMOUNTS, AMOUNTS.indexOf(sel.amount), i => { sel.amount = AMOUNTS[i]; renderDiaperChips(); });
}
async function logDiaper() {
  const hint = document.getElementById("hint_diaper");
  if (!sel.consistency) { hint.textContent = "Välj konsistens."; return; }
  if (!sel.amount) { hint.textContent = "Välj mängd."; return; }
  const k = state.kid;
  const saved = await insertEvent({ kid: k, kind: "diaper", consistency: sel.consistency, amount: sel.amount, giver: getMyGiver(), at: resolveTime("diaper").toISOString() });
  if (!saved) return;
  lastSaved = saved.id;
  flashSave("diaperSaveBtn");
  timeTouched.diaper = false;
  sel.consistency = null; sel.amount = null;
  renderDiaperChips();
  renderAll();
  toast(`Blöja (${saved.consistency.toLowerCase()}, ${saved.amount.toLowerCase()}) sparad för ${kids[k]}`, () => deleteEvent(saved.id));
}

// ===== Medicin =====
function lastMed(k, n) {
  return events.filter(e => e.kind === "med" && e.kid === k && e.name === n && e.counts !== false).sort((a, b) => b.at - a.at)[0];
}
function lastAny(k, n) { return events.filter(e => e.kind === "med" && e.kid === k && e.name === n).sort((a, b) => b.at - a.at)[0]; }
function nextInfo(k, n) {
  const iv = intervals[n], last = lastMed(k, n);
  if (!iv) return { text: "Intervall ej ifyllt", cls: "none" };
  if (!last) return { text: "Ej given", cls: "none" };
  const next = new Date(last.at.getTime() + iv * 3600000);
  const msLeft = next - Date.now();
  if (msLeft <= 0) return { text: "Kan ges nu", cls: "ok", ready: true, next, last };
  const soon = msLeft <= 3600000;
  return { text: "Om " + until(next), cls: soon ? "soon" : "wait", soon, next, last };
}
function chips(id, items, s, fn) {
  const c = document.getElementById(id); c.innerHTML = "";
  items.forEach((t, i) => {
    const b = document.createElement("button");
    b.className = "chip" + (s === i ? " sel" : "");
    b.textContent = t;
    b.onclick = () => fn(i);
    c.appendChild(b);
  });
}
function renderChips() {
  const names = Object.keys(MEDS);
  chips("medChips", names, names.indexOf(sel.med), i => {
    sel.med = names[i];
    const f = MEDS[sel.med].forms;
    sel.form = f.length === 1 ? f[0] : null;
    sel.dose = sel.form === "Klyster" ? "1 tub" : null;
    sel.ml = 0; renderChips(); renderDose();
  });
  const forms = sel.med ? MEDS[sel.med].forms : [];
  chips("formChips", forms, forms.indexOf(sel.form), i => {
    sel.form = forms[i]; sel.dose = sel.form === "Klyster" ? "1 tub" : null; sel.ml = 0;
    renderChips(); renderDose();
  });
}
function pickDose(v) { sel.dose = v; renderDose(); }
function stepMl(d) {
  sel.ml = Math.min(15, Math.max(0, Math.round((sel.ml + d) * 10) / 10));
  sel.dose = sel.ml > 0 ? fmtMl(sel.ml) : null;
  document.getElementById("mlVal").textContent = fmtMl(sel.ml);
}
function renderDose() {
  const c = document.getElementById("doseArea");
  if (!sel.med || !sel.form) { c.innerHTML = '<div class="note">Välj läkemedel och form för att ange dos.</div>'; return; }
  if (sel.form === "Supp") {
    c.innerHTML = '<label>Styrka</label><div class="row">' + MEDS[sel.med].suppMg.map(mg =>
      `<button class="chip ${sel.dose === mg + " mg" ? "sel" : ""}" onclick="pickDose('${mg} mg')">${mg} mg</button>`).join("") + "</div>";
  } else if (sel.form === "Flytande") {
    c.innerHTML = `<label>Mängd (0 till 15 ml)</label><div class="stepper"><button class="stepbtn" onclick="stepMl(-0.5)">-0,5</button><div class="big" id="mlVal">${fmtMl(sel.ml)}</div><button class="stepbtn" onclick="stepMl(0.5)">+0,5</button></div>`;
  } else if (sel.form === "Klyster") {
    c.innerHTML = '<div class="note">Dos: 1 tub</div>';
  } else {
    c.innerHTML = '<label>Dos (skriv från förpackningen)</label><input id="doseText" placeholder="till exempel 1 tablett">';
    document.getElementById("doseText").oninput = e => { sel.dose = clean(e.target.value.trim()) || null; };
  }
}
async function logMed() {
  const hint = document.getElementById("hint_med");
  if (!sel.med) { hint.textContent = "Välj läkemedel först."; return; }
  if (!sel.form) { hint.textContent = "Välj form."; return; }
  if (!sel.dose) { hint.textContent = "Välj styrka eller mängd."; return; }
  const k = state.kid;
  const saved = await insertEvent({ kid: k, kind: "med", name: sel.med, form: sel.form, dose: sel.dose, giver: getMyGiver(), counts: true, at: resolveTime("med").toISOString() });
  if (!saved) return;
  lastSaved = saved.id;
  flashSave("medSaveBtn");
  timeTouched.med = false;
  sel.med = null; sel.form = null; sel.dose = null; sel.ml = 0;
  renderChips(); renderDose(); renderAll();
  toast(`${saved.name} ${saved.dose} sparad för ${kids[k]}`, () => deleteEvent(saved.id));
}

// ===== Ändra och ta bort =====
function openEdit(id) {
  const e = events.find(x => x.id === id);
  if (!e) return;
  editingId = id;
  const isFever = e.kind === "fever";
  const isDiaper = e.kind === "diaper";
  const issue = e.form === "Supp" || e.form === "Klyster" ? "Kom ut" : "Kräktes upp";
  document.getElementById("modalBody").innerHTML =
    `<h2 style="margin:0 0 6px;font-size:20px">${isFever ? "Ändra temperatur" : isDiaper ? "Ändra blöja" : "Ändra " + esc(e.name)}</h2>` +
    (isFever
      ? `<label>Temperatur (°C)</label><input id="ed_val" inputmode="decimal" value="${fmtFever(e.value)}">`
      : isDiaper
      ? `<label>Konsistens</label><select id="ed_consistency">${CONSISTENCIES.map(c => `<option ${c === e.consistency ? "selected" : ""}>${c}</option>`).join("")}</select>
         <label>Mängd</label><select id="ed_amount">${AMOUNTS.map(a => `<option ${a === e.amount ? "selected" : ""}>${a}</option>`).join("")}</select>
         <label>Given av</label><select id="ed_giver">${GIVERS.map(g => `<option ${g === e.giver ? "selected" : ""}>${g}</option>`).join("")}</select>`
      : `<label>Dos</label><input id="ed_val" value="${esc(e.dose)}">
         <label>Given av</label><select id="ed_giver">${GIVERS.map(g => `<option ${g === e.giver ? "selected" : ""}>${g}</option>`).join("")}</select>
         <label>Hände något med dosen?</label><select id="ed_issue"><option value="">Nej</option><option value="${issue}" ${e.issue ? "selected" : ""}>${issue}</option></select>
         <label>Räknas i nedräkningen?</label><select id="ed_counts"><option value="1">Ja, räkna som given</option><option value="0" ${e.counts === false ? "selected" : ""}>Nej, räkna inte</option></select>`) +
    `<label>Datum och klockslag</label><input id="ed_time" type="datetime-local" value="${toLocalInput(e.at)}">
     <button class="primary" onclick="saveEdit()">Spara ändring</button>
     <button class="primary danger" onclick="confirmDelete()">Ta bort</button>
     <button class="primary ghost" onclick="closeModal()">Avbryt</button>`;
  document.getElementById("modal").classList.remove("hidden");
}
function closeModal() { document.getElementById("modal").classList.add("hidden"); editingId = null; }
async function saveEdit() {
  const e = events.find(x => x.id === editingId);
  if (!e) return;
  const v = document.getElementById("ed_val").value.trim();
  const t = new Date(document.getElementById("ed_time").value);
  if (isNaN(t)) return;
  const patch = { at: t.toISOString(), edited: true };
  if (e.kind === "fever") {
    const n = parseFloat(v.replace(",", "."));
    if (isNaN(n) || n < 30 || n > 45) { toast("Temperaturen måste vara mellan 30 och 45."); return; }
    patch.value = n;
  } else if (e.kind === "diaper") {
    patch.consistency = document.getElementById("ed_consistency").value;
    patch.amount = document.getElementById("ed_amount").value;
    patch.giver = document.getElementById("ed_giver").value;
  } else {
    if (!v) return;
    patch.dose = clean(v);
    patch.giver = document.getElementById("ed_giver").value;
    patch.issue = document.getElementById("ed_issue").value || null;
    patch.counts = document.getElementById("ed_counts").value === "1";
  }
  const row = Object.assign({
    id: e.id, kid: e.kid, kind: e.kind, value: e.value, name: e.name,
    form: e.form, dose: e.dose, giver: e.giver, issue: e.issue, counts: e.counts,
    consistency: e.consistency, amount: e.amount
  }, patch);
  const { error } = await sb.from("events").upsert(row);
  if (error) { toast("Kunde inte spara ändringen: " + error.message); return; }
  closeModal();
  await loadEvents();
  toast("Ändringen är sparad");
}
function confirmDelete() {
  const e = events.find(x => x.id === editingId);
  if (!e) return;
  const copy = { kid: e.kid, kind: e.kind, value: e.value, name: e.name, form: e.form, dose: e.dose, giver: e.giver, issue: e.issue, counts: e.counts, consistency: e.consistency, amount: e.amount, at: e.at.toISOString() };
  const id = e.id;
  closeModal();
  deleteEvent(id).then(() => toast("Händelsen är borttagen", async () => { await insertEvent(copy); }));
}

// ===== Vyer =====
function medRow(k, n, full) {
  const last = lastMed(k, n), i = nextInfo(k, n), any = lastAny(k, n);
  const meta = last ? `${ago(last.at)} (${fmtTime(last.at)})${full ? `, ${esc(last.dose)}, av ${esc(last.giver)}` : `, av ${esc(last.giver)}`}` : "Inte given";
  const nextLine = i.next && !i.ready ? `<div class="med-meta">Nästa tidigast kl ${fmtTime(i.next)}</div>` : "";
  const obs = any && any.issue ? `<div class="med-meta warnt">Obs: ${esc(any.issue.toLowerCase())} kl ${fmtTime(any.at)}${any.counts === false ? ", räknas inte" : ", räknas som given"}</div>` : "";
  return `<div class="status"><div><div class="med-name">${n}</div><div class="med-meta">${meta}</div>${nextLine}${obs}</div><span class="badge ${i.cls}">${i.text}</span></div>`;
}
function renderBanner() {
  const ready = [], pending = [];
  kids.forEach((kid, k) => Object.keys(MEDS).forEach(n => {
    const i = nextInfo(k, n);
    if (!i.next) return;
    if (i.ready && Date.now() - i.last.at < 86400000) ready.push({ k, kid, n, i });
    else if (!i.ready) pending.push({ k, kid, n, i });
  }));
  pending.sort((a, b) => a.i.next - b.i.next);
  let html = ready.map(r => `<div class="bi ready"><div class="bi-ready-row"><div><div class="bi-med"><span class="bi-med-badge" style="background:${medColor(r.n)}">${esc(r.n)}</span> <span class="bi-kid-text" style="color:${kidColor(r.k)}">${esc(r.kid)}</span></div><div class="bi-time">Gavs senast kl ${fmtTime(r.i.last.at)}</div></div><div class="bi-now-badge">Nu</div></div></div>`).join("");
  if (pending.length) {
    html += `<div class="bi-group-label">Kommande</div>` + pending.map(p => `<div class="bi-line"><span class="bi-dot" style="background:${medColor(p.n)}"></span><span class="bi-med">${esc(p.n)}</span><span class="bi-kid-text" style="color:${kidColor(p.k)}">${esc(p.kid)}</span><span class="bi-time ${p.i.soon ? "soon" : "wait"}">om ${until(p.i.next)} (kl ${fmtTime(p.i.next)})</span></div>`).join("");
  }
  document.getElementById("alerts").innerHTML = html;
}
function renderTabs() {
  const el = document.getElementById("kidTabs"); el.innerHTML = "";
  kids.forEach((k, i) => {
    const b = document.createElement("button");
    b.className = "kid-btn" + (state.kid === i ? " active" : "");
    b.textContent = k;
    b.onclick = () => { state.kid = i; state.page = "main"; renderAll(); };
    el.appendChild(b);
  });
  const a = document.createElement("button");
  a.className = "kid-btn all" + (state.kid === -1 ? " active" : "");
  a.textContent = "Båda";
  a.onclick = () => { state.kid = -1; state.page = "main"; renderAll(); };
  el.appendChild(a);
}
function renderOverview() {
  const el = document.getElementById("overview"); el.innerHTML = "";
  kids.forEach((kid, i) => {
    const lf = lastFever(i), card = document.createElement("div");
    card.className = "card"; card.style.cursor = "pointer";
    card.innerHTML = `<h2>${esc(kid)}</h2><div class="med-meta">Senaste temperatur: ${lf ? fmtFever(lf.value) + " °C, " + ago(lf.at) : "ingen"}</div>` +
      Object.keys(MEDS).map(n => medRow(i, n, false)).join("");
    card.onclick = () => { state.kid = i; renderAll(); };
    el.appendChild(card);
  });
}
function toggleTimelineFilter(kind) { timelineFilter[kind] = !timelineFilter[kind]; renderKid(); }
function renderTimelineFilter() {
  const labels = { fever: "🌡️ Temp", med: "💊 Medicin", diaper: "🧷 Blöja" };
  document.getElementById("timelineFilter").innerHTML = Object.keys(labels).map(k =>
    `<button class="chip ${timelineFilter[k] ? "sel" : ""}" onclick="toggleTimelineFilter('${k}')">${labels[k]}</button>`).join("");
}
function renderKid() {
  const k = state.kid;
  const dCard = document.getElementById("diaperCard");
  if (dCard) dCard.classList.toggle("hidden", diaperEnabled[k] === false);
  renderDashboard(k);
  renderTimelineFilter();
  updateFeverPlaceholder();
  document.getElementById("statusList").innerHTML = Object.keys(MEDS).map(n => medRow(k, n, true)).join("");
  let ev = events.filter(e => e.kid === k).sort((a, b) => b.at - a.at);
  ev = ev.filter(e => timelineFilter[e.kind]);
  const tl = document.getElementById("timeline");
  tl.innerHTML = ev.length ? ev.map(e => {
    const text = e.kind === "fever"
      ? `Temperatur ${fmtFever(e.value)} °C`
      : e.kind === "diaper"
      ? `Blöja: ${esc(e.consistency.toLowerCase())}, ${esc(e.amount.toLowerCase())}, av ${esc(e.giver)}`
      : `${esc(e.name)} ${esc(e.dose)}, ${esc(e.form.toLowerCase())}, av ${esc(e.giver)}`;
    const tags = (e.edited ? ' <span class="tag">(ändrad)</span>' : "") +
      (e.issue ? ` <span class="tag warnt">(${esc(e.issue.toLowerCase())}${e.counts === false ? ", räknas inte" : ""})</span>` : "");
    const day = dayWord(e.at) === "idag" ? "" : "igår ";
    return `<li class="t-${e.kind} ${e.id === lastSaved ? "flash" : ""}" data-id="${e.id}"><span class="tag">${day}${fmtTime(e.at)}</span> &nbsp;${text}${tags}</li>`;
  }).join("") : '<li class="tag">Inga händelser matchar filtret</li>';
  tl.querySelectorAll("li[data-id]").forEach(li => li.onclick = () => openEdit(li.dataset.id));
}
// ===== Översikt / dashboard =====
function sameDay(a, b) { return a.toDateString() === b.toDateString(); }
let curveDay = { 0: 0, 1: 0 };
function shiftCurveDay(k, delta) {
  const next = curveDay[k] + delta;
  if (next > 0) return;
  curveDay[k] = next;
  renderDashboard(k);
}
function curveDateLabel(offset) {
  if (offset === 0) return "Idag";
  if (offset === -1) return "Igår";
  const d = new Date(); d.setDate(d.getDate() + offset);
  const days = ["sön", "mån", "tis", "ons", "tors", "fre", "lör"];
  return `${days[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`;
}
function streakDays(predicate) {
  let count = 0, day = new Date(); day.setHours(0, 0, 0, 0);
  while (predicate(day)) { count++; day = new Date(day.getTime() - 86400000); }
  return count;
}
function todayCurveHTML(k) {
  const offset = curveDay[k] || 0;
  const target = new Date(); target.setDate(target.getDate() + offset);
  const nav = `<div style="display:flex;align-items:center;justify-content:space-between;margin-top:12px"><button class="chip" style="padding:6px 10px" onclick="shiftCurveDay(${k},-1)">◀</button><div class="note" style="margin:0;font-weight:700;color:var(--text)">${curveDateLabel(offset)}</div><button class="chip" style="padding:6px 10px;${offset >= 0 ? "visibility:hidden" : ""}" onclick="shiftCurveDay(${k},1)">▶</button></div>`;
  const fevers = events.filter(e => e.kind === "fever" && e.kid === k && sameDay(e.at, target)).sort((a, b) => a.at - b.at);
  if (fevers.length < 2) {
    return nav + `<div class="note">Logga minst två mätningar den dagen för att se en kurva.</div>`;
  }
  const meds = events.filter(e => e.kind === "med" && e.kid === k && sameDay(e.at, target));
  const W = 300, H = 70;
  const hoursOf = d => d.getHours() + d.getMinutes() / 60;
  const x = h => (h / 24) * W;
  const y = v => H - (Math.max(36, Math.min(40, v)) - 36) / 4 * H;
  const yOk = y(37.5), yWarn = y(38.5);
  const bands =
    `<rect x="0" y="${yOk}" width="${W}" height="${H - yOk}" fill="var(--ok)" opacity=".15"/>` +
    `<rect x="0" y="${yWarn}" width="${W}" height="${yOk - yWarn}" fill="var(--warn)" opacity=".15"/>` +
    `<rect x="0" y="0" width="${W}" height="${yWarn}" fill="var(--bad)" opacity=".15"/>`;
  const medLines = meds.map(e => {
    const hx = x(hoursOf(e.at)), c = medColor(e.name);
    return `<line x1="${hx}" y1="0" x2="${hx}" y2="${H}" stroke="${c}" stroke-width="1.5" stroke-dasharray="3,3" opacity=".8"/>` +
      `<circle cx="${hx}" cy="6" r="6" fill="${c}"/><text x="${hx}" y="8.5" font-size="7" fill="#fff" text-anchor="middle" font-weight="700">${esc(e.name.charAt(0))}</text>`;
  }).join("");
  const pts = fevers.map(e => `${x(hoursOf(e.at))},${y(e.value)}`).join(" ");
  const dots = fevers.map(e => `<circle cx="${x(hoursOf(e.at))}" cy="${y(e.value)}" r="3" fill="var(--c-temp)" stroke="var(--bg)" stroke-width="1"/>`).join("");
  const labels = ["00", "06", "12", "18", "24"].map(l => `<span class="tag">${l}</span>`).join("");
  const medNames = [...new Set(meds.map(e => e.name))];
  const medLegend = medNames.length ? `<div class="note" style="margin-top:4px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">${medNames.map(n => `<span style="display:flex;align-items:center;gap:4px"><span style="display:inline-block;width:10px;height:10px;border-radius:999px;background:${medColor(n)}"></span>${esc(n)}</span>`).join("")}</div>` : "";
  return nav + `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:70px;display:block;margin-top:6px" preserveAspectRatio="none">${bands}${medLines}<polyline points="${pts}" fill="none" stroke="var(--c-temp)" stroke-width="2"/>${dots}</svg>
    <div style="display:flex;justify-content:space-between;margin-top:2px">${labels}</div>${medLegend}`;
}
function renderDashboard(k) {
  const el = document.getElementById("dashboardBody");
  if (!el) return;
  const now = Date.now();
  const counts24h = Object.keys(MEDS).map(n => ({ n, c: events.filter(e => e.kind === "med" && e.kid === k && e.name === n && (now - e.at) <= 86400000).length })).filter(x => x.c > 0);
  let html = "";
  if (counts24h.length) {
    html += `<div class="note" style="margin-bottom:4px">Senaste 24 timmarna</div>`;
    counts24h.forEach(x => { html += `<div class="status"><div class="med-name">${esc(x.n)}</div><span class="badge wait">${x.c} ${x.c === 1 ? "gång" : "ggr"}</span></div>`; });
  } else {
    html += `<div class="note">Ingen medicin given senaste 24 timmarna</div>`;
  }
  html += todayCurveHTML(k);
  const feverStreak = streakDays(day => events.some(e => e.kind === "fever" && e.kid === k && e.value >= feverThreshold && sameDay(e.at, day)));
  html += `<div class="note" style="margin-top:12px">I rad, dagar</div>`;
  html += `<div class="status"><div class="med-name">Feber (≥ ${String(feverThreshold).replace(".", ",")}°)</div><span class="badge ${feverStreak > 0 ? "wait" : "ok"}">${feverStreak > 0 ? feverStreak + " dagar" : "Ingen just nu"}</span></div>`;
  Object.keys(MEDS).forEach(n => {
    const s = streakDays(day => events.some(e => e.kind === "med" && e.kid === k && e.name === n && sameDay(e.at, day)));
    if (s > 0) html += `<div class="status"><div class="med-name">${esc(n)}</div><span class="badge wait">${s} dagar</span></div>`;
  });
  const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (6 - i)); return d; });
  const bars = days.map(d => {
    const vals = events.filter(e => e.kind === "fever" && e.kid === k && sameDay(e.at, d)).map(e => e.value);
    const v = vals.length ? Math.max(...vals) : null;
    const h = v ? Math.max(6, Math.min(40, (v - 36) * 20)) : 4;
    const color = v == null ? "var(--border)" : v >= 38.5 ? "var(--bad)" : v >= 37.5 ? "var(--warn)" : "var(--ok)";
    const lbl = ["sö", "må", "ti", "on", "to", "fr", "lö"][d.getDay()];
    const valLbl = v ? fmtFever(v) : "–";
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:4px;flex:1"><div class="tag" style="font-size:11px">${valLbl}</div><div style="width:14px;height:${h}px;background:${color};border-radius:4px"></div><div class="tag">${lbl}</div></div>`;
  }).join("");
  html += `<div class="note" style="margin-top:12px">Högsta temperatur per dag, senaste 7 dagarna (siffran är graderna, – betyder ingen mätning)</div><div style="display:flex;gap:4px;align-items:flex-end;height:70px;margin-top:6px">${bars}</div><div class="note" style="margin-top:4px;display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span style="display:flex;align-items:center;gap:4px"><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--ok)"></span>under 37,5°</span><span style="display:flex;align-items:center;gap:4px"><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--warn)"></span>37,5–38,4°</span><span style="display:flex;align-items:center;gap:4px"><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--bad)"></span>38,5° eller mer</span></div>`;
  el.innerHTML = html;
}

// ===== Sammanfattning / export =====
function buildExportRows(k) {
  return events.filter(e => e.kid === k).sort((a, b) => a.at - b.at);
}
function eventText(e) {
  return e.kind === "fever" ? `Temperatur ${fmtFever(e.value)} °C`
    : e.kind === "diaper" ? `Blöja: ${esc((e.consistency || "").toLowerCase())}, ${esc((e.amount || "").toLowerCase())}`
    : `${esc(e.name)} ${esc(e.dose)}, ${esc((e.form || "").toLowerCase())}`;
}
function renderExport() {
  const kidsToShow = state.kid === -1 ? kids.map((_, i) => i) : [state.kid];
  let html = "";
  kidsToShow.forEach(ki => {
    html += `<h2 style="margin-top:18px">${esc(kids[ki])}</h2>`;
    const ev = buildExportRows(ki);
    if (!ev.length) { html += `<div class="note">Inga händelser loggade.</div>`; return; }
    let lastDay = "";
    ev.forEach(e => {
      const dk = e.at.toLocaleDateString("sv-SE", { weekday: "long", day: "numeric", month: "long" });
      if (dk !== lastDay) { html += `<div style="font-weight:700;margin-top:10px">${dk}</div>`; lastDay = dk; }
      html += `<div style="padding:4px 0;border-bottom:1px solid var(--border)">${fmtTime(e.at)} — ${eventText(e)}</div>`;
    });
  });
  document.getElementById("exportBody").innerHTML = html;
}
function exportPlainText() {
  const kidsToShow = state.kid === -1 ? kids.map((_, i) => i) : [state.kid];
  let txt = "";
  kidsToShow.forEach(ki => {
    txt += kids[ki] + "\n" + "=".repeat(kids[ki].length) + "\n";
    buildExportRows(ki).forEach(e => { txt += e.at.toLocaleString("sv-SE") + " — " + eventText(e).replace(/<[^>]+>/g, "") + "\n"; });
    txt += "\n";
  });
  return txt;
}
async function copyExportText() {
  try { await navigator.clipboard.writeText(exportPlainText()); toast("Kopierat till urklipp"); }
  catch (e) { toast("Kunde inte kopiera automatiskt. Markera texten manuellt i stället."); }
}

function renderSettings() {
  document.getElementById("kidNames").innerHTML = kids.map((nm, i) =>
    `<label>Barn ${i + 1}</label><input maxlength="20" value="${esc(nm)}" onchange="changeName(${i}, this.value)">`).join("");
  document.getElementById("giverNames").innerHTML = GIVERS.map((nm, i) =>
    `<label>Person ${i + 1}</label><input maxlength="20" value="${esc(nm)}" onchange="changeGiver(${i}, this.value)">`).join("");
  document.getElementById("intervals").innerHTML = Object.keys(MEDS).map(n =>
    `<label>${n}</label><input inputmode="decimal" placeholder="timmar" value="${intervals[n] == null ? "" : String(intervals[n]).replace(".", ",")}" onchange="changeInterval('${n}', this.value)">`).join("");
  const ft = document.getElementById("feverThresholdInput");
  if (ft && document.activeElement !== ft) ft.value = String(feverThreshold).replace(".", ",");
  const my = getMyGiver();
  document.getElementById("myGiver").innerHTML = GIVERS.map(nm =>
    `<button class="chip ${my === nm ? "sel" : ""}" onclick="setMyGiver('${esc(nm).replace(/'/g, "\\'")}')">${esc(nm)}</button>`).join("");
  document.getElementById("diaperToggle").innerHTML = kids.map((nm, i) => {
    const on = diaperEnabled[i] !== false;
    return `<button class="chip ${on ? "sel" : ""}" onclick="toggleDiaper(${i})">${esc(nm)}: ${on ? "På" : "Av"}</button>`;
  }).join("");
}
function changeFeverThreshold(v) {
  const n = parseFloat(String(v).replace(",", "."));
  saveSettings({ fever_threshold: isNaN(n) ? 38.0 : n });
}
function toggleDiaper(i) {
  const next = [...diaperEnabled];
  next[i] = !(next[i] !== false);
  saveSettings({ diaper_enabled: next });
}
function changeName(i, v) {
  const next = [...kids];
  next[i] = clean(v.trim()).slice(0, 20) || "Barn " + (i + 1);
  saveSettings({ kid_names: next });
}
function changeGiver(i, v) {
  const next = [...GIVERS];
  next[i] = clean(v.trim()).slice(0, 20) || "Person " + (i + 1);
  saveSettings({ giver_names: next });
}
function changeInterval(n, v) {
  const next = { ...intervals, [n]: parseFloat(String(v).replace(",", ".")) || null };
  saveSettings({ intervals: next });
}
function showPage(p) { state.page = p; renderAll(); }
function renderTop() {
  const onSettings = state.page === "settings";
  const onExport = state.page === "export";
  document.getElementById("settingsView").classList.toggle("hidden", !onSettings);
  document.getElementById("exportView").classList.toggle("hidden", !onExport);
  document.getElementById("overview").classList.toggle("hidden", onSettings || onExport || state.kid !== -1);
  document.getElementById("kidView").classList.toggle("hidden", onSettings || onExport || state.kid < 0);
  document.body.className = onSettings ? "kid-settings" : state.kid === -1 ? "kid-all" : "kid-" + state.kid;
  return { onSettings, onExport };
}
function renderAll() {
  if (document.getElementById("app").classList.contains("hidden")) return;
  renderAvatar();
  const { onSettings, onExport } = renderTop();
  renderTabs();
  renderBanner();
  if (onSettings) renderSettings();
  else if (onExport) renderExport();
  else if (state.kid === -1) renderOverview();
  else { renderChips(); renderDiaperChips(); renderKid(); updateTimeHints(); }
}

renderDose();
setInterval(renderAll, 30000);
