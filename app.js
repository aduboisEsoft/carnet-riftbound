/* Rift Recap — données locales (localStorage) + synchro optionnelle par compte Supabase. */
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
  const DATA_KEY = "carnet-rb-data", CHECKS_KEY = "carnet-rb-checks", DECK_KEY = "carnet-rb-lastdeck";
  const empty = () => ({ version: 1, games: {}, lessons: {}, focus: null });
  let data = Object.assign(empty(), ls.get(DATA_KEY, {}));

  const alive = (coll) => Object.values(data[coll]).filter((r) => !r.deleted);
  const gamesSorted = () => alive("games").sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAt || 0) - (a.createdAt || 0));
  const lessonsSorted = () => alive("lessons").sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  function commit() { ls.set(DATA_KEY, data); renderAll(); scheduleSync(); }
  function put(coll, rec) { rec.updatedAt = Date.now(); data[coll][rec.id] = rec; markDirty(coll, rec.id); commit(); }
  function remove(coll, id) { data[coll][id] = { id, deleted: true, updatedAt: Date.now() }; markDirty(coll, id); commit(); }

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

  /* ================= compte et synchro Supabase ================= */
  const SB_URL = "https://urvebfhiexvaivutnkht.supabase.co";
  const SB_KEY = "sb_publishable_krNKqKDe7GAorgRxfUoHjw_Gwjm0QI3"; // clé publique : faite pour être dans le navigateur, la sécurité vient des règles RLS
  const CLOUD_KEY = "carnet-rb-cloud"; // { userId, lastSeen, dirty: { "games:<id>": true } }
  const sb = window.supabase && SB_KEY.indexOf("__") !== 0
    ? window.supabase.createClient(SB_URL, SB_KEY, { auth: { flowType: "implicit", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
    : null;
  let session = null, cloud = ls.get(CLOUD_KEY, null);
  let syncing = false, again = false, timer = null;
  try { localStorage.removeItem("carnet-rb-sync"); } catch (e) {} // ancienne synchro par Gist

  const entryOf = (key) => { const p = key.indexOf(":"), kind = key.slice(0, p), id = key.slice(p + 1); return { kind, id, rec: kind === "focus" ? data.focus : data[kind] && data[kind][id] }; };
  function markDirty(kind, id) { if (!cloud) return; cloud.dirty[kind + ":" + id] = true; ls.set(CLOUD_KEY, cloud); }
  function markAllDirty() {
    if (!cloud) return;
    ["games", "lessons"].forEach((c) => Object.keys(data[c]).forEach((id) => { cloud.dirty[c + ":" + id] = true; }));
    if (data.focus) cloud.dirty["focus:focus"] = true;
    ls.set(CLOUD_KEY, cloud);
  }

  function setStatus(kind, text) { $("dot").className = "dot " + (kind || ""); $("statusText").textContent = text; }
  function idleStatus() { if (!session) setStatus("", sb ? "Données sur cet appareil" : "Données sur cet appareil (synchro indisponible)"); }
  const isoMinus = (iso, ms) => new Date(Date.parse(String(iso).replace(/(\.\d{3})\d+/, "$1")) - ms).toISOString();

  async function pull(c) {
    // Lignes modifiées sur le serveur depuis la dernière synchro (avec une marge d'une minute, sans risque : la fusion est idempotente).
    const since = c.lastSeen ? isoMinus(c.lastSeen, 60000) : null, rows = [];
    for (let from = 0; ; from += 1000) {
      let q = sb.from("entries").select("kind,id,data,synced_at").order("synced_at", { ascending: true }).range(from, from + 999);
      if (since) q = q.gt("synced_at", since);
      const { data: page, error } = await q;
      if (error) throw error;
      rows.push(...page);
      if (page.length < 1000) break;
    }
    return rows;
  }

  async function syncNow() {
    if (!sb || !session || !cloud) { idleStatus(); return; }
    if (syncing) { again = true; return; }
    if (!navigator.onLine) { setStatus("err", "Hors ligne — synchro au retour du réseau"); return; }
    const c = cloud;
    syncing = true; setStatus("busy", "Synchronisation…");
    try {
      // 1. Recevoir et fusionner (l'entrée la plus récente gagne, les suppressions sont des marqueurs).
      const rows = await pull(c);
      const remote = empty(); let seen = c.lastSeen;
      rows.forEach((r) => {
        if (r.kind === "focus") remote.focus = r.data; else if (remote[r.kind]) remote[r.kind][r.id] = r.data;
        if (!seen || r.synced_at > seen) seen = r.synced_at;
      });
      const merged = merge(data, remote);
      if (canon(merged) !== canon(data)) { data = merged; ls.set(DATA_KEY, data); renderAll(); }

      // 2. Envoyer ce qui a changé ici. Le serveur ignore une version plus ancienne que la sienne.
      const keys = Object.keys(c.dirty);
      for (let i = 0; i < keys.length; i += 200) {
        const sent = {};
        const batch = keys.slice(i, i + 200).map((k) => {
          const { kind, id, rec } = entryOf(k);
          if (!rec) return null;
          sent[k] = rec.updatedAt || 0;
          return { kind, id, data: rec, updated_at: rec.updatedAt || 0 };
        }).filter(Boolean);
        if (batch.length) { const { error } = await sb.rpc("push_entries", { rows: batch }); if (error) throw error; }
        // On ne retire de la file que les entrées non modifiées pendant l'envoi.
        keys.slice(i, i + 200).forEach((k) => { const { rec } = entryOf(k); if (!rec || (rec.updatedAt || 0) === sent[k]) delete c.dirty[k]; });
      }
      if (cloud === c) { c.lastSeen = seen; ls.set(CLOUD_KEY, c); }
      const t = new Date();
      setStatus("ok", "Synchronisé à " + String(t.getHours()).padStart(2, "0") + ":" + String(t.getMinutes()).padStart(2, "0"));
    } catch (e) {
      setStatus("err", e && (e.status === 401 || e.code === "PGRST301") ? "Session expirée — reconnecte-toi dans les Réglages" : "Synchro impossible pour l'instant, nouvel essai plus tard");
    } finally {
      syncing = false;
      if (again) { again = false; syncNow(); }
    }
  }
  function scheduleSync() { if (!session) return; clearTimeout(timer); timer = setTimeout(syncNow, 1500); }
  window.addEventListener("online", syncNow);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncNow(); });
  $("status").addEventListener("click", () => { if (session) syncNow(); else { location.hash = "reglages"; show("reglages"); } });

  /* ---- écran de connexion ou application ---- */
  const GUEST_KEY = "carnet-rb-guest";
  // Lien de l'e-mail : https://riftrecap.com/?token_hash=…&type=… (lien sur notre domaine, mieux vu des filtres anti-spam).
  const linkParams = new URLSearchParams(location.search);
  let authReady = !sb, wantLogin = false, linkPending = !!sb && linkParams.has("token_hash");
  function route() {
    if (!authReady || linkPending) return; // on attend de savoir si une session existe, pour ne pas faire clignoter l'écran de connexion
    const login = !!sb && !session && (wantLogin || !ls.get(GUEST_KEY, false));
    $("login").hidden = !login; $("app").hidden = login;
    document.documentElement.classList.remove("booting");
    if (login) window.scrollTo(0, 0);
  }
  function loginMsg(text, err) { const m = $("lg-msg"); m.textContent = text; m.className = "msg" + (err ? " err" : ""); }
  $("lg-guest").addEventListener("click", () => { ls.set(GUEST_KEY, true); wantLogin = false; loginMsg(""); route(); });
  $("au-open-login").addEventListener("click", () => { wantLogin = true; route(); });

  function renderSyncInfo() {
    const on = !!session;
    $("au-in").hidden = !on; $("au-anon").hidden = on || !sb;
    if (on) {
      const m = session.user.user_metadata || {}, name = m.full_name || m.name || m.user_name || "";
      $("au-who").textContent = name && session.user.email ? name + " (" + session.user.email + ")" : name || session.user.email || "compte connecté";
    }
    $("au-info").textContent = !sb
      ? "La synchro n'est pas disponible (connexion au serveur impossible au démarrage). Tes données restent sur cet appareil."
      : on ? "Ton carnet est enregistré sur ton compte et sur cet appareil." : "";
  }
  if (sb) {
    sb.auth.onAuthStateChange((event, s) => {
      session = s;
      // Hors du rappel : supabase-js déconseille d'appeler ses méthodes depuis onAuthStateChange.
      setTimeout(() => {
        if (s && (!cloud || cloud.userId !== s.user.id)) { cloud = { userId: s.user.id, lastSeen: null, dirty: {} }; markAllDirty(); }
        if (s) { wantLogin = false; try { localStorage.removeItem(GUEST_KEY); } catch (e) {} }
        if (!s && event === "SIGNED_OUT") { cloud = null; try { localStorage.removeItem(CLOUD_KEY); } catch (e) {} }
        authReady = true;
        renderSyncInfo(); route();
        if (s) syncNow(); else idleStatus();
      }, 0);
    });
  }
  if (linkPending) {
    const token_hash = linkParams.get("token_hash"), type = linkParams.get("type") || "email";
    history.replaceState(null, "", location.pathname + location.hash); // le jeton ne reste ni dans la barre d'adresse ni dans l'historique
    sb.auth.verifyOtp({ token_hash, type }).then(({ error }) => {
      linkPending = false;
      if (error) wantLogin = true, loginMsg("Ce lien a expiré ou a déjà servi. Redemande un code ci-dessous.", true);
      route();
    });
  }
  // Boutons Google / Discord : affichés seulement si le fournisseur est activé dans Supabase.
  if (sb) {
    fetch(SB_URL + "/auth/v1/settings", { headers: { apikey: SB_KEY } }).then((r) => (r.ok ? r.json() : null)).then((s) => {
      const ext = (s && s.external) || {};
      let any = false;
      document.querySelectorAll(".oauth-btn").forEach((b) => { b.hidden = !ext[b.dataset.provider]; if (!b.hidden) any = true; });
      $("au-oauth").hidden = !any;
    }).catch(() => {});
  }
  document.querySelectorAll(".oauth-btn").forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true; loginMsg("");
    const { error } = await sb.auth.signInWithOAuth({ provider: b.dataset.provider, options: { redirectTo: location.origin + location.pathname } });
    if (error) { b.disabled = false; loginMsg("Connexion impossible : " + error.message, true); }
  }));
  let pendingEmail = "";
  $("au-emailForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const email = $("au-email").value.trim(), btn = $("au-send");
    if (!email) return;
    btn.disabled = true;
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
    btn.disabled = false;
    if (error) { loginMsg(error.status === 429 ? "Trop de demandes : attends quelques minutes avant de redemander un e-mail." : "Envoi impossible : " + error.message, true); return; }
    pendingEmail = email;
    $("au-emailForm").hidden = true; $("au-codeForm").hidden = false; $("au-code").value = "";
    loginMsg("E-mail envoyé à " + email + " : saisis le code à 6 chiffres, ou ouvre le bouton de l'e-mail sur cet appareil. Regarde aussi dans les indésirables.");
  });
  $("au-codeForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const token = $("au-code").value.replace(/\s/g, "");
    const { error } = await sb.auth.verifyOtp({ email: pendingEmail, token, type: "email" });
    if (error) { loginMsg("Code refusé : il est peut-être expiré ou incomplet. Redemande un e-mail.", true); return; }
    $("au-codeForm").hidden = true; $("au-emailForm").hidden = false; loginMsg("");
  });
  $("au-back").addEventListener("click", () => { $("au-codeForm").hidden = true; $("au-emailForm").hidden = false; loginMsg(""); });
  $("au-sync").addEventListener("click", syncNow);
  $("del-confirm").addEventListener("input", () => { $("del-go").disabled = $("del-confirm").value.trim().toUpperCase() !== "SUPPRIMER"; });
  $("del-go").addEventListener("click", async () => {
    const btn = $("del-go"), m = $("del-msg");
    btn.disabled = true; m.className = "msg"; m.textContent = "Suppression en cours…";
    const { error } = await sb.rpc("delete_my_account");
    if (error) { btn.disabled = false; m.className = "msg err"; m.textContent = "Suppression impossible pour l'instant (" + error.message + "). Réessaie plus tard."; return; }
    clearTimeout(timer);
    if ($("del-local").checked) { data = empty(); ls.set(DATA_KEY, data); try { localStorage.removeItem(DECK_KEY); } catch (e) {} renderAll(); }
    cloud = null; try { localStorage.removeItem(CLOUD_KEY); } catch (e) {}
    $("del-confirm").value = ""; m.textContent = "";
    await sb.auth.signOut({ scope: "local" }).catch(() => {});
    loginMsg("Ton compte et ton carnet en ligne ont été supprimés.");
  });
  $("au-logout").addEventListener("click", async () => {
    await sb.auth.signOut({ scope: "local" });
    loginMsg("Déconnecté. Ton carnet reste sur cet appareil.");
  });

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
  /* Une entrée « games » est soit une partie simple (type absent ou "simple", champs de la partie à plat),
     soit un BO3 (type "bo3") : champs du match + games[] = ses manches { result, order, score, turn, cause, dead }. */
  const CAUSES = ["Erreur de jeu", "Mulligan", "Règle mal connue", "Pioche", "Matchup défavorable", "Construction du deck"];
  const isBo3 = (g) => g.type === "bo3";
  function matchScore(g) {
    const r = g.games || [], w = r.filter((m) => m.result === "V").length, l = r.filter((m) => m.result === "D").length;
    return { w, l, res: w >= 2 ? "V" : l >= 2 ? "D" : "N", label: w + "–" + l };
  }
  // Toutes les parties jouées : chaque partie simple et chaque manche de BO3 (avec les infos de son match).
  function plays(entries, newestFirst) {
    return entries.flatMap((g) => {
      if (!isBo3(g)) return [g];
      const s = matchScore(g);
      const r = (g.games || []).map((m, i) => Object.assign({}, m, {
        id: g.id + "#" + (i + 1), type: "bo3", date: g.date, context: g.context, deck: g.deck, opponent: g.opponent,
        createdAt: g.createdAt, note: i === 0 ? g.note : "", match: s.label, round: i + 1
      }));
      return newestFirst ? r.reverse() : r;
    });
  }

  let editingId = null, roundSeq = 0;
  const fmtNow = () => ($("g-fmt-bo3").checked ? "bo3" : "simple");
  const defaultFmt = () => (["Tournoi", "Boutique"].includes($("g-context").value) ? "bo3" : "simple");
  // Bloc de saisie d'une partie (ou d'une manche). optional : la manche peut être « pas jouée ».
  function roundBlock(label, r, optional) {
    const n = ++roundSeq, b = el("div", "round stack");
    const opt = (v, t) => '<label><input type="radio" name="r' + n + '-res" value="' + v + '"><span>' + t + "</span></label>";
    b.innerHTML = (label ? '<div class="round-h">' + label + "</div>" : "") +
      '<div class="' + (optional ? "stack" : "row2") + '"><div class="stack tight"><span class="hint strong">Résultat</span><div class="seg">' +
      (optional ? opt("", "Pas jouée") : "") + opt("V", "Victoire") + opt("D", "Défaite") + "</div></div>" +
      '<div class="stack tight r-detail"><span class="hint strong">J\'ai joué</span><div class="seg">' +
      '<label><input type="radio" name="r' + n + '-order" value="1er"><span>1er</span></label>' +
      '<label><input type="radio" name="r' + n + '-order" value="2e"><span>2e</span></label></div></div></div>' +
      '<div class="row2 r-detail"><label>Score (moi–adv.)<input class="r-score" placeholder="8–5"></label>' +
      '<label>Tour décisif<input type="number" class="r-turn" min="1" max="30" placeholder="5"></label></div>' +
      '<label class="r-detail">Cause de la défaite<select class="r-cause"><option value="">—</option>' + CAUSES.map((c) => "<option>" + c + "</option>").join("") + "</select></label>" +
      '<label class="r-detail">Cartes mortes en main<input class="r-dead" placeholder="Existential Dread, Stare Down"></label>';
    const res = r.result != null ? r.result : optional ? "" : "V";
    b.querySelectorAll('input[name="r' + n + '-res"]').forEach((i) => { i.checked = i.value === res; });
    b.querySelectorAll('input[name="r' + n + '-order"]').forEach((i) => { i.checked = i.value === (r.order === "2e" ? "2e" : "1er"); });
    b.querySelector(".r-score").value = r.score || ""; b.querySelector(".r-turn").value = r.turn || "";
    b.querySelector(".r-cause").value = r.cause || ""; b.querySelector(".r-dead").value = r.dead || "";
    return b;
  }
  function readRound(b) {
    const res = (b.querySelector('input[name$="-res"]:checked') || {}).value || "";
    const turn = b.querySelector(".r-turn").value;
    return {
      result: res, order: (b.querySelector('input[name$="-order"]:checked') || {}).value || "1er",
      score: b.querySelector(".r-score").value.trim(), turn: turn ? Number(turn) : null,
      cause: res === "D" ? b.querySelector(".r-cause").value : "", dead: b.querySelector(".r-dead").value.trim()
    };
  }
  // Manches saisies, dans l'ordre, jusqu'à la première « pas jouée ».
  function readRounds() {
    const out = [];
    for (const b of $("g-rounds").children) { if (b.hidden) break; const r = readRound(b); if (!r.result) break; out.push(r); }
    return out;
  }
  function renderRounds(fmt, list) {
    $("g-fmt-" + fmt).checked = true;
    const box = $("g-rounds"); box.textContent = "";
    if (fmt === "bo3") for (let i = 0; i < 3; i++) box.append(roundBlock("Manche " + (i + 1), list[i] || {}, i > 0));
    else box.append(roundBlock(null, list[0] || {}, false));
    updateRounds();
  }
  function updateRounds() {
    const blocks = [...$("g-rounds").children], bo3 = fmtNow() === "bo3";
    if (bo3) {
      const r = blocks.slice(0, 2).map((b) => readRound(b).result);
      blocks[2].hidden = !(r.includes("V") && r.includes("D")); // la belle seulement à 1-1
    }
    blocks.forEach((b) => {
      const res = readRound(b).result;
      b.classList.toggle("unplayed", !res);
      b.querySelector(".r-cause").disabled = res !== "D";
    });
    const sc = $("g-bo3-score");
    if (bo3) {
      const s = matchScore({ games: readRounds() });
      sc.textContent = "Match : " + s.label + (s.res === "V" ? " · gagné" : s.res === "D" ? " · perdu" : " · en cours (ou nul au temps)");
    }
    sc.hidden = !bo3;
    $("g-submit").textContent = editingId ? "Enregistrer les modifications" : bo3 ? "Enregistrer le BO3" : "Enregistrer la partie";
  }
  $("g-rounds").addEventListener("change", updateRounds);
  document.querySelectorAll('input[name="g-fmt"]').forEach((i) => i.addEventListener("change", () => renderRounds(fmtNow(), readRounds())));
  $("g-context").addEventListener("change", () => { if (!editingId && fmtNow() !== defaultFmt()) renderRounds(defaultFmt(), readRounds()); });

  function resetForm() {
    editingId = null;
    $("g-title").textContent = "Nouvelle partie"; $("g-cancel").hidden = true;
    $("g-date").value = today();
    ["g-note", "g-opp"].forEach((id) => { $(id).value = ""; });
    $("g-deck").value = ls.get(DECK_KEY, "");
    renderRounds(defaultFmt(), []);
  }
  function editGame(g) {
    editingId = g.id;
    $("g-title").textContent = isBo3(g) ? "Modifier le BO3" : "Modifier la partie"; $("g-cancel").hidden = false;
    $("g-date").value = g.date || today(); $("g-context").value = g.context || "Entraînement";
    $("g-deck").value = g.deck || ""; $("g-opp").value = g.opponent || ""; $("g-note").value = g.note || "";
    renderRounds(isBo3(g) ? "bo3" : "simple", isBo3(g) ? g.games || [] : [g]);
    $("gameForm").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  $("g-cancel").addEventListener("click", resetForm);
  $("gameForm").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const prev = editingId ? data.games[editingId] : null, fmt = fmtNow(), rounds = readRounds();
    if (!rounds.length) { setMsg("g-msg", "Indique le résultat de la première manche.", true); return; }
    const rec = Object.assign({
      id: editingId || uid(), createdAt: prev ? prev.createdAt : Date.now(), type: fmt,
      date: $("g-date").value || today(), context: $("g-context").value,
      deck: $("g-deck").value.trim(), opponent: $("g-opp").value.trim(), note: $("g-note").value.trim()
    }, fmt === "bo3" ? { games: rounds } : rounds[0]);
    ls.set(DECK_KEY, rec.deck);
    put("games", rec);
    setMsg("g-msg", editingId ? (fmt === "bo3" ? "BO3 modifié." : "Partie modifiée.") : fmt === "bo3" ? "BO3 enregistré." : "Partie enregistrée.");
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
      const item = el("div", "game"), bo3 = isBo3(g), s = bo3 ? matchScore(g) : null;
      item.append(bo3 ? el("div", "res " + s.res, s.label) : el("div", "res " + g.result, g.result));
      const body = el("div"); body.style.minWidth = "0";
      body.append(el("div", "title", (g.deck || "?") + " contre " + (g.opponent || "?")));
      const meta = el("div", "meta");
      if (bo3) {
        [fmtDate(g.date), g.context, "BO3", s.res === "N" && "inachevé"].filter(Boolean).forEach((t) => meta.append(el("span", "chip", t)));
        body.append(meta);
        const list = el("div", "rounds");
        (g.games || []).forEach((m, i) => {
          const line = el("div", "rline");
          line.append(el("span", "res mini " + m.result, m.result));
          const txt = el("div", "meta");
          ["Manche " + (i + 1), "joué " + m.order, m.score && "score " + m.score, m.turn && "tour décisif " + m.turn].filter(Boolean).forEach((t) => txt.append(el("span", "chip", t)));
          if (m.cause) txt.append(el("span", "chip cause", m.cause));
          line.append(txt);
          list.append(line);
          if (m.dead) list.append(el("p", "note muted", "Cartes mortes (manche " + (i + 1) + ") : " + m.dead));
        });
        body.append(list);
      } else {
        [fmtDate(g.date), g.context, "joué " + g.order, g.score && "score " + g.score, g.turn && "tour décisif " + g.turn].filter(Boolean).forEach((t) => meta.append(el("span", "chip", t)));
        if (g.cause) meta.append(el("span", "chip cause", g.cause));
        body.append(meta);
      }
      if (!bo3 && g.dead) body.append(el("p", "note muted", "Cartes mortes : " + g.dead));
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
    const sel = games.filter((g) => !f || g.deck === f), rows = plays(sel, true);
    const n = rows.length, w = rows.filter((g) => g.result === "V").length;
    const bo3s = sel.filter(isBo3), done = bo3s.map(matchScore).filter((s) => s.res !== "N"), mw = done.filter((s) => s.res === "V").length;
    $("k-bo3-box").hidden = !bo3s.length;
    $("k-bo3").textContent = pct(mw, done.length);
    $("k-bo3-l").textContent = "BO3 gagnés (" + mw + " sur " + done.length + ")";
    $("k-games").textContent = n; $("k-wr").textContent = pct(w, n);
    const last = rows.slice(0, 20); $("k-last").textContent = pct(last.filter((g) => g.result === "V").length, last.length);
    const first = rows.filter((g) => g.order === "1er"), second = rows.filter((g) => g.order === "2e");
    $("k-order").textContent = pct(first.filter((g) => g.result === "V").length, first.length) + " / " + pct(second.filter((g) => g.result === "V").length, second.length);

    const st = $("streak"); st.textContent = "";
    rows.slice(0, 30).reverse().forEach((g) => { const s = el("span", g.result); s.title = fmtDate(g.date) + " · " + g.opponent + " · " + (g.result === "V" ? "victoire" : "défaite"); st.append(s); });
    if (!n) st.append(el("span", "hint", "Aucune partie pour l'instant."));

    const by = {};
    const opp = (k) => (by[k] = by[k] || { n: 0, w: 0, mw: 0, ml: 0 });
    rows.forEach((g) => { const v = opp(g.opponent || "?"); v.n++; if (g.result === "V") v.w++; });
    bo3s.forEach((g) => { const s = matchScore(g), v = opp(g.opponent || "?"); if (s.res === "V") v.mw++; if (s.res === "D") v.ml++; });
    const tb = $("t-matchups"); tb.textContent = "";
    Object.entries(by).sort((a, b) => b[1].n - a[1].n).forEach(([k, v]) => {
      const tr = el("tr"); tr.append(el("td", "", k), el("td", "r num", v.n), el("td", "r num", v.w + "–" + (v.n - v.w)), el("td", "r num", pct(v.w, v.n)), el("td", "r num", v.mw + v.ml ? v.mw + "–" + v.ml : "–"), barCell(v.w / v.n));
      if (v.n < 5) tr.style.opacity = "0.7";
      tb.append(tr);
    });
    if (!n) tableEmpty(tb, "Les matchups apparaîtront avec tes premières parties.", 6);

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
    markDirty("focus", "focus"); commit(); $("fo-skill").value = ""; $("fo-goal").value = ""; setMsg("fo-msg", "Compétence du moment mise à jour.");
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
    const cols = [["date", "Date"], ["context", "Contexte"], [(g) => (g.type === "bo3" ? "BO3" : "Partie simple"), "Type"], ["match", "Match"], ["round", "Manche"],
      ["deck", "Mon deck"], ["opponent", "Adversaire"], ["result", "Résultat"], ["order", "Ordre"], ["score", "Score"], ["turn", "Tour décisif"], ["cause", "Cause défaite"], ["dead", "Cartes mortes"], ["note", "Leçon"]];
    const q = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
    const val = (g, k) => (typeof k === "function" ? k(g) : g[k]);
    const lines = [cols.map((c) => q(c[1])).join(";")].concat(plays(gamesSorted(), false).map((g) => cols.map((c) => q(val(g, c[0]))).join(";")));
    download("rift-recap-" + today() + ".csv", "﻿" + lines.join("\r\n"), "text/csv;charset=utf-8");
  });
  $("ex-json").addEventListener("click", () => download("rift-recap-" + today() + ".json", canon(data), "application/json"));
  $("im-json").addEventListener("change", async (ev) => {
    const f = ev.target.files && ev.target.files[0]; if (!f) return;
    try {
      const incoming = Object.assign(empty(), JSON.parse(await f.text()));
      if (typeof incoming.games !== "object" || typeof incoming.lessons !== "object") throw new Error();
      const before = alive("games").length;
      data = merge(data, incoming); markAllDirty(); commit();
      setMsg("im-msg", "Import terminé : " + (alive("games").length - before) + " partie(s) ajoutée(s).");
    } catch (e) { setMsg("im-msg", "Ce fichier n'est pas un carnet exporté depuis l'application.", true); }
    ev.target.value = "";
  });

  /* ================= rendu ================= */
  function renderAll() {
    const games = gamesSorted();
    fillDeckSelects(games); renderGames(games); renderStats(games); renderFocus(plays(games, true)); renderLessons();
  }
  resetForm(); renderAll(); renderProb(); renderChecks(); renderSyncInfo(); idleStatus(); route();
  syncNow();

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
