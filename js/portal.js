// New Bharat Roadways — Admin + Staff portal
(function () {
  "use strict";
  const E = NBR.esc, db = NBR.db, cfg = window.NBR_CONFIG || {};
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const app = $("#app"), who = $("#who");
  const ACTIVE = ["booked", "loaded", "in_transit", "reached"];
  const STALE_HOURS = 8;

  let me = null;              // logged-in profile
  let refreshTimer = null;
  const cache = { routes: [], branches: [] };

  const isAdmin = () => me && me.role === "admin";

  // ------------------------------------------------------------- helpers
  function toast(msg, err) {
    const t = document.createElement("div");
    t.className = "toast" + (err ? " err" : "");
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), err ? 6000 : 3000);
  }

  function fail(error, fallback) {
    const m = (error && (error.message || error.error_description)) || fallback || "Kuch galat ho gaya";
    toast(m, true);
    console.error(error);
  }

  function startOfTodayIST() {
    const now = new Date();
    const ist = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    const diff = now.getTime() - ist.getTime();
    ist.setHours(0, 0, 0, 0);
    return new Date(ist.getTime() + diff).toISOString();
  }

  function cleanSearch(q) { return String(q || "").replace(/[,()%*"\\]/g, " ").trim(); }

  function opt(list, sel) {
    return list.map(([v, l]) => `<option value="${E(v)}"${String(v) === String(sel ?? "") ? " selected" : ""}>${E(l)}</option>`).join("");
  }

  // Generic modal form. fields: {name,label,type,options,required,full,hint,placeholder,list,value,readonly}
  function modal({ title, fields = [], values = {}, submitText = "Save", body = "", onSubmit, wide, noForm }) {
    const d = document.createElement("dialog");
    d.className = "modal";
    if (wide) d.style.width = "min(900px, calc(100vw - 24px))";
    const fieldHtml = fields.map((f) => {
      const v = values[f.name] ?? f.value ?? "";
      const req = f.required ? " required" : "";
      const ro = f.readonly ? " readonly" : "";
      const ph = f.placeholder ? ` placeholder="${E(f.placeholder)}"` : "";
      const list = f.list ? ` list="${E(f.list)}"` : "";
      const span = f.full || f.type === "textarea" ? ' style="grid-column:1/-1"' : "";
      let input;
      if (f.type === "select") input = `<select name="${f.name}"${req}>${opt(f.options, v)}</select>`;
      else if (f.type === "textarea") input = `<textarea name="${f.name}" rows="3"${req}${ph}>${E(v)}</textarea>`;
      else if (f.type === "checkbox")
        return `<label class="inline"${span}><input type="checkbox" name="${f.name}"${v ? " checked" : ""}> ${E(f.label)}</label>`;
      else input = `<input name="${f.name}" type="${f.type || "text"}" value="${E(v)}"${req}${ro}${ph}${list}${f.type === "number" ? ' step="any" min="0"' : ""}>`;
      return `<label${span}><span class="${f.required ? "req" : ""}">${E(f.label)}</span>${input}${f.hint ? `<p class="hint">${E(f.hint)}</p>` : ""}</label>`;
    }).join("");
    const inner = `<div class="modal-head"><h2>${E(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">×</button></div>
      <div class="modal-body">${body}${fields.length ? `<div class="grid-2">${fieldHtml}</div>` : ""}</div>
      ${noForm ? "" : `<div class="modal-foot"><button type="button" class="btn btn-outline" data-close>Cancel</button>
      <button type="submit" class="btn">${E(submitText)}</button></div>`}`;
    d.innerHTML = noForm ? inner : `<form method="dialog">${inner}</form>`;
    document.body.appendChild(d);
    $$("[data-close]", d).forEach((b) => b.addEventListener("click", () => d.close()));
    d.addEventListener("close", () => d.remove());
    const form = $("form", d);
    if (form) form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const vals = {};
      fields.forEach((f) => {
        const el = form.elements[f.name];
        if (!el) return;
        if (f.type === "checkbox") vals[f.name] = el.checked;
        else if (f.type === "number") vals[f.name] = el.value === "" ? null : Number(el.value);
        else vals[f.name] = el.value.trim() === "" ? null : el.value.trim();
      });
      const btn = $("button[type=submit]", form);
      btn.disabled = true;
      try {
        const keep = await onSubmit(vals, d);
        if (keep !== false) d.close();
      } catch (e) { fail(e); }
      btn.disabled = false;
    });
    d.showModal();
    return d;
  }

  function confirmBox(text) { return window.confirm(text); }

  async function loadRefs() {
    const [{ data: routes }, s] = await Promise.all([
      db.from("routes").select("id,name,active").order("sort"),
      NBR.settings(),
    ]);
    cache.routes = routes || [];
    cache.branches = ["Kolkata", ...String(s.branches || "").split(",").map((x) => x.trim()).filter(Boolean)];
    let dl = $("#branchList");
    if (!dl) { dl = document.createElement("datalist"); dl.id = "branchList"; document.body.appendChild(dl); }
    dl.innerHTML = cache.branches.map((b) => `<option value="${E(b)}">`).join("");
  }

  async function vehicleList() {
    const { data } = await db.from("shipments").select("vehicle_no").in("status", ACTIVE).not("vehicle_no", "is", null).limit(1000);
    const set = [...new Set((data || []).map((r) => (r.vehicle_no || "").toUpperCase()).filter(Boolean))].sort();
    let dl = $("#vehicleList");
    if (!dl) { dl = document.createElement("datalist"); dl.id = "vehicleList"; document.body.appendChild(dl); }
    dl.innerHTML = set.map((v) => `<option value="${E(v)}">`).join("");
    return set;
  }

  // ------------------------------------------------------------- boot / auth
  async function boot() {
    if (!NBR.ready) return showSetup();
    db.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") { me = null; showLogin(); } });
    const { data: { session } } = await db.auth.getSession();
    if (!session) return showLogin();
    await loadMe(session.user);
  }

  function showSetup() {
    who.innerHTML = "";
    app.innerHTML = `<div class="card setup"><h1>Setup baaki hai</h1>
      <p>Portal ko database se connect karna hai. <code>js/config.js</code> mein Supabase URL aur anon key daalein.</p>
      <ol><li>supabase.com pe free project banayein</li>
      <li>SQL Editor mein <code>supabase/schema.sql</code> run karein</li>
      <li>Project Settings → API se URL + anon key <code>js/config.js</code> mein paste karein</li>
      <li>Poori steps <code>SETUP.md</code> mein hain</li></ol></div>`;
  }

  function showLogin(msg) {
    clearInterval(refreshTimer);
    who.innerHTML = `<a href="/" style="color:#d6dcf0">← Website</a>`;
    app.innerHTML = `<form class="card narrow" id="loginForm">
      <h1>Staff login</h1>
      <p class="muted">Admin aur staff yahan se login karein.</p>
      ${msg ? `<div class="alert alert-error">${E(msg)}</div>` : ""}
      <label>Mobile number / Login ID<input name="id" autocomplete="username" required placeholder="10-digit mobile number"></label>
      <label>Password<input name="pw" type="password" autocomplete="current-password" required></label>
      <button class="btn btn-block btn-lg" type="submit">Login</button>
      <p class="hint">Password bhool gaye? Admin se reset karwayein.</p>
    </form>`;
    $("#loginForm").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const f = ev.target, btn = $("button", f);
      btn.disabled = true; btn.textContent = "Checking…";
      const email = NBR.loginIdToEmail(f.id.value);
      const { data, error } = await db.auth.signInWithPassword({ email, password: f.pw.value });
      if (error) {
        btn.disabled = false; btn.textContent = "Login";
        return showLogin(/invalid/i.test(error.message) ? "Mobile number ya password galat hai" : error.message);
      }
      await loadMe(data.user);
    });
  }

  async function loadMe(user) {
    const { data, error } = await db.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (error) return fail(error);
    if (!data || !data.active) {
      await db.auth.signOut();
      return showLogin("Is login ko portal ka access nahi hai. Admin se contact karein.");
    }
    me = data;
    await loadRefs();
    renderShell();
  }

  // ------------------------------------------------------------- shell
  const TABS = [
    ["dashboard", "Dashboard", "all"],
    ["shipments", "Shipments", "all"],
    ["updates", "Location update", "all"],
    ["staff", "Staff", "admin"],
    ["rates", "Routes & prices", "admin"],
    ["notices", "Notifications", "admin"],
    ["settings", "Settings", "admin"],
  ];

  function renderShell() {
    who.innerHTML = `<span><b>${E(me.full_name)}</b></span><span class="role-pill">${E(me.role)}</span>
      <button class="btn btn-sm btn-outline" style="color:#fff;box-shadow:inset 0 0 0 1.5px #fff" id="logout">Logout</button>`;
    $("#logout").onclick = () => db.auth.signOut();
    const tabs = TABS.filter((t) => t[2] === "all" || isAdmin());
    app.innerHTML = `<nav class="tabs" role="tablist">${tabs.map(([k, l]) =>
      `<button role="tab" data-tab="${k}">${E(l)}</button>`).join("")}</nav><div id="view"></div>`;
    $$(".tabs button").forEach((b) => (b.onclick = () => (location.hash = b.dataset.tab)));
    window.onhashchange = route;
    route();
  }

  function route() {
    if (!me) return;
    clearInterval(refreshTimer);
    const allowed = TABS.filter((t) => t[2] === "all" || isAdmin()).map((t) => t[0]);
    let tab = location.hash.slice(1);
    if (!allowed.includes(tab)) tab = "dashboard";
    $$(".tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === tab));
    const view = $("#view");
    view.innerHTML = `<p class="loading">Loading…</p>`;
    ({ dashboard, shipments, updates, staff, rates, notices, settings })[tab](view).catch((e) => fail(e));
  }

  // ------------------------------------------------------------- dashboard
  async function dashboard(view) {
    const today = startOfTodayIST();
    const staleAt = new Date(Date.now() - STALE_HOURS * 3600e3).toISOString();
    const cnt = (q) => q.then((r) => r.count || 0);
    const base = () => db.from("shipments").select("id", { count: "exact", head: true });
    const [bookedToday, waiting, moving, deliveredToday, stale, notes, feed, onRoad] = await Promise.all([
      cnt(base().gte("created_at", today)),
      cnt(base().eq("status", "booked")),
      cnt(base().in("status", ["loaded", "in_transit"])),
      cnt(base().eq("status", "delivered").gte("updated_at", today)),
      cnt(base().in("status", ["loaded", "in_transit"]).lt("updated_at", staleAt)),
      db.from("notifications").select("*").eq("active", true).in("audience", ["staff", "all"])
        .order("created_at", { ascending: false }).limit(5),
      db.from("location_updates").select("id,location,status,note,vehicle_no,created_at,shipments(tracking_id,to_branch),profiles(full_name)")
        .order("created_at", { ascending: false }).limit(15),
      db.from("shipments").select("id,vehicle_no,to_branch,status,updated_at").in("status", ["loaded", "in_transit", "reached"])
        .not("vehicle_no", "is", null).limit(1000),
    ]);

    // group parcels on the road by vehicle, newest update first
    const veh = {};
    (onRoad.data || []).forEach((s) => {
      if (!s.vehicle_no) return;
      const k = s.vehicle_no.toUpperCase();
      veh[k] = veh[k] || { no: k, parcels: 0, last: null, to: new Set() };
      veh[k].parcels++; veh[k].to.add(s.to_branch);
      if (!veh[k].last || s.updated_at > veh[k].last) veh[k].last = s.updated_at;
    });
    const vehNos = Object.keys(veh);
    if (vehNos.length) {
      const { data: lastUps } = await db.from("location_updates").select("vehicle_no,location,created_at")
        .in("vehicle_no", vehNos).order("created_at", { ascending: false }).limit(300);
      (lastUps || []).forEach((u) => {
        const v = veh[(u.vehicle_no || "").toUpperCase()];
        if (v && !v.loc) { v.loc = u.location; v.locAt = u.created_at; }
      });
    }
    const vehicles = Object.values(veh).sort((a, b) => (a.locAt || a.last) < (b.locAt || b.last) ? -1 : 1);

    view.innerHTML = `
      ${(notes.data || []).map((n) => `<div class="notice" style="margin-bottom:10px"><strong>📢 ${E(n.title)}</strong>
        ${n.body ? `<span>${E(n.body)}</span>` : ""}<div class="muted small">${E(NBR.fmtDate(n.created_at))}</div></div>`).join("")}
      <div class="stats">
        <div class="stat"><span>${bookedToday}</span>Booked today</div>
        <div class="stat"><span>${waiting}</span>Waiting to load</div>
        <div class="stat"><span>${moving}</span>On the road</div>
        <div class="stat"><span>${deliveredToday}</span>Delivered today</div>
        <div class="stat${stale ? " stat-alert" : ""}"><span>${stale}</span>No update ${STALE_HOURS}h+</div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>Vehicles on the road</h2><p class="muted small">Red = ${STALE_HOURS} ghante se location update nahi hua</p></div>
          <button class="btn btn-sm" onclick="location.hash='updates'">+ Location update</button></div>
        ${vehicles.length ? `<div class="vehicles">${vehicles.map((v) => {
          const at = v.locAt || v.last, old = at < staleAt;
          return `<div class="vehicle${old ? " stale" : ""}"><b class="mono">${E(v.no)}</b>
            <div>${E(v.loc || "No location yet")}</div>
            <div class="muted small">${E(NBR.ago(at))} · ${v.parcels} parcel${v.parcels > 1 ? "s" : ""} → ${E([...v.to].join(", "))}</div></div>`;
        }).join("")}</div>` : `<p class="muted">Abhi koi gaadi road pe nahi hai.</p>`}
      </div>
      <div class="card"><h2>Latest updates</h2>
        ${(feed.data || []).length ? `<ul class="feed">${feed.data.map((u) => `<li>
          <b>${E(u.location)}</b> ${u.status ? NBR.statusBadge(u.status) : ""}
          <span class="pill mono">${E(u.vehicle_no || "")}</span>
          <a href="#" data-track="${E(u.shipments && u.shipments.tracking_id)}" class="mono small">${E(u.shipments && u.shipments.tracking_id)}</a>
          <div class="muted small">${E(NBR.fmtDate(u.created_at))} · by ${E((u.profiles && u.profiles.full_name) || "—")}${u.note ? " · " + E(u.note) : ""}</div></li>`).join("")}</ul>`
          : `<p class="muted">Abhi tak koi update nahi.</p>`}
      </div>`;
    $$("[data-track]", view).forEach((a) => (a.onclick = (e) => { e.preventDefault(); openShipmentByTracking(a.dataset.track); }));
    refreshTimer = setInterval(() => { if (location.hash.slice(1) === "dashboard" || !location.hash) dashboard(view).catch(() => {}); }, 60000);
  }

  // ------------------------------------------------------------- shipments
  function shipmentFields() {
    return [
      { name: "challan_no", label: "Challan No." },
      { name: "route_id", label: "Route", type: "select", options: [["", "—"], ...cache.routes.filter((r) => r.active).map((r) => [r.id, r.name])] },
      { name: "from_branch", label: "From", required: true, list: "branchList", value: "Kolkata" },
      { name: "to_branch", label: "To (branch)", required: true, list: "branchList" },
      { name: "sender_name", label: "Sender name" },
      { name: "sender_phone", label: "Sender phone", type: "tel" },
      { name: "receiver_name", label: "Receiver name" },
      { name: "receiver_phone", label: "Receiver phone", type: "tel" },
      { name: "packages", label: "Packages", type: "number", required: true, value: 1 },
      { name: "weight_kg", label: "Weight (kg)", type: "number" },
      { name: "amount", label: "Amount (₹)", type: "number" },
      { name: "payment", label: "Payment", type: "select", options: [["to_pay", "To pay"], ["paid", "Paid"]] },
      { name: "vehicle_no", label: "Vehicle no. (gaadi)", list: "vehicleList", placeholder: "WB 00 A 0000" },
      { name: "status", label: "Status", type: "select", options: NBR.STATUSES },
      { name: "description", label: "Goods description", type: "textarea" },
    ];
  }

  function normShipment(v) {
    if (v.vehicle_no) v.vehicle_no = v.vehicle_no.toUpperCase().replace(/\s+/g, " ");
    if (v.challan_no) v.challan_no = v.challan_no.toUpperCase();
    if (v.route_id) v.route_id = Number(v.route_id);
    if (v.packages == null || v.packages < 1) v.packages = 1;
    return v;
  }

  async function shipments(view) {
    await vehicleList();
    view.innerHTML = `<div class="toolbar">
        <input id="sq" type="search" placeholder="Search: tracking ID, challan, gaadi no., receiver, phone">
        <select id="sst"><option value="">All status</option><option value="active">Active (not delivered)</option>${opt(NBR.STATUSES)}</select>
        <button class="btn" id="newShip">+ New shipment</button>
      </div><div class="card"><div id="slist"><p class="loading">Loading…</p></div></div>`;
    const sq = $("#sq"), sst = $("#sst");
    sst.value = "active";
    let t;
    sq.oninput = () => { clearTimeout(t); t = setTimeout(load, 300); };
    sst.onchange = load;
    $("#newShip").onclick = () => newShipment(load);
    async function load() {
      let q = db.from("shipments").select("*, profiles(full_name)").order("created_at", { ascending: false }).limit(150);
      const s = cleanSearch(sq.value);
      if (s) q = q.or(["tracking_id", "challan_no", "vehicle_no", "receiver_name", "receiver_phone", "sender_name", "sender_phone", "to_branch"]
        .map((c) => `${c}.ilike."*${s}*"`).join(","));
      if (sst.value === "active") q = q.in("status", ACTIVE);
      else if (sst.value) q = q.eq("status", sst.value);
      const { data, error } = await q;
      if (error) return fail(error);
      $("#slist").innerHTML = data.length ? `<div class="table-wrap"><table><thead><tr>
        <th>Tracking ID</th><th>Challan</th><th>To</th><th>Receiver</th><th>Pkgs</th><th>Gaadi</th><th>Status</th><th>Updated</th><th></th></tr></thead><tbody>
        ${data.map((s) => `<tr>
          <td class="mono"><a href="#" data-view="${s.id}">${E(s.tracking_id)}</a></td>
          <td>${E(s.challan_no || "")}</td><td>${E(s.to_branch)}</td>
          <td>${E(s.receiver_name || "")}<div class="muted small">${E(s.receiver_phone || "")}</div></td>
          <td>${E(s.packages)}</td><td class="mono">${E(s.vehicle_no || "—")}</td>
          <td>${NBR.statusBadge(s.status)}</td><td class="small">${E(NBR.ago(s.updated_at))}</td>
          <td class="actions"><button class="btn btn-sm btn-ghost" data-edit="${s.id}">Edit</button>
            ${isAdmin() ? `<button class="icon-btn" title="Delete" data-del="${s.id}">🗑</button>` : ""}</td></tr>`).join("")}
        </tbody></table></div><p class="hint">${data.length} shipments${data.length === 150 ? " (latest 150 — search se aur dhoondein)" : ""}</p>`
        : `<p class="muted">Koi shipment nahi mila.</p>`;
      const byId = Object.fromEntries(data.map((s) => [s.id, s]));
      $$("[data-view]", view).forEach((a) => (a.onclick = (e) => { e.preventDefault(); openShipment(byId[a.dataset.view], load); }));
      $$("[data-edit]", view).forEach((b) => (b.onclick = () => editShipment(byId[b.dataset.edit], load)));
      $$("[data-del]", view).forEach((b) => (b.onclick = async () => {
        const s = byId[b.dataset.del];
        if (!confirmBox(`Shipment ${s.tracking_id} delete karna hai? Iske saare location updates bhi delete ho jayenge.`)) return;
        const { error } = await db.from("shipments").delete().eq("id", s.id);
        if (error) return fail(error);
        toast("Shipment deleted"); load();
      }));
    }
    load();
  }

  function newShipment(after) {
    modal({
      title: "New shipment", fields: shipmentFields(), values: { status: "booked", payment: "to_pay" }, submitText: "Create",
      onSubmit: async (v) => {
        const { data, error } = await db.from("shipments").insert(normShipment(v)).select().single();
        if (error) throw error;
        if (data.vehicle_no && data.status !== "booked") {
          await db.from("location_updates").insert({ shipment_id: data.id, vehicle_no: data.vehicle_no, location: data.from_branch, status: data.status, note: "Loaded at booking" });
        }
        after && after();
        receipt(data);
      },
    });
  }

  function receipt(s) {
    const url = `${location.origin}/track?q=${encodeURIComponent(s.tracking_id)}`;
    const d = modal({
      title: "Shipment created", noForm: true,
      body: `<div class="receipt"><div class="muted small">Tracking ID</div><div class="mono">${E(s.tracking_id)}</div>
        <div class="small">${E(s.from_branch)} → ${E(s.to_branch)} · ${E(s.packages)} pkg${s.challan_no ? " · Challan " + E(s.challan_no) : ""}</div></div>
        <p class="small">Customer yahan track kar sakta hai: <a href="${E(url)}" target="_blank">${E(url)}</a></p>
        <div class="inline-actions"><button class="btn" id="rcPrint">Print</button>
        ${s.receiver_phone ? `<a class="btn btn-green" target="_blank" href="https://wa.me/91${E(String(s.receiver_phone).replace(/\D/g, "").slice(-10))}?text=${encodeURIComponent(`New Bharat Roadways: aapka parcel book ho gaya hai. Tracking ID ${s.tracking_id}. Track karein: ${url}`)}">WhatsApp receiver</a>` : ""}
        <button class="btn btn-outline" data-close>Done</button></div>`,
    });
    $("#rcPrint", d).onclick = () => window.print();
    $$("[data-close]", d).forEach((b) => (b.onclick = () => d.close()));
  }

  function editShipment(s, after) {
    modal({
      title: `Edit ${s.tracking_id}`, fields: shipmentFields(), values: s,
      onSubmit: async (v) => {
        const { error } = await db.from("shipments").update(normShipment(v)).eq("id", s.id);
        if (error) throw error;
        toast("Saved"); after && after();
      },
    });
  }

  async function openShipmentByTracking(tid) {
    if (!tid) return;
    const { data } = await db.from("shipments").select("*").eq("tracking_id", tid).maybeSingle();
    if (data) openShipment(data);
  }

  async function openShipment(s, after) {
    const { data: ups, error } = await db.from("location_updates").select("*, profiles(full_name)")
      .eq("shipment_id", s.id).order("created_at", { ascending: false });
    if (error) return fail(error);
    const route = cache.routes.find((r) => r.id === s.route_id);
    const d = modal({
      title: s.tracking_id, wide: true,
      fields: [
        { name: "location", label: "Current location", required: true, list: "branchList", placeholder: "e.g. Kharagpur toll / Purulia godown" },
        { name: "status", label: "Status", type: "select", options: NBR.STATUSES, value: s.status === "booked" ? "in_transit" : s.status },
        { name: "vehicle_no", label: "Vehicle no.", list: "vehicleList", value: s.vehicle_no || "" },
        { name: "note", label: "Note (optional)" },
      ],
      submitText: "Add location update",
      body: `<div class="result-head" style="margin-bottom:12px"><div>
          <p class="muted">${E(s.from_branch)} → ${E(s.to_branch)}${route ? " · " + E(route.name) : ""}</p></div>
          <div>${NBR.statusBadge(s.status)} <button type="button" class="btn btn-sm btn-ghost" id="shEdit">Edit details</button></div></div>
        <dl class="facts">
          <div><dt>Challan</dt><dd>${E(s.challan_no || "—")}</dd></div>
          <div><dt>Gaadi</dt><dd class="mono">${E(s.vehicle_no || "—")}</dd></div>
          <div><dt>Packages</dt><dd>${E(s.packages)}${s.weight_kg ? " · " + E(s.weight_kg) + " kg" : ""}</dd></div>
          <div><dt>Amount</dt><dd>${NBR.money(s.amount)} · ${s.payment === "paid" ? "Paid" : "To pay"}</dd></div>
          <div><dt>Sender</dt><dd>${E(s.sender_name || "—")}<div class="small muted">${E(s.sender_phone || "")}</div></dd></div>
          <div><dt>Receiver</dt><dd>${E(s.receiver_name || "—")}<div class="small muted">${E(s.receiver_phone || "")}</div></dd></div>
          <div><dt>Booked</dt><dd>${E(NBR.fmtDate(s.created_at))}</dd></div>
        </dl>
        ${s.description ? `<p class="small"><b>Goods:</b> ${E(s.description)}</p>` : ""}
        <h3>Journey</h3>
        ${ups.length ? `<ol class="timeline">${ups.map((u) => `<li><time>${E(NBR.fmtDate(u.created_at))} · ${E((u.profiles && u.profiles.full_name) || "—")}</time>
          <b>${E(u.location)}</b> ${u.status ? NBR.statusBadge(u.status) : ""} <span class="pill mono">${E(u.vehicle_no || "")}</span>
          ${u.note ? `<div class="small muted">${E(u.note)}</div>` : ""}
          ${isAdmin() || u.created_by === me.id ? `<button type="button" class="btn btn-sm btn-ghost" data-uedit="${u.id}">Edit</button><button type="button" class="btn btn-sm btn-ghost" data-udel="${u.id}">Delete</button>` : ""}
          </li>`).join("")}</ol>` : `<p class="muted">Abhi koi location update nahi.</p>`}
        <h3 style="margin-top:16px">Add update</h3>`,
      onSubmit: async (v) => {
        v.vehicle_no = (v.vehicle_no || "").toUpperCase() || null;
        const { error } = await db.from("location_updates").insert({ shipment_id: s.id, ...v });
        if (error) throw error;
        toast("Location update saved");
        after && after();
      },
    });
    $("#shEdit", d).onclick = () => { d.close(); editShipment(s, after); };
    const byId = Object.fromEntries(ups.map((u) => [u.id, u]));
    $$("[data-uedit]", d).forEach((b) => (b.onclick = () => { d.close(); editUpdate(byId[b.dataset.uedit], after); }));
    $$("[data-udel]", d).forEach((b) => (b.onclick = async () => {
      if (!confirmBox("Ye update delete karna hai?")) return;
      const { error } = await db.from("location_updates").delete().eq("id", b.dataset.udel);
      if (error) return fail(error);
      toast("Deleted"); d.close(); after && after();
    }));
  }

  function editUpdate(u, after) {
    modal({
      title: "Edit location update",
      fields: [
        { name: "location", label: "Location", required: true, list: "branchList" },
        { name: "status", label: "Status", type: "select", options: [["", "—"], ...NBR.STATUSES] },
        { name: "vehicle_no", label: "Vehicle no.", list: "vehicleList" },
        { name: "note", label: "Note" },
      ],
      values: u,
      onSubmit: async (v) => {
        v.vehicle_no = v.vehicle_no ? v.vehicle_no.toUpperCase() : null;
        const { error } = await db.from("location_updates").update(v).eq("id", u.id);
        if (error) throw error;
        // keep shipment status in step with an edited update
        if (v.status) await db.from("shipments").update({ status: v.status }).eq("id", u.shipment_id);
        toast("Saved"); after && after();
      },
    });
  }

  // ------------------------------------------------------------- location updates
  async function updates(view) {
    const vehicles = await vehicleList();
    view.innerHTML = `
      <div class="card"><h2>Gaadi ki location update karein</h2>
        <p class="muted small">Ek baar update karne se us gaadi ke saare parcels ki location update ho jayegi.</p>
        <form id="vForm" class="grid-2">
          <label><span class="req">Vehicle no.</span><input name="v" list="vehicleList" required placeholder="WB 00 A 0000"></label>
          <label><span class="req">Current location</span><input name="loc" list="branchList" required placeholder="e.g. Kharagpur / Purulia godown"></label>
          <label>Status<select name="st">${opt(NBR.STATUSES.filter((s) => s[0] !== "booked"), "in_transit")}</select></label>
          <label>Note<input name="note" placeholder="optional"></label>
          <div style="grid-column:1/-1" class="inline-actions"><button class="btn" type="submit">Update all parcels on this gaadi</button>
          <span class="muted small" id="vCount"></span></div>
        </form>
        ${vehicles.length ? `<p class="small" style="margin-top:12px">Road pe gaadiyan: ${vehicles.map((v) => `<a href="#" class="pill mono" data-pick="${E(v)}">${E(v)}</a>`).join(" ")}</p>` : ""}
      </div>
      <div class="card"><div class="card-head"><div><h2>Parcels gaadi mein load karein</h2>
        <p class="muted small">Booked parcels select karein, gaadi no. daalein — status "Loaded" ho jayega.</p></div></div>
        <div id="loadBox"><p class="loading">Loading…</p></div></div>
      <div class="card"><h2>Recent updates</h2><div id="recent"><p class="loading">Loading…</p></div></div>`;

    const vf = $("#vForm");
    const countFor = async () => {
      const v = vf.v.value.trim().toUpperCase();
      if (!v) return ($("#vCount").textContent = "");
      const { count } = await db.from("shipments").select("id", { count: "exact", head: true }).ilike("vehicle_no", v).in("status", ACTIVE);
      $("#vCount").textContent = `${count || 0} active parcel(s) on ${v}`;
    };
    vf.v.onchange = countFor;
    $$("[data-pick]", view).forEach((a) => (a.onclick = (e) => { e.preventDefault(); vf.v.value = a.dataset.pick; countFor(); vf.loc.focus(); }));
    vf.onsubmit = async (e) => {
      e.preventDefault();
      const v = vf.v.value.trim().toUpperCase();
      const { data: list, error } = await db.from("shipments").select("id").ilike("vehicle_no", v).in("status", ACTIVE);
      if (error) return fail(error);
      if (!list.length) return toast(`${v} pe koi active parcel nahi hai. Pehle parcels load karein.`, true);
      const rows = list.map((s) => ({ shipment_id: s.id, vehicle_no: v, location: vf.loc.value.trim(), status: vf.st.value, note: vf.note.value.trim() || null }));
      const { error: e2 } = await db.from("location_updates").insert(rows);
      if (e2) return fail(e2);
      toast(`${rows.length} parcel(s) updated — ${v} @ ${vf.loc.value.trim()}`);
      vf.loc.value = ""; vf.note.value = "";
      loadRecent(); countFor();
    };

    async function loadBooked() {
      const { data, error } = await db.from("shipments").select("id,tracking_id,challan_no,to_branch,receiver_name,packages,created_at")
        .eq("status", "booked").order("created_at").limit(300);
      if (error) return fail(error);
      const box = $("#loadBox");
      if (!data.length) return (box.innerHTML = `<p class="muted">Koi booked parcel load hone ke liye baaki nahi hai.</p>`);
      box.innerHTML = `<div class="table-wrap"><table><thead><tr><th><input type="checkbox" id="allChk"></th><th>Tracking ID</th><th>Challan</th><th>To</th><th>Receiver</th><th>Pkgs</th><th>Booked</th></tr></thead><tbody>
        ${data.map((s) => `<tr><td><input type="checkbox" class="lchk" value="${s.id}"></td><td class="mono">${E(s.tracking_id)}</td><td>${E(s.challan_no || "")}</td>
          <td>${E(s.to_branch)}</td><td>${E(s.receiver_name || "")}</td><td>${E(s.packages)}</td><td class="small">${E(NBR.ago(s.created_at))}</td></tr>`).join("")}
        </tbody></table></div>
        <form class="inline-actions" id="loadForm"><input name="v" list="vehicleList" required placeholder="Vehicle no." style="max-width:200px;margin:0">
          <input name="loc" list="branchList" value="Kolkata" style="max-width:200px;margin:0" required>
          <button class="btn" type="submit">Load selected</button></form>`;
      $("#allChk").onchange = (e) => $$(".lchk", box).forEach((c) => (c.checked = e.target.checked));
      $("#loadForm").onsubmit = async (e) => {
        e.preventDefault();
        const ids = $$(".lchk:checked", box).map((c) => Number(c.value));
        if (!ids.length) return toast("Pehle parcels select karein", true);
        const v = e.target.v.value.trim().toUpperCase(), loc = e.target.loc.value.trim();
        const { error } = await db.from("location_updates").insert(ids.map((id) => ({ shipment_id: id, vehicle_no: v, location: loc, status: "loaded", note: "Loaded on vehicle" })));
        if (error) return fail(error);
        toast(`${ids.length} parcel(s) loaded on ${v}`);
        await vehicleList(); loadBooked(); loadRecent();
      };
    }

    async function loadRecent() {
      let q = db.from("location_updates").select("*, shipments(tracking_id,to_branch), profiles(full_name)")
        .order("created_at", { ascending: false }).limit(60);
      if (!isAdmin()) q = q.eq("created_by", me.id);
      const { data, error } = await q;
      if (error) return fail(error);
      const box = $("#recent");
      box.innerHTML = data.length ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Gaadi</th><th>Location</th><th>Status</th><th>Parcel</th>${isAdmin() ? "<th>By</th>" : ""}<th></th></tr></thead><tbody>
        ${data.map((u) => `<tr><td class="small">${E(NBR.fmtDate(u.created_at))}</td><td class="mono">${E(u.vehicle_no || "")}</td><td>${E(u.location)}${u.note ? `<div class="muted small">${E(u.note)}</div>` : ""}</td>
          <td>${u.status ? NBR.statusBadge(u.status) : ""}</td><td class="mono small">${E(u.shipments && u.shipments.tracking_id)}</td>
          ${isAdmin() ? `<td class="small">${E((u.profiles && u.profiles.full_name) || "—")}</td>` : ""}
          <td class="actions"><button class="btn btn-sm btn-ghost" data-ue="${u.id}">Edit</button><button class="icon-btn" data-ud="${u.id}" title="Delete">🗑</button></td></tr>`).join("")}
        </tbody></table></div>` : `<p class="muted">${isAdmin() ? "Abhi tak koi update nahi." : "Aapne abhi tak koi update nahi kiya."}</p>`;
      const byId = Object.fromEntries(data.map((u) => [u.id, u]));
      $$("[data-ue]", box).forEach((b) => (b.onclick = () => editUpdate(byId[b.dataset.ue], loadRecent)));
      $$("[data-ud]", box).forEach((b) => (b.onclick = async () => {
        if (!confirmBox("Ye update delete karna hai?")) return;
        const { error } = await db.from("location_updates").delete().eq("id", b.dataset.ud);
        if (error) return fail(error);
        toast("Deleted"); loadRecent();
      }));
    }
    loadBooked(); loadRecent();
  }

  // ------------------------------------------------------------- staff (admin)
  async function staff(view) {
    view.innerHTML = `<div class="toolbar"><h2 style="margin:0;flex:1">Staff &amp; admins</h2><button class="btn" id="addStaff">+ Add staff</button></div>
      <div class="card"><div id="stList"><p class="loading">Loading…</p></div></div>`;
    $("#addStaff").onclick = () => addStaff(load);
    async function load() {
      const { data, error } = await db.from("profiles").select("*").order("role").order("full_name");
      if (error) return fail(error);
      const box = $("#stList");
      box.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Login ID</th><th>Phone</th><th>Role</th><th>Branch</th><th>Status</th><th></th></tr></thead><tbody>
        ${data.map((p) => `<tr class="${p.active ? "" : "row-off"}"><td><b>${E(p.full_name)}</b>${p.id === me.id ? ' <span class="pill">You</span>' : ""}</td>
          <td class="mono small">${E(NBR.emailToLoginId(p.email))}</td><td>${E(p.phone || "")}</td>
          <td><span class="badge ${p.role === "admin" ? "badge-moving" : "badge-new"}">${E(p.role)}</span></td><td>${E(p.branch || "")}</td>
          <td>${p.active ? '<span class="badge badge-done">Active</span>' : '<span class="badge badge-due">Blocked</span>'}</td>
          <td class="actions"><button class="btn btn-sm btn-ghost" data-e="${p.id}">Edit</button>
            ${p.id !== me.id ? `<button class="icon-btn" data-d="${p.id}" title="Delete">🗑</button>` : ""}</td></tr>`).join("")}
        </tbody></table></div><p class="hint">Staff apne mobile number aur password se /admin pe login karega.</p>`;
      const byId = Object.fromEntries(data.map((p) => [p.id, p]));
      $$("[data-e]", box).forEach((b) => (b.onclick = () => editStaff(byId[b.dataset.e], load)));
      $$("[data-d]", box).forEach((b) => (b.onclick = async () => {
        const p = byId[b.dataset.d];
        if (!confirmBox(`${p.full_name} ko delete karna hai? Ye ab login nahi kar payega. (Unke purane updates rahenge.)`)) return;
        const { error } = await db.from("profiles").delete().eq("id", p.id);
        if (error) return fail(error);
        await db.from("staff_allowlist").delete().eq("email", p.email);
        toast("Staff deleted"); load();
      }));
    }
    load();
  }

  function addStaff(after) {
    modal({
      title: "Add staff",
      fields: [
        { name: "full_name", label: "Full name", required: true },
        { name: "phone", label: "Mobile number (login ID)", type: "tel", required: true, placeholder: "10-digit" },
        { name: "password", label: "Password", type: "text", required: true, hint: "Kam se kam 6 characters. Staff ko bata dein." },
        { name: "role", label: "Role", type: "select", options: [["staff", "Staff"], ["admin", "Admin"]] },
        { name: "branch", label: "Branch", list: "branchList" },
      ],
      submitText: "Create login",
      onSubmit: async (v) => {
        const digits = String(v.phone).replace(/\D/g, "").slice(-10);
        if (digits.length !== 10) throw new Error("10-digit mobile number daalein");
        if (String(v.password).length < 6) throw new Error("Password kam se kam 6 characters ka ho");
        const email = NBR.loginIdToEmail(digits);
        let r = await db.from("staff_allowlist").upsert({ email, full_name: v.full_name, phone: digits, role: v.role });
        if (r.error) throw r.error;
        // Separate client so the admin stays logged in
        const tmp = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY,
          { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "nbr-tmp" } });
        const { data, error } = await tmp.auth.signUp({ email, password: v.password });
        const exists = (error && /already|registered|exists/i.test(error.message)) ||
                       (data && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0);
        if (error && !exists) throw error;
        if (exists) {
          r = await db.rpc("admin_attach_user", { p_email: email, p_name: v.full_name, p_phone: digits, p_role: v.role, p_password: v.password });
          if (r.error) throw r.error;
        }
        // wait briefly for the profile trigger, then set branch
        let prof = null;
        for (let i = 0; i < 5 && !prof; i++) {
          const q = await db.from("profiles").select("id").eq("email", email).maybeSingle();
          prof = q.data;
          if (!prof) await new Promise((res) => setTimeout(res, 600));
        }
        if (!prof) throw new Error("Login bana par profile nahi bana. SETUP.md ka step check karein (Confirm email OFF).");
        if (v.branch) await db.from("profiles").update({ branch: v.branch }).eq("id", prof.id);
        if (data && data.user && !data.session && !exists)
          toast("Login bana, par Supabase mein 'Confirm email' ON hai — use OFF karein warna staff login nahi kar payega.", true);
        else toast(`${v.full_name} ka login ban gaya. Login ID: ${digits}`);
        after && after();
      },
    });
  }

  function editStaff(p, after) {
    const self = p.id === me.id;
    modal({
      title: `Edit ${p.full_name}`,
      body: `<p class="small">Login ID: <b class="mono">${E(NBR.emailToLoginId(p.email))}</b> <span class="muted">(login ID change nahi hota — naya chahiye to naya staff add karein)</span></p>`,
      fields: [
        { name: "full_name", label: "Full name", required: true },
        { name: "phone", label: "Phone", type: "tel" },
        { name: "role", label: "Role", type: "select", options: [["staff", "Staff"], ["admin", "Admin"]] },
        { name: "branch", label: "Branch", list: "branchList" },
        { name: "new_password", label: "New password (reset)", type: "text", placeholder: "Khaali chhodein agar change nahi karna" },
        { name: "active", label: "Active (login allowed)", type: "checkbox" },
      ],
      values: p,
      onSubmit: async (v) => {
        if (self && (v.role !== "admin" || !v.active)) throw new Error("Aap khud ka admin access nahi hata sakte");
        const pw = v.new_password; delete v.new_password;
        const { error } = await db.from("profiles").update(v).eq("id", p.id);
        if (error) throw error;
        if (pw) {
          const r = await db.rpc("admin_set_password", { p_user: p.id, p_password: pw });
          if (r.error) throw r.error;
        }
        toast(pw ? "Saved — naya password set ho gaya" : "Saved");
        after && after();
      },
    });
  }

  // ------------------------------------------------------------- routes & prices (admin)
  async function rates(view) {
    view.innerHTML = `<div class="card"><div class="card-head"><h2>Routes</h2><button class="btn btn-sm" id="addRoute">+ Add route</button></div><div id="rList"></div></div>
      <div class="card"><div class="card-head"><div><h2>Prices</h2><p class="muted small">Website pe "Routes &amp; rates" mein dikhte hain (sirf Active).</p></div>
        <button class="btn btn-sm" id="addRate">+ Add price</button></div><div id="pList"></div></div>`;
    const routeFields = [
      { name: "name", label: "Route name", required: true, placeholder: "Kolkata – Baghmundi" },
      { name: "departure", label: "Departure", placeholder: "Daily 8 PM" },
      { name: "origin", label: "From", required: true, list: "branchList" },
      { name: "destination", label: "To", required: true, list: "branchList" },
      { name: "stops", label: "Stops (comma se alag, order mein)", full: true },
      { name: "sort", label: "Order", type: "number", value: 0 },
      { name: "active", label: "Active", type: "checkbox", value: true },
    ];
    const rateFields = () => [
      { name: "route_id", label: "Route", type: "select", options: [["", "All routes"], ...cache.routes.map((r) => [r.id, r.name])] },
      { name: "item", label: "Item", required: true, placeholder: "Carton (up to 20 kg)" },
      { name: "unit", label: "Unit", required: true, value: "per piece", placeholder: "per piece / per kg" },
      { name: "price", label: "Price (₹)", type: "number", required: true },
      { name: "active", label: "Active", type: "checkbox", value: true },
    ];
    const fixRate = (v) => { v.route_id = v.route_id ? Number(v.route_id) : null; return v; };
    const fixRoute = (v) => { v.sort = v.sort || 0; return v; };

    async function load() {
      await loadRefs();
      const [{ data: routes, error }, { data: prices, error: e2 }] = await Promise.all([
        db.from("routes").select("*").order("sort"),
        db.from("rates").select("*").order("route_id").order("price"),
      ]);
      if (error || e2) return fail(error || e2);
      const rname = (id) => (routes.find((r) => r.id === id) || {}).name || "All routes";
      $("#rList").innerHTML = routes.length ? `<div class="table-wrap"><table><thead><tr><th>Route</th><th>From → To</th><th>Stops</th><th>Departure</th><th>Status</th><th></th></tr></thead><tbody>
        ${routes.map((r) => `<tr class="${r.active ? "" : "row-off"}"><td><b>${E(r.name)}</b></td><td>${E(r.origin)} → ${E(r.destination)}</td>
          <td class="small">${E(r.stops || "")}</td><td>${E(r.departure || "")}</td><td>${r.active ? "Active" : "Off"}</td>
          <td class="actions"><button class="btn btn-sm btn-ghost" data-re="${r.id}">Edit</button><button class="icon-btn" data-rd="${r.id}">🗑</button></td></tr>`).join("")}
        </tbody></table></div>` : `<p class="muted">Koi route nahi.</p>`;
      $("#pList").innerHTML = prices.length ? `<div class="table-wrap"><table><thead><tr><th>Route</th><th>Item</th><th>Unit</th><th>Price</th><th>Updated</th><th></th></tr></thead><tbody>
        ${prices.map((p) => `<tr class="${p.active ? "" : "row-off"}"><td>${E(rname(p.route_id))}</td><td>${E(p.item)}</td><td>${E(p.unit)}</td>
          <td><form class="inline-form" data-pf="${p.id}"><input type="number" step="any" min="0" value="${E(p.price)}" style="width:110px"><button class="btn btn-sm">Save</button></form></td>
          <td class="small">${E(NBR.fmtDate(p.updated_at, false))}</td>
          <td class="actions"><button class="btn btn-sm btn-ghost" data-pe="${p.id}">Edit</button><button class="icon-btn" data-pd="${p.id}">🗑</button></td></tr>`).join("")}
        </tbody></table></div>` : `<p class="muted">Abhi koi price nahi daala. "+ Add price" se shuru karein.</p>`;

      const rById = Object.fromEntries(routes.map((r) => [r.id, r]));
      const pById = Object.fromEntries(prices.map((p) => [p.id, p]));
      $$("[data-re]", view).forEach((b) => (b.onclick = () => modal({ title: "Edit route", fields: routeFields, values: rById[b.dataset.re],
        onSubmit: async (v) => { const { error } = await db.from("routes").update(fixRoute(v)).eq("id", b.dataset.re); if (error) throw error; toast("Saved"); load(); } })));
      $$("[data-rd]", view).forEach((b) => (b.onclick = async () => {
        if (!confirmBox("Route delete karna hai? Is route ke prices bhi delete honge.")) return;
        const { error } = await db.from("routes").delete().eq("id", b.dataset.rd); if (error) return fail(error); toast("Deleted"); load();
      }));
      $$("[data-pf]", view).forEach((f) => (f.onsubmit = async (e) => {
        e.preventDefault();
        const val = $("input", f).value;
        if (val === "" || Number(val) < 0) return toast("Sahi price daalein", true);
        const { error } = await db.from("rates").update({ price: Number(val) }).eq("id", f.dataset.pf);
        if (error) return fail(error); toast("Price updated"); load();
      }));
      $$("[data-pe]", view).forEach((b) => (b.onclick = () => modal({ title: "Edit price", fields: rateFields(), values: pById[b.dataset.pe],
        onSubmit: async (v) => { const { error } = await db.from("rates").update(fixRate(v)).eq("id", b.dataset.pe); if (error) throw error; toast("Saved"); load(); } })));
      $$("[data-pd]", view).forEach((b) => (b.onclick = async () => {
        if (!confirmBox("Price delete karna hai?")) return;
        const { error } = await db.from("rates").delete().eq("id", b.dataset.pd); if (error) return fail(error); toast("Deleted"); load();
      }));
    }
    $("#addRoute").onclick = () => modal({ title: "Add route", fields: routeFields, submitText: "Add",
      onSubmit: async (v) => { const { error } = await db.from("routes").insert(fixRoute(v)); if (error) throw error; toast("Route added"); load(); } });
    $("#addRate").onclick = () => modal({ title: "Add price", fields: rateFields(), submitText: "Add",
      onSubmit: async (v) => { const { error } = await db.from("rates").insert(fixRate(v)); if (error) throw error; toast("Price added"); load(); } });
    load();
  }

  // ------------------------------------------------------------- notifications (admin)
  async function notices(view) {
    view.innerHTML = `<div class="card"><h2>Nayi notification bhejein</h2>
      <form id="nForm" class="grid-2">
        <label style="grid-column:1/-1"><span class="req">Title</span><input name="title" required maxlength="120" placeholder="e.g. Kal Sunday ko booking band rahegi"></label>
        <label style="grid-column:1/-1">Message<textarea name="body" rows="3" maxlength="1000"></textarea></label>
        <label>Kisko dikhe<select name="aud">
          <option value="all">Sabko (website + staff app)</option>
          <option value="public">Sirf customers (website)</option>
          <option value="staff">Sirf staff (portal)</option></select></label>
        <label>Kab tak dikhe (optional)<input name="exp" type="datetime-local"></label>
        <div style="grid-column:1/-1"><button class="btn" type="submit">Send notification</button></div>
      </form></div>
      <div class="card"><h2>Sab notifications</h2><div id="nList"><p class="loading">Loading…</p></div></div>`;
    const aud = { all: "Everyone", public: "Customers", staff: "Staff" };
    $("#nForm").onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      const row = { title: f.title.value.trim(), body: f.body.value.trim() || null, audience: f.aud.value,
                    expires_at: f.exp.value ? new Date(f.exp.value).toISOString() : null };
      const { error } = await db.from("notifications").insert(row);
      if (error) return fail(error);
      f.reset(); toast("Notification bhej di gayi"); load();
    };
    async function load() {
      const { data, error } = await db.from("notifications").select("*").order("created_at", { ascending: false }).limit(100);
      if (error) return fail(error);
      const box = $("#nList");
      const now = new Date().toISOString();
      box.innerHTML = data.length ? `<ul class="feed">${data.map((n) => {
        const expired = n.expires_at && n.expires_at < now;
        return `<li class="${n.active && !expired ? "" : "row-off"}" style="${n.active && !expired ? "" : "opacity:.55"}">
          <div class="card-head" style="margin:0"><div><b>${E(n.title)}</b> <span class="pill">${E(aud[n.audience])}</span>
            ${expired ? '<span class="badge badge-due">Expired</span>' : n.active ? '<span class="badge badge-done">Live</span>' : '<span class="badge badge-new">Off</span>'}
            ${n.body ? `<div class="small" style="white-space:pre-line">${E(n.body)}</div>` : ""}
            <div class="muted small">${E(NBR.fmtDate(n.created_at))}${n.expires_at ? " · till " + E(NBR.fmtDate(n.expires_at)) : ""}</div></div>
          <div class="actions" style="display:flex;gap:6px"><button class="btn btn-sm btn-outline" data-nt="${n.id}" data-a="${n.active ? 1 : 0}">${n.active ? "Turn off" : "Turn on"}</button>
            <button class="icon-btn" data-nd="${n.id}">🗑</button></div></div></li>`;
      }).join("")}</ul>` : `<p class="muted">Abhi tak koi notification nahi.</p>`;
      $$("[data-nt]", box).forEach((b) => (b.onclick = async () => {
        const { error } = await db.from("notifications").update({ active: b.dataset.a !== "1" }).eq("id", b.dataset.nt);
        if (error) return fail(error); load();
      }));
      $$("[data-nd]", box).forEach((b) => (b.onclick = async () => {
        if (!confirmBox("Notification delete karni hai?")) return;
        const { error } = await db.from("notifications").delete().eq("id", b.dataset.nd);
        if (error) return fail(error); toast("Deleted"); load();
      }));
    }
    load();
  }

  // ------------------------------------------------------------- settings (admin)
  async function settings(view) {
    const s = await NBR.settings();
    view.innerHTML = `<form class="card" id="setForm" style="max-width:640px"><h2>Website settings</h2>
      <label>Kolkata office phone<input name="phone_kolkata" type="tel" value="${E(s.phone_kolkata || "")}"></label>
      <label>Balarampur office phone<input name="phone_balarampur" type="tel" value="${E(s.phone_balarampur || "")}"></label>
      <label>Kolkata address<textarea name="address" rows="2">${E(s.address || "")}</textarea></label>
      <label>Branches (comma se alag)<textarea name="branches" rows="2">${E(s.branches || "")}</textarea></label>
      <p class="hint">Ye sab website pe turant update ho jata hai.</p>
      <button class="btn" type="submit">Save settings</button></form>`;
    $("#setForm").onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      const rows = ["phone_kolkata", "phone_balarampur", "address", "branches"].map((k) => ({ key: k, value: f[k].value.trim() }));
      const { error } = await db.from("settings").upsert(rows);
      if (error) return fail(error);
      await loadRefs();
      toast("Settings saved");
    };
  }

  boot().catch((e) => fail(e));
})();
