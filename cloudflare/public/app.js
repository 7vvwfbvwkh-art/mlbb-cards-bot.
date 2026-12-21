// Skin Collector — мини-приложение для бота карточек MLBB
(() => {
  const tg = window.Telegram && window.Telegram.WebApp;
  const $ = (s, el = document) => el.querySelector(s);
  const view = $("#view");

  const S = {
    cat: [], byId: new Map(), rar: {}, order: [], v: "1",
    me: null, items: new Map(),
    tab: "collection",
    col: { mode: "mine", q: "", r: "", sort: "rarity", limit: 60 },
    trades: null, tradeSeg: "in",
    top: null,
    timer: null,
  };

  // ---------- утилиты ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const num = (n) => Number(n || 0).toLocaleString("ru-RU");
  const thumb = (id) => `/img/t/${id}.jpg?v=${S.v}`;
  const full = (id) => `/img/c/${id}.jpg?v=${S.v}`;
  const color = (r) => `var(--r-${r})`;
  const haptic = (type) => { try { tg.HapticFeedback.notificationOccurred(type); } catch {} };
  const tap = () => { try { tg.HapticFeedback.impactOccurred("light"); } catch {} };
  const plural = (n, a, b, c) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c; };
  const fmtWait = (s) => { s = Math.max(0, Math.ceil(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`; };

  function toast(text, err = false) {
    const t = $("#toast");
    t.textContent = text; t.className = "toast" + (err ? " err" : ""); t.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), 2600);
  }

  async function api(path, body) {
    const res = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: { authorization: "tma " + (tg ? tg.initData : ""), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({ ok: false, error: "Нет связи с сервером" }));
    if (res.status === 401) throw Object.assign(new Error(data.error), { auth: true });
    return data;
  }

  // ---------- загрузка ----------
  async function loadMe() {
    const me = await api("/api/me");
    if (!me.ok) throw new Error(me.error || "Не удалось загрузить профиль");
    S.me = me;
    S.items = new Map(me.items);
    paintHeader();
    return me;
  }

  function paintHeader() {
    const me = S.me;
    $("#avatar").textContent = (me.name || "?").trim()[0] || "?";
    $("#who-name").textContent = me.name;
    $("#who-sub").textContent = `${me.unique} из ${me.total} скинов`;
    $("#bp").textContent = num(me.bp);
    const b = $("#trade-badge");
    b.hidden = !me.incomingTrades; b.textContent = me.incomingTrades;
  }

  // ---------- вкладки ----------
  function go(tab) {
    S.tab = tab;
    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    clearInterval(S.timer);
    window.scrollTo(0, 0);
    ({ collection: renderCollection, packs: renderPacks, trades: renderTrades, profile: renderProfile })[tab]();
  }
  $("#tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { tap(); go(b.dataset.tab); } });

  // ---------- коллекция и альбом ----------
  function filtered(list, f) {
    const q = f.q.trim().toLowerCase();
    let out = list;
    if (f.r) out = out.filter((s) => s.r === f.r);
    if (q) out = out.filter((s) => (s.n + " " + s.h + " " + s.ne + " " + s.he + " #" + s.id).toLowerCase().includes(q));
    const rank = (s) => S.order.indexOf(s.r);
    if (f.sort === "rarity") out = [...out].sort((a, b) => rank(a) - rank(b) || a.h.localeCompare(b.h, "ru"));
    else if (f.sort === "hero") out = [...out].sort((a, b) => a.h.localeCompare(b.h, "ru") || rank(a) - rank(b));
    else if (f.sort === "count") out = [...out].sort((a, b) => (S.items.get(b.id) || 0) - (S.items.get(a.id) || 0));
    return out;
  }

  function tileHTML(s, { count, locked, pick } = {}) {
    return `<button class="tile${locked ? " locked" : ""}${pick ? " pick" : ""}" data-id="${s.id}" aria-label="${esc(s.h)} — ${esc(s.n)}">
      <img loading="lazy" decoding="async" src="${thumb(s.id)}" alt="">
      ${count > 1 ? `<span class="n">×${count}</span>` : ""}</button>`;
  }

  function rarityChips(active) {
    return `<div class="chips">
      <button class="chip${active ? "" : " on"}" data-r="">Все</button>
      ${S.order.map((r) => `<button class="chip${active === r ? " on" : ""}" data-r="${r}" style="--c:${color(r)}"><span class="dot"></span>${esc(S.rar[r].title)}</button>`).join("")}
    </div>`;
  }

  function renderCollection() {
    const f = S.col;
    view.innerHTML = `
      <div class="toolbar">
        <div class="seg" id="mode">
          <button data-m="mine" class="${f.mode === "mine" ? "on" : ""}">Мои карты</button>
          <button data-m="album" class="${f.mode === "album" ? "on" : ""}">Альбом</button>
        </div>
        <div class="row" style="margin-top:10px">
          <input class="field" id="q" type="search" placeholder="Герой, скин или номер" value="${esc(f.q)}">
          <select class="field" id="sort" style="width:auto">
            <option value="rarity">Редкость</option><option value="hero">Герой</option>${f.mode === "mine" ? '<option value="count">Повторы</option>' : ""}
          </select>
        </div>
        ${rarityChips(f.r)}
      </div>
      <div id="grid-area"></div>`;
    $("#sort").value = f.sort === "count" && f.mode !== "mine" ? "rarity" : f.sort;
    $("#mode").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; f.mode = b.dataset.m; f.limit = 60; renderCollection(); };
    $("#q").oninput = (e) => { f.q = e.target.value; f.limit = 60; paintGrid(); };
    $("#sort").onchange = (e) => { f.sort = e.target.value; paintGrid(); };
    view.querySelector(".chips").onclick = (e) => {
      const c = e.target.closest(".chip"); if (!c) return;
      f.r = c.dataset.r; f.limit = 60;
      view.querySelectorAll(".chips .chip").forEach((x) => x.classList.toggle("on", x === c));
      paintGrid();
    };
    paintGrid();
  }

  function paintGrid() {
    const f = S.col, area = $("#grid-area");
    const base = f.mode === "mine" ? S.cat.filter((s) => S.items.has(s.id)) : S.cat;
    const list = filtered(base, f);
    if (f.mode === "mine" && !S.items.size) {
      area.innerHTML = `<div class="empty"><h2>Коллекция пока пустая</h2>Забери бесплатную карту — она обновляется каждые несколько часов.
        <br><button class="btn gold" id="to-packs">Получить карту</button></div>`;
      $("#to-packs").onclick = () => go("packs");
      return;
    }
    if (!list.length) { area.innerHTML = `<div class="empty">Ничего не нашлось. Попробуй другое имя героя или сбрось фильтр.</div>`; return; }
    const head = f.mode === "album"
      ? `<p class="muted" style="margin:0 0 10px">Собрано ${list.filter((s) => S.items.has(s.id)).length} из ${list.length}</p>` : "";
    area.innerHTML = head + `<div class="grid">${list.slice(0, f.limit).map((s) =>
      tileHTML(s, { count: S.items.get(s.id), locked: f.mode === "album" && !S.items.has(s.id) })).join("")}</div>` +
      (list.length > f.limit ? `<button class="btn more" id="more">Показать ещё ${Math.min(60, list.length - f.limit)}</button>` : "");
    area.querySelector(".grid").onclick = (e) => { const t = e.target.closest(".tile"); if (t) openCard(Number(t.dataset.id)); };
    const more = $("#more");
    if (more) more.onclick = () => { f.limit += 60; paintGrid(); };
  }

  // ---------- лист снизу ----------
  function openSheet(html, onMount) {
    const wrap = $("#sheet-wrap"), sh = $("#sheet");
    sh.innerHTML = `<div class="grab"></div>` + html;
    wrap.hidden = false;
    document.body.style.overflow = "hidden";
    try { tg.BackButton.show(); } catch {}
    if (onMount) onMount(sh);
    sh.scrollTop = 0;
  }
  function closeSheet() {
    $("#sheet-wrap").hidden = true;
    document.body.style.overflow = "";
    try { tg.BackButton.hide(); } catch {}
  }
  $("#sheet-wrap").addEventListener("click", (e) => { if (e.target.dataset.close !== undefined) closeSheet(); });
  if (tg) tg.BackButton.onClick(() => { if (!$(".reveal")) closeSheet(); });

  function openCard(id) {
    const s = S.byId.get(id), have = S.items.get(id) || 0, r = S.rar[s.r];
    tap();
    openSheet(`
      <div class="card-big"><img src="${full(id)}" alt="${esc(s.h)} — ${esc(s.n)}"></div>
      <div class="card-meta" style="--c:${color(s.r)}">
        <h1>${esc(s.n)}</h1>
        <div class="hero">${esc(s.h)}</div>
        ${s.ne && s.ne !== s.n ? `<div class="en">${esc(s.he)} — ${esc(s.ne)}</div>` : ""}
      </div>
      <div class="facts">
        <div><b style="color:${color(s.r)}">${esc(r.title)}</b>редкость</div>
        <div><b>${have}</b>у тебя</div>
        <div><b>#${id}</b>${s.s ? esc(s.s) : "номер"}</div>
      </div>
      ${have ? `<div class="actions">
        <button class="btn" id="a-gift">Подарить</button>
        <button class="btn" id="a-trade">Обменять</button>
        <button class="btn" id="a-sell">Продать</button>
      </div>
      <p class="muted" style="text-align:center;font-size:13px;margin:10px 0 0">Продажа приносит ${num(Math.floor(r.value / 2))} BP</p>`
      : `<p class="muted" style="text-align:center">Этой карты у тебя ещё нет. Её можно выбить из пака или выменять у другого игрока.</p>`}
    `, (sh) => {
      if (!have) return;
      $("#a-gift", sh).onclick = () => startFlow({ kind: "gift", give: id });
      $("#a-trade", sh).onclick = () => startFlow({ kind: "trade", give: id });
      $("#a-sell", sh).onclick = () => sell(id, have);
    });
  }

  async function sell(id, have) {
    const s = S.byId.get(id), price = Math.floor(S.rar[s.r].value / 2);
    const ok = await confirmBox(have === 1
      ? `Это твой единственный экземпляр «${s.n}». Продать за ${price} BP?`
      : `Продать один экземпляр «${s.n}» за ${price} BP? Останется ${have - 1}.`);
    if (!ok) return;
    const r = await api("/api/sell", { id, force: have === 1 });
    if (!r.ok) return toast(r.error, true);
    haptic("success");
    if (r.left) S.items.set(id, r.left); else S.items.delete(id);
    S.me.bp = r.bp; S.me.unique = S.items.size; paintHeader();
    toast(`Продано, +${r.price} BP`);
    if (r.left) openCard(id); else closeSheet();
    if (S.tab === "collection") paintGrid();
  }

  function confirmBox(text) {
    return new Promise((res) => {
      if (tg && tg.showConfirm) { try { return tg.showConfirm(text, res); } catch {} }
      res(window.confirm(text));
    });
  }

  // ---------- паки ----------
  function renderPacks() {
    const me = S.me;
    const total = S.order.reduce((a, r) => a + S.rar[r].weight, 0);
    const sample = (r) => (S.cat.find((s) => s.r === r) || S.cat[0]).id;
    view.innerHTML = `
      <div class="packs">
        <div class="pack free">
          <img class="art" src="${thumb(sample("deluxe"))}" alt="">
          <h2>Бесплатная карта</h2>
          <p>Одна случайная карта раз в ${Math.round(me.dropCooldown / 3600)} ч${me.admin ? ". Для тебя — без ожидания" : ""}.</p>
          <div id="free-slot"></div>
        </div>
        <div class="pack">
          <img class="art" src="${thumb(sample("supreme"))}" alt="">
          <h2>Пак из ${me.packSize} карт</h2>
          <p>Вдвое выше шанс на Роскошные и редче. Стоит ${num(me.packPrice)} BP — их дают за продажу повторов.</p>
          <button class="btn gold wide" id="buy" ${me.bp < me.packPrice ? "disabled" : ""}>Открыть за ${num(me.packPrice)} BP</button>
          ${me.bp < me.packPrice ? `<p style="margin:10px 0 0;max-width:none">Не хватает ${num(me.packPrice - me.bp)} BP.</p>` : ""}
        </div>
      </div>
      <div class="odds">
        <h2>Шансы в бесплатной карте</h2>
        ${S.order.map((r) => `<div class="r" style="--c:${color(r)}"><span class="dot"></span><span>${esc(S.rar[r].title)}</span>
          <span>${(S.rar[r].weight / total * 100).toFixed(1)}%</span><span>${S.rar[r].count} карт</span></div>`).join("")}
      </div>`;
    $("#buy").onclick = buyPack;
    paintFree();
    S.timer = setInterval(paintFree, 1000);
  }

  function paintFree() {
    const slot = $("#free-slot"); if (!slot) return clearInterval(S.timer);
    const left = S.me.nextDropAt ? (S.me.nextDropAt - Date.now()) / 1000 : 0;
    if (left > 0) {
      slot.innerHTML = `<div class="muted" style="font-size:13px">Следующая через</div><div class="timer">${fmtWait(left)}</div>`;
    } else if (!slot.querySelector("button")) {
      slot.innerHTML = `<button class="btn gold wide" id="free">Забрать карту</button>`;
      $("#free").onclick = drawFree;
    }
  }

  async function drawFree() {
    $("#free").disabled = true;
    const r = await api("/api/drop", {});
    if (!r.ok) { S.me.nextDropAt = Date.now() + r.wait * 1000; paintFree(); return toast("Карта ещё не готова", true); }
    S.me.nextDropAt = Date.now() + (r.nextDropIn || 0) * 1000;
    await gotCards(r.cards);
  }

  async function buyPack() {
    $("#buy").disabled = true;
    const r = await api("/api/pack", {});
    if (!r.ok) { toast(r.error, true); $("#buy").disabled = false; return; }
    S.me.bp = r.bp; paintHeader();
    await gotCards(r.cards);
  }

  async function gotCards(ids) {
    for (const id of ids) S.items.set(id, (S.items.get(id) || 0) + 1);
    S.me.unique = S.items.size; paintHeader();
    await reveal(ids);
    loadMe().then(() => S.tab === "packs" && renderPacks()).catch(() => {});
    if (S.tab === "packs") renderPacks();
  }

  /** Вскрытие: рубашка покачивается, по нажатию карта переворачивается со вспышкой цвета редкости. */
  function reveal(ids) {
    return new Promise((done) => {
      ids.forEach((id) => { const im = new Image(); im.src = full(id); });
      const el = document.createElement("div");
      el.className = "reveal";
      document.body.appendChild(el);
      let i = 0;
      const show = () => {
        const s = S.byId.get(ids[i]), r = S.rar[s.r], isNew = (S.items.get(s.id) || 0) === 1;
        el.style.setProperty("--c", "var(--gold)");
        el.innerHTML = `
          ${ids.length > 1 ? `<div class="pips">${ids.map((_, k) => `<i class="${k <= i ? "on" : ""}"></i>`).join("")}</div>` : ""}
          <div class="stage"><div class="flip"><div class="back"><div class="card-back"></div></div>
            <div class="face" style="--c:${color(s.r)}"><img src="${full(s.id)}" alt=""></div></div></div>
          <div class="caption"><div class="muted">Нажми на карту</div></div>`;
        const flip = $(".flip", el);
        const open = () => {
          if (flip.classList.contains("open")) return next();
          flip.classList.add("open");
          el.style.setProperty("--c", color(s.r));
          haptic(S.order.indexOf(s.r) <= 2 ? "success" : "warning");
          $(".caption", el).innerHTML = `<div class="rar" style="--c:${color(s.r)}">${esc(r.title)}${isNew ? " · новая" : ""}</div>
            <h1>${esc(s.n)}</h1><div class="muted">${esc(s.h)}</div>
            <button class="btn ${i === ids.length - 1 ? "gold" : ""}" style="margin-top:12px">${i === ids.length - 1 ? "В коллекцию" : "Следующая карта"}</button>`;
          $(".caption button", el).onclick = next;
        };
        $(".stage", el).onclick = open;
      };
      const next = () => { i += 1; if (i < ids.length) show(); else { el.remove(); done(); } };
      show();
    });
  }

  // ---------- обмены и подарки ----------
  async function renderTrades() {
    view.innerHTML = `
      <div class="new-actions">
        <button class="btn gold" id="n-trade">Новый обмен</button>
        <button class="btn" id="n-gift">Подарить карту</button>
      </div>
      <div class="seg" id="tseg">
        <button data-s="in" class="${S.tradeSeg === "in" ? "on" : ""}">Входящие</button>
        <button data-s="out" class="${S.tradeSeg === "out" ? "on" : ""}">Мои</button>
        <button data-s="done" class="${S.tradeSeg === "done" ? "on" : ""}">История</button>
      </div>
      <div id="tlist" style="margin-top:12px"><p class="muted">Загружаю…</p></div>`;
    $("#n-trade").onclick = () => startFlow({ kind: "trade" });
    $("#n-gift").onclick = () => startFlow({ kind: "gift" });
    $("#tseg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; S.tradeSeg = b.dataset.s;
      $("#tseg").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); paintTrades(); };
    const r = await api("/api/trades");
    S.trades = r.ok ? r.trades : [];
    paintTrades();
  }

  const STATUS = { done: "Обмен состоялся", declined: "Отклонён", cancelled: "Отменён", failed: "Не удался: карты уже нет", processing: "Обрабатывается" };

  function paintTrades() {
    const box = $("#tlist"); if (!box) return;
    const me = S.me.id, seg = S.tradeSeg;
    const list = (S.trades || []).filter((t) => seg === "done" ? t.status !== "pending"
      : t.status === "pending" && (seg === "in" ? t.to.id === me : t.from.id === me));
    if (!list.length) {
      box.innerHTML = `<div class="empty">${seg === "in" ? "Входящих предложений нет. Когда кто-то предложит обмен, он появится здесь и в чате с ботом."
        : seg === "out" ? "Ты пока ничего не предлагал. Открой карту в коллекции и нажми «Обменять»." : "Здесь будут завершённые обмены."}</div>`;
      return;
    }
    box.innerHTML = list.map((t) => {
      const incoming = t.to.id === me, a = S.byId.get(t.give), b = S.byId.get(t.want);
      const mine = incoming ? b : a, theirs = incoming ? a : b, other = incoming ? t.from : t.to;
      return `<div class="trade ${t.status} ${incoming ? "in" : "out"}" data-id="${t.id}">
        <div class="who-line">${incoming ? `<b>${esc(other.name)}</b> предлагает обмен` : `Предложение игроку <b>${esc(other.name)}</b>`}</div>
        <div class="pair">
          <div>${mine ? tileHTML(mine) : ""}<small>Ты отдаёшь</small></div><div class="arrow">⇄</div>
          <div>${theirs ? tileHTML(theirs) : ""}<small>Ты получаешь</small></div>
        </div>
        ${t.status === "pending" ? `<div class="row">${incoming
          ? `<button class="btn" data-act="decline">Отклонить</button><button class="btn gold" data-act="accept">Принять</button>`
          : `<button class="btn danger" data-act="decline">Отменить</button>`}</div>`
          : `<div class="status ${t.status}">${STATUS[t.status] || t.status}</div>`}
      </div>`;
    }).join("");
    box.onclick = async (e) => {
      const tile = e.target.closest(".tile");
      if (tile) return openCard(Number(tile.dataset.id));
      const btn = e.target.closest("[data-act]"); if (!btn) return;
      const id = btn.closest(".trade").dataset.id, act = btn.dataset.act;
      btn.disabled = true;
      const r = await api(`/api/trades/${id}/${act}`, {});
      if (!r.ok) { toast(r.error, true); btn.disabled = false; return; }
      haptic("success");
      toast(act === "accept" ? "Обмен состоялся" : "Готово");
      await loadMe();
      renderTrades();
    };
  }

  /** Пошаговый мастер: игрок → его карта (для обмена) → твоя карта → подтверждение. */
  function startFlow(flow) {
    flow.steps = flow.kind === "trade" ? ["player", "want", "give", "confirm"] : ["player", "give", "confirm"];
    flow.step = 0;
    if (flow.give) flow.preset = true;
    stepFlow(flow);
  }

  function stepFlow(flow) {
    const name = flow.steps[flow.step];
    if (name === "give" && flow.preset) { flow.step += 1; return stepFlow(flow); }
    const bar = `<div class="steps">${flow.steps.map((_, k) => `<i class="${k <= flow.step ? "on" : ""}"></i>`).join("")}</div>`;
    const back = flow.step > 0 ? `<button class="btn" id="f-back" style="min-height:38px;margin-bottom:10px">Назад</button>` : "";
    const goBack = (sh) => { const b = $("#f-back", sh); if (b) b.onclick = () => { flow.step -= 1;
      if (flow.steps[flow.step] === "give" && flow.preset) flow.step -= 1; stepFlow(flow); }; };

    if (name === "player") {
      openSheet(`${bar}<h2>${flow.kind === "trade" ? "С кем меняемся?" : "Кому подарить?"}</h2>
        <p class="muted" style="margin:4px 0 10px">Сначала показаны игроки из ваших общих чатов. Найти другого можно по имени или @username.</p>
        <input class="field" id="p-q" type="search" placeholder="Имя или @username">
        <div id="p-list" style="margin-top:8px"><p class="muted">Загружаю…</p></div>`, (sh) => {
        let h;
        const load = async (q) => {
          const r = await api("/api/players?q=" + encodeURIComponent(q || ""));
          const list = r.ok ? r.players : [];
          $("#p-list", sh).innerHTML = list.length ? list.map((p) => `<button class="player" data-id="${p.id}" data-name="${esc(p.name)}">
            <div class="avatar">${esc((p.name || "?")[0])}</div><div><b>${esc(p.name)}</b>
            <small>${p.username ? "@" + esc(p.username) + " · " : ""}${p.unique} ${plural(p.unique, "скин", "скина", "скинов")}</small></div></button>`).join("")
            : `<p class="muted">${q ? "Никого не нашлось. Игрок должен хотя бы раз написать боту." : "Общих чатов с другими игроками пока нет — найди игрока по имени."}</p>`;
        };
        $("#p-q", sh).oninput = (e) => { clearTimeout(h); h = setTimeout(() => load(e.target.value), 300); };
        $("#p-list", sh).onclick = (e) => { const p = e.target.closest(".player"); if (!p) return;
          flow.to = { id: Number(p.dataset.id), name: p.dataset.name }; flow.step += 1; stepFlow(flow); };
        load("");
      });
      return;
    }

    if (name === "want" || name === "give") {
      const isWant = name === "want";
      openSheet(`${bar}${back}<h2>${isWant ? `Выбери карту игрока ${esc(flow.to.name)}` : "Что отдаёшь?"}</h2>
        <input class="field" id="c-q" type="search" placeholder="Герой или скин" style="margin:10px 0">
        <div id="c-grid"><p class="muted">Загружаю…</p></div>`, async (sh) => {
        goBack(sh);
        let items = S.items;
        if (isWant) {
          const r = await api("/api/collection?user=" + flow.to.id);
          items = new Map(r.ok ? r.items : []);
        }
        const list = filtered(S.cat.filter((s) => items.has(s.id)), { q: "", r: "", sort: "rarity" });
        const paint = (q) => {
          const shown = filtered(list, { q, r: "", sort: "rarity" }).slice(0, 120);
          $("#c-grid", sh).innerHTML = list.length
            ? `<div class="grid">${shown.map((s) => tileHTML(s, { count: items.get(s.id), pick: flow[name] === s.id })).join("")}</div>`
            : `<div class="empty">${isWant ? "У этого игрока пока нет карт." : "У тебя пока нет карт."}</div>`;
        };
        $("#c-q", sh).oninput = (e) => paint(e.target.value);
        $("#c-grid", sh).onclick = (e) => { const t = e.target.closest(".tile"); if (!t) return;
          tap(); flow[name] = Number(t.dataset.id); flow.step += 1; stepFlow(flow); };
        paint("");
      });
      return;
    }

    // подтверждение
    const g = S.byId.get(flow.give), w = flow.want && S.byId.get(flow.want);
    openSheet(`${bar}${back}<h2>${flow.kind === "trade" ? "Проверь обмен" : "Проверь подарок"}</h2>
      <div class="summary">
        <div>${tileHTML(g)}<small>Ты отдаёшь</small></div>
        <div class="arrow">${flow.kind === "trade" ? "⇄" : "→"}</div>
        <div>${w ? tileHTML(w) + "<small>Ты получаешь</small>" : `<div class="tile" style="display:grid;place-items:center;font:28px var(--display);color:var(--gold)">${esc((flow.to.name || "?")[0])}</div><small>${esc(flow.to.name)}</small>`}</div>
      </div>
      <p class="muted" style="margin:0 0 14px">${flow.kind === "trade"
        ? `Игрок ${esc(flow.to.name)} получит предложение в чате с ботом и во вкладке «Обмены». Карты поменяются, только когда он его примет.`
        : `Карта «${esc(g.n)}» сразу перейдёт игроку ${esc(flow.to.name)}.`}</p>
      <button class="btn gold wide" id="f-send">${flow.kind === "trade" ? "Предложить обмен" : "Подарить"}</button>`, (sh) => {
      goBack(sh);
      $("#f-send", sh).onclick = async (e) => {
        e.target.disabled = true;
        const r = flow.kind === "trade"
          ? await api("/api/trade", { to: flow.to.id, give: flow.give, want: flow.want })
          : await api("/api/gift", { to: flow.to.id, id: flow.give });
        if (!r.ok) { toast(r.error, true); e.target.disabled = false; return; }
        haptic("success");
        closeSheet();
        toast(flow.kind === "trade" ? "Предложение отправлено" : "Подарок отправлен");
        await loadMe();
        if (flow.kind === "trade") { S.tradeSeg = "out"; go("trades"); } else if (S.tab === "collection") paintGrid();
      };
    });
  }

  // ---------- профиль и рейтинг ----------
  async function renderProfile() {
    const me = S.me;
    view.innerHTML = `
      <h1>${esc(me.name)}</h1>
      <div class="stats">
        <div class="stat"><b>${me.unique}</b><span>из ${me.total} скинов</span></div>
        <div class="stat"><b>${num(me.cards)}</b><span>${plural(me.cards, "карта", "карты", "карт")} всего</span></div>
        <div class="stat"><b>${num(me.value)}</b><span>ценность, BP</span></div>
      </div>
      <h2 style="margin-bottom:6px">Прогресс по редкостям</h2>
      <div class="bars">${S.order.map((r) => { const x = me.byRarity[r]; const p = x.total ? x.have / x.total * 100 : 0;
        return `<div class="bar" style="--c:${color(r)}"><span>${esc(S.rar[r].title)}</span>
          <div class="track"><div class="fill" style="width:${p.toFixed(1)}%"></div></div><span>${x.have}/${x.total}</span></div>`; }).join("")}</div>
      <div class="board"><h2>Лучшие коллекционеры</h2><div id="board"><p class="muted">Загружаю…</p></div></div>`;
    const r = await api("/api/top");
    const box = $("#board"); if (!box) return;
    if (!r.ok || !r.top.length) { box.innerHTML = `<p class="muted">Рейтинг пока пуст.</p>`; return; }
    box.innerHTML = r.top.map((e, i) => `<div class="place${e.id === me.id ? " me" : ""}"><span class="pos">${i + 1}</span>
      <div><b>${esc(e.name)}</b><small>${e.unique} ${plural(e.unique, "скин", "скина", "скинов")}</small></div><span class="val">${num(e.value)}</span></div>`).join("")
      + (r.myRank && r.myRank > r.top.length ? `<p class="muted">Твоё место: ${r.myRank}</p>` : "");
  }

  // ---------- старт ----------
  async function start() {
    if (tg) {
      tg.ready(); tg.expand();
      try { tg.setHeaderColor("#0f1433"); tg.setBackgroundColor("#0f1433"); tg.setBottomBarColor && tg.setBottomBarColor("#0f1433"); } catch {}
    }
    if (!tg || !tg.initData) {
      view.innerHTML = `<div class="empty"><h2>Открой приложение в Telegram</h2>Нажми кнопку «Коллекция» в чате с ботом.</div>`;
      $("#who-name").textContent = "Skin Collector";
      return;
    }
    try {
      const [cat] = await Promise.all([fetch("/api/catalog").then((r) => r.json()), loadMe()]);
      S.cat = cat.skins; S.v = cat.v;
      S.byId = new Map(cat.skins.map((s) => [s.id, s]));
      S.order = cat.rarities.map((r) => r.id);
      S.rar = Object.fromEntries(cat.rarities.map((r) => [r.id, r]));
      S.me.nextDropAt = S.me.nextDropIn ? Date.now() + S.me.nextDropIn * 1000 : 0;
      const startTab = (tg.initDataUnsafe && tg.initDataUnsafe.start_param) || "";
      go(["packs", "trades", "profile"].includes(startTab) ? startTab : S.me.incomingTrades ? "trades" : "collection");
    } catch (e) {
      view.innerHTML = `<div class="empty"><h2>Не удалось загрузить</h2>${esc(e.message)}<br><button class="btn" onclick="location.reload()">Обновить</button></div>`;
    }
  }

  // время до бесплатной карты переживает перезагрузку данных
  const _loadMe = loadMe;
  loadMe = async function () {
    const keep = S.me && S.me.nextDropAt;
    const me = await _loadMe();
    me.nextDropAt = me.nextDropIn ? Date.now() + me.nextDropIn * 1000 : 0;
    if (keep !== undefined && !me.nextDropIn) me.nextDropAt = 0;
    return me;
  };

  start();
})();
