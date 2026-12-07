/* PagalPagal Admin Console — UI matches the app's design language. */
const $ = (id) => document.getElementById(id);
const state = { token: localStorage.getItem("pp_admin_token"), admin: null, users: [], chats: [], currentChat: null };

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
    const data = await api("/api/admin/login", { method: "POST", body: JSON.stringify({ username: $("loginEmail").value.trim(), password: $("loginPassword").value }) });
    state.token = data.token; state.admin = data.admin;
    localStorage.setItem("pp_admin_token", data.token);
    enterApp();
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
});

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
  ["overview", "users", "chats"].forEach((t) => { $("tab-" + t).hidden = t !== tab; });
  const titles = { overview: ["Overview", "A quick look at your community"], users: ["User management", "Search, block and remove members"], chats: ["Chat history", "Read conversations stored on the server"] };
  $("pageTitle").textContent = titles[tab][0]; $("pageSubtitle").textContent = titles[tab][1];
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

/* ---------- boot ---------- */
if (state.token) { api("/api/admin/session").then(() => enterApp()).catch(() => logout()); }
