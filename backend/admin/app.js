/* PagalPagal Admin Console — UI matches the app's design language. */
const $ = (id) => document.getElementById(id);
const state = { token: localStorage.getItem("pp_admin_token"), admin: null, users: [], chats: [], currentChat: null, subUser: null, subPlans: [], refundUser: null };

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {}),
    },
  });
  let payload = {};
  try { payload = await res.json(); } catch { /* empty response */ }
  if (!res.ok) {
    if (res.status === 401) { logout(); throw new Error("Your session expired. Please sign in again."); }
    const message = typeof payload.error === "string"
      ? payload.error
      : payload.error?.message || `Request failed (${res.status})`;
    throw new Error(message);
  }
  return payload;
}

function initials(name) { return (name || "?").trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase(); }
function fmtDate(v) { if (!v) return "—"; const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString(); }
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

function avatarHtml(user, cls = "avatar-sm") {
  const label = esc(initials(user?.name || user?.email || "?"));
  if (user?.avatarUrl) {
    return `<img class="${cls} avatar-img" src="${esc(user.avatarUrl)}" alt="" data-fallback="${label}">`;
  }
  return `<span class="${cls}">${label}</span>`;
}
function wireAvatars(root = document) {
  root.querySelectorAll("img[data-fallback]:not([data-wired])").forEach((img) => {
    img.dataset.wired = "1";
    img.addEventListener("error", () => {
      const span = document.createElement("span");
      span.className = img.className.replace("avatar-img", "").trim();
      span.textContent = img.dataset.fallback;
      img.replaceWith(span);
    });
  });
}

function toast(msg) { const el = $("toast"); el.textContent = msg; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 3200); }

function confirmDialog(title, text, onConfirm) {
  $("modalTitle").textContent = title; $("modalText").textContent = text; $("modal").hidden = false;
  const btn = $("modalConfirm");
  const fresh = btn.cloneNode(true); btn.replaceWith(fresh);
  fresh.onclick = async () => { $("modal").hidden = true; try { await onConfirm(); } catch (e) { toast(e.message); } };
}
$("modalCancel").onclick = () => { $("modal").hidden = true; };

/* ---------- auth ---------- */
$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("loginError"); err.hidden = true;
  try {
    const data = await api("/api/admin/login", { method: "POST", body: JSON.stringify({ email: $("loginEmail").value.trim(), password: $("loginPassword").value }) });
    state.token = data.token; state.admin = data.admin;
    localStorage.setItem("pp_admin_token", data.token);
    enterApp();
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
});

/* ---------- forgot password (email + 6-digit code) ---------- */
$("showForgot").onclick = () => {
  $("loginForm").hidden = true; $("forgotForm").hidden = false;
  $("forgotEmail").value = $("loginEmail").value || "kpintu882@gmail.com";
  $("forgotError").hidden = true; $("devCodeBox").hidden = true;
};
$("backToLogin").onclick = () => {
  $("forgotForm").hidden = true; $("loginForm").hidden = false;
  $("forgotError").hidden = true;
};
$("sendCode").onclick = async () => {
  const err = $("forgotError"); err.hidden = true;
  try {
    const data = await api("/api/admin/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email: $("forgotEmail").value.trim() }),
    });
    toast("Code sent to your admin email.");
    if (data.devCode) {
      const box = $("devCodeBox");
      box.textContent = `Dev code: ${data.devCode}`;
      box.hidden = false;
    }
  } catch (e) { err.textContent = e.message; err.hidden = false; }
};
$("doReset").onclick = async () => {
  const err = $("forgotError"); err.hidden = true;
  try {
    await api("/api/admin/reset-password", {
      method: "POST",
      body: JSON.stringify({
        email: $("forgotEmail").value.trim(),
        code: $("resetCode").value.trim(),
        newPassword: $("resetPassword").value,
      }),
    });
    toast("Password reset. Sign in with your new password.");
    $("resetCode").value = ""; $("resetPassword").value = "";
    $("forgotForm").hidden = true; $("loginForm").hidden = false;
  } catch (e) { err.textContent = e.message; err.hidden = false; }
};

function logout() {
  state.token = null; state.admin = null; localStorage.removeItem("pp_admin_token");
  $("appScreen").hidden = true; $("loginScreen").hidden = false;
}
$("logoutBtn").onclick = () => { api("/api/admin/logout", { method: "POST" }).catch(() => {}); logout(); };

