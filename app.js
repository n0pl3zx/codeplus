/* CodePlus — каталог репозиториев GitHub: живые данные API + автообновление */
(function () {
  "use strict";

  var API = "https://api.github.com";
  var MINE_OWNER = "n0pl3zx";
  var CACHE_TTL_MS = 30 * 60 * 1000;      // кэш живых данных в localStorage
  var AUTO_REFRESH_MS = 15 * 60 * 1000;   // фоновое автообновление вкладки

  var LS = {
    fav: "codeplus.favorites.v1",
    custom: "codeplus.custom.v1",
    cache: "codeplus.cache.v1",
    theme: "codeplus.theme.v1",
    view: "codeplus.view.v1",
    sort: "codeplus.sort.v1",
    rl: "codeplus.ratelimit.v1"
  };

  var LANG_COLORS = {
    JavaScript: "#f1e05a", TypeScript: "#3178c6", Python: "#3572A5", Rust: "#dea584",
    Go: "#00add8", C: "#555555", "C++": "#f34b7d", "C#": "#178600", Java: "#b07219",
    Ruby: "#701516", PHP: "#4F5D95", CSS: "#663399", HTML: "#e34c26", Shell: "#89e051",
    Lua: "#000080", Swift: "#F05138", Kotlin: "#A97BFF", Dart: "#00B4AB", Vue: "#41b883",
    Svelte: "#ff3e00", Zig: "#ec915c", Haskell: "#5e5086", Scala: "#c22d40", Perl: "#0298b1",
    R: "#198CE7", Julia: "#a270ba", Elixir: "#6e4a7e", Erlang: "#B83998", Vue: "#41b883",
    "Vim Script": "#199f4b", Dockerfile: "#384d54", Makefile: "#427819", Jupyter: "#DA5B0B"
  };

  /* ---------------- helpers ---------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function norm(s) { return String(s || "").toLowerCase().replace(/ё/g, "е"); }
  function fmt(n) {
    n = Number(n) || 0;
    if (n >= 1000000) {
      var m = n / 1000000;
      return (m >= 100 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, "")) + "M";
    }
    if (n >= 1000) {
      var v = n / 1000;
      return (v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, "")) + "k";
    }
    return String(n);
  }
  function fmtFull(n) { return (Number(n) || 0).toLocaleString("ru-RU"); }
  function plural(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }
  function timeAgo(iso) {
    if (!iso) return "—";
    var diff = Date.now() - new Date(iso).getTime();
    if (isNaN(diff) || diff < 0) diff = 0;
    var sec = Math.floor(diff / 1000);
    if (sec < 45) return "только что";
    var min = Math.floor(sec / 60);
    if (min < 60) return min + " " + plural(min, "минуту", "минуты", "минут") + " назад";
    var h = Math.floor(min / 60);
    if (h < 24) return h + " " + plural(h, "час", "часа", "часов") + " назад";
    var d = Math.floor(h / 24);
    if (d < 30) return d + " " + plural(d, "день", "дня", "дней") + " назад";
    var mo = Math.floor(d / 30);
    if (mo < 12) return mo + " " + plural(mo, "месяц", "месяца", "месяцев") + " назад";
    var y = Math.floor(d / 365);
    return y + " " + plural(y, "год", "года", "лет") + " назад";
  }
  function fmtDate(iso) {
    if (!iso) return "—";
    try { return new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" }); }
    catch (e) { return iso.slice(0, 10); }
  }
  function fmtSnapshot(ts) {
    if (!ts) return "";
    try {
      return new Date(ts).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  }
  function fmtSizeKB(kb) {
    kb = Number(kb) || 0;
    if (kb < 1024) return kb + " КБ";
    if (kb < 1024 * 1024) return (kb / 1024).toFixed(1).replace(/\.0$/, "") + " МБ";
    return (kb / 1024 / 1024).toFixed(2) + " ГБ";
  }
  function langColor(lang) { return LANG_COLORS[lang] || "#8b949e"; }
  function storeGet(key, fallback) {
    try { var v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  }
  function storeSet(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {} }

  function toast(msg, isError) {
    var box = $("#toasts");
    var el = document.createElement("div");
    el.className = "toast" + (isError ? " error" : "");
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.remove(); }, 3400);
  }

  function copyText(text, okMsg) {
    function done() { toast(okMsg || "Скопировано в буфер обмена"); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (e) {}
    ta.remove();
  }

  /* ---------------- state ---------------- */
  var fallbackRepos = (window.CODEPLUS_FALLBACK || []).slice();
  var customRepos = storeGet(LS.custom, []);            // добавленные пользователем (slim-объекты)
  var favorites = new Set(storeGet(LS.fav, []));
  var liveCache = storeGet(LS.cache, null);             // {ts, map:{full_name: slim}}
  var liveStatus = "snapshot";                          // snapshot | live | partial
  var lastLiveTs = liveCache && liveCache.ts ? liveCache.ts : 0;

  var state = {
    q: "", cat: "Все", lang: "Все языки", sort: storeGet(LS.sort, "stars"),
    favOnly: false, view: storeGet(LS.view, "grid"),
    limit: 240, _filterKey: ""
  };

  var CATEGORIES = ["Веб и фронтенд", "ИИ и ML", "Инструменты", "Игры и движки", "Языки и системы", "Безопасность и сеть"];

  function slimFromApi(d, category, note, isMine) {
    var lic = d.license || null;
    return {
      name: d.name, full_name: d.full_name, description: d.description, html_url: d.html_url,
      clone_url: d.clone_url, homepage: d.homepage, language: d.language, topics: d.topics || [],
      stargazers_count: d.stargazers_count || 0, forks_count: d.forks_count || 0,
      watchers_count: d.watchers_count || 0, open_issues_count: d.open_issues_count || 0,
      size: d.size || 0, license: lic ? { key: lic.key, name: lic.name } : null,
      default_branch: d.default_branch, created_at: d.created_at, pushed_at: d.pushed_at,
      updated_at: d.updated_at, archived: !!d.archived, fork: !!d.fork,
      owner_avatar: d.owner && d.owner.avatar_url, owner_login: d.owner && d.owner.login,
      category: category || "Инструменты", note: note || "",
      is_mine: typeof isMine === "boolean" ? isMine : ((d.owner && d.owner.login) === MINE_OWNER)
    };
  }

  /* База: встроенный снимок + пользовательские. Поверх — живой кэш. */
  function getRepos() {
    var byFull = new Map();
    fallbackRepos.concat(customRepos).forEach(function (r) { if (r && r.full_name) byFull.set(r.full_name.toLowerCase(), r); });
    if (liveCache && liveCache.map) {
      Object.keys(liveCache.map).forEach(function (k) {
        var live = liveCache.map[k];
        var base = byFull.get(k.toLowerCase());
        if (base && live) {
          byFull.set(k.toLowerCase(), Object.assign({}, base, live, {
            category: base.category, note: base.note, is_mine: base.is_mine
          }));
        }
      });
    }
    return Array.from(byFull.values());
  }

  /* ---------------- live update (auto) ---------------- */
  var refreshing = false;
  var rateLimitUntil = Number(storeGet(LS.rl, 0)) || 0; // мс, когда сбросится квота анонимного API
  function fmtReset(ts) {
    if (!ts || ts <= Date.now()) return "";
    return " Сброс лимита в " + new Date(ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) + ".";
  }
  function apiJson(path) {
    return fetch(API + path, { headers: { "Accept": "application/vnd.github+json" } })
      .then(function (r) {
        if (!r.ok) {
          var e = new Error("HTTP " + r.status);
          e.status = r.status;
          e.reset = r.headers.get("x-ratelimit-reset"); // unix-время сброса квоты
          e.retryAfter = r.headers.get("retry-after");    // secondary-limit: секунд до сброса
          throw e;
        }
        return r.json();
      });
  }

  function refreshLive(force, silent) {
    if (refreshing) return Promise.resolve();
    var now = Date.now();
    if (!force && liveCache && now - liveCache.ts < CACHE_TTL_MS) return Promise.resolve();
    // Кулдаун после исчерпания квоты: не долбим API повторно и не пугаем ошибкой
    if (now < rateLimitUntil) {
      if (force && !silent) {
        toast("Лимит GitHub API на этот час исчерпан — показан снимок от бота (обновляется каждые 6 часов)." + fmtReset(rateLimitUntil));
      }
      return Promise.resolve();
    }
    refreshing = true;
    var btn = $("#refreshBtn");
    if (btn) btn.disabled = true;

    // При 1000 репозиториях браузеру нельзя ходить по каждому (лимит анонимного
    // API — 60 запр./час на IP, а сверху ещё drawer тянет README/языки).
    // Свежесть остальным обеспечивает скрипт в репозитории (data.js), а здесь
    // обновляем максимум 55: сначала свои и избранное, затем топ по звёздам.
    var REFRESH_LIMIT = 55;
    var byStars = getRepos().sort(function (a, b) { return (b.stargazers_count || 0) - (a.stargazers_count || 0); });
    var chosen = new Map();
    byStars.forEach(function (r) {
      if ((r.is_mine || favorites.has(r.full_name)) && chosen.size < REFRESH_LIMIT) chosen.set(r.full_name, r);
    });
    for (var bi = 0; bi < byStars.length && chosen.size < REFRESH_LIMIT; bi++) {
      chosen.set(byStars[bi].full_name, byStars[bi]);
    }
    var results = {};
    var queue = Array.from(chosen.values());
    var ok = 0, fail = 0, rateLimited = 0;

    function worker() {
      var repo = queue.shift();
      if (!repo) return Promise.resolve();
      return apiJson("/repos/" + repo.full_name)
        .then(function (d) {
          results[repo.full_name.toLowerCase()] = slimFromApi(d, repo.category, repo.note, repo.is_mine);
          ok++;
        })
        .catch(function (err) {
          fail++;
          if (err && /403|429/.test(err.message || "")) {
            rateLimited++;
            var until = Number(err.reset) * 1000 || 0;
            if (!(until > 0) && Number(err.retryAfter) > 0) until = Date.now() + Number(err.retryAfter) * 1000;
            if (until > rateLimitUntil) { rateLimitUntil = until; storeSet(LS.rl, rateLimitUntil); }
          }
        })
        .then(worker);
    }
    var workers = [];
    for (var i = 0; i < 6; i++) workers.push(worker());

    return Promise.all(workers).then(function () {
      refreshing = false;
      if (btn) btn.disabled = false;
      if (ok > 0) {
        liveCache = { ts: Date.now(), map: Object.assign({}, (liveCache && liveCache.map) || {}, results) };
        lastLiveTs = liveCache.ts;
        storeSet(LS.cache, liveCache);
        liveStatus = fail ? "partial" : "live";
        // обновить и пользовательские записи свежим снимком
        customRepos = customRepos.map(function (r) { return results[r.full_name.toLowerCase()] || r; });
        storeSet(LS.custom, customRepos);
      } else {
        liveStatus = "snapshot";
      }
      renderAll();
      if (!silent) {
        if (ok > 0 && rateLimited > 0) {
          toast("Обновлено с GitHub API: " + ok + ". Остальные — по снимку от бота (лимит API на час исчерпан)." + fmtReset(rateLimitUntil));
        } else if (ok > 0 && fail > 0) {
          toast("Данные обновлены с GitHub API: " + ok + " репозиториев, не ответили: " + fail);
        } else if (ok > 0) {
          toast("Данные обновлены с GitHub API: " + ok + " репозиториев");
        } else if (rateLimited > 0) {
          // Не красная ошибка: API жив, просто часовая квота этого IP исчерпана
          toast("Лимит GitHub API на этот час исчерпан — показан снимок от бота (обновляется каждые 6 часов)." + fmtReset(rateLimitUntil));
        } else {
          toast("GitHub API недоступен — показан встроенный снимок", true);
        }
      }
    });
  }

  /* ---------------- filtering / sorting ---------------- */
  function getFiltered(repos) {
    var q = norm(state.q);
    var list = repos.filter(function (r) {
      if (state.cat !== "Все" && r.category !== state.cat) return false;
      if (state.lang !== "Все языки" && r.language !== state.lang) return false;
      if (state.favOnly && !favorites.has(r.full_name)) return false;
      if (!q) return true;
      var hay = norm([r.full_name, r.name, r.description, r.note, r.language, r.category, (r.topics || []).join(" ")].join(" "));
      return hay.indexOf(q) !== -1;
    });
    var by = {
      stars: function (a, b) { return (b.stargazers_count || 0) - (a.stargazers_count || 0); },
      forks: function (a, b) { return (b.forks_count || 0) - (a.forks_count || 0); },
      updated: function (a, b) { return new Date(b.updated_at || 0) - new Date(a.updated_at || 0); },
      created: function (a, b) { return new Date(b.created_at || 0) - new Date(a.created_at || 0); },
      name: function (a, b) { return a.full_name.localeCompare(b.full_name); }
    };
    list.sort(by[state.sort] || by.stars);
    return list;
  }

  /* ---------------- rendering: cards ---------------- */
  var ICON_STAR = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.613a.75.75 0 0 1 .416 1.28l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.37a.75.75 0 0 1 .416-1.28l4.21-.61L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>';
  var ICON_FORK = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M5 5.372v.878c0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75v-.878a2.25 2.25 0 1 1 1.5 0v.878a2.25 2.25 0 0 1-2.25 2.25h-1.5v2.128a2.251 2.251 0 1 1-1.5 0V8.5h-1.5A2.25 2.25 0 0 1 3.5 6.25v-.878a2.25 2.25 0 1 1 1.5 0ZM5 3.25a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm6.75.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-3 8.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Z"/></svg>';
  var ICON_EYE = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 2c1.981 0 3.671.992 4.933 2.078 1.27 1.091 2.187 2.345 2.637 3.383a1.085 1.085 0 0 1 0 .878c-.45 1.038-1.367 2.292-2.637 3.383C11.671 12.808 9.981 13.8 8 13.8c-1.981 0-3.671-.992-4.933-2.078C1.797 10.63.88 9.376.43 8.339a1.085 1.085 0 0 1 0-.878C.88 6.423 1.797 5.169 3.067 4.078 4.329 2.992 6.019 2 8 2ZM1.679 7.932a.75.75 0 0 0 0 .136c.11.323.567 1.05 1.37 1.74C4.215 10.784 6.012 12.3 8 12.3c1.988 0 3.785-1.516 4.951-2.492.802-.69 1.26-1.417 1.37-1.74a.75.75 0 0 0 0-.136c-.11-.323-.567-1.05-1.37-1.74C11.785 5.216 9.988 3.7 8 3.7c-1.988 0-3.785 1.516-4.951 2.492-.802.69-1.26 1.417-1.37 1.74ZM8 10a2 2 0 1 1-.001-3.999A2 2 0 0 1 8 10Z"/></svg>';
  var ICON_ISSUE = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"/><path fill="currentColor" d="M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z"/></svg>';

  function topicsHtml(topics, limit) {
    if (!topics || !topics.length) return "";
    var shown = topics.slice(0, limit || 4);
    var html = shown.map(function (t) { return '<span class="topic">' + esc(t) + "</span>"; }).join("");
    if (topics.length > shown.length) html += '<span class="topic more">+' + (topics.length - shown.length) + "</span>";
    return '<div class="topics">' + html + "</div>";
  }

  function cardHtml(r, idx) {
    var delay = (typeof idx === "number") ? ' style="animation-delay:' + Math.min(idx, 16) * 35 + 'ms"' : "";
    var isFav = favorites.has(r.full_name);
    var parts = String(r.full_name || "").split("/");
    var owner = parts[0] || "", repo = parts[1] || r.name || "";
    var desc = r.note || r.description || "Без описания";
    var altDesc = (r.note && r.description && r.note !== r.description)
      ? '<p class="card-desc-en" title="' + esc(r.description) + '">' + esc(r.description) + "</p>" : "";
    return (
      '<article class="repo-card"' + delay + ' data-full="' + esc(r.full_name) + '" tabindex="0" role="button" aria-label="Открыть детали ' + esc(r.full_name) + '">' +
        '<div class="card-main">' +
          '<div class="card-top">' +
            (r.owner_avatar ? '<img class="card-avatar" src="' + esc(r.owner_avatar) + '&s=64" alt="" loading="lazy" width="30" height="30">' : "") +
            '<h3 class="card-title"><a href="' + esc(r.html_url) + '" target="_blank" rel="noopener noreferrer" data-stop><span class="owner">' + esc(owner) + '</span> / ' + esc(repo) + "</a></h3>" +
            '<div class="card-badges">' +
              (r.is_mine ? '<span class="badge mine">мой</span>' : "") +
              '<span class="badge cat">' + esc(r.category) + "</span>" +
              '<button type="button" class="fav-btn' + (isFav ? " is-fav" : "") + '" data-fav="' + esc(r.full_name) + '" aria-pressed="' + isFav + '" title="' + (isFav ? "Убрать из избранного" : "В избранное") + '">' + ICON_STAR + "</button>" +
            "</div>" +
          "</div>" +
          '<p class="card-desc">' + esc(desc) + "</p>" + altDesc +
          topicsHtml(r.topics) +
        "</div>" +
        '<div class="card-foot">' +
          (r.language ? '<span class="stat"><span class="lang-dot" style="background:' + langColor(r.language) + '"></span>' + esc(r.language) + "</span>" : "") +
          '<span class="stat" title="' + fmtFull(r.stargazers_count) + " звёзд\">" + ICON_STAR + fmt(r.stargazers_count) + "</span>" +
          '<span class="stat" title="' + fmtFull(r.forks_count) + " форков\">" + ICON_FORK + fmt(r.forks_count) + "</span>" +
          (r.archived ? '<span class="badge">архив</span>' : "") +
          '<span class="stat updated" title="' + esc(fmtDate(r.updated_at)) + '">обновлён ' + esc(timeAgo(r.updated_at)) + "</span>" +
        "</div>" +
      "</article>"
    );
  }

  function renderCatalog(repos) {
    var filtered = getFiltered(repos);
    // Сброс порции при смене фильтров; рендерим по 240 карточек (при 1000 в каталоге)
    var filterKey = [state.q, state.cat, state.lang, state.sort, state.favOnly].join("|");
    if (filterKey !== state._filterKey) { state._filterKey = filterKey; state.limit = 240; }
    var shown = filtered.slice(0, state.limit);
    var grid = $("#repoGrid");
    grid.className = "repo-grid" + (state.view === "list" ? " is-list" : "");
    grid.innerHTML = shown.map(cardHtml).join("");
    $("#emptyState").hidden = filtered.length > 0;
    var moreRow = $("#showMoreRow"), moreBtn = $("#showMoreBtn");
    if (moreRow && moreBtn) {
      var remaining = filtered.length - shown.length;
      moreRow.hidden = remaining <= 0;
      if (remaining > 0) moreBtn.textContent = "Показать ещё " + Math.min(240, remaining) + " (осталось " + remaining + " из " + filtered.length + ")";
    }

    var parts = ["На экране " + shown.length + " · всего в каталоге " + repos.length + (filtered.length !== repos.length ? " · по фильтру " + filtered.length : "")];
    if (liveStatus === "live") parts.push("данные GitHub API · " + timeAgo(new Date(lastLiveTs).toISOString()));
    else if (liveStatus === "partial") parts.push("частично обновлено с GitHub API");
    else parts.push("встроенный снимок (автообновление при доступе к API)");
    var snapAt = fmtSnapshot(window.CODEPLUS_SNAPSHOT_AT);
    if (snapAt) parts.push("снимок от бота: " + snapAt);
    $("#resultsMeta").textContent = parts.join(" · ");
    syncUrl();

    // live-индикатор в hero
    var dot = $("#liveDot"), txt = $("#liveStatus");
    if (liveStatus === "live" || liveStatus === "partial") {
      dot.classList.add("ok");
      txt.textContent = "Сборник репозиториев · обновлено " + timeAgo(new Date(lastLiveTs).toISOString());
    } else {
      dot.classList.remove("ok");
      txt.textContent = "Сборник репозиториев · живые данные GitHub API";
    }
  }

  function renderMine(repos) {
    var mine = repos.filter(function (r) { return r.is_mine; })
      .sort(function (a, b) { return (b.stargazers_count || 0) - (a.stargazers_count || 0) || new Date(b.pushed_at || 0) - new Date(a.pushed_at || 0); });
    $("#mineGrid").innerHTML = mine.length ? mine.map(function (r) {
      var parts = String(r.full_name).split("/");
      return (
        '<article class="mine-card repo-card-sm" data-full="' + esc(r.full_name) + '" tabindex="0" role="button" aria-label="Открыть ' + esc(r.full_name) + '">' +
          '<h3><a href="' + esc(r.html_url) + '" target="_blank" rel="noopener noreferrer" data-stop><span style="color:var(--muted);font-weight:500">' + esc(parts[0]) + "</span> / " + esc(parts[1] || "") + "</a></h3>" +
          "<p>" + esc(r.note || r.description || "Без описания") + "</p>" +
          '<div class="card-foot">' +
            (r.language ? '<span class="stat"><span class="lang-dot" style="background:' + langColor(r.language) + '"></span>' + esc(r.language) + "</span>" : "") +
            '<span class="stat" title="' + fmtFull(r.stargazers_count) + '">' + ICON_STAR + fmt(r.stargazers_count) + "</span>" +
            '<span class="stat" title="' + fmtFull(r.forks_count) + '">' + ICON_FORK + fmt(r.forks_count) + "</span>" +
            '<span class="stat updated">обновлён ' + esc(timeAgo(r.pushed_at || r.updated_at)) + "</span>" +
          "</div>" +
        "</article>"
      );
    }).join("") : '<p style="color:var(--muted)">Проекты не загрузились — попробуйте обновить страницу.</p>';
  }

  function renderHeroStats(repos) {
    var stars = repos.reduce(function (s, r) { return s + (Number(r.stargazers_count) || 0); }, 0);
    var langs = new Set(repos.map(function (r) { return r.language; }).filter(Boolean)).size;
    var cats = new Set(repos.map(function (r) { return r.category; }).filter(Boolean)).size;
    animateNumber($('[data-stat="count"]'), repos.length);
    animateNumber($('[data-stat="stars"]'), stars, true);
    animateNumber($('[data-stat="langs"]'), langs);
    animateNumber($('[data-stat="cats"]'), cats);
  }
  function animateNumber(el, target, compact) {
    if (!el) return;
    var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // В фоновой вкладке rAF не тикает — счётчик остался бы на нуле, ставим финал сразу
    if (reduced || document.hidden) { el.textContent = compact ? fmt(target) : fmtFull(target); return; }
    var start = null;
    function step(ts) {
      if (!start) start = ts;
      var p = Math.min(1, (ts - start) / 900);
      var v = Math.round(target * (1 - Math.pow(1 - p, 3)));
      el.textContent = compact ? fmt(v) : fmtFull(v);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function renderCatPills(repos) {
    var counts = { "Все": repos.length };
    repos.forEach(function (r) { counts[r.category] = (counts[r.category] || 0) + 1; });
    var cats = ["Все"].concat(CATEGORIES.filter(function (c) { return counts[c]; }));
    Object.keys(counts).forEach(function (c) { if (cats.indexOf(c) === -1 && c !== "Все") cats.push(c); });
    $("#catPills").innerHTML = cats.map(function (c) {
      return '<button type="button" role="tab" class="cat-pill' + (state.cat === c ? " is-active" : "") + '" data-cat="' + esc(c) + '" aria-selected="' + (state.cat === c) + '">' + esc(c) + '<span class="count">' + counts[c] + "</span></button>";
    }).join("");
  }

  function renderLangFilter(repos) {
    var counts = {};
    repos.forEach(function (r) { if (r.language) counts[r.language] = (counts[r.language] || 0) + 1; });
    var langs = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); });
    var sel = $("#langFilter");
    var current = state.lang;
    sel.innerHTML = '<option>Все языки</option>' + langs.map(function (l) {
      return '<option value="' + esc(l) + '"' + (l === current ? " selected" : "") + ">" + esc(l) + " (" + counts[l] + ")</option>";
    }).join("");
    if (langs.indexOf(current) === -1) { state.lang = "Все языки"; sel.value = "Все языки"; }
    else sel.value = current;
  }

  function renderFavCount() { $("#favCount").textContent = favorites.size; }

  function renderCustomList() {
    var box = $("#customList");
    if (!customRepos.length) {
      box.innerHTML = '<div class="custom-empty">Пока нет добавленных вручную репозиториев</div>';
      return;
    }
    box.innerHTML = customRepos.map(function (r) {
      return '<div class="custom-item">' +
        (r.owner_avatar ? '<img src="' + esc(r.owner_avatar) + '&s=48" alt="" loading="lazy">' : "") +
        '<span class="grow-name"><a href="' + esc(r.html_url) + '" target="_blank" rel="noopener noreferrer">' + esc(r.full_name) + "</a> · " + esc(r.category) + "</span>" +
        '<button type="button" data-remove="' + esc(r.full_name) + '" title="Убрать из сборника">Удалить</button></div>';
    }).join("");
  }

  function renderAll() {
    var repos = getRepos();
    renderCatPills(repos);
    renderLangFilter(repos);
    renderCatalog(repos);
    renderMine(repos);
    renderHeroStats(repos);
    renderFavCount();
    renderCustomList();
  }

  /* ---------------- drawer (details) ---------------- */
  var drawer = $("#drawer"), overlay = $("#drawerOverlay"), drawerBody = $("#drawerBody");
  var lastFocus = null;

  function openDrawer(fullName) {
    var repos = getRepos();
    var r = null;
    repos.forEach(function (x) { if (x.full_name === fullName) r = x; });
    if (!r) return;
    lastFocus = document.activeElement;
    var isFav = favorites.has(r.full_name);
    var parts = String(r.full_name).split("/");
    $("#drawerCategory").textContent = r.category + (r.is_mine ? " · мой проект" : "");

    drawerBody.innerHTML =
      '<div class="d-title">' +
        (r.owner_avatar ? '<img src="' + esc(r.owner_avatar) + '&s=128" alt="">' : "") +
        '<div><h3 id="drawerTitle"><span class="owner">' + esc(parts[0]) + "</span> / " + esc(parts[1] || "") + "</h3>" +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:5px"><span class="badge">публичный</span>' +
        (r.fork ? '<span class="badge">форк</span>' : "") + (r.archived ? '<span class="badge">архив</span>' : "") +
        (r.language ? '<span class="badge"><span class="lang-dot" style="background:' + langColor(r.language) + ';vertical-align:-1px"></span> ' + esc(r.language) + "</span>" : "") +
        "</div></div>" +
      "</div>" +
      (r.note ? '<p class="d-desc"><strong>' + esc(r.note) + "</strong></p>" : "") +
      (r.description ? '<p class="d-desc">' + esc(r.description) + "</p>" : "") +
      (r.homepage ? '<p class="d-homepage">Сайт проекта: <a href="' + esc(r.homepage) + '" target="_blank" rel="noopener noreferrer">' + esc(r.homepage) + "</a></p>" : "") +
      topicsHtml(r.topics, 12) +
      '<div class="d-actions">' +
        '<a class="btn btn-primary" href="' + esc(r.html_url) + '" target="_blank" rel="noopener noreferrer">Открыть на GitHub ↗</a>' +
        '<a class="btn" href="' + esc(r.html_url) + '/stargazers" target="_blank" rel="noopener noreferrer">' + ICON_STAR + " Поставить звезду</a>" +
        '<button type="button" class="btn" data-drawer-fav="' + esc(r.full_name) + '" aria-pressed="' + isFav + '">' + ICON_STAR + (isFav ? " В избранном" : " В избранное") + "</button>" +
      "</div>" +
      '<div class="clone-box"><div class="clone-head"><span style="font-weight:700">Клонировать</span>' +
        '<div class="seg" role="group" aria-label="Тип URL"><button type="button" data-clone-mode="https" class="is-active">HTTPS</button><button type="button" data-clone-mode="ssh">SSH</button></div>' +
        '<span style="margin-left:auto;color:var(--muted);font-size:12px">git clone</span></div>' +
        '<div class="clone-row"><code id="cloneCmd">' + esc(r.clone_url || ("https://github.com/" + r.full_name + ".git")) + '</code>' +
        '<button type="button" class="btn btn-sm" id="copyCloneBtn">Копировать</button></div></div>' +
      '<div class="d-stats">' +
        dStat(fmt(r.stargazers_count), "звёзд", fmtFull(r.stargazers_count), "stars") +
        dStat(fmt(r.forks_count), "форков", fmtFull(r.forks_count), "forks") +
        dStat(fmt(r.watchers_count), "наблюдателей", fmtFull(r.watchers_count), "watchers") +
        dStat(fmt(r.open_issues_count), "открытых issues", fmtFull(r.open_issues_count), "issues") +
        dStat(fmtSizeKB(r.size), "размер", "размер репозитория", "size") +
        dStat(r.license ? esc(r.license.name || r.license.key) : "—", "лицензия", "", "license") +
      "</div>" +
      '<section class="d-section"><h4>Языки</h4><div id="dLangs"><div class="skel-line" style="width:72%"></div><div class="skel-line" style="width:48%"></div></div></section>' +
      '<section class="d-section"><h4>Топ контрибьюторов</h4><div id="dContribs"><div class="skel-line" style="width:60%"></div></div></section>' +
      '<section class="d-section"><h4>README</h4><div id="dReadme"><div class="skel-line" style="width:88%"></div><div class="skel-line" style="width:64%"></div><div class="skel-line" style="width:76%"></div></div></section>' +
      '<section class="d-section"><h4>Информация</h4><dl class="meta-list">' +
        "<dt>Ветка по умолчанию</dt><dd><code>" + esc(r.default_branch || "main") + "</code></dd>" +
        "<dt>Создан</dt><dd>" + esc(fmtDate(r.created_at)) + "</dd>" +
        "<dt>Последний push</dt><dd>" + esc(fmtDate(r.pushed_at)) + " (" + esc(timeAgo(r.pushed_at)) + ")</dd>" +
        "<dt>Обновлено API</dt><dd>" + esc(fmtDate(r.updated_at)) + "</dd>" +
        "<dt>Категория CodePlus</dt><dd>" + esc(r.category) + "</dd>" +
      "</dl></section>";

    overlay.hidden = false;
    drawer.hidden = false;
    document.body.style.overflow = "hidden";
    $("#drawerClose").focus();
    loadDrawerExtras(r);
  }
  function dStat(v, k, title, key) {
    return '<div class="d-stat"><div class="v"' + (key ? ' data-dstat="' + key + '"' : "") + ' title="' + esc(title) + '">' + v + '</div><div class="k">' + esc(k) + "</div></div>";
  }
  function closeDrawer() {
    overlay.hidden = true;
    drawer.hidden = true;
    document.body.style.overflow = "";
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function loadDrawerExtras(r) {
    // Точные данные одним запросом (для авто-репозиториев из поиска лицензия/размер могли отсутствовать)
    apiJson("/repos/" + r.full_name).then(function (d) {
      var marker = drawerBody.querySelector("[data-drawer-fav]");
      if (!marker || marker.dataset.drawerFav !== r.full_name) return; // drawer уже про другой проект
      function setStat(key, text, title) {
        var el = drawerBody.querySelector('[data-dstat="' + key + '"]');
        if (el) { el.textContent = text; if (title) el.title = title; }
      }
      setStat("stars", fmt(d.stargazers_count), fmtFull(d.stargazers_count));
      setStat("forks", fmt(d.forks_count), fmtFull(d.forks_count));
      setStat("watchers", fmt(d.watchers_count), fmtFull(d.watchers_count));
      setStat("issues", fmt(d.open_issues_count), fmtFull(d.open_issues_count));
      setStat("size", fmtSizeKB(d.size), "размер репозитория");
      if (d.license) setStat("license", d.license.name || d.license.key || "—", "");
    }).catch(function () { /* остаёмся со снимком data.js */ });

    // языки
    apiJson("/repos/" + r.full_name + "/languages").then(function (langs) {
      var el = $("#dLangs"); if (!el) return;
      var entries = Object.entries(langs || {}).sort(function (a, b) { return b[1] - a[1]; });
      var total = entries.reduce(function (s, e) { return s + e[1]; }, 0) || 1;
      if (!entries.length) { el.innerHTML = '<p style="color:var(--muted)">Языки не указаны.</p>'; return; }
      var bar = entries.slice(0, 6).map(function (e) {
        return '<span style="width:' + (e[1] / total * 100).toFixed(2) + '%;background:' + langColor(e[0]) + '" title="' + esc(e[0]) + " " + (e[1] / total * 100).toFixed(1) + '%"></span>';
      }).join("");
      var legend = entries.slice(0, 8).map(function (e) {
        return '<span class="li"><span class="lang-dot" style="background:' + langColor(e[0]) + '"></span>' + esc(e[0]) + " <b>" + (e[1] / total * 100).toFixed(1) + "%</b></span>";
      }).join("");
      el.innerHTML = '<div class="lang-bar">' + bar + '</div><div class="lang-legend">' + legend + "</div>";
    }).catch(function () {
      var el = $("#dLangs"); if (el) el.innerHTML = '<p style="color:var(--muted)">Не удалось загрузить языки (лимит API?). Основной язык: <b>' + esc(r.language || "—") + "</b></p>";
    });

    // контрибьюторы
    apiJson("/repos/" + r.full_name + "/contributors?per_page=8").then(function (list) {
      var el = $("#dContribs"); if (!el) return;
      if (!list || !list.length) { el.innerHTML = '<p style="color:var(--muted)">Нет данных.</p>'; return; }
      el.innerHTML = '<div class="contrib-row">' + list.map(function (c) {
        return '<a class="contrib" href="' + esc(c.html_url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(c.login) + '"><img src="' + esc(c.avatar_url) + '&s=88" alt="" loading="lazy"><span class="cname">' + esc(c.login) + '</span><span class="ccount">' + fmtFull(c.contributions) + " коммитов</span></a>";
      }).join("") + "</div>";
    }).catch(function () {
      var el = $("#dContribs"); if (el) el.innerHTML = '<p style="color:var(--muted)">Не удалось загрузить контрибьюторов.</p>';
    });

    // README (GitHub отдаёт готовый отсанитизированный HTML)
    fetch(API + "/repos/" + r.full_name + "/readme", { headers: { "Accept": "application/vnd.github.html+json" } })
      .then(function (resp) { if (!resp.ok) throw new Error("no readme"); return resp.text(); })
      .then(function (html) {
        var el = $("#dReadme"); if (!el) return;
        el.innerHTML = '<div class="readme-box"><div class="readme-head">README.md</div><div class="readme-body">' + html + "</div></div>";
        // все ссылки из README — в новой вкладке
        $all("a", el).forEach(function (a) { a.target = "_blank"; a.rel = "noopener noreferrer"; });
      })
      .catch(function () {
        var el = $("#dReadme"); if (!el) return;
        el.innerHTML = '<p style="color:var(--muted)">README не найден или API временно недоступен. <a href="' + esc(r.html_url) + '#readme" target="_blank" rel="noopener noreferrer">Открыть README на GitHub ↗</a></p>';
      });
  }

  /* ---------------- events ---------------- */
  function setView(v) {
    state.view = v;
    storeSet(LS.view, v);
    $("#viewGrid").classList.toggle("is-active", v === "grid");
    $("#viewGrid").setAttribute("aria-pressed", String(v === "grid"));
    $("#viewList").classList.toggle("is-active", v === "list");
    $("#viewList").setAttribute("aria-pressed", String(v === "list"));
    renderCatalog(getRepos());
  }

  function toggleFav(fullName) {
    if (favorites.has(fullName)) { favorites.delete(fullName); toast("Убрано из избранного"); }
    else { favorites.add(fullName); toast("Добавлено в избранное: " + fullName); }
    storeSet(LS.fav, Array.from(favorites));
    renderAll();
  }

  /* Фильтры/поиск живут в URL (?q=&cat=&lang=&sort=&view=&fav=1) — ссылками можно делиться */
  function applyUrlParams() {
    var p;
    try { p = new URLSearchParams(location.search); } catch (e) { return; }
    var q = p.get("q");
    if (q) {
      state.q = q;
      var hs = $("#heroSearch"), cs = $("#catalogSearch");
      if (hs) hs.value = q;
      if (cs) cs.value = q;
    }
    var cat = p.get("cat");
    if (cat && (cat === "Все" || CATEGORIES.indexOf(cat) >= 0)) state.cat = cat;
    var lang = p.get("lang");
    if (lang) state.lang = lang;
    var sort = p.get("sort");
    if (sort && ["stars", "forks", "updated", "created", "name"].indexOf(sort) >= 0) state.sort = sort;
    var view = p.get("view");
    if (view === "list" || view === "grid") state.view = view;
    if (p.get("fav") === "1") {
      state.favOnly = true;
      var ft = $("#favToggle");
      if (ft) { ft.setAttribute("aria-pressed", "true"); ft.classList.add("is-pressed"); }
    }
  }
  function syncUrl() {
    try {
      var p = new URLSearchParams();
      if (state.q) p.set("q", state.q);
      if (state.cat && state.cat !== "Все") p.set("cat", state.cat);
      if (state.lang && state.lang !== "Все языки") p.set("lang", state.lang);
      if (state.sort && state.sort !== "stars") p.set("sort", state.sort);
      if (state.view === "list") p.set("view", "list");
      if (state.favOnly) p.set("fav", "1");
      var qs = p.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
    } catch (e) { /* file:// и прочие экзотики — просто без синхронизации URL */ }
  }

  function bindEvents() {
    var heroSearch = $("#heroSearch"), catSearch = $("#catalogSearch");
    function syncSearch(v, source) {
      state.q = v;
      if (source !== heroSearch) heroSearch.value = v;
      if (source !== catSearch) catSearch.value = v;
      renderCatalog(getRepos());
    }
    heroSearch.addEventListener("input", function (e) { syncSearch(e.target.value, heroSearch); });
    catSearch.addEventListener("input", function (e) { syncSearch(e.target.value, catSearch); });
    $("#heroSearchForm").addEventListener("submit", function (e) {
      e.preventDefault();
      document.getElementById("catalog").scrollIntoView({ behavior: "smooth" });
    });

    $all(".tag-chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        if (chip.dataset.cat) {
          state.cat = chip.dataset.cat; state.q = "";
          heroSearch.value = ""; catSearch.value = "";
        } else {
          state.q = chip.dataset.query || "";
          heroSearch.value = state.q; catSearch.value = state.q;
        }
        renderAll();
        document.getElementById("catalog").scrollIntoView({ behavior: "smooth" });
      });
    });

    $("#catPills").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-cat]"); if (!btn) return;
      state.cat = btn.dataset.cat;
      renderAll();
    });

    $("#langFilter").addEventListener("change", function (e) { state.lang = e.target.value; renderCatalog(getRepos()); });
    $("#sortSelect").addEventListener("change", function (e) {
      state.sort = e.target.value; storeSet(LS.sort, state.sort); renderCatalog(getRepos());
    });
    $("#favToggle").addEventListener("click", function () {
      state.favOnly = !state.favOnly;
      this.setAttribute("aria-pressed", String(state.favOnly));
      this.classList.toggle("is-pressed", state.favOnly);
      renderCatalog(getRepos());
    });
    $("#randomBtn").addEventListener("click", function () {
      var list = getFiltered(getRepos());
      if (!list.length) { toast("В текущей подборке пусто — измените фильтры", true); return; }
      openDrawer(list[Math.floor(Math.random() * list.length)].full_name);
    });
    $("#viewGrid").addEventListener("click", function () { setView("grid"); });
    $("#viewList").addEventListener("click", function () { setView("list"); });
    $("#showMoreBtn").addEventListener("click", function () {
      state.limit = (state.limit || 240) + 240;
      renderCatalog(getRepos());
    });
    $("#resetFilters").addEventListener("click", function () {
      state.q = ""; state.cat = "Все"; state.lang = "Все языки"; state.favOnly = false;
      heroSearch.value = ""; catSearch.value = "";
      $("#favToggle").setAttribute("aria-pressed", "false");
      $("#favToggle").classList.remove("is-pressed");
      renderAll();
    });
    $("#refreshBtn").addEventListener("click", function () { refreshLive(true, false); });

    // клики по карточкам каталога и «моих»
    function cardClickHandler(e) {
      var favBtn = e.target.closest("[data-fav]");
      if (favBtn) { e.preventDefault(); e.stopPropagation(); toggleFav(favBtn.dataset.fav); return; }
      if (e.target.closest("[data-stop]")) return; // ссылка на GitHub внутри карточки
      var card = e.target.closest("[data-full]");
      if (card) openDrawer(card.dataset.full);
    }
    $("#repoGrid").addEventListener("click", cardClickHandler);
    $("#mineGrid").addEventListener("click", cardClickHandler);
    [$("#repoGrid"), $("#mineGrid")].forEach(function (root) {
      root.addEventListener("keydown", function (e) {
        if (e.key !== "Enter" && e.key !== " ") return;
        var card = e.target.closest("[data-full]");
        if (card && e.target === card) { e.preventDefault(); openDrawer(card.dataset.full); }
      });
    });

    // Спотлайт за курсором на карточках каталога (CSS рисует свечение по --mx/--my)
    document.addEventListener("pointermove", function (e) {
      if (e.pointerType !== "mouse" || !e.target.closest) return;
      var card = e.target.closest(".repo-card");
      if (!card) return;
      var rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      card.style.setProperty("--mx", ((e.clientX - rect.left) / rect.width * 100).toFixed(1) + "%");
      card.style.setProperty("--my", ((e.clientY - rect.top) / rect.height * 100).toFixed(1) + "%");
    }, { passive: true });

    // drawer
    $("#drawerClose").addEventListener("click", closeDrawer);
    overlay.addEventListener("click", closeDrawer);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !drawer.hidden) closeDrawer();
      var tag = (document.activeElement || {}).tagName;
      var typing = tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";
      if (e.key === "/" && !typing) {
        e.preventDefault();
        heroSearch.focus();
        heroSearch.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
    drawerBody.addEventListener("click", function (e) {
      var favBtn = e.target.closest("[data-drawer-fav]");
      if (favBtn) { toggleFav(favBtn.dataset.drawerFav); openDrawer(favBtn.dataset.drawerFav); return; }
      var modeBtn = e.target.closest("[data-clone-mode]");
      if (modeBtn) {
        var full = drawerBody.querySelector("[data-drawer-fav]").dataset.drawerFav;
        $all("[data-clone-mode]", drawerBody).forEach(function (b) { b.classList.toggle("is-active", b === modeBtn); });
        var cmd = modeBtn.dataset.cloneMode === "ssh"
          ? "git@github.com:" + full + ".git"
          : "https://github.com/" + full + ".git";
        $("#cloneCmd").textContent = cmd;
        return;
      }
      if (e.target.closest("#copyCloneBtn")) {
        copyText($("#cloneCmd").textContent.trim(), "Команда клонирования скопирована");
      }
    });

    // добавление репозитория
    var addForm = $("#addForm"), addInput = $("#addInput"), addSubmit = $("#addSubmit"), addHint = $("#addHint");
    $all("[data-fill]").forEach(function (b) {
      b.addEventListener("click", function () { addInput.value = b.dataset.fill; addInput.focus(); });
    });
    addForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var raw = addInput.value.trim()
        .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
        .replace(/\.git$/i, "").replace(/\/+$/, "");
      var m = raw.match(/^([\w.-]+)\/([\w.-]+)$/);
      if (!m) { toast("Введите в формате owner/repo", true); addInput.focus(); return; }
      var fullName = m[1] + "/" + m[2];
      var exists = getRepos().some(function (r) { return r.full_name.toLowerCase() === fullName.toLowerCase(); });
      if (exists) { toast(fullName + " уже есть в сборнике", true); return; }
      addSubmit.disabled = true; addSubmit.textContent = "Запрашиваем GitHub API…";
      addHint.textContent = "Запрашиваем " + fullName + " с api.github.com…";
      apiJson("/repos/" + fullName)
        .then(function (d) {
          var slim = slimFromApi(d, $("#addCategory").value, "", d.owner && d.owner.login === MINE_OWNER);
          customRepos.unshift(slim);
          storeSet(LS.custom, customRepos);
          if (liveCache && liveCache.map) { liveCache.map[fullName.toLowerCase()] = slim; storeSet(LS.cache, liveCache); }
          addInput.value = "";
          addHint.textContent = "Добавлено в каталог и сохранено в этом браузере.";
          toast("Репозиторий " + fullName + " добавлен в сборник");
          renderAll();
          document.getElementById("catalog").scrollIntoView({ behavior: "smooth" });
        })
        .catch(function () {
          addHint.textContent = "Не удалось найти репозиторий или GitHub API недоступен (лимит запросов). Проверьте написание owner/repo.";
          toast("Репозиторий не найден или API недоступен", true);
        })
        .then(function () { addSubmit.disabled = false; addSubmit.textContent = "Проверить и добавить"; });
    });

    $("#customList").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-remove]"); if (!btn) return;
      var fullName = btn.dataset.remove;
      customRepos = customRepos.filter(function (r) { return r.full_name !== fullName; });
      storeSet(LS.custom, customRepos);
      if (liveCache && liveCache.map) { delete liveCache.map[fullName.toLowerCase()]; storeSet(LS.cache, liveCache); }
      toast(fullName + " удалён из вашего сборника");
      renderAll();
    });

    // тема (плавное переключение — см. switchTheme)
    $("#themeToggle").addEventListener("click", function () {
      var cur = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
      switchTheme(cur);
    });
  }

  var themeSwitchInProgress = false;
  function switchTheme(next) {
    if (themeSwitchInProgress) return;
    themeSwitchInProgress = true;
    var root = document.documentElement;
    root.classList.add("theme-switching"); // отключаем transition'ы DOM на время переключения
    var overlay = document.createElement("div");
    overlay.className = "theme-fade";
    overlay.style.background = next === "dark" ? "#070a12" : "#edf1f9";
    overlay.setAttribute("aria-hidden", "true");
    document.body.appendChild(overlay);
    requestAnimationFrame(function () { overlay.classList.add("on"); });
    setTimeout(function () {
      applyTheme(next); // сама смена темы происходит под непрозрачным оверлеем
      storeSet(LS.theme, next);
    }, 260);
    setTimeout(function () { overlay.classList.add("off"); }, 300);
    setTimeout(function () {
      overlay.remove();
      root.classList.remove("theme-switching");
      themeSwitchInProgress = false;
    }, 640);
  }

  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    $("#themeIconSun").hidden = t === "light";
    $("#themeIconMoon").hidden = t !== "light";
  }

  // автообновление: интервал + при возвращении на вкладку
  function startAutoRefresh() {
    setInterval(function () {
      if (document.visibilityState === "visible") refreshLive(false, true);
    }, AUTO_REFRESH_MS);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") refreshLive(false, true);
    });
  }

  /* ---------------- terminal typing ---------------- */
  function initTerminal() {
    var el = $("#terminalText");
    if (!el) return;
    var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var lines = [
      { t: "cmd", x: "$ gh repo list n0pl3zx --limit 4" },
      { t: "out", x: "coded   gamedir   iskra_beta   vpn-t3sahur" },
      { t: "cmd", x: "$ git clone https://github.com/ollama/ollama.git" },
      { t: "out", x: "Cloning into 'ollama'... done.  ★ 190.6k" },
      { t: "cmd", x: "$ codeplus refresh --all" },
      { t: "out", x: getRepos().length + " repos synced · 6 categories · 0 errors" },
      { t: "dim", x: "# нажмите карточку — README, языки и контрибьюторы загрузятся сами" }
    ];
    function renderAllLines(upto, partial) {
      var html = "";
      for (var i = 0; i < lines.length && i < upto; i++) {
        var cls = lines[i].t === "cmd" ? "cmd" : lines[i].t === "out" ? "out" : "dim";
        var text = (i === upto - 1 && partial != null) ? partial : lines[i].x;
        html += '<span class="' + cls + '">' + esc(text) + "</span>\n";
      }
      el.innerHTML = html;
    }
    if (reduced) { renderAllLines(lines.length, null); return; }
    var li = 0;
    function typeCmd() {
      if (li >= lines.length) { setTimeout(function () { li = 0; el.innerHTML = ""; typeCmd(); }, 5200); return; }
      var line = lines[li];
      if (line.t !== "cmd") { renderAllLines(li + 1, null); li++; setTimeout(typeCmd, 420); return; }
      var n = 0;
      (function tick() {
        n += 2;
        renderAllLines(li + 1, line.x.slice(0, n));
        if (n < line.x.length) setTimeout(tick, 18);
        else { li++; setTimeout(typeCmd, 380); }
      })();
    }
    typeCmd();
  }

  /* ---------------- новогодняя тема (1 декабря — 3 января) ---------------- */
  function initNewYear() {
    var now = new Date();
    var active = now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() <= 3);
    (function () {
      if (!(now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() <= 5))) return;
      var meter = document.createElement("div");
      meter.className = "perf-meter";
      meter.setAttribute("aria-hidden", "true");
      document.body.appendChild(meter);
      var frames = 0, last = performance.now();
      (function loop(t) {
        frames++;
        if (t - last >= 500) {
          meter.textContent = Math.round(frames * 1000 / (t - last)) + " FPS";
          frames = 0;
          last = t;
          var n2 = new Date();
          if (n2.getMonth() === 0 && n2.getDate() > 5) { meter.remove(); return; }
        }
        requestAnimationFrame(loop);
      })(performance.now());
    })();
    if (!active) return;
    document.documentElement.classList.add("newyear");
    var nyEl = document.getElementById("nyCountdown");
    if (nyEl) {
      if (now.getMonth() === 11) {
        var days = Math.ceil((new Date(now.getFullYear() + 1, 0, 1) - now) / 864e5);
        nyEl.textContent = "✦ До Нового года — " + days + " " + plural(days, "день", "дня", "дней");
      } else {
        nyEl.textContent = "✦ С Новым годом! Новогодняя тема — до 3 января";
      }
      nyEl.hidden = false;
    }

    // Гирлянда: провисающие дуги-провода с лампочками на ножках над hero (svg, несколько провисов)
    var hero = document.querySelector(".hero");
    function buildGarland() {
      if (!hero) return;
      var old = hero.querySelector(".garland-svg");
      if (old) old.remove();
      var Wpx = window.innerWidth;
      var count = Math.max(2, Math.ceil(Wpx / 360));
      var seg = Wpx / count;
      var NS = "http://www.w3.org/2000/svg";
      function el(name, attrs) {
        var node = document.createElementNS(NS, name);
        Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
        return node;
      }
      var svg = el("svg", { "class": "garland-svg", viewBox: "0 0 " + Wpx + " 76", preserveAspectRatio: "none", "aria-hidden": "true" });
      var colors = ["#fbbf24", "#fb7185", "#34d399", "#38bdf8", "#f97316"];
      var bulbIndex = 0;
      for (var s = 0; s < count; s++) {
        var x0 = s * seg, x1 = x0 + seg, mx = (x0 + x1) / 2;
        var sag = 30 + (s % 2) * 9;
        svg.appendChild(el("path", { d: "M " + x0.toFixed(1) + " 0 Q " + mx.toFixed(1) + " " + (sag * 2) + " " + x1.toFixed(1) + " 0", "class": "garland-wire" }));
        var per = Math.max(5, Math.floor(seg / 38));
        for (var j = 0; j < per; j++) {
          var t = 0.08 + 0.84 * (per === 1 ? 0.5 : j / (per - 1));
          var ix = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * mx + t * t * x1;
          var iy = 4 * (1 - t) * t * sag;
          var stemLen = 5 + (bulbIndex % 3);
          var color = colors[bulbIndex % colors.length];
          var delay = (((bulbIndex * 137) % 1600) / 1000) + "s";
          var r = 3.8 + (bulbIndex % 3) * 0.8;
          var cy = iy + stemLen + 3 + r;
          var stem = el("line", { x1: ix.toFixed(1), y1: iy.toFixed(1), x2: ix.toFixed(1), y2: (iy + stemLen).toFixed(1), stroke: "rgba(24,24,27,.55)", "stroke-width": "1.4" });
          svg.appendChild(stem);
          svg.appendChild(el("rect", { x: (ix - 1.8).toFixed(1), y: (iy + stemLen - 1).toFixed(1), width: "3.6", height: "4", rx: "1", fill: "#27272a" }));
          var halo = el("circle", { cx: ix.toFixed(1), cy: cy.toFixed(1), r: (r * 2.3).toFixed(1), fill: color, opacity: "0.16", "class": "bulb-svg" });
          halo.style.animationDelay = delay;
          svg.appendChild(halo);
          var bulb = el("circle", { cx: ix.toFixed(1), cy: cy.toFixed(1), r: r.toFixed(1), fill: color, "class": "bulb-svg" });
          bulb.style.animationDelay = delay;
          bulb.style.filter = "drop-shadow(0 0 5px " + color + ")";
          svg.appendChild(bulb);
          var shine = el("circle", { cx: (ix - r * 0.35).toFixed(1), cy: (cy - r * 0.35).toFixed(1), r: (r * 0.32).toFixed(1), fill: "#ffffff", opacity: "0.75", "class": "bulb-svg" });
          shine.style.animationDelay = delay;
          svg.appendChild(shine);
          bulbIndex++;
        }
      }
      hero.appendChild(svg);
    }
    buildGarland();
    var garlandResizeTimer = null;
    window.addEventListener("resize", function () {
      clearTimeout(garlandResizeTimer);
      garlandResizeTimer = setTimeout(buildGarland, 250);
    });

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    // Снег на канвасе: падает, скапливается шапкой на верхних краях карточек;
    // движение курсора или тап по карточке стряхивают снег (разлетается и опадает)
    var canvas = document.createElement("canvas");
    canvas.className = "snow-canvas";
    canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(canvas);
    var ctx = canvas.getContext("2d");
    var W = 0, H = 0, flakes = [], cardRecs = [], lastRectRefresh = -9999;
    var snowStore = new Map();   // снег живёт на самой карточке, а не на её координатах
    var rectsDirty = true;       // при скролле пересчитываем позиции сразу, иначе снег висит там, где карточки уже нет
    var lastScrollAt = -9999, wasScrolling = false;
    function newFlake(top) {
      var depth = Math.random(); // 0 — далёкий план, 1 — крупный снег у камеры
      return {
        x: Math.random() * Math.max(W, 1), y: top ? -6 : Math.random() * Math.max(H, 1),
        depth: depth,
        r: 0.6 + depth * 2.0,
        s: 0.5 + depth * 1.9,
        vx: 0, vy: 0,
        phase: Math.random() * Math.PI * 2,
        swayAmp: 0.25 + depth * 1.1,
        swayFreq: 0.0007 + depth * 0.0011,
        rot: Math.random() * Math.PI,
        rotSpeed: (Math.random() - 0.5) * 0.03 * (0.4 + depth)
      };
    }
    function resize() {
      W = canvas.width = window.innerWidth;
      H = canvas.height = window.innerHeight;
    }
    resize();
    var initCount = Math.min(190, Math.max(60, Math.floor(W / 8)));
    for (var fi = 0; fi < initCount; fi++) flakes.push(newFlake(false));
    window.addEventListener("resize", function () { resize(); rectsDirty = true; });
    window.addEventListener("scroll", function () { rectsDirty = true; lastScrollAt = performance.now(); }, { passive: true });

    function refreshRects() {
      var vh = window.innerHeight;
      var next = [];
      Array.prototype.slice.call(document.querySelectorAll(".repo-card, .mine-card")).forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (!(r.top + r.height > -60 && r.top < vh + 60 && r.width > 0)) return; // за пределами экрана
        // ключ — имя репозитория: снег переживает перерендер DOM (фильтр, живой рефреш, порции)
        var key = el.dataset.full || "";
        var snow = snowStore.get(key);
        if (!snow) { snow = []; snowStore.set(key, snow); }
        next.push({ el: el, x: r.left, y: r.top, w: r.width, h: r.height, snow: snow });
      });
      cardRecs = next;
      while (snowStore.size > 400) snowStore.delete(snowStore.keys().next().value);
    }
    // Локальное стряхивание: сносит только снег в радиусе от курсора/тапа, остальная шапка остаётся
    function shakeCard(rec, pvx, cx, cy, radius) {
      var n = 0;
      for (var i = rec.snow.length - 1; i >= 0; i--) {
        var s = rec.snow[i];
        var sx = rec.x + s.dx, sy = rec.y + 3 + s.layer * 3.2 + (s.jy || 0);
        if (cx != null) {
          var dx = sx - cx, dy = sy - cy;
          if (dx * dx + dy * dy > radius * radius) continue;
        }
        var nf = newFlake(false);
        nf.x = sx;
        nf.y = sy;
        nf.vx = (Math.random() * 3.4 - 1.7) + (pvx || 0) * 0.06;
        nf.vy = Math.random() * 1.6 - 0.4;
        flakes.push(nf);
        rec.snow.splice(i, 1);
        n++;
      }
      if (flakes.length > 280) flakes.splice(0, flakes.length - 280);
      return n;
    }
    function shakeAt(x, y, pvx, radius) {
      var shaken = 0;
      cardRecs.forEach(function (rec) {
        if (x >= rec.x - 4 && x <= rec.x + rec.w + 4 && y >= rec.y - 4 && y <= rec.y + rec.h + 4) {
          shaken += shakeCard(rec, pvx, x, y, radius || 95);
        }
      });
      return shaken;
    }

    var pointer = { x: -9999, y: -9999, vx: 0, vy: 0 };
    function poke(e) {
      var nx = e.clientX, ny = e.clientY;
      var pvx = Math.max(-45, Math.min(45, nx - pointer.x));
      var pvy = Math.max(-45, Math.min(45, ny - pointer.y));
      pointer.vx = pvx;
      pointer.vy = pvy;
      pointer.x = nx;
      pointer.y = ny;
      shakeAt(nx, ny, pvx, e.type === "pointerdown" ? 150 : 95); // движение/тап стряхивает снег вокруг курсора
      var R = 115, R2 = R * R;
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        var dx = f.x - nx, dy = f.y - ny;
        var d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          var d = Math.sqrt(d2) || 1;
          var force = (1 - d / R) * 3.0;
          f.vx += (dx / d) * force + pvx * 0.09;
          f.vy += (dy / d) * force + pvy * 0.09;
        }
      }
    }
    window.addEventListener("pointermove", poke, { passive: true });
    window.addEventListener("pointerdown", poke, { passive: true }); // тап по телефону

    (function tick(t) {
      // пока листаем — снег незаметно уходит (opacity), по окончании скролла плавно возвращается
      var scrollingNow = t - lastScrollAt < 160;
      if (scrollingNow !== wasScrolling) {
        wasScrolling = scrollingNow;
        canvas.style.opacity = scrollingNow ? "0.08" : "1";
      }
      if (!document.hidden && !document.documentElement.classList.contains("theme-switching")) {
        // во время скролла пересчёт не чаще ~10 раз в секунду (не дёргаем layout каждый кадр)
        if ((rectsDirty && t - lastRectRefresh > 90) || t - lastRectRefresh > 600) { refreshRects(); rectsDirty = false; lastRectRefresh = t; }
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = "#ffffff";
        var wind = Math.sin(t * 0.00013) * 0.55 + Math.sin(t * 0.00047 + 1.7) * 0.4; // порывы ветра
        // падающий снег + посадка на карточки
        for (var i = flakes.length - 1; i >= 0; i--) {
          var f = flakes[i];
          var prevY = f.y;
          f.vx *= 0.9;
          f.vy *= 0.9;
          if (f.vx > 8) f.vx = 8; else if (f.vx < -8) f.vx = -8;
          if (f.vy > 8) f.vy = 8; else if (f.vy < -8) f.vy = -8;
          f.x += f.vx + Math.sin(t * f.swayFreq + f.phase) * f.swayAmp * 0.55 + wind * (0.25 + f.depth * 0.75);
          f.y += f.s + f.vy;
          f.rot += f.rotSpeed;
          var settled = false;
          if (f.vy > -1.5 && !wasScrolling) {
            for (var ci = 0; ci < cardRecs.length; ci++) {
              var rec = cardRecs[ci];
              // верхняя полоса карточки — зона накопления снега
              if (f.x >= rec.x && f.x <= rec.x + rec.w && f.y >= rec.y + 3 && f.y <= rec.y + 40) {
                var pointerOnCard = pointer.x >= rec.x && pointer.x <= rec.x + rec.w && pointer.y >= rec.y && pointer.y <= rec.y + rec.h;
                if (!pointerOnCard && rec.snow.length < 110) {
                  var dxr = f.x - rec.x, col = 0;
                  rec.snow.forEach(function (s) { if (Math.abs(s.dx - dxr) < 7) col++; });
                  var layer = col >= 5 ? 3 + Math.floor(Math.random() * 3) : col;
                  rec.snow.push({ dx: dxr, layer: layer, r: Math.min(f.r, 2.3), jy: Math.random() * 2 - 1, rot: (Math.random() - 0.5) * 0.7 });
                  settled = true;
                }
                break;
              }
            }
          }
          if (settled) { flakes.splice(i, 1); continue; }
          if (f.y > H + 6) { f.y = -6; f.x = Math.random() * Math.max(W, 1); f.vx = 0; f.vy = 0; }
          if (f.x > W + 6) f.x = -6; else if (f.x < -6) f.x = W + 6;
          ctx.globalAlpha = 0.22 + f.depth * 0.6;
          if (f.r >= 1.7) {
            // крупный снег у камеры — снежинка-звёздочка с вращением
            ctx.save();
            ctx.translate(f.x, f.y);
            ctx.rotate(f.rot);
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = Math.max(0.8, f.r * 0.42);
            ctx.lineCap = "round";
            ctx.beginPath();
            for (var sp = 0; sp < 3; sp++) {
              var a = sp * Math.PI / 3;
              ctx.moveTo(Math.cos(a) * f.r * 1.5, Math.sin(a) * f.r * 1.5);
              ctx.lineTo(-Math.cos(a) * f.r * 1.5, -Math.sin(a) * f.r * 1.5);
            }
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(0, 0, f.r * 0.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          } else {
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        // пополнение снегопада по мере посадки на карточки
        while (flakes.length < 190) flakes.push(newFlake(true));
        // осевший снег на карточках: только комочки-снежинки, без сплошной полосы-контура
        ctx.fillStyle = "#ffffff";
        cardRecs.forEach(function (rec) {
          if (!rec.snow.length) return;
          rec.snow.forEach(function (s) {
            ctx.globalAlpha = 0.92;
            ctx.beginPath();
            ctx.ellipse(rec.x + s.dx, rec.y + 3 + s.layer * 3.2 + (s.jy || 0), s.r * 2.1, s.r * 1.0, s.rot || 0, 0, Math.PI * 2);
            ctx.fill();
          });
        });
        ctx.globalAlpha = 1;
      }
      requestAnimationFrame(tick);
    })(0);
  }

  /* ---------------- init ---------------- */
  function init() {
    initNewYear();
    applyUrlParams();
    $("#year").textContent = new Date().getFullYear();
    var savedTheme = storeGet(LS.theme, null);
    var initial = savedTheme || (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
    applyTheme(initial);

    $("#sortSelect").value = state.sort;
    $("#addCategory").innerHTML = CATEGORIES.map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === "Инструменты" ? " selected" : "") + ">" + esc(c) + "</option>";
    }).join("");

    setView(state.view === "list" ? "list" : "grid");
    bindEvents();
    renderAll();

    initTerminal();
    startAutoRefresh();
    refreshLive(false, true); // фоновая проверка свежести; при свежем кэше — no-op
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
