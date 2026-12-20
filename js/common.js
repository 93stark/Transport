// Shared helpers for public pages and the admin/staff portal
(function () {
  const cfg = window.NBR_CONFIG || {};
  const ready = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);

  const NBR = (window.NBR = {
    ready,
    db: ready ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null,

    STATUSES: [
      ["booked", "Booked"],
      ["loaded", "Loaded"],
      ["in_transit", "In transit"],
      ["reached", "Reached branch"],
      ["delivered", "Delivered"],
      ["cancelled", "Cancelled"],
    ],

    statusLabel(s) {
      const f = NBR.STATUSES.find((x) => x[0] === s);
      return f ? f[1] : s || "—";
    },

    statusBadge(s) {
      const cls = s === "delivered" ? "done" : s === "cancelled" ? "due"
        : s === "in_transit" || s === "loaded" || s === "reached" ? "moving" : "new";
      return `<span class="badge badge-${cls}">${NBR.esc(NBR.statusLabel(s))}</span>`;
    },

    esc(v) {
      return String(v == null ? "" : v).replace(/[&<>"']/g, (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    },

    fmtDate(d, withTime = true) {
      if (!d) return "—";
      const o = { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" };
      if (withTime) Object.assign(o, { hour: "numeric", minute: "2-digit", hour12: true });
      return new Date(d).toLocaleString("en-IN", o);
    },

    ago(d) {
      if (!d) return "";
      const m = Math.round((Date.now() - new Date(d).getTime()) / 60000);
      if (m < 1) return "just now";
      if (m < 60) return m + " min ago";
      const h = Math.round(m / 60);
      if (h < 48) return h + " hr ago";
      return Math.round(h / 24) + " days ago";
    },

    money(n) {
      if (n == null || n === "") return "—";
      return "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
    },

    telHref(p) {
      const d = String(p || "").replace(/\D/g, "").slice(-10);
      return d ? "tel:+91" + d : "#";
    },

    // Staff log in with phone number; it maps to an email-style login ID
    loginIdToEmail(id) {
      id = String(id || "").trim().toLowerCase();
      if (id.includes("@")) return id;
      const dom = cfg.STAFF_EMAIL_DOMAIN || "staff.lifelineapp.in";
      // mobile number (with or without +91 / spaces) → last 10 digits
      if (/^[+\d\s-]+$/.test(id)) {
        const d = id.replace(/\D/g, "").slice(-10);
        return d ? `${d}@${dom}` : "";
      }
      // plain username like "admin"
      const u = id.replace(/[^a-z0-9._-]/g, "");
      return u ? `${u}@${dom}` : "";
    },

    emailToLoginId(email) {
      const dom = "@" + (cfg.STAFF_EMAIL_DOMAIN || "staff.lifelineapp.in");
      return email && email.endsWith(dom) ? email.slice(0, -dom.length) : email || "";
    },

    async settings() {
      if (!NBR.ready) return {};
      const { data } = await NBR.db.from("settings").select("key,value");
      const o = {};
      (data || []).forEach((r) => (o[r.key] = r.value));
      return o;
    },

    // Fill phone/address placeholders on public pages from admin settings
    async applySettings() {
      const s = await NBR.settings();
      const set = (sel, phone) => {
        if (!phone) return;
        document.querySelectorAll(sel).forEach((a) => {
          a.href = NBR.telHref(phone);
          const lbl = a.getAttribute("data-label");
          a.textContent = lbl ? lbl.replace("{p}", phone) : phone;
        });
      };
      set("[data-phone=kolkata]", s.phone_kolkata);
      set("[data-phone=balarampur]", s.phone_balarampur);
      if (s.address) document.querySelectorAll("[data-address]").forEach((e) => (e.textContent = s.address));
      return s;
    },

    async publicNotices(el) {
      if (!NBR.ready || !el) return;
      const { data } = await NBR.db.from("notifications")
        .select("id,title,body,audience,created_at")
        .in("audience", ["public", "all"]).eq("active", true)
        .order("created_at", { ascending: false }).limit(5);
      if (!data || !data.length) return;
      el.innerHTML = data.map((n) =>
        `<div class="notice"><strong>${NBR.esc(n.title)}</strong>${n.body ? `<span>${NBR.esc(n.body)}</span>` : ""}</div>`
      ).join("");
      el.hidden = false;
    },
  });
})();