async function enterApp() {
  $("loginScreen").hidden = true; $("appScreen").hidden = false;
  $("adminName").textContent = state.admin?.name || "Admin";
  $("adminEmail").textContent = state.admin?.email || "";
  $("adminAvatar").textContent = initials(state.admin?.name || "Admin");
  await Promise.all([loadOverview(), loadUsers(), loadChats()]);
}

/* ---------- navigation ---------- */
function switchTab(tab) {
  document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  ["overview", "users", "subscription", "chats", "reports", "moderation", "payments", "plans", "blocks", "settings"].forEach((t) => { $("tab-" + t).hidden = t !== tab; });
  const titles = {
    overview: ["Overview", "A quick look at your community"],
    users: ["User management", "Search, block and remove members"],
    subscription: ["Subscription", "Search a user and enable a Plus plan"],
    chats: ["Chat history", "Read conversations stored on the server"],
    reports: ["Reports", "User complaints sorted by priority"],
    moderation: ["Moderation", "Approve or reject pending photos and bios"],
    payments: ["Payments", "Transactions, refunds and manual adjustments"],
    plans: ["Plans & Promos", "Edit pricing, durations and promo codes"],
    blocks: ["Blocks & Grievances", "Who blocked whom and suspended accounts"],
    settings: ["Account settings", "Change your admin email or password"],
  };
  $("pageTitle").textContent = titles[tab][0]; $("pageSubtitle").textContent = titles[tab][1];
  const loaders = {
    subscription: loadSubscriptionTab,
    reports: loadReports, moderation: loadModeration,
    payments: async () => { if (!state.users.length) await loadUsers(); renderRefundResults(); await loadPayments(); },
    plans: loadPlans, blocks: loadBlocks,
  };
  if (loaders[tab]) loaders[tab]();
}
document.querySelectorAll(".nav-item").forEach((b) => { b.onclick = () => switchTab(b.dataset.tab); });
document.querySelectorAll("[data-goto]").forEach((b) => { b.onclick = () => switchTab(b.dataset.goto); });


/* ---------- overview ---------- */
async function loadOverview() {
  try {
    const s = await api("/api/admin/stats");
    const cards = [
      ["Total users", s.users, "♙", "var(--primary-soft)", "var(--primary-dark)"],
      ["Matches", s.matches, "♥", "var(--accent-soft)", "var(--accent)"],
      ["Messages", s.messages, "✉", "var(--violet-soft)", "var(--violet)"],
      ["Blocked users", s.blocked, "⊘", "var(--danger-soft)", "var(--danger)"],
    ];
    $("stats").innerHTML = cards.map(([label, value, icon, bg, color]) => `<div class="stat"><span class="icon" style="background:${bg};color:${color}">${icon}</span><div class="label">${label}</div><div class="value">${Number(value ?? 0).toLocaleString()}</div></div>`).join("");
  } catch (e) { toast(e.message); }
}

