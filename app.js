/* Carnet Riftbound — données locales (localStorage) + synchro optionnelle dans un Gist GitHub privé. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const pct = (w, n) => (n ? Math.round((w / n) * 100) + " %" : "–");
  const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const fmtDate = (s) => { if (!s) return ""; const [y, m, d] = s.split("-"); return d + "/" + m + "/" + y; };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const ls = {
    get(k, f) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : f; } catch (e) { return f; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };

  const DECKS = ["Kha'Zix", "Vi (starter)", "Vex", "Ivern", "Poppy", "Diana", "Rengar"];
  const LEGENDS = ["Jinx", "Darius", "Ahri", "Lee Sin", "Yasuo", "Leona", "Teemo", "Viktor", "Miss Fortune", "Sett", "Annie", "Master Yi", "Lux", "Garen", "Volibear", "Kai'Sa", "Vi", "Vex", "Diana", "Kha'Zix", "Poppy", "Rengar", "Ivern", "Jhin", "Pyke", "Lillia", "LeBlanc"];

  /* ================= données ================= */
  const DATA_KEY = "carnet-rb-data", SYNC_KEY = "carnet-rb-sync", CHECKS_KEY = "carnet-rb-checks", DECK_KEY = "carnet-rb-lastdeck";
  const FILE = "carnet-riftbound.json";
  const empty = () => ({ version: 1, games: {}, lessons: {}, focus: null });
  let data = Object.assign(empty(), ls.get(DATA_KEY, {}));

  const alive = (coll) => Object.values(data[coll]).filter((r) => !r.deleted);
  const gamesSorted = () => alive("games").sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAt || 0) - (a.createdAt || 0));
  const lessonsSorted = () => alive("lessons").sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  function commit() { ls.set(DATA_KEY, data); renderAll(); scheduleSync(); }
  function put(coll, rec) { rec.updatedAt = Date.now(); data[coll][rec.id] = rec; commit(); }
  function remove(coll, id) { data[coll][id] = { id, deleted: true, updatedAt: Date.now() }; commit(); }

  function merge(a, b) {
    const out = empty();
    ["games", "lessons"].forEach((c) => {
      const ids = new Set([...Object.keys(a[c] || {}), ...Object.keys(b[c] || {})]);
      ids.forEach((id) => {
        const x = (a[c] || {})[id], y = (b[c] || {})[id];
        out[c][id] = !x ? y : !y ? x : ((y.updatedAt || 0) > (x.updatedAt || 0) ? y : x);
      });
    });
    const fa = a.focus, fb = b.focus;
    out.focus = !fa ? fb || null : !fb ? fa : ((fb.updatedAt || 0) > (fa.updatedAt || 0) ? fb : fa);
    return out;
  }
  function canon(d) {
    const sortObj = (o) => Object.keys(o || {}).sort().reduce((r, k) => { r[k] = o[k]; return r; }, {});
    return JSON.stringify({ version: 1, games: sortObj(d.games), lessons: sortObj(d.lessons), focus: d.focus || null });
  }

  /* ================= synchro Gist ================= */
  let sync = ls.get(SYNC_KEY, null); // { token, gistId }
  let syncing = false, again = false, timer = null;

  function setStatus(kind, text) { $("dot").className = "dot " + (kind || ""); $("statusText").textContent = text; }
  function idleStatus() { if (!sync) setStatus("", "Données sur cet appareil"); }

  async function gh(path, opts = {}) {
    const r = await fetch("https://api.github.com" + path, Object.assign({}, opts, {
      headers: Object.assign({ Accept: "application/vnd.github+json", Authorization: "Bearer " + sync.token, "X-GitHub-Api-Version": "2022-11-28" },
        opts.body ? { "Content-Type": "application/json" } : {})
    }));
    if (!r.ok) { const e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
    return r.json();
  }
  async function readGist(id) {
    const g = await gh("/gists/" + id);
    const f = g.files && g.files[FILE];
    if (!f) { const e = new Error("fichier absent"); e.status = 404; throw e; }
    const text = f.truncated ? await (await fetch(f.raw_url)).text() : f.content;
    try { return Object.assign(empty(), JSON.parse(text || "{}")); } catch (e) { return empty(); }
  }
  async function findOrCreateGist() {
    for (let page = 1; page <= 5; page++) {
      const list = await gh("/gists?per_page=100&page=" + page);
      const hit = list.find((g) => g.files && g.files[FILE]);
      if (hit) return hit.id;
      if (list.length < 100) break;
    }
    const g = await gh("/gists", { method: "POST", body: JSON.stringify({ description: "Carnet Riftbound — données de l'application", public: false, files: { [FILE]: { content: canon(data) } } }) });
    return g.id;
  }

  async function syncNow() {
    if (!sync) { idleStatus(); return; }
    if (syncing) { again = true; return; }
    if (!navigator.onLine) { setStatus("err", "Hors ligne — synchro au retour du réseau"); return; }
    syncing = true; setStatus("busy", "Synchronisation…");
    try {
      if (!sync.gistId) { sync.gistId = await findOrCreateGist(); ls.set(SYNC_KEY, sync); }
      let remote;
      try { remote = await readGist(sync.gistId); }
      catch (e) { if (e.status === 404) { sync.gistId = await findOrCreateGist(); ls.set(SYNC_KEY, sync); remote = await readGist(sync.gistId); } else throw e; }
      const merged = merge(data, remote);
      const mc = canon(merged);
      if (mc !== canon(data)) { data = merged; ls.set(DATA_KEY, data); renderAll(); }
      if (mc !== canon(remote)) await gh("/gists/" + sync.gistId, { method: "PATCH", body: JSON.stringify({ files: { [FILE]: { content: mc } } }) });
      const t = new Date();
      setStatus("ok", "Synchronisé à " + String(t.getHours()).padStart(2, "0") + ":" + String(t.getMinutes()).padStart(2, "0"));
      renderSyncInfo();
    } catch (e) {
      if (e.status === 401) setStatus("err", "Jeton GitHub refusé — vérifie les Réglages");
      else if (e.status === 403 || e.status === 404) setStatus("err", "Accès au Gist refusé — le jeton doit avoir le droit gist");
      else setStatus("err", "Synchro impossible pour l'instant, nouvel essai plus tard");
    } finally {
      syncing = false;
      if (again) { again = false; syncNow(); }
    }
  }
  function scheduleSync() { if (!sync) return; clearTimeout(timer); timer = setTimeout(syncNow, 1500); }
  window.addEventListener("online", syncNow);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncNow(); });
  $("status").addEventListener("click", () => { if (sync) syncNow(); else { location.hash = "reglages"; show("reglages"); } });

  function renderSyncInfo() {
    $("sy-info").textContent = sync
      ? "Synchro active sur cet appareil" + (sync.gistId ? " · Gist " + sync.gistId.slice(0, 8) + "…" : "") + "."
      : "Synchro désactivée : les données restent sur cet appareil.";
    $("sy-off").hidden = !sync;
  }
  $("syncForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const token = $("sy-token").value.trim();
    if (!token) { setMsg("sy-msg", "Colle d'abord ton jeton GitHub.", true); return; }
    sync = { token, gistId: null };
    try {
      const r = await fetch("https://api.github.com/gists?per_page=1", { headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + token } });
      if (!r.ok) throw Object.assign(new Error(), { status: r.status });
      ls.set(SYNC_KEY, sync); $("sy-token").value = "";
      setMsg("sy-msg", "Synchro activée. Fais la même chose sur ton autre appareil.");
      renderSyncInfo(); syncNow();
    } catch (e) {
      sync = ls.get(SYNC_KEY, null);
      setMsg("sy-msg", e.status === 401 ? "Jeton refusé par GitHub : vérifie qu'il est complet et pas expiré." : e.status ? "GitHub refuse ce jeton (code " + e.status + ") : il lui faut le droit gist." : "Impossible de joindre GitHub : vérifie ta connexion.", true);
    }
  });
  $("sy-off").addEventListener("click", () => { sync = null; try { localStorage.removeItem(SYNC_KEY); } catch (e) {} setMsg("sy-msg", "Synchro désactivée sur cet appareil. Tes données locales sont conservées."); renderSyncInfo(); idleStatus(); });

  /* ================= onglets ================= */
  const views = ["journal", "stats", "focus", "proba", "checklists", "reglages"];
  function show(v) {
    if (!views.includes(v)) v = "journal";
    views.forEach((n) => { $("view-" + n).hidden = n !== v; $("tab-" + n).setAttribute("aria-selected", String(n === v)); });
  }
  document.querySelectorAll("nav.tabs button").forEach((b) => b.addEventListener("click", () => { history.replaceState(null, "", "#" + b.dataset.view); show(b.dataset.view); }));
  window.addEventListener("hashchange", () => show(location.hash.slice(1)));
  show(location.hash.slice(1));

  function setMsg(id, text, err) { const m = $(id); m.textContent = text; m.className = "msg" + (err ? " err" : ""); if (!err && text) setTimeout(() => { if (m.textContent === text) m.textContent = ""; }, 4000); }
  function fillDatalist(id, values) { const d = $(id); d.textContent = ""; [...new Set(values)].forEach((v) => { const o = document.createElement("option"); o.value = v; d.append(o); }); }

  function confirmBtn(label, onConfirm) {
    const b = el("button", "btn ghost small", label); b.type = "button"; let armed = false, t;
    b.addEventListener("click", () => {
      if (!armed) { armed = true; b.textContent = "Confirmer ?"; t = setTimeout(() => { armed = false; b.textContent = label; }, 3000); return; }
      clearTimeout(t); onConfirm();
    });
    return b;
  }

  /* ================= journal ================= */
  let editingId = null;
  function resetForm() {
    editingId = null;
    $("g-title").textContent = "Nouvelle partie"; $("g-submit").textContent = "Enregistrer la partie"; $("g-cancel").hidden = true;
    $("g-date").value = today();
    ["g-score", "g-turn", "g-dead", "g-note", "g-opp"].forEach((id) => { $(id).value = ""; });
    $("g-cause").value = ""; $("g-res-v").checked = true; $("g-order-1").checked = true; $("g-cause").disabled = true;
    $("g-deck").value = ls.get(DECK_KEY, "");
  }
  function editGame(g) {
    editingId = g.id;
    $("g-title").textContent = "Modifier la partie"; $("g-submit").textContent = "Enregistrer les modifications"; $("g-cancel").hidden = false;
    $("g-date").value = g.date || today(); $("g-context").value = g.context || "Entraînement";
    $("g-deck").value = g.deck || ""; $("g-opp").value = g.opponent || "";
    $(g.result === "D" ? "g-res-d" : "g-res-v").checked = true; $(g.order === "2e" ? "g-order-2" : "g-order-1").checked = true;
    $("g-score").value = g.score || ""; $("g-turn").value = g.turn || ""; $("g-cause").value = g.cause || ""; $("g-cause").disabled = g.result !== "D";
    $("g-dead").value = g.dead || ""; $("g-note").value = g.note || "";
    $("gameForm").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  $("g-cancel").addEventListener("click", resetForm);
  document.querySelectorAll('input[name="g-res"]').forEach((r) => r.addEventListener("change", () => { $("g-cause").disabled = $("g-res-v").checked; }));
  $("gameForm").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const res = document.querySelector('input[name="g-res"]:checked').value;
    const prev = editingId ? data.games[editingId] : null;
    const rec = {
      id: editingId || uid(), createdAt: prev ? prev.createdAt : Date.now(),
      date: $("g-date").value || today(), context: $("g-context").value,
      deck: $("g-deck").value.trim(), opponent: $("g-opp").value.trim(), result: res,
      order: document.querySelector('input[name="g-order"]:checked').value,
      score: $("g-score").value.trim(), turn: $("g-turn").value ? Number($("g-turn").value) : null,
      cause: res === "D" ? $("g-cause").value : "", dead: $("g-dead").value.trim(), note: $("g-note").value.trim()
    };
    ls.set(DECK_KEY, rec.deck);
    put("games", rec);
    setMsg("g-msg", editingId ? "Partie modifiée." : "Partie enregistrée.");
    resetForm();
  });

  function fillDeckSelects(games) {
    const decks = [...new Set(games.map((g) => g.deck).filter(Boolean))].sort();
    ["f-deck", "s-deck"].forEach((id) => {
      const s = $(id), cur = s.value; s.textContent = ""; s.append(new Option("Tous les decks", ""));
      decks.forEach((d) => s.append(new Option(d, d))); s.value = decks.includes(cur) ? cur : "";
    });
    fillDatalist("decks", [...decks, ...DECKS]);
    fillDatalist("legends", [...LEGENDS, ...games.map((g) => g.opponent).filter(Boolean)]);
  }

  function renderGames(games) {
    const list = $("gamesList"), f = $("f-deck").value;
    const rows = games.filter((g) => !f || g.deck === f);
    list.textContent = "";
    if (!rows.length) { list.append(el("div", "empty", "Aucune partie enregistrée. Remplis le formulaire après ta prochaine partie : résultat, matchup et surtout la leçon.")); return; }
    rows.forEach((g) => {
      const item = el("div", "game");
      item.append(el("div", "res " + g.result, g.result));
      const body = el("div"); body.style.minWidth = "0";
      body.append(el("div", "title", (g.deck || "?") + " contre " + (g.opponent || "?")));
      const meta = el("div", "meta");
      [fmtDate(g.date), g.context, "joué " + g.order, g.score && "score " + g.score, g.turn && "tour décisif " + g.turn].filter(Boolean).forEach((t) => meta.append(el("span", "chip", t)));
      if (g.cause) meta.append(el("span", "chip cause", g.cause));
      body.append(meta);
      if (g.dead) body.append(el("p", "note muted", "Cartes mortes : " + g.dead));
      if (g.note) body.append(el("p", "note", g.note));
      item.append(body);
      const btns = el("div", "btns");
      const ed = el("button", "btn ghost small", "Modifier"); ed.type = "button"; ed.addEventListener("click", () => editGame(g));
      btns.append(ed, confirmBtn("Supprimer", () => { if (editingId === g.id) resetForm(); remove("games", g.id); }));
      item.append(btns);
      list.append(item);
    });
  }
  $("f-deck").addEventListener("change", () => renderGames(gamesSorted()));

  /* ================= statistiques ================= */
  function tableEmpty(tb, text, span) { const tr = el("tr"); const td = el("td", "muted", text); if (span) td.colSpan = span; tr.append(td); tb.append(tr); }
  function barCell(ratio, cls) { const td = el("td"); const bar = el("div", "bar" + (cls ? " " + cls : "")); const i = el("i"); i.style.width = Math.round(ratio * 100) + "%"; bar.append(i); td.append(bar); return td; }
  function renderStats(games) {
    const f = $("s-deck").value;
    const rows = games.filter((g) => !f || g.deck === f);
    const n = rows.length, w = rows.filter((g) => g.result === "V").length;
    $("k-games").textContent = n; $("k-wr").textContent = pct(w, n);
    const last = rows.slice(0, 20); $("k-last").textContent = pct(last.filter((g) => g.result === "V").length, last.length);
    const first = rows.filter((g) => g.order === "1er"), second = rows.filter((g) => g.order === "2e");
    $("k-order").textContent = pct(first.filter((g) => g.result === "V").length, first.length) + " / " + pct(second.filter((g) => g.result === "V").length, second.length);

    const st = $("streak"); st.textContent = "";
    rows.slice(0, 30).reverse().forEach((g) => { const s = el("span", g.result); s.title = fmtDate(g.date) + " · " + g.opponent + " · " + (g.result === "V" ? "victoire" : "défaite"); st.append(s); });
    if (!n) st.append(el("span", "hint", "Aucune partie pour l'instant."));

    const by = {};
    rows.forEach((g) => { const k = g.opponent || "?"; by[k] = by[k] || { n: 0, w: 0 }; by[k].n++; if (g.result === "V") by[k].w++; });
    const tb = $("t-matchups"); tb.textContent = "";
    Object.entries(by).sort((a, b) => b[1].n - a[1].n).forEach(([k, v]) => {
      const tr = el("tr"); tr.append(el("td", "", k), el("td", "r num", v.n), el("td", "r num", v.w + "–" + (v.n - v.w)), el("td", "r num", pct(v.w, v.n)), barCell(v.w / v.n));
      if (v.n < 5) tr.style.opacity = "0.7";
      tb.append(tr);
    });
    if (!n) tableEmpty(tb, "Les matchups apparaîtront avec tes premières parties.", 5);

    const losses = rows.filter((g) => g.result === "D"), causes = {};
    losses.forEach((g) => { const c = g.cause || "Non renseignée"; causes[c] = (causes[c] || 0) + 1; });
    const tc = $("t-causes"); tc.textContent = "";
    Object.entries(causes).sort((a, b) => b[1] - a[1]).forEach(([c, k]) => { const tr = el("tr"); tr.append(el("td", "", c), el("td", "r num", k)); const td = barCell(k / losses.length, "loss"); td.style.width = "45%"; tr.append(td); tc.append(tr); });
    if (!losses.length) tableEmpty(tc, "Pas encore de défaite enregistrée.");

    const dead = {};
    rows.forEach((g) => (g.dead || "").split(/[,;]/).map((s) => s.trim()).filter(Boolean).forEach((c) => { dead[c] = (dead[c] || 0) + 1; }));
    const td2 = $("t-dead"); td2.textContent = "";
    Object.entries(dead).sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([c, k]) => { const tr = el("tr"); tr.append(el("td", "", c), el("td", "r num", k + " fois")); td2.append(tr); });
    if (!Object.keys(dead).length) tableEmpty(td2, "Rien de noté. Ces cartes sont les premières à remplacer.");
  }
  $("s-deck").addEventListener("change", () => renderStats(gamesSorted()));

  /* ================= compétence & leçons ================= */
  const SKILLS = ["Mulligans", "Courbe d'énergie", "Timing des sorts", "Choix des champs de bataille", "Quand attaquer / bloquer", "Lire la main adverse", "Jouer autour des réponses", "Gestion des runes", "Connaître un matchup", "Vitesse de jeu en tournoi"];
  SKILLS.forEach((s) => { const b = el("button", "", s); b.type = "button"; b.addEventListener("click", () => { $("fo-skill").value = s; $("fo-goal").focus(); }); $("skillSugg").append(b); });
  function renderFocus(games) {
    const fo = data.focus;
    if (fo && fo.skill) {
      $("focusSkill").textContent = fo.skill;
      const days = fo.since ? Math.max(0, Math.round((Date.now() - fo.since) / 86400000)) : 0;
      const nb = fo.since ? games.filter((g) => (g.createdAt || 0) >= fo.since).length : 0;
      $("focusMeta").textContent = (fo.goal ? fo.goal + " · " : "") + "depuis " + days + " j · " + nb + " partie" + (nb > 1 ? "s" : "") + " depuis";
    } else { $("focusSkill").textContent = "Aucune choisie"; $("focusMeta").textContent = "Choisis une seule compétence et garde-la 1 à 2 semaines."; }
  }
  $("focusForm").addEventListener("submit", (ev) => {
    ev.preventDefault();
    data.focus = { skill: $("fo-skill").value.trim(), goal: $("fo-goal").value.trim(), since: Date.now(), updatedAt: Date.now() };
    commit(); $("fo-skill").value = ""; $("fo-goal").value = ""; setMsg("fo-msg", "Compétence du moment mise à jour.");
  });
  function renderLessons() {
    const l = $("lessonsList"); l.textContent = "";
    const rows = lessonsSorted();
    if (!rows.length) { l.append(el("div", "empty", "Aucune règle pour l'instant. Tire la première de ta prochaine défaite.")); return; }
    rows.forEach((x) => {
      const row = el("div", "lesson"); const b = el("div"); b.style.minWidth = "0";
      b.append(el("p", "", x.text));
      if (x.tag) { const meta = el("div", "meta"); meta.append(el("span", "chip", x.tag)); b.append(meta); }
      row.append(b, confirmBtn("Retirer", () => remove("lessons", x.id)));
      l.append(row);
    });
  }
  $("lessonForm").addEventListener("submit", (ev) => {
    ev.preventDefault();
    put("lessons", { id: uid(), text: $("le-text").value.trim(), tag: $("le-tag").value.trim(), createdAt: Date.now() });
    $("le-text").value = ""; $("le-tag").value = ""; setMsg("le-msg", "Règle ajoutée.");
  });

  /* ================= probabilités ================= */
  function C(n, k) { if (k < 0 || k > n) return 0; k = Math.min(k, n - k); let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r; }
  function atLeast(N, K, n, k) { if (n > N) n = N; let p = 0; for (let i = 0; i < k; i++) p += C(K, i) * C(N - K, n - i); return Math.max(0, 1 - p / C(N, n)); }
  function heat(p) { const s = el("span", "heat", Math.round(p * 100) + " %"); s.style.background = "color-mix(in srgb, var(--accent) " + Math.round(p * 38) + "%, transparent)"; return s; }
  function renderProb() {
    const N = Math.max(1, +$("p-deck").value || 40), K = Math.min(N, Math.max(0, +$("p-copies").value || 0));
    const hand = Math.max(0, +$("p-hand").value || 0), draw = Math.max(0, +$("p-draw").value || 0), extra = Math.max(0, +$("p-extra").value || 0), t1 = $("p-t1").checked;
    $("p-title").textContent = "Avec " + K + " exemplaire" + (K > 1 ? "s" : "") + " sur " + N + " cartes";
    const body = $("p-body"); body.textContent = "";
    const rows = [["Main de départ", hand + extra]];
    for (let t = 1; t <= 10; t++) rows.push(["Tour " + t, hand + extra + draw * (t1 ? t : t - 1)]);
    rows.forEach(([lab, seen]) => {
      const s = Math.min(N, seen); const tr = el("tr"); tr.append(el("td", "", lab), el("td", "p", s));
      [1, 2, 3].forEach((k) => { const td = el("td", "p"); td.append(k > K ? el("span", "muted", "—") : heat(atLeast(N, K, s, k))); tr.append(td); });
      body.append(tr);
    });
  }
  $("probForm").addEventListener("submit", (e) => e.preventDefault());
  ["p-deck", "p-copies", "p-hand", "p-draw", "p-extra", "p-t1"].forEach((id) => $(id).addEventListener("input", renderProb));

  /* ================= checklists ================= */
  const LISTS = [
    ["Avant de garder ma main", ["Ai-je un coup à jouer dans les 2 premiers tours ?", "Ma main suit-elle le plan de jeu contre ce matchup ?", "Ai-je assez de runes / d'énergie pour mes cartes ?", "Que garderait un bon joueur de ce deck ?"]],
    ["Après chaque partie (5 min)", ["Noter la partie dans le Journal", "À quel tour la partie s'est-elle décidée ?", "Quelle autre ligne de jeu existait ?", "Erreur, pioche ou matchup ? (honnêtement)", "Une règle à ajouter dans « Mes règles de jeu » ?"]],
    ["Bilan de la semaine", ["Relire les leçons de la semaine", "Ai-je travaillé ma compétence du moment ?", "Garder ou changer la compétence ?", "Regarder une partie d'un bon joueur en jouant « avant lui »"]],
    ["Bilan du mois", ["Taux de victoire par matchup : quel est mon pire ?", "Cause de défaite n°1 → prochaine compétence", "Cartes mortes récurrentes → changer le deck (une carte à la fois)", "Lire les decklists gagnantes du mois", "Fixer le budget cartes du mois suivant"]],
    ["Avant un tournoi", ["Deck vérifié : 40 cartes, 12 runes, 3 champs de bataille", "Relire « Mes règles de jeu »", "Plan contre les 4-5 decks du méta", "Protège-cartes, dés/jetons, papier et stylo", "Eau, repas, sommeil : un tournoi dure 8 à 10 h"]],
    ["Pendant un tournoi", ["Noter le deck adverse après chaque ronde", "Prendre 1 min entre les rondes pour respirer, pas pour ruminer", "Appeler un arbitre au moindre doute de règle", "Noter les tours où j'ai hésité plus de 10 secondes"]]
  ];
  const checked = ls.get(CHECKS_KEY, {});
  function renderChecks() {
    const root = $("checks"); root.textContent = "";
    LISTS.forEach(([title, items], li) => {
      const box = el("div", "box"); box.append(el("h3", "", title)); const ul = el("ul");
      items.forEach((txt, ii) => {
        const key = li + "-" + ii; const lab = el("label"); const cb = el("input"); cb.type = "checkbox"; cb.id = "chk-" + key; cb.checked = !!checked[key];
        cb.addEventListener("change", () => { checked[key] = cb.checked; ls.set(CHECKS_KEY, checked); });
        lab.append(cb, el("span", "", txt)); const item = el("li"); item.append(lab); ul.append(item);
      });
      box.append(ul); root.append(box);
    });
  }
  $("resetChecks").addEventListener("click", () => { Object.keys(checked).forEach((k) => delete checked[k]); ls.set(CHECKS_KEY, checked); renderChecks(); });

  /* ================= export / import ================= */
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = el("a"); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $("ex-csv").addEventListener("click", () => {
    const cols = [["date", "Date"], ["context", "Contexte"], ["deck", "Mon deck"], ["opponent", "Adversaire"], ["result", "Résultat"], ["order", "Ordre"], ["score", "Score"], ["turn", "Tour décisif"], ["cause", "Cause défaite"], ["dead", "Cartes mortes"], ["note", "Leçon"]];
    const q = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
    const lines = [cols.map((c) => q(c[1])).join(";")].concat(gamesSorted().map((g) => cols.map((c) => q(g[c[0]])).join(";")));
    download("carnet-riftbound-" + today() + ".csv", "﻿" + lines.join("\r\n"), "text/csv;charset=utf-8");
  });
  $("ex-json").addEventListener("click", () => download("carnet-riftbound-" + today() + ".json", canon(data), "application/json"));
  $("im-json").addEventListener("change", async (ev) => {
    const f = ev.target.files && ev.target.files[0]; if (!f) return;
    try {
      const incoming = Object.assign(empty(), JSON.parse(await f.text()));
      if (typeof incoming.games !== "object" || typeof incoming.lessons !== "object") throw new Error();
      const before = alive("games").length;
      data = merge(data, incoming); commit();
      setMsg("im-msg", "Import terminé : " + (alive("games").length - before) + " partie(s) ajoutée(s).");
    } catch (e) { setMsg("im-msg", "Ce fichier n'est pas un carnet exporté depuis l'application.", true); }
    ev.target.value = "";
  });

  /* ================= rendu ================= */
  function renderAll() {
    const games = gamesSorted();
    fillDeckSelects(games); renderGames(games); renderStats(games); renderFocus(games); renderLessons();
  }
  resetForm(); renderAll(); renderProb(); renderChecks(); renderSyncInfo(); idleStatus();
  syncNow();

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
