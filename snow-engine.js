/* CodePlus Snow Engine — отдельный движок снега (до 3 января).
   Физика: глубина/масса снежинки, терминальная скорость, ветер с порывами,
   турбулентные виляния, посадка на карточки с картой высот кучи и осыпанием,
   локальное стряхивание курсором/тапом, адаптивное качество под фреймтайм. */
(function () {
  "use strict";

  var MAX_FLAKES = 520;
  var COL_W = 7;          // ширина столбца кучи, px
  var MAX_PILE = 20;      // потолок высоты кучи в столбце, px
  var SURFACE_INSET = 4;  // снег лежит от этой линии внутри верха карточки

  var canvas = null, ctx = null, W = 0, H = 0;
  var flakes = [];
  var cards = [];                 // {key, x, y, w, h}
  var piles = new Map();          // key(repo full_name) -> { hs: number[] } высоты по столбцам
  var rectsDirty = true, lastRectRefresh = -9999;
  var lastScrollAt = -9999, wasScrolling = false;
  var pointer = { x: -9999, y: -9999, vx: 0, vy: 0 };
  var targetCount = 240, frameEma = 16.666, adaptTimer = 0, lastT = 0;

  function isSeason() {
    var n = new Date();
    return n.getMonth() === 11 || (n.getMonth() === 0 && n.getDate() <= 3);
  }

  function spawn(top) {
    var depth = Math.random(); // 0 — дальний план, 1 — крупный снег у камеры
    return {
      x: Math.random() * Math.max(W, 1),
      y: top ? -8 : Math.random() * Math.max(H, 1),
      vx: 0, vy: 0,
      depth: depth,
      r: 0.6 + depth * 2.1,
      term: 0.55 + depth * 2.1, // терминальная скорость, px/кадр
      phase: Math.random() * Math.PI * 2,
      swayAmp: 0.3 + depth * 1.2,
      swayFreq: 0.0006 + depth * 0.0013,
      rot: Math.random() * Math.PI,
      rotSpeed: (Math.random() - 0.5) * 0.035 * (0.4 + depth)
    };
  }

  function pileFor(key) {
    var p = piles.get(key);
    if (!p) { p = { hs: [] }; piles.set(key, p); }
    return p;
  }
  function pileCol(pile, dx) {
    var c = Math.floor(dx / COL_W);
    if (c < 0) c = 0;
    while (pile.hs.length <= c) pile.hs.push(0);
    return c;
  }
  function addToPile(pile, col, amount) {
    pile.hs[col] += amount;
    // угол откоса: снег осыпается к соседям, пока склон не станет пологим
    for (var k = 0; k < 3; k++) {
      var changed = false;
      for (var i = 0; i < pile.hs.length; i++) {
        var nb = [i - 1, i + 1];
        for (var j = 0; j < 2; j++) {
          var n = nb[j];
          if (n < 0 || n >= pile.hs.length) continue;
          var diff = pile.hs[i] - pile.hs[n];
          if (diff > 5) {
            var move = Math.min(1.2, (diff - 5) / 2);
            pile.hs[i] -= move;
            pile.hs[n] += move;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    for (var q = 0; q < pile.hs.length; q++) if (pile.hs[q] > MAX_PILE) pile.hs[q] = MAX_PILE;
  }

  function refreshCards() {
    var vh = window.innerHeight;
    var next = [];
    var els = document.querySelectorAll(".repo-card, .mine-card");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var r = el.getBoundingClientRect();
      if (!(r.top + r.height > -70 && r.top < vh + 70 && r.width > 0)) continue;
      next.push({ key: el.dataset.full || "", x: r.left, y: r.top, w: r.width, h: r.height });
    }
    cards = next;
    while (piles.size > 400) piles.delete(piles.keys().next().value);
  }

  function shakeAt(x, y, radius, pvx, pvy) {
    var burst = 0;
    for (var ci = 0; ci < cards.length; ci++) {
      var rec = cards[ci];
      if (!(x >= rec.x - radius && x <= rec.x + rec.w + radius && y >= rec.y - 40 && y <= rec.y + rec.h)) continue;
      var pile = piles.get(rec.key);
      if (!pile) continue;
      for (var c = 0; c < pile.hs.length; c++) {
        var h = pile.hs[c];
        if (h <= 0.2) continue;
        var wx = rec.x + c * COL_W + COL_W / 2;
        var wy = rec.y + SURFACE_INSET - h / 2;
        var dx = wx - x, dy = wy - y;
        if (dx * dx + dy * dy > radius * radius) continue;
        var removed = h * 0.85;
        pile.hs[c] = h - removed;
        var count = Math.min(4, Math.max(1, Math.round(removed / 2)));
        for (var b = 0; b < count && flakes.length < MAX_FLAKES; b++) {
          var f = spawn(false);
          f.x = wx + (Math.random() * 6 - 3);
          f.y = wy;
          f.vx = (Math.random() * 3 - 1.5) + (pvx || 0) * 0.07;
          f.vy = (Math.random() * 1.4 - 0.6) + (pvy || 0) * 0.03;
          flakes.push(f);
          burst++;
        }
      }
    }
    return burst;
  }

  function poke(e) {
    var nx = e.clientX, ny = e.clientY;
    var pvx = Math.max(-45, Math.min(45, nx - pointer.x));
    var pvy = Math.max(-45, Math.min(45, ny - pointer.y));
    pointer.vx = pvx;
    pointer.vy = pvy;
    pointer.x = nx;
    pointer.y = ny;
    shakeAt(nx, ny, e.type === "pointerdown" ? 150 : 95, pvx, pvy);
    var R = 115, R2 = R * R;
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      var dx = f.x - nx, dy = f.y - ny;
      var d2 = dx * dx + dy * dy;
      if (d2 < R2) {
        var d = Math.sqrt(d2) || 1;
        var force = (1 - d / R) * 3.0 * (0.6 + f.depth);
        f.vx += (dx / d) * force + pvx * 0.09;
        f.vy += (dy / d) * force + pvy * 0.09;
      }
    }
  }

  function drawFlake(f) {
    ctx.globalAlpha = 0.22 + f.depth * 0.6;
    if (f.r >= 1.7) {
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

  function drawPiles(t) {
    for (var ci = 0; ci < cards.length; ci++) {
      var rec = cards[ci];
      var pile = piles.get(rec.key);
      if (!pile || !pile.hs.length) continue;
      var cols = pile.hs.length;
      // сглаживаем высоты соседей — поверхность кучи получается живой волной, а не зубьями столбцов
      var sm = new Array(cols);
      var maxH = 0;
      for (var c = 0; c < cols; c++) {
        var prev = c > 0 ? pile.hs[c - 1] : pile.hs[c];
        var next = c < cols - 1 ? pile.hs[c + 1] : pile.hs[c];
        sm[c] = (prev + pile.hs[c] * 2 + next) / 4;
        if (sm[c] > maxH) maxH = sm[c];
      }
      if (maxH < 0.6) continue;
      var baseY = rec.y + SURFACE_INSET;
      var bottomY = rec.y + 5; // основание снега — у самой кромки карточки, заголовок не перекрываем
      function surfacePath(dy) {
        ctx.beginPath();
        ctx.moveTo(rec.x + 1, bottomY + dy);
        var lastX = rec.x + 1;
        for (var j = 0; j < cols; j++) {
          var px = rec.x + j * COL_W + COL_W / 2;
          if (px > rec.x + rec.w - 1) break;
          ctx.lineTo(px, baseY - sm[j] * 0.75 + dy);
          lastX = px;
        }
        ctx.lineTo(Math.min(rec.x + rec.w - 1, lastX + COL_W), bottomY + dy);
        ctx.closePath();
      }
      // контактная тень под снегом — куча не висит в воздухе
      ctx.globalAlpha = 1;
      ctx.fillStyle = "rgba(0,0,0,.20)";
      surfacePath(2.5);
      ctx.fill();
      // тело снега
      var grad = ctx.createLinearGradient(0, baseY - maxH * 0.75, 0, bottomY);
      grad.addColorStop(0, "rgba(255,255,255,.97)");
      grad.addColorStop(1, "rgba(255,255,255,.82)");
      ctx.fillStyle = grad;
      surfacePath(0);
      ctx.fill();
      // бугры-комочки по поверхности
      ctx.fillStyle = "#ffffff";
      for (var b = 0; b < cols; b += 2) {
        if (sm[b] < 1.6) continue;
        var bx = rec.x + b * COL_W + COL_W / 2;
        if (bx > rec.x + rec.w - 4) break;
        ctx.globalAlpha = 0.95;
        ctx.beginPath();
        ctx.ellipse(bx, baseY - sm[b] * 0.75 + 1, COL_W * 0.8, Math.max(1.6, sm[b] * 0.16), 0, Math.PI, 0);
        ctx.fill();
      }
      // редкие блёстки на поверхности
      for (var s2 = 0; s2 < cols; s2 += 9) {
        if (sm[s2] < 2) continue;
        var glint = Math.sin(t * 0.004 + s2 * 2.3 + ci * 1.7);
        if (glint < 0.55) continue;
        ctx.globalAlpha = (glint - 0.55) * 1.4;
        ctx.beginPath();
        ctx.arc(rec.x + s2 * COL_W + COL_W / 2, baseY - sm[s2] * 0.75 + 1, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function tick(t) {
    var dtMs = t - lastT;
    lastT = t;
    if (dtMs > 0 && dtMs < 200) {
      frameEma = frameEma * 0.92 + dtMs * 0.08;
      adaptTimer += dtMs;
      if (adaptTimer > 1200) {
        adaptTimer = 0;
        if (frameEma > 24 && targetCount > 110) targetCount -= 40;
        else if (frameEma < 17.5 && targetCount < 260) targetCount += 20;
      }
    }
    var scrollingNow = t - lastScrollAt < 160;
    if (scrollingNow !== wasScrolling) {
      wasScrolling = scrollingNow;
      canvas.style.opacity = scrollingNow ? "0.08" : "1";
    }
    var paused = document.hidden || document.documentElement.classList.contains("theme-switching");
    if (!paused) {
      if ((rectsDirty && t - lastRectRefresh > 90) || t - lastRectRefresh > 600) {
        refreshCards();
        rectsDirty = false;
        lastRectRefresh = t;
      }
      var dt = Math.min(2, Math.max(0.4, (dtMs || 16.666) / 16.666));
      var wind = Math.sin(t * 0.00013) * 0.55 + Math.sin(t * 0.00047 + 1.7) * 0.4 + Math.sin(t * 0.0016 + 0.5) * 0.18;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#ffffff";
      for (var i = flakes.length - 1; i >= 0; i--) {
        var f = flakes[i];
        f.vy += (f.term - f.vy) * 0.035 * dt;
        var targetVx = wind * (0.25 + f.depth * 0.8);
        f.vx += (targetVx - f.vx) * 0.03 * dt;
        if (f.vx > 9) f.vx = 9; else if (f.vx < -9) f.vx = -9;
        if (f.vy > 9) f.vy = 9; else if (f.vy < -9) f.vy = -9;
        var prevY = f.y;
        f.x += (f.vx + Math.sin(t * f.swayFreq + f.phase) * f.swayAmp * 0.5) * dt;
        f.y += f.vy * dt;
        f.rot += f.rotSpeed * dt;
        var landed = false;
        if (f.vy > -1 && !wasScrolling) {
          for (var ci = 0; ci < cards.length; ci++) {
            var rec = cards[ci];
            var dxr = f.x - rec.x;
            if (dxr < 0 || dxr > rec.w) continue;
            var pile = pileFor(rec.key);
            var col = pileCol(pile, dxr);
            var surfY = rec.y + SURFACE_INSET - pile.hs[col];
            if (f.y >= surfY && prevY < surfY + 4) {
              var onCard = pointer.x >= rec.x && pointer.x <= rec.x + rec.w && pointer.y >= rec.y && pointer.y <= rec.y + rec.h;
              if (!onCard) {
                addToPile(pile, col, 0.9 + f.depth * 1.4);
                landed = true;
              }
              break;
            }
          }
        }
        if (landed) { flakes.splice(i, 1); continue; }
        if (f.y > H + 8) { var nf = spawn(true); flakes[i] = nf; continue; }
        if (f.x > W + 8) f.x = -8; else if (f.x < -8) f.x = W + 8;
        drawFlake(f);
      }
      while (flakes.length < targetCount && flakes.length < MAX_FLAKES) flakes.push(spawn(true));
      drawPiles(t);
    }
    requestAnimationFrame(tick);
  }

  function start() {
    if (window.__snowEngineStarted || !isSeason()) return;
    window.__snowEngineStarted = true;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    canvas = document.createElement("canvas");
    canvas.className = "snow-canvas";
    canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(canvas);
    ctx = canvas.getContext("2d");
    function resize() {
      W = canvas.width = window.innerWidth;
      H = canvas.height = window.innerHeight;
      rectsDirty = true;
    }
    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", function () { rectsDirty = true; lastScrollAt = performance.now(); }, { passive: true });
    window.addEventListener("pointermove", poke, { passive: true });
    window.addEventListener("pointerdown", poke, { passive: true });
    for (var i = 0; i < targetCount; i++) flakes.push(spawn(false));
    lastT = performance.now();
    requestAnimationFrame(tick);
  }

  window.SnowEngine = { start: start };
})();