/* ---------- users ---------- */
async function loadUsers() {
  try {
    state.users = await api("/api/admin/users");
    renderUsers();
  } catch (e) { toast(e.message); }
}
function renderUsers() {
  const q = $("userSearch").value.trim().toLowerCase();
  const status = $("userStatus").value;
  const list = state.users.filter((u) => {
    const matchesQ = !q || `${u.name || ""} ${u.email || ""}`.toLowerCase().includes(q);
    const matchesS = status === "all" || (status === "blocked" ? !!u.blocked : !u.blocked);
    return matchesQ && matchesS;
  });
  $("usersTable").innerHTML = `<div class="table-head"><div>User</div><div>Email</div><div>Joined</div><div>Status</div><div>Actions</div></div>` +
    (list.length ? list.map((u) => `<div class="table-row">
      <div class="user-cell">${avatarHtml(u)}<div><strong>${esc(u.name || "No name")}</strong><span>${esc(u.city || "")}</span></div></div>
      <div>${esc(u.email || "—")}</div><div>${esc(fmtDate(u.createdAt))}</div>
      <div><span class="status ${u.blocked ? "blocked" : "active"}">${u.blocked ? "Blocked" : "Active"}</span></div>
      <div class="actions">
        <button class="btn soft small" data-chats="${esc(u.id)}">Chats</button>
        <button class="btn ghost small" data-block="${esc(u.id)}">${u.blocked ? "Unblock" : "Block"}</button>
        <button class="btn danger small" data-delete="${esc(u.id)}">Delete</button>
      </div></div>`).join("") : `<div class="empty">No users match this filter.</div>`);

  $("usersTable").querySelectorAll("[data-chats]").forEach((b) => { b.onclick = () => { $("chatSearch").value = b.closest(".table-row").querySelector(".user-cell strong").textContent; switchTab("chats"); }; });
  $("usersTable").querySelectorAll("[data-block]").forEach((b) => { b.onclick = () => {
    const u = state.users.find((x) => x.id === b.dataset.block); const action = u.blocked ? "unblock" : "block";
    confirmDialog(`${u.blocked ? "Unblock" : "Block"} ${u.name || "user"}?`, `${u.email} will ${u.blocked ? "be able to use PagalPagal again" : "lose access to PagalPagal"}.`, async () => {
      await api(`/api/admin/users/${encodeURIComponent(u.id)}/${action}`, { method: "POST" });
      toast(`${u.name || "User"} ${action}ed`); await loadOverview(); await loadUsers();
    });
  }; });
  $("usersTable").querySelectorAll("[data-delete]").forEach((b) => { b.onclick = () => {
    const u = state.users.find((x) => x.id === b.dataset.delete);
    confirmDialog(`Delete ${u.name || "user"}?`, `This permanently removes ${u.email}, their profile, photos, likes, matches and chat history. This cannot be undone.`, async () => {
      await api(`/api/admin/users/${encodeURIComponent(u.id)}`, { method: "DELETE" });
      toast("User deleted"); if (state.currentChat?.userA?.id === u.id || state.currentChat?.userB?.id === u.id) { state.currentChat = null; $("chatThread").innerHTML = `<div class="empty">Choose a conversation on the left.</div>`; }
      await loadOverview(); await loadUsers(); await loadChats();
    });
  }; });
  const recent = state.users.slice(0, 5);
  $("recentUsers").innerHTML = recent.length ? recent.map((u) => `<div class="row">${avatarHtml(u)}<div class="row-main"><strong>${esc(u.name || "No name")}</strong><span>${esc(u.email || "")}</span></div><span class="status ${u.blocked ? "blocked" : "active"}">${u.blocked ? "Blocked" : "Active"}</span></div>`).join("") : `<div class="empty">No users yet.</div>`;
  wireAvatars($("recentUsers")); wireAvatars($("usersTable"));
}
$("userSearch").oninput = renderUsers;
$("userStatus").onchange = renderUsers;
$("refreshUsers").onclick = async () => { await loadUsers(); toast("Users refreshed"); };

/* ---------- chats ---------- */
async function loadChats() {
  try { state.chats = await api("/api/admin/conversations"); renderChats(); } catch (e) { toast(e.message); }
}
function renderChats() {
  const q = $("chatSearch").value.trim().toLowerCase();
  const list = state.chats.filter((c) => !q || `${c.userA?.name} ${c.userA?.email} ${c.userB?.name} ${c.userB?.email} ${c.id}`.toLowerCase().includes(q));
  $("chatCount").textContent = `${list.length} thread${list.length === 1 ? "" : "s"}`;
  $("chatList").innerHTML = list.length ? list.map((c) => `<div class="chat-item" data-chat="${esc(c.id)}">${avatarHtml(c.userA)}<div><strong>${esc(c.userA?.name || "?")} ↔ ${esc(c.userB?.name || "?")}</strong><span>${esc(c.userA?.email || "")} · ${esc(c.userB?.email || "")}</span><span>${Number(c.messageCount || 0)} messages · ${esc(fmtDate(c.lastMessageAt))}</span></div></div>`).join("") : `<div class="empty">No conversations found.</div>`;
  $("chatList").querySelectorAll("[data-chat]").forEach((el) => { el.onclick = () => openChat(el.dataset.chat); });
  const recent = state.chats.slice(0, 5);
  $("recentChats").innerHTML = recent.length ? recent.map((c) => `<div class="row">${avatarHtml(c.userA)}<div class="row-main"><strong>${esc(c.userA?.name || "?")} ↔ ${esc(c.userB?.name || "?")}</strong><span>${Number(c.messageCount || 0)} messages · ${esc(fmtDate(c.lastMessageAt))}</span></div></div>`).join("") : `<div class="empty">No conversations yet.</div>`;
  wireAvatars($("chatList")); wireAvatars($("recentChats"));
}
async function openChat(id) {
  document.querySelectorAll(".chat-item").forEach((el) => el.classList.toggle("active", el.dataset.chat === id));
  try {
    const c = state.chats.find((x) => x.id === id);
    state.currentChat = c;
    $("chatThreadHead").innerHTML = `<div class="thread-head"><div class="pair-avatars">${avatarHtml(c?.userA)}${avatarHtml(c?.userB)}</div><div><h3>${esc(c?.userA?.name || "?")} ↔ ${esc(c?.userB?.name || "?")}</h3><span class="pill">${esc(c?.userA?.email || "")} · ${esc(c?.userB?.email || "")}</span></div></div>`;
    const messages = await api(`/api/admin/conversations/${encodeURIComponent(id)}/messages`);
    $("chatThread").innerHTML = messages.length ? messages.map((m) => `<div class="bubble-wrap ${m.mine ? "mine" : ""}">${avatarHtml({ name: m.senderName, avatarUrl: m.senderAvatarUrl }, "msg-avatar")}<div class="bubble ${m.mine ? "mine" : "theirs"}">${m.type === "text" ? esc(m.text) : `<em>${esc(m.type || "media")}</em>`}<span class="meta">${esc(m.senderName || "")} · ${esc(fmtDate(m.createdAt))}</span></div></div>`).join("") : `<div class="empty">No messages in this conversation.</div>`;
    wireAvatars($("chatThreadHead")); wireAvatars($("chatThread"));
    $("chatThread").scrollTop = $("chatThread").scrollHeight;
  } catch (e) { toast(e.message); }
}
$("chatSearch").oninput = renderChats;

/* -------------------------- subscription ------------------------ */
async function loadSubscriptionTab() {
  try {
    if (!state.users.length) state.users = await api("/api/admin/users");
    if (!state.subPlans.length) state.subPlans = await api("/api/admin/plans");
    $("subPlan").innerHTML = state.subPlans
      .map((p) => `<option value="${esc(p.id)}">${esc(p.label)} · ₹${p.price} · ${p.months}m</option>`)
      .join("");
    renderSubUsers();
    if (state.subUser) await loadSubCurrent();
  } catch (e) { toast(e.message); }
}
function renderSubUsers() {
  const q = $("subUserSearch").value.trim().toLowerCase();
  const list = state.users
    .filter((u) => !q || `${u.name || ""} ${u.email || ""}`.toLowerCase().includes(q))
    .slice(0, 50);
  $("subUserResults").innerHTML = list.length
    ? list.map((u) => `<div class="row">${avatarHtml(u)}<div class="row-main"><strong>${esc(u.name || "No name")}</strong><span>${esc(u.email || "")} · ${u.isPlus ? "Plus active" : "Free"}</span></div><button class="btn soft small" data-subuser="${esc(u.id)}">Select</button></div>`).join("")
    : `<div class="empty">No users found.</div>`;
  wireAvatars($("subUserResults"));
  $("subUserResults").querySelectorAll("[data-subuser]").forEach((b) => {
    b.onclick = async () => {
      state.subUser = state.users.find((u) => u.id === b.dataset.subuser);
      $("subSelected").innerHTML = `<strong>${esc(state.subUser.name)}</strong><span>${esc(state.subUser.email)} · ${state.subUser.isPlus ? "Plus active" : "Free"}</span>`;
      await loadSubCurrent();
    };
  });
}
async function loadSubCurrent() {
  if (!state.subUser) return;
  try {
    const rows = await api(`/api/admin/users/${encodeURIComponent(state.subUser.id)}/subscriptions`);
    $("subCurrent").innerHTML = rows.length
      ? rows.map((s) => `<div class="row"><span class="avatar-sm">♛</span><div class="row-main"><strong>${esc(s.plan_id)} · ${esc(s.status)}</strong><span>${esc(s.provider)} · ${esc(fmtDate(s.starts_at))} → ${esc(s.ends_at ? fmtDate(s.ends_at) : "never")}</span></div></div>`).join("")
      : `<div class="empty">No subscriptions on record for this user.</div>`;
  } catch (e) { toast(e.message); }
}
$("subUserSearch").oninput = renderSubUsers;
$("refreshSubUsers").onclick = async () => { await loadUsers(); await loadSubscriptionTab(); };
$("grantSub").onclick = async () => {
  if (!state.subUser) { toast("Select a user first."); return; }
  try {
    await api(`/api/admin/users/${encodeURIComponent(state.subUser.id)}/subscription`, {
      method: "POST",
      body: JSON.stringify({ planId: $("subPlan").value }),
    });
    toast("Subscription enabled without payment");
    await loadUsers();
    await loadSubscriptionTab();
    await loadSubCurrent();
  } catch (e) { toast(e.message); }
};

/* ---------------------------- reports ---------------------------- */
async function loadReports() {
  try {
    const status = $("reportStatus").value;
    const rows = await api(`/api/admin/reports?status=${encodeURIComponent(status)}`);
    $("reportsTable").innerHTML = rows.length ? rows.map((r) => `<div class="table-row" style="grid-template-columns:1.5fr 1fr 1fr 2fr 1fr 1fr 1.6fr;min-width:900px">
      <div><strong>#${esc(r.id.slice(0, 8))}</strong><div class="muted">${esc(fmtDate(r.created_at))}</div></div>
      <div>${esc(r.reporter_name || "?")}<div class="muted">${esc(r.reporter_email || "")}</div></div>
      <div>${esc(r.reported_name || "?")}<div class="muted">${esc(r.reported_email || "")}</div></div>
      <div><strong>${esc(r.reason)}</strong><div class="muted">${esc((r.details || "").slice(0, 90))}</div></div>
      <div><span class="status ${r.priority === "urgent" ? "blocked" : "active"}">${esc(r.priority)}</span></div>
      <div><span class="pill">${esc(r.status)}</span></div>
      <div class="actions"><button class="btn soft small" data-rreview="${esc(r.id)}">Review</button><button class="btn primary small" data-rresolve="${esc(r.id)}">Resolve</button><button class="btn ghost small" data-rdismiss="${esc(r.id)}">Dismiss</button></div>
    </div>`).join("") : `<div class="empty">No reports found.</div>`;
    const bind = (attr, statusValue) => {
      $("reportsTable").querySelectorAll(`[data-${attr}]`).forEach((b) => {
        b.onclick = async () => {
          await api(`/api/admin/reports/${encodeURIComponent(b.dataset[attr])}`, {
            method: "PATCH",
            body: JSON.stringify({ status: statusValue }),
          });
          toast(`Case marked ${statusValue}`); loadReports();
        };
      });
    };
    bind("rreview", "reviewing"); bind("rresolve", "resolved"); bind("rdismiss", "dismissed");
  } catch (e) { toast(e.message); }
}
$("reportStatus").onchange = loadReports;
$("refreshReports").onclick = loadReports;

/* --------------------------- moderation -------------------------- */
async function loadModeration() {
  try {
    const data = await api("/api/admin/moderation");
    $("photoQueueCount").textContent = `${data.photos.length} pending`;
    $("photoQueue").innerHTML = data.photos.length ? data.photos.map((p) => `<div class="row">
      ${p.url ? `<img class="avatar-sm avatar-img" src="${esc(p.url)}" alt="">` : `<span class="avatar-sm">?</span>`}
      <div class="row-main"><strong>${esc(p.owner_name || "?")}</strong><span>${esc(p.owner_email || "")} · ${esc(p.purpose)} · ${esc(fmtDate(p.created_at))}</span></div>
      <div class="actions"><button class="btn primary small" data-approve="${esc(p.id)}">Approve</button><button class="btn danger small" data-reject="${esc(p.id)}">Reject</button></div>
    </div>`).join("") : `<div class="empty">Photo queue is clear.</div>`;
    $("bioQueueCount").textContent = `${data.bios.length} pending`;
    $("bioQueue").innerHTML = data.bios.length ? data.bios.map((b) => `<div class="row">
      <span class="avatar-sm">${esc(initials(b.name))}</span>
      <div class="row-main"><strong>${esc(b.name)}</strong><span>${esc(b.email || "")} · ${esc(b.bio || "")}</span></div>
      <div class="actions"><button class="btn primary small" data-bapprove="${esc(b.id)}">Approve</button><button class="btn danger small" data-breject="${esc(b.id)}">Reject</button></div>
    </div>`).join("") : `<div class="empty">Bio queue is clear.</div>`;
    const bind = (selector, path, action) => {
      $(selector).querySelectorAll("button[data]").forEach((btn) => {
        const attr = Object.keys(btn.dataset)[0];
        btn.onclick = async () => {
          await api(`/api/admin/moderation/${path}/${encodeURIComponent(btn.dataset[attr])}`, {
            method: "PATCH", body: JSON.stringify({ action }),
          });
          toast(`${action}ed`); loadModeration();
        };
      });
    };
    bind("photoQueue", "media", "approve");
    $("photoQueue").querySelectorAll("[data-reject]").forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/admin/moderation/media/${encodeURIComponent(btn.dataset.reject)}`, { method: "PATCH", body: JSON.stringify({ action: "reject" }) });
        toast("Photo rejected"); loadModeration();
      };
    });
    $("bioQueue").querySelectorAll("[data-bapprove]").forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/admin/moderation/bio/${encodeURIComponent(btn.dataset.bapprove)}`, { method: "PATCH", body: JSON.stringify({ action: "approve" }) });
        toast("Bio approved"); loadModeration();
      };
    });
    $("bioQueue").querySelectorAll("[data-breject]").forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/admin/moderation/bio/${encodeURIComponent(btn.dataset.breject)}`, { method: "PATCH", body: JSON.stringify({ action: "reject" }) });
        toast("Bio rejected"); loadModeration();
      };
    });
  } catch (e) { toast(e.message); }
}

/* -------------------------- quick refund ------------------------ */
function renderRefundResults() {
  if (!state.users.length) return;
  const q = $("refundSearch").value.trim().toLowerCase();
  const list = state.users
    .filter((u) => !q || `${u.name || ""} ${u.email || ""}`.toLowerCase().includes(q))
    .slice(0, 20);
  if (!q) {
    $("refundSelected").innerHTML = `<div class="empty">Type a name or email to find a user.</div>`;
    return;
  }
  $("refundSelected").innerHTML = list.length
    ? list.map((u) => `<div class="row">${avatarHtml(u)}<div class="row-main"><strong>${esc(u.name || "No name")}</strong><span>${esc(u.email || "")}</span></div><button class="btn soft small" data-refunduser="${esc(u.id)}">Select</button></div>`).join("")
    : `<div class="empty">No users found.</div>`;
  wireAvatars($("refundSelected"));
  $("refundSelected").querySelectorAll("[data-refunduser]").forEach((b) => {
    b.onclick = async () => {
      state.refundUser = state.users.find((u) => u.id === b.dataset.refunduser);
      $("refundSelected").innerHTML = `<div class="row">${avatarHtml(state.refundUser)}<div class="row-main"><strong>Selected: ${esc(state.refundUser.name)}</strong><span>${esc(state.refundUser.email)}</span></div></div>`;
      wireAvatars($("refundSelected"));
      await loadRefundHistory();
    };
  });
}
async function loadRefundHistory() {
  if (!state.refundUser) return;
  try {
    const rows = await api(`/api/admin/users/${encodeURIComponent(state.refundUser.id)}/refunds`);
    $("refundHistory").innerHTML = rows.length
      ? rows.map((r) => `<div class="row"><span class="avatar-sm">₹</span><div class="row-main"><strong>Refund ${money(r.amount)}</strong><span>${esc(r.reason)} · by ${esc(r.created_by)} · ${esc(fmtDate(r.created_at))}</span></div></div>`).join("")
      : `<div class="empty">No refunds recorded for this user.</div>`;
  } catch (e) { toast(e.message); }
}
$("refundSearch").oninput = renderRefundResults;
$("issueRefund").onclick = async () => {
  if (!state.refundUser) { toast("Select a user first."); return; }
  try {
    const amount = Math.round(Number($("refundAmount").value || 0) * 100);
    await api(`/api/admin/users/${encodeURIComponent(state.refundUser.id)}/refund`, {
      method: "POST",
      body: JSON.stringify({ amount, reason: $("refundReason").value || "Manual refund by administrator" }),
    });
    toast("Refund recorded");
    $("refundAmount").value = ""; $("refundReason").value = "";
    await loadRefundHistory(); await loadPayments();
  } catch (e) { toast(e.message); }
};

/* --------------------------- payments ---------------------------- */
function money(paise) { return `₹${(Number(paise || 0) / 100).toFixed(2)}`; }
async function loadPayments() {
  try {
    const data = await api("/api/admin/transactions");
    const refunded = new Set(data.adjustments.filter((a) => a.type === "refunded").map((a) => a.checkout_id));
    $("transactionsTable").innerHTML = data.checkouts.length ? data.checkouts.map((c) => `<div class="table-row" style="grid-template-columns:1.4fr 1fr 1fr 1fr 2fr 1fr;min-width:900px">
      <div><strong>${esc(c.user_name || "?")}</strong><div class="muted">${esc(c.user_email || "")}</div></div>
      <div>${esc(c.plan_id)}<div class="muted">${esc(c.mode)}</div></div>
      <div><span class="status ${c.status === "completed" ? "active" : c.status === "failed" ? "blocked" : "active"}">${refunded.has(c.id) ? "refunded" : esc(c.status)}</span></div>
      <div>${money(c.amount)}<div class="muted">${esc(c.currency)}</div></div>
      <div class="muted">${esc(c.payment_id || c.provider_order_id || c.provider_subscription_id || "—")}</div>
      <div><button class="btn soft small" data-adjust="${esc(c.id)}">Adjust</button></div>
    </div>`).join("") : `<div class="empty">No transactions yet.</div>`;
    $("transactionsTable").querySelectorAll("[data-adjust]").forEach((b) => {
      b.onclick = async () => {
        const reason = prompt("Reason for adjustment", "Manual adjustment");
        if (!reason) return;
        const type = prompt("Type: success, pending, failed, refunded, adjustment", "adjustment");
        if (!type) return;
        await api(`/api/admin/transactions/${encodeURIComponent(b.dataset.adjust)}/adjust`, {
          method: "POST", body: JSON.stringify({ type, amount: 0, reason }),
        });
        toast("Adjustment saved"); loadPayments();
      };
    });
    $("adjustmentsTable").innerHTML = data.adjustments.length ? data.adjustments.map((a) => `<div class="row"><span class="avatar-sm">₹</span><div class="row-main"><strong>${esc(a.type)} · ${money(a.amount)}</strong><span>${esc(a.reason)} · by ${esc(a.created_by)} · ${esc(fmtDate(a.created_at))}</span></div></div>`).join("") : `<div class="empty">No manual adjustments.</div>`;
  } catch (e) { toast(e.message); }
}
$("refreshPayments").onclick = loadPayments;

/* ------------------------ plans and promos ----------------------- */
async function loadPlans() {
  try {
    const [plans, promos] = await Promise.all([api("/api/admin/plans"), api("/api/admin/promos")]);
    $("plansTable").innerHTML = `<div class="table-head"><div>Plan</div><div>Months</div><div>Price</div><div>Per month</div><div>Badge / Active</div></div>` +
      plans.map((p) => `<div class="table-row" style="grid-template-columns:1.5fr .7fr .8fr .8fr 1.4fr;min-width:700px">
        <div><strong>${esc(p.label)}</strong><div class="muted">${esc(p.id)}</div></div>
        <div>${esc(p.months)}</div>
        <div>₹<input type="number" value="${p.price}" data-price="${esc(p.id)}" style="width:80px"></div>
        <div>₹<input type="number" value="${p.per_month}" data-per="${esc(p.id)}" style="width:80px"></div>
        <div><input value="${esc(p.badge || "")}" data-badge="${esc(p.id)}" style="width:90px"> <button class="btn primary small" data-saveplan="${esc(p.id)}">Save</button></div>
      </div>`).join("");
    $("plansTable").querySelectorAll("[data-saveplan]").forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.saveplan;
        await api(`/api/admin/plans/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: JSON.stringify({
            price: Number($(`plansTable`).querySelector(`[data-price="${id}"]`).value),
            perMonth: Number($("plansTable").querySelector(`[data-per="${id}"]`).value),
            badge: $("plansTable").querySelector(`[data-badge="${id}"]`).value || null,
          }),
        });
        toast("Plan updated"); loadPlans();
      };
    });
    $("promosTable").innerHTML = `<div class="table-head"><div>Code</div><div>Discount</div><div>Uses</div><div>Status</div><div>Actions</div></div>` +
      (promos.length ? promos.map((p) => `<div class="table-row"><div><strong>${esc(p.code)}</strong></div><div>${esc(p.discount_percent)}%</div><div>${esc(p.used_count)}/${esc(p.max_uses)}</div><div><span class="status ${p.active ? "active" : "blocked"}">${p.active ? "Active" : "Off"}</span></div><div class="actions"><button class="btn ghost small" data-delpromo="${esc(p.code)}">Delete</button></div></div>`).join("") : `<div class="empty">No promo codes.</div>`);
    $("promosTable").querySelectorAll("[data-delpromo]").forEach((b) => {
      b.onclick = async () => {
        await api(`/api/admin/promos/${encodeURIComponent(b.dataset.delpromo)}`, { method: "DELETE" });
        toast("Promo deleted"); loadPlans();
      };
    });
  } catch (e) { toast(e.message); }
}
$("refreshPlans").onclick = loadPlans;
$("addPromo").onclick = async () => {
  try {
    await api("/api/admin/promos", {
      method: "POST",
      body: JSON.stringify({
        code: $("promoCode").value,
        discountPercent: Number($("promoDiscount").value),
        maxUses: Number($("promoUses").value || 0),
      }),
    });
    toast("Promo added"); $("promoCode").value = ""; $("promoDiscount").value = ""; $("promoUses").value = ""; loadPlans();
  } catch (e) { toast(e.message); }
};

/* ------------------------------ blocks --------------------------- */
async function loadBlocks() {
  try {
    const data = await api("/api/admin/blocks");
    $("blocksTable").innerHTML = `<div class="table-head"><div>Blocker</div><div>Blocked user</div><div>When</div></div>` +
      (data.length ? data.map((b) => `<div class="table-row"><div>${esc(b.blocker_name)}<div class="muted">${esc(b.blocker_email)}</div></div><div>${esc(b.blocked_name)}<div class="muted">${esc(b.blocked_email)}</div></div><div>${esc(fmtDate(b.created_at))}</div></div>`).join("") : `<div class="empty">No user blocks recorded.</div>`);
    const users = state.users.length ? state.users : await api("/api/admin/users");
    const blocked = users.filter((u) => u.blocked);
    $("adminBlocks").innerHTML = blocked.length ? blocked.map((u) => `<div class="row">${avatarHtml(u)}<div class="row-main"><strong>${esc(u.name)}</strong><span>${esc(u.email)}</span></div><button class="btn soft small" data-unblock="${esc(u.id)}">Unblock</button></div>`).join("") : `<div class="empty">No suspended accounts.</div>`;
    $("adminBlocks").querySelectorAll("[data-unblock]").forEach((b) => {
      b.onclick = async () => {
        await api(`/api/admin/users/${encodeURIComponent(b.dataset.unblock)}/unblock`, { method: "POST" });
        toast("User unblocked"); await loadUsers(); loadBlocks();
      };
    });
  } catch (e) { toast(e.message); }
}
$("refreshBlocks").onclick = loadBlocks;

/* -------------------------- account settings --------------------- */
$("changePassword").onclick = async () => {
  try {
    await api("/api/admin/account/password", {
      method: "POST",
      body: JSON.stringify({ currentPassword: $("currentPassword").value, newPassword: $("newPassword").value }),
    });
    toast("Password changed"); $("currentPassword").value = ""; $("newPassword").value = "";
  } catch (e) { toast(e.message); }
};
$("changeEmail").onclick = async () => {
  try {
    const result = await api("/api/admin/account/email", {
      method: "POST",
      body: JSON.stringify({ newEmail: $("newEmail").value, password: $("emailPassword").value }),
    });
    state.admin = result.admin;
    $("adminEmail").textContent = result.admin.email;
    toast("Admin email changed"); $("newEmail").value = ""; $("emailPassword").value = "";
  } catch (e) { toast(e.message); }
};

/* ---------- boot ---------- */
if (state.token) { api("/api/admin/session").then(() => enterApp()).catch(() => logout()); }
