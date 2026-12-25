(function () {
  "use strict";

  // Всё считается прямо в телефоне. Вопросы и ответы хранятся только в localStorage
  // этого устройства и никуда не отправляются.
  var D = window.GOROSKOP_DATA;
  var APP_LINK = "https://t.me/raskladotmiklebot?startapp";
  var STORE_KEY = "goroskop.history.v1";
  var HISTORY_MAX = 20;
  var tg = null;
  var current = null; // ответ, который сейчас на экране

  var WEEKDAYS = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
  var MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

  function $(id) { return document.getElementById(id); }

  // ---------- детерминированная случайность для вопросов и миграции старой карты дня ----------
  function hash(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return ((h2 >>> 0) ^ (h1 >>> 0)) >>> 0;
  }
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function order(n, seed) {
    var arr = [];
    for (var i = 0; i < n; i++) arr.push(i);
    var r = rng(seed);
    for (var j = n - 1; j > 0; j--) {
      var k = Math.floor(r() * (j + 1));
      var tmp = arr[j]; arr[j] = arr[k]; arr[k] = tmp;
    }
    return arr;
  }
  // Старый алгоритм карты дня — оставлен только для миграции уже открытых карт.
  function pickDay(list, name, dayNum) {
    var n = list.length;
    var cycle = Math.floor(dayNum / n);
    return list[order(n, hash(name + ":" + cycle))[dayNum % n]];
  }
  function pick(list, r) { return list[Math.floor(r() * list.length)]; }

  // ---------- даты ----------
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function dayNumber(d) { return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }
  function isoDate(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function daysToNewYear(d) { return Date.UTC(d.getFullYear() + 1, 0, 1) / 86400000 - dayNumber(d); }
  function plural(n, one, few, many) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  }
  function daysWord(n) { return n + " " + plural(n, "день", "дня", "дней"); }

  // ---------- расклад «Карта дня» ----------
  var T = D.tarot;
  // Карта дня тянется из всей колоды (taro.js), тексты дня лежат в поле day у каждой карты
  var DAY_CARDS = window.GOROSKOP_TARO.cards;
  var DECK = {};
  DAY_CARDS.forEach(function (c) { DECK[c.id] = c; });
  var OPEN_KEY = "rasklad.opened"; // прежняя версия: дата уже открытой карты
  var DAILY_KEY = "rasklad.day.v2"; // дата и id карты (только на этом устройстве)
  var dayInMemory = null;             // если localStorage недоступен
  var who = T.fallbackName;        // имя для расклада: берётся из Телеграма
  var today = null;                // расклад, который сейчас на экране

  // Имя в нужном падеже: «Анна» → «для Анны», «Олег» → «для Олега»
  var FEM_SOFT = ["любовь", "адель", "нинель", "айгуль", "гузель", "асель", "рахиль", "эсфирь", "юдифь"];
  function nameForms(raw) {
    var s = String(raw || "").trim();
    var m = s.match(/^[А-ЯЁа-яё]+(?:-[А-ЯЁа-яё]+)*/);
    if (!m) {
      s = s.slice(0, 24).trim();
      return s ? { nom: s, gen: s, dat: s } : T.fallbackName; // латиница и прочее не склоняем
    }
    var w = m[0];
    if (w.length > 1 && w === w.toUpperCase()) w = w.charAt(0) + w.slice(1).toLowerCase();
    w = w.charAt(0).toUpperCase() + w.slice(1);
    var low = w.toLowerCase(), stem = w.slice(0, -1), last = low.slice(-1), prev = low.slice(-2, -1);
    if (FEM_SOFT.indexOf(low) >= 0) return { nom: w, gen: stem + "и", dat: stem + "и" };
    if (last === "я") return { nom: w, gen: stem + "и", dat: stem + (prev === "и" ? "и" : "е") };
    if (last === "а") return { nom: w, gen: stem + (/[гкхжшчщ]/.test(prev) ? "и" : "ы"), dat: stem + "е" };
    if (last === "й" || last === "ь") return { nom: w, gen: stem + "я", dat: stem + "ю" };
    if (/[бвгджзклмнпрстфхцчшщ]/.test(last)) return { nom: w, gen: w + "а", dat: w + "у" };
    return { nom: w, gen: w, dat: w };
  }
  function fill(text, nf) {
    return String(text || "").replace(/\{name(_r|_d)?\}/g, function (all, k) {
      return k === "_r" ? nf.gen : k === "_d" ? nf.dat : nf.nom;
    });
  }

  // Воспроизводим старую карту только тогда, когда пользователь уже открыл её
  // до обновления приложения. Для новых дней этот алгоритм больше не используется.
  function specialCard(d) {
    var s = T.special && T.special[isoDate(d).slice(5)];
    return (s && s.card) || "";
  }
  function legacyReadingFor(d) {
    var iso = isoDate(d), n = dayNumber(d);
    var set = (T.custom && T.custom[iso]) || (T.special && T.special[iso.slice(5)]) || null;
    var card = set && set.card && DECK[set.card];
    if (!card) {
      card = pickDay(DAY_CARDS, "tarot", n);
      // За 10 дней до особого дня и 10 дней после его карта не выпадает, чтобы не повторяться
      for (var k = -10; k <= 10; k++) {
        if (k && specialCard(new Date(d.getFullYear(), d.getMonth(), d.getDate() + k)) === card.id) {
          card = pickDay(DAY_CARDS, "tarot-alt", n);
          break;
        }
      }
    }
    var src = set && set.p1 ? set : card.day;
    return { card: card, keys: src.keys || card.day.keys, p1: src.p1, p2: src.p2, sum: src.sum, iso: iso, d: d };
  }

  function dailyConfig(d) {
    var iso = isoDate(d);
    return (T.custom && T.custom[iso]) || (T.special && T.special[iso.slice(5)]) || null;
  }

  // Выбор из всей колоды без исключений вокруг праздничных дат и без смещения
  // от операции остатка: отбрасываем только числа за последней полной группой.
  function randomIndex(n) {
    try {
      var value = new Uint32Array(1), range = 4294967296;
      var limit = range - range % n;
      do { window.crypto.getRandomValues(value); } while (value[0] >= limit);
      return value[0] % n;
    } catch (e) {
      // Старые WebView без Web Crypto.
      return Math.floor(Math.random() * n);
    }
  }

  function dailyReading(d, card) {
    var set = dailyConfig(d);
    // Если конфигурация поменялась после открытия, не подставляем трактовку
    // для другой карты, а сохраняем уже открытую карту.
    var src = set && set.p1 && (!set.card || set.card === card.id) ? set : card.day;
    return { card: card, keys: src.keys || card.day.keys, p1: src.p1, p2: src.p2, sum: src.sum, iso: isoDate(d), d: d };
  }

  function validDaily(record, iso) {
    return !!(record && record.iso === iso && typeof record.card === "string" && own(DECK, record.card));
  }

  function saveDaily(d, card) {
    var record = { iso: isoDate(d), card: card.id };
    dayInMemory = record;
    try { localStorage.setItem(DAILY_KEY, JSON.stringify(record)); } catch (e) { /* остаётся в памяти страницы */ }
  }

  // Только читаем уже открытую карту. Никакой новой случайности до нажатия.
  function readingFor(d) {
    var iso = isoDate(d), record = null, legacy = "";
    if (validDaily(dayInMemory, iso)) return dailyReading(d, DECK[dayInMemory.card]);
    try {
      record = JSON.parse(localStorage.getItem(DAILY_KEY) || "null");
    } catch (e) { /* испорченная запись не мешает открыть новую карту */ }
    if (validDaily(record, iso)) {
      dayInMemory = record;
      return dailyReading(d, DECK[record.card]);
    }
    try { legacy = localStorage.getItem(OPEN_KEY) || ""; } catch (e) {}
    if (legacy === iso) {
      var old = legacyReadingFor(d);
      saveDaily(d, old.card);
      return old;
    }
    return null;
  }

  function drawDaily(d) {
    var opened = readingFor(d);
    if (opened) return opened;
    var set = dailyConfig(d);
    var card = set && set.card && own(DECK, set.card) ? DECK[set.card] : DAY_CARDS[randomIndex(DAY_CARDS.length)];
    saveDaily(d, card);
    return dailyReading(d, card);
  }

  function countdownText(d) {
    var m = d.getMonth(), day = d.getDate();
    if (m === 11 && day === 31) return "Новый год уже сегодня ночью";
    if (m === 11) return "До Нового года " + daysWord(daysToNewYear(d));
    if (m === 0 && day === 1) return "С Новым годом!";
    return "";
  }

  // ---------- рисунок карты ----------
  var SVG_NS = "http://www.w3.org/2000/svg";
  function svgEl(name, attrs) {
    var e = document.createElementNS(SVG_NS, name);
    for (var k in attrs) if (own(attrs, k)) e.setAttribute(k, attrs[k]);
    return e;
  }
  function useSym(id, x, y, s, sw) { return svgEl("use", { href: "#" + id, x: x, y: y, width: s, height: s, "stroke-width": sw }); }
  var SUITS = {
    cups: { emblem: "s-cup", name: "Кубки" },
    pent: { emblem: "s-coin", name: "Пентакли" },
    wands: { emblem: "s-wand", name: "Жезлы" },
    swords: { emblem: "s-sword", name: "Мечи" }
  };
  // Где стоят значки масти на числовых картах и какого они размера
  var PIPS = {
    2: { s: 42, at: [[50, 27], [50, 73]] },
    3: { s: 40, at: [[50, 24], [28, 72], [72, 72]] },
    4: { s: 40, at: [[29, 29], [71, 29], [29, 71], [71, 71]] },
    5: { s: 34, at: [[28, 22], [72, 22], [50, 50], [28, 78], [72, 78]] },
    6: { s: 32, at: [[29, 17], [71, 17], [29, 50], [71, 50], [29, 83], [71, 83]] },
    7: { s: 29, at: [[28, 15], [72, 15], [50, 33], [28, 51], [72, 51], [28, 86], [72, 86]] },
    8: { s: 29, at: [[27, 14], [73, 14], [50, 32], [27, 50], [73, 50], [50, 68], [27, 86], [73, 86]] },
    9: { s: 26, at: [[27, 13], [73, 13], [27, 38], [73, 38], [50, 50], [27, 62], [73, 62], [27, 87], [73, 87]] },
    10: { s: 26, at: [[27, 13], [73, 13], [50, 26], [27, 38], [73, 38], [27, 62], [73, 62], [50, 74], [27, 87], [73, 87]] }
  };
  var COURT = { page: "m-letter", knight: "m-horseshoe", queen: "e-crown", king: "m-crown2" };
  var ROMAN = ["0", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI"];

  function cardArt(card) {
    var svg = svgEl("svg", { viewBox: "0 0 100 100", "class": "tc-art", "aria-hidden": "true", focusable: "false" });
    var rk = card.rank;
    if (!card.suit || rk === 1) svg.appendChild(svgEl("circle", { cx: 50, cy: 50, r: 47, "class": "tc-halo" }));
    if (!card.suit) {
      if (card.art === "duck") svg.appendChild(svgEl("use", { href: "#duck", x: 13, y: 9, width: 74, height: 77 }));
      else svg.appendChild(useSym("e-" + card.art, 8, 8, 84, 2.9));
      return svg;
    }
    var em = SUITS[card.suit].emblem;
    if (rk === 1) {
      svg.appendChild(useSym(em, 12, 12, 76, 3.1));
    } else if (PIPS[rk]) {
      var s = PIPS[rk].s;
      PIPS[rk].at.forEach(function (p) { svg.appendChild(useSym(em, p[0] - s / 2, p[1] - s / 2, s, 150 / s)); });
    } else {
      svg.appendChild(useSym(COURT[rk], 30, 0, 40, 5.6));
      svg.appendChild(useSym(em, 18, 32, 66, 3.4));
    }
    return svg;
  }
  function span(cls, text) {
    var e = document.createElement("span");
    e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function cardFace(card) {
    var f = span("tc-face tc-" + (card.suit || "major"));
    f.appendChild(span("tc-top", card.suit ? SUITS[card.suit].name : ROMAN[card.num]));
    f.appendChild(cardArt(card));
    f.appendChild(span("tc-name", card.name));
    return f;
  }
  function cardBack() {
    var b = span("tc-back");
    var svg = svgEl("svg", { viewBox: "0 0 100 100", "class": "tc-medal", "aria-hidden": "true", focusable: "false" });
    svg.appendChild(useSym("back-medal", 0, 0, 100, 3));
    b.appendChild(svg);
    b.appendChild(span("", "MikleT"));
    return b;
  }

  // ---------- экран «Расклад» ----------
  function renderReading() {
    if (!today) {
      $("tarot-front").textContent = "";
      $("card-keys").textContent = "";
      $("r-title").textContent = "Расклад «Карта дня»";
      $("r-date").textContent = "";
      $("r-card").textContent = "";
      $("r-p1").textContent = "";
      $("r-p2").textContent = "";
      $("r-sum").textContent = "";
      return;
    }
    var d = today.d;
    $("r-title").textContent = "Расклад «Карта дня» для " + who.gen;
    $("r-date").textContent = "Дата гадания: " + pad(d.getDate()) + "." + pad(d.getMonth() + 1) + "." + d.getFullYear();
    $("r-card").textContent = today.card.name;
    $("r-p1").textContent = fill(today.p1, who);
    $("r-p2").textContent = fill(today.p2, who);
    $("r-sum").textContent = fill(today.sum, who);
  }

  // Как лежат карты колоды под верхней (верхняя — карта дня — лежит ровно)
  var PILE_REST = [
    "translate(-7.6px, 3.8px) rotate(-6deg)",
    "translate(7.5px, 5.7px) rotate(5deg)",
    "translate(-3px, 6px) rotate(-2deg)",
    "translate(4px, 2px) rotate(2.5deg)"
  ];
  var LIFT_REST = "translate(0px, 0px) rotate(0deg)";
  var HINT = "Нажми на колоду, чтобы вытянуть карту дня";

  function renderToday() {
    stopDraw();
    var d = new Date();
    today = readingFor(d);
    $("date").textContent = WEEKDAYS[d.getDay()] + ", " + d.getDate() + " " + MONTHS[d.getMonth()];
    var cd = countdownText(d);
    $("countdown").textContent = cd;
    $("countdown").hidden = !cd;
    var back = $("tarot-back");
    back.textContent = "";
    back.appendChild(cardBack());
    var piles = $("tarot").querySelectorAll(".pile");
    for (var i = 0; i < piles.length; i++) {
      piles[i].textContent = "";
      piles[i].appendChild(cardBack());
      piles[i].style.transform = PILE_REST[i];
    }
    renderDailyFace();
    showCard(!!today, false);
    renderedDay = isoDate(d);
    scheduleDayRefresh();
  }

  function renderDailyFace() {
    var front = $("tarot-front");
    front.textContent = "";
    if (today) {
      front.appendChild(cardFace(today.card));
      $("card-keys").textContent = today.keys || "";
    }
    renderReading();
  }
  var renderedDay = "";
  var midnightTimer = null;
  function scheduleDayRefresh() {
    clearTimeout(midnightTimer);
    var d = new Date();
    var next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    midnightTimer = setTimeout(function () {
      if (renderedDay !== isoDate(new Date())) renderToday();
      else scheduleDayRefresh();
    }, Math.max(100, next.getTime() - d.getTime() + 100));
  }

  function showCard(open, animate) {
    var t = $("tarot"), reading = $("reading");
    t.classList.toggle("instant", !animate);
    t.classList.toggle("open", open);
    t.disabled = open || drawing;
    t.setAttribute("aria-label", open ? "Карта дня: " + today.card.name : "Открыть карту дня");
    $("deck-hint").hidden = open;
    $("card-keys").hidden = !open || animate;
    reading.classList.remove("appear");
    if (!open) { reading.hidden = true; return; }
    if (!animate) { reading.hidden = false; return; }
    later(700, function () {
      $("card-keys").hidden = false;
      reading.hidden = false;
      void reading.offsetWidth;
      reading.classList.add("appear");
      haptic("success");
      // Чтобы было видно, что ниже расклад, чуть подвигаем экран
      var top = reading.getBoundingClientRect().top, want = window.innerHeight * 0.55;
      if (top > want) window.scrollBy({ top: top - want, behavior: "smooth" });
    });
  }

  // ---------- утка тасует колоду и вытягивает карту дня ----------
  var drawing = false, drawTimers = [], drawAnims = [];
  function later(ms, fn) { drawTimers.push(setTimeout(fn, ms)); }
  function stopDraw() {
    drawTimers.forEach(clearTimeout);
    drawAnims.forEach(function (a) { try { a.cancel(); } catch (e) {} });
    drawTimers = [];
    drawAnims = [];
    drawing = false;
    var els = $("tarot").querySelectorAll(".pile, .tarot-lift");
    for (var i = 0; i < els.length; i++) els[i].style.zIndex = "";
    $("deck").classList.remove("busy", "pull", "reveal");
    $("deck-hint").textContent = HINT;
  }
  function move(el, frames, duration, delay) {
    drawAnims.push(el.animate(frames, { duration: duration, delay: delay, fill: "none" }));
  }
  // Один круг тасовки: колода делится на две стопки, потом карты по очереди ложатся обратно.
  // sides: в какую сторону летит каждая карта, order: в каком порядке они возвращаются (последняя сверху).
  function riffle(cards, rest, t0, sides, order, z) {
    var dur = 800;
    cards.forEach(function (el, i) {
      var side = sides[i], m = order.indexOf(i);
      var away = "translate(" + side * 60 + "px, " + (-8 - 2 * m) + "px) rotate(" + side * (8 + m) + "deg)";
      var s = 0.34 + m * 0.1, e = s + 0.18;
      move(el, [
        { transform: rest[i], offset: 0, easing: "cubic-bezier(.3, .7, .4, 1)" },
        { transform: away, offset: 0.25 },
        { transform: away, offset: s, easing: "cubic-bezier(.5, 0, .3, 1)" },
        { transform: rest[i], offset: e },
        { transform: rest[i], offset: 1 }
      ], dur, t0);
      later(t0 + Math.round((s + 0.09) * dur), function () { el.style.zIndex = String(z + m); });
    });
    later(t0 + Math.round(0.34 * dur), function () { haptic("light"); });
  }

  function openCard() {
    var d = new Date();
    if (renderedDay !== isoDate(d)) renderToday(); // наступил новый день
    if (today || drawing || $("tarot").classList.contains("open")) return;
    today = drawDaily(d);
    renderDailyFace();
    haptic("medium");
    var t = $("tarot"), lift = $("tarot-lift");
    if (reduceMotion || !lift.animate) { showCard(true, !reduceMotion); return; }
    drawing = true;
    t.disabled = true;
    var deck = $("deck"), hint = $("deck-hint");
    var cards = Array.prototype.slice.call(t.querySelectorAll(".pile")).concat([lift]);
    var rest = PILE_REST.concat([LIFT_REST]);
    deck.classList.add("busy");
    hint.textContent = "Утка тасует колоду…";
    // Два круга тасовки; во втором карта дня ложится в середину колоды
    riffle(cards, rest, 120, [-1, 1, -1, 1, 1], [0, 1, 2, 4, 3], 11);
    riffle(cards, rest, 960, [1, -1, 1, -1, -1], [1, 0, 4, 2, 3], 21);
    // Утка вытягивает к себе из середины колоды именно её
    var tp = 1800, out = "translate(-60px, -10px) rotate(-9deg)";
    later(tp, function () {
      hint.textContent = "…и вытягивает твою карту";
      deck.classList.add("pull");
      haptic("light");
    });
    move(lift, [
      { transform: LIFT_REST, offset: 0, easing: "cubic-bezier(.3, .7, .4, 1)" },
      { transform: out, offset: 0.42 },
      { transform: out, offset: 0.55, easing: "cubic-bezier(.5, 0, .3, 1)" },
      { transform: LIFT_REST, offset: 1 }
    ], 900, tp);
    later(tp + 450, function () { lift.style.zIndex = "40"; });
    later(tp + 560, function () { deck.classList.remove("pull"); });
    later(tp + 900, function () {
      showCard(true, true);
      haptic("medium");
    });
    later(tp + 1200, function () { deck.classList.add("reveal"); });
    later(tp + 1750, function () {
      drawing = false;
      deck.classList.remove("busy");
      for (var i = 0; i < cards.length; i++) cards[i].style.zIndex = "";
      hint.textContent = HINT;
    });
    later(tp + 2300, function () { deck.classList.remove("reveal"); });
  }

  // ---------- ответы на вопросы ----------
  // Утка разбирает вопрос прямо в телефоне, ничего никуда не отправляя:
  // что спросили (да/нет, «когда», «А или Б»), про что, и не про плохое ли событие.
  // «Сломаю ли я ногу?» → «Не сломаешь», «Сломала ногу» → «До свадьбы заживёт».
  var Q = D.ask;
  var LEAD = ["как думаешь", "как считаешь", "как ты думаешь", "скажи", "подскажи", "утка", "звезды", "карты", "интересно", "слушай", "а", "ну", "и", "так"];
  var WH = {
    "когда": "when", "почему": "why", "зачем": "why", "отчего": "why", "кто": "who", "сколько": "howmany",
    "как": "how", "что": "what", "чего": "what", "где": "where", "куда": "where",
    "какой": "which", "какая": "which", "какое": "which", "какие": "which", "какую": "which", "каким": "which"
  };
  var ADVICE = ["стоит ли", "стоит мне", "мне стоит", "надо ли", "мне надо", "нужно ли", "мне нужно", "можно ли", "мне можно", "можно я", "можно мне", "есть ли смысл", "имеет ли смысл", "лучше ли", "пора ли", "хорошая ли идея"];
  var FUTURE = ["буду", "будешь", "будет", "будут", "стану", "станет", "станут", "ли", "если", "вдруг", "завтра", "послезавтра", "потом", "скоро", "ждет", "ждут", "случится", "может", "боюсь"];
  var NOW = ["у меня", "=мне", "=опять", "=снова", "=уже", "=сейчас"];
  // «Когда пройдёт простуда?» — она уже есть, утешаем, а не обещаем, что её не будет
  var HEALING = ["перестан", "=пройдет", "=пройдут", "=пройти", "вылечи", "=лечиться", "=лечить", "длит", "=закончится", "=прекратится"];
  var HEALING_NOW = HEALING.concat(["=сколько", "=долго", "=когда"]);
  var PREPS = ["в", "во", "на", "к", "ко", "с", "со", "у", "за", "по", "из", "от", "до", "о", "об", "для", "при", "без", "под", "над"];
  var EITHER_LEAD = ["а", "и", "ну", "так", "что", "чего", "лучше", "мне", "нам", "выбрать", "выбери", "выбирать", "какой", "какая", "какое", "какие", "какую", "кого", "куда", "где", "как", "ли", "сегодня", "завтра", "думаешь", "считаешь", "скажи", "подскажи", "утка", "звезды", "карты"];
  var FLIP = {
    "я": "ты", "мне": "тебе", "меня": "тебя", "мной": "тобой", "мой": "твой", "моя": "твоя", "мое": "твоё", "моё": "твоё",
    "мои": "твои", "моего": "твоего", "моей": "твоей", "моих": "твоих", "моим": "твоим", "моими": "твоими", "моему": "твоему", "мою": "твою"
  };
  var ORD = ["первого", "второго", "третьего", "четвёртого", "пятого", "шестого"];

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function normalize(s) {
    return s.toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
  }
  function normWord(w) {
    var exact = w.charAt(0) === "=";
    return (exact ? "=" : "") + w.slice(exact ? 1 : 0).toLowerCase().replace(/ё/g, "е");
  }
  // Слово совпадает с началом слова вопроса; «=слово» — целиком; фраза ищется с начала слова
  function matches(rawWord, qn, words) {
    var w = normWord(rawWord);
    if (w.indexOf(" ") >= 0) return (" " + qn + " ").indexOf(" " + w) >= 0;
    if (w.charAt(0) === "=") return words.indexOf(w.slice(1)) >= 0;
    for (var i = 0; i < words.length; i++) if (words[i].indexOf(w) === 0) return true;
    return false;
  }
  function listOf(x) { return typeof x === "string" ? (Q.lists[x] || []) : (x || []); }
  function anyOf(entries, c) {
    entries = listOf(entries);
    for (var i = 0; i < entries.length; i++) if (matches(entries[i], c.qn, c.words)) return entries[i];
    return null;
  }
  function hasExact(words, list) {
    for (var i = 0; i < list.length; i++) if (words.indexOf(list[i]) >= 0) return true;
    return false;
  }
  // «сломаю|сломать» — только целые слова или фразы целиком
  function hasForm(key, c) {
    var parts = key.split("|");
    for (var i = 0; i < parts.length; i++) {
      var f = normWord(parts[i]);
      if (f.indexOf(" ") >= 0 ? (" " + c.qn + " ").indexOf(" " + f + " ") >= 0 : c.words.indexOf(f) >= 0) return true;
    }
    return false;
  }
  function byId(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function topicById(id) { return byId(Q.topics, id); }

  var goodMap = null;
  function goodFor(word) {
    if (!goodMap) {
      goodMap = {};
      Object.keys(Q.good).forEach(function (k) {
        var v = Q.good[k].split("|");
        k.split("|").forEach(function (f) { goodMap[normWord(f)] = { title: v[0], hint: v[1] || "" }; });
      });
    }
    return own(goodMap, word) ? goodMap[word] : null;
  }

  function context(q, d) {
    var qn = normalize(q);
    var words = qn ? qn.split(" ") : [];
    // «Как думаешь, …», «скажи, …» смысла не меняют
    var core = words.slice(), changed = true;
    while (changed && core.length > 1) {
      changed = false;
      for (var i = 0; i < LEAD.length; i++) {
        var lw = LEAD[i].split(" ");
        if (lw.length < core.length && lw.every(function (w, k) { return core[k] === w; })) {
          core = core.slice(lw.length);
          changed = true;
          break;
        }
      }
    }
    var c = { q: q, qn: qn, words: words, core: core.join(" "), d: d, asked: q.indexOf("?") >= 0 };
    c.form = formOf(core, c.core);
    c.advice = ADVICE.some(function (p) { return (" " + qn + " ").indexOf(" " + p + " ") >= 0; }) ||
      (core[1] === "ли" && isInf(core[0])); // «Брать ли платье?»
    c.future = hasExact(words, FUTURE);
    c.r = rng(hash(qn + "|" + isoDate(d)));
    return c;
  }

  // Какой это вопрос: да/нет, «а если…», «когда», «почему», «кто», «сколько»…
  function formOf(core, coreStr) {
    if (core.indexOf("ли") >= 0) return "yesno";
    if (/^(что )?(будет )?если /.test(coreStr)) return "whatif";
    for (var i = 0; i < Math.min(3, core.length); i++) if (own(WH, core[i])) return WH[core[i]];
    return "yesno";
  }

  // Про будущее спрашивают («будет ли?») или это уже случилось / происходит сейчас
  function tenseOf(c, nowEntry) {
    if (anyOf(nowEntry ? HEALING_NOW : HEALING, c)) return "now";
    if (c.future) return "future";
    if (nowEntry || anyOf(NOW, c)) return "now";
    return c.asked ? "future" : "now";
  }

  // ---------- карта к ответу ----------
  // Карта тянется честно из всей колоды (taro.js), ответ — карта и её трактовка, без заголовка:
  // первый абзац — что карта говорит про тему вопроса, второй — её совет.
  // Мягкий набор карт — только для вопросов про вас двоих.
  var TARO = window.GOROSKOP_TARO;
  var MEAN = {};
  TARO.cards.forEach(function (c) { MEAN[c.id] = c; });
  var ALL_CARDS = TARO.cards.map(function (c) { return c.id; });
  var LEVEL = { no: 0, unlikely: 1, maybe: 2, likely: 3, yes: 4 };
  var OPEN_FORMS = ["how", "what", "which", "why", "where", "whatif", "who"];
  function cardById(id) { return (id && (MEAN[id] || DECK[id])) || null; }
  // «MikleT, конечно» → «MikleT, конечно.»
  function sentence(s) { return s && !/[.!?…]$/.test(s) ? s + "." : s || ""; }
  // Карты тянутся без повторов: на «А или Б» у каждого варианта своя
  function drawCards(pool, n, seed) {
    var r = rng(hash("taro|" + seed)), left = pool.slice(), out = [];
    for (var i = 0; i < n && left.length; i++) out.push(left.splice(Math.floor(r() * left.length), 1)[0]);
    return out;
  }

  // Узкая надстройка для обычных, игровых вопросов. Не пытается догадываться
  // о незнакомых темах: все слова запроса должны относиться к одной бытовой теме
  // либо к нейтральной форме вопроса. Остальная колода и маршрутизация неизменны.
  var EVERYDAY_COMMON = "а ну и или ли мне нам ты я что как куда какой какая какое какие какую сегодня завтра вечером утром днем сейчас потом лучше выбрать выбираю выбирать выбор вариант хочу хочется можно стоит надо нужно давай просто для на в к с со из по под без до от после перед у за это еще уж очень чем между чем-нибудь что-нибудь".split(" ");
  var EVERYDAY = [
    {
      words: "пицца пиццу пиццы суши роллы ролл роллов бургер бургеры паста пасту макароны салат салата суп супа борщ бутерброд бутерброды сэндвич сырники блины блинчики вафли омлет яичница яичницу кашу каша чай какао лимонад сок вода воду десерт торт тортик мороженое печенье шоколадку шоколад пирог пирожок яблоко груша грушу клубника клубнику завтрак завтракать обед обедать ужин ужинать приготовить готовить готовлю поесть есть перекусить перекус съесть кушать заказать еда еды блюдо блюду вкусное вкуснее".split(" "),
      tone: {
        cups: "Кубки напоминают о маленьких удовольствиях: выбирай то, от чего душа радуется уже при мысли о вкусе.",
        pent: "Пентакли здесь про комфорт и простоту: лучше блюдо, которое по-настоящему хочется, а не то, которое сложнее приготовить.",
        wands: "Жезлы подталкивают к кулинарному приключению: можно попробовать другой вкус или необычное сочетание.",
        swords: "Мечи советуют не мучиться над меню: представь вкус каждого блюда и быстро реши, какое нравится больше.",
        major: "Старший аркан здесь скорее про настроение: устрой маленький праздник или уютный ужин, чего хочется больше."
      },
      direct: {
        cups: "Можно придумать уютный вкусный ужин: например, пасту или сырники с любимым топпингом.",
        pent: "Посмотри, что есть дома: простое блюдо вроде супа, омлета или пасты подойдёт лучше сложного рецепта.",
        wands: "Почему бы сегодня не поэкспериментировать? Попробуй новое сочетание в салате или пасте.",
        swords: "Выбери простое блюдо, которое недолго готовить: например, омлет или горячий бутерброд.",
        major: "Устрой маленький праздник дома: приготовь любимое блюдо и красиво сервируй его."
      },
      easy: "Пусть это будет маленькая радость без долгих раздумий. Приятного аппетита!",
      hard: "Не превращай еду в экзамен: если совсем не можешь выбрать, оставь фантазии на другой раз, а сейчас возьми знакомый вкус.",
      unsure: "Если оба варианта нравятся, можно выбрать по настроению или сохранить второй на следующий раз."
    },
    {
      words: "одежда одежду одеться одеваться надеть одеть наряд наряда образ платье платья юбка юбку юбки джинсы джинсов брюки футболка футболку рубашка рубашку свитер худи кофта кофту толстовка толстовку кеды кроссовки туфли ботинки куртка куртку пальто шапка шапку шарф носки цвет цвета белый белую белое черный черную черное синий синюю синее голубой голубую голубое красный красную красное розовый розовую розовое зеленый зеленую зеленое бежевый бежевую бежевое серый серую серое фиолетовый фиолетовую фиолетовое прическа прическу хвост локоны косу коса макияж помада помаду блеск маникюр ногти лак украшение серьги кольцо аксессуары".split(" "),
      tone: {
        cups: "Кубки предлагают ориентироваться на настроение: представь себя в каждом образе и почувствуй, в каком тебе уютнее.",
        pent: "Пентакли возвращают к практичности: выбирай образ, в котором удобно провести день.",
        wands: "Жезлы любят самовыражение: добавь акцент, который сделает образ чуть интереснее.",
        swords: "Мечи за ясность: выбери один главный акцент и не перегружай остальное.",
        major: "Старший аркан можно прочитать как тему образа: бери вдохновение из карты, но оставайся собой."
      },
      direct: {
        cups: "Собери мягкий, уютный образ в любимом цвете, например платье или джинсы с объёмным свитером.",
        pent: "Представь весь день: подойдут удобные джинсы, простая футболка и подходящая по погоде верхняя одежда.",
        wands: "Попробуй базовый комплект, но с ярким цветовым акцентом, украшением или необычным шарфом.",
        swords: "Собери чистый силуэт: один цвет основной, один дополнительный, без лишних деталей.",
        major: "Начни с любимой вещи и подбери к ней простой комплект, в котором чувствуешь себя собой."
      },
      easy: "Собери комплект заранее и примерь целиком. Если нравится отражение в зеркале, утка одобряет!",
      hard: "Слишком много вариантов только запутает. Выбери привычное сочетание, в котором спокойно и удобно.",
      unsure: "Примерь оба и сравни в зеркале. Выбирай тот образ, который тебе ближе."
    },
    {
      words: "выходные выходной вечер вечера день провести погулять гулять прогулка прогулку прогулки парк парке музей музее галерея галерею галерее выставка выставку выставке кино кинотеатр кинотеатре фильм фильмы сериалы сериал серию посмотреть смотрю смотреть мультик мультики комедия комедию театр театре спектакль кафе кафешку ресторан дома дом настолки настолку настольная игра игры игру играть поиграть пазл пазлы читать почитать книга книгу книги книжку книжки музыка музыку послушать слушать плейлист".split(" "),
      tone: {
        cups: "Кубки за впечатления по сердцу: выбери то, после чего останутся приятные эмоции.",
        pent: "Пентакли про комфорт: не усложняй отдых, если хочется спокойного и приятного вечера.",
        wands: "Жезлы любят движение и новые впечатления: удачный момент для маленькой смены обстановки.",
        swords: "Мечи подсказывают выбрать осознанно: подумай, какой отдых подходит именно под твоё сегодняшнее настроение.",
        major: "Старший аркан задаёт настроение вечера; можно подобрать занятие, которое откликается на его тему."
      },
      direct: {
        cups: "Устрой себе приятный вечер: любимый фильм или музыка, уютный чай и что-нибудь вкусное.",
        pent: "Спокойный план под настроение: немного почитать, прогуляться или собрать пазл дома.",
        wands: "Попробуй маленькое приключение: загляни на выставку, погуляй в парке или выбери фильм случайно.",
        swords: "Выбери занятие, которое поможет переключиться: прогулка, книга или интересный фильм без лишней суеты.",
        major: "Сделай свободное время особенным: выдели его на один приятный план, который давно откладывала."
      },
      easy: "Оставь в плане место для удовольствия и не пытайся успеть всё сразу.",
      hard: "Лучше не забивать свободное время целым списком дел. Одно спокойное занятие вполне достаточно.",
      unsure: "Если планы одинаково хороши, можно выбрать более лёгкий вариант, а второй оставить на другие выходные."
    },
    {
      words: "рисовать нарисовать рисунок рисунки раскрасить раскраска раскраску раскрашивать акварель акварелью гуашь гуашью карандаш карандашом карандаши маркер маркеры скетч скетчбук набросок поделка поделку творить творчество бисер вязать вышивать лепить фотографировать фото фотографию снимок коллаж коллажа стихи стих стихотворение написать".split(" "),
      tone: {
        cups: "Кубки советуют начать с эмоции: передай в работе чувство, которое хочется сохранить.",
        pent: "Пентакли про внимание к деталям: подготовь материалы, а потом спокойно займись творчеством.",
        wands: "Жезлы любят творческий импульс: начни с маленького смелого эксперимента.",
        swords: "Мечи помогают упростить замысел: сначала придумай один главный образ, а детали добавь потом.",
        major: "Старший аркан даёт тему для вдохновения: попробуй передать её своим стилем, а не копировать карту."
      },
      direct: {
        cups: "Попробуй изобразить что-то тёплое: любимый цветок, чашку чая у окна или смешного утёнка.",
        pent: "Нарисуй небольшой натюрморт с двумя предметами и поэкспериментируй с фактурами.",
        wands: "Начни с яркой фантазии: необычный персонаж, маленький мир или утёнок в приключении.",
        swords: "Попробуй минималистичный рисунок с чистыми линиями: силуэт птицы, лист или геометрический узор.",
        major: "Нарисуй символ, который ассоциируется у тебя с этой картой, и придумай ему свою маленькую историю."
      },
      easy: "Сделай первый набросок без попытки сразу добиться идеала: в процессе появятся новые идеи.",
      hard: "Если замысел не складывается, начни с простой версии и вернись к деталям позже.",
      unsure: "Попробуй маленький эскиз с каждым вариантом, затем продолжи тот, который понравился."
    },
    {
      words: "подготовиться готовиться подготовка повторить повторять повторение конспект конспекты конспекта конспектировать читать прочитать чтение семинар семинару лекция лекцию лекции занятия занятие тетрадь тетради учеба учебу учебе учиться учить выучить тема тему темы материал материалы пара пары урок уроку уроки".split(" "),
      tone: {
        cups: "Кубки напоминают, что интерес к теме помогает втянуться: начни с того, что тебе действительно любопытно.",
        pent: "Пентакли про последовательность: разбей материал на небольшие части и отмечай, что уже разобрала.",
        wands: "Жезлы ценят активность: попробуй объяснить тему своими словами или придумать пример, а не просто перечитывать.",
        swords: "Мечи за ясность: выпиши ключевые мысли и вопросы, на которые пока нет ответа.",
        major: "Старший аркан можно использовать как настроение для подготовки, но понимание материала зависит от твоей работы."
      },
      easy: "Выбери одну конкретную тему и разберись с ней. Пусть в конце будет короткое самоповторение.",
      hard: "Не пытайся охватить весь материал сразу: раздели его на несколько небольших задач и начни с первой.",
      unsure: "Начни с того, что хуже всего помнишь, затем проверь себя на коротких вопросах."
    }
  ];

  function everydayFor(q, p, m) {
    if (p.gentle || p.note || p.noCard) return null;
    var words = normalize(q).split(" ");
    var either = !!p.card && /^Для (варианта|первого|второго|третьего|четвёртого|пятого|шестого)/.test(p.say || "");
    // «Когда» и «будет ли» остаются в обычной логике; новая часть только про
    // собственный бытовой выбор или подготовку, а не предсказание событий.
    if (!either && !/^(а |ну )?(что |как |куда |какой |какая |какое |какую |какие |стоит ли |можно ли |мне (лучше |стоит )?|лучше ли )/.test(normalize(q))) return null;
    for (var i = 0; i < EVERYDAY.length; i++) {
      var e = EVERYDAY[i];
      if (!words.some(function (w) { return e.words.indexOf(w) >= 0; })) continue;
      if (!words.every(function (w) { return EVERYDAY_COMMON.indexOf(w) >= 0 || e.words.indexOf(w) >= 0; })) continue;
      var tone = (!either && e.direct && /^(а |ну )?(что |как |куда |какой |какая |какое |какую |какие )/.test(normalize(q)) ? e.direct : e.tone)[m.suit || "major"];
      var level = LEVEL[m.yn];
      var advice = level >= LEVEL.likely ? e.easy : level < LEVEL.maybe ? e.hard : e.unsure;
      return [sentence(p.say), tone, p.after].filter(Boolean).join(" ") + "\n" + advice;
    }
    return null;
  }

  var roles = ["Ситуация", "Препятствие", "Совет"];
  var obstacles = {
    fool: "За азартом легко пропустить важную мелочь. Что стоит проверить до первого шага?",
    magician: "Желание всё контролировать мешает попросить о помощи.",
    priestess: "Молчание оставляет слишком много места для догадок.",
    empress: "Заботясь обо всех вокруг, легко забыть о своих желаниях.",
    emperor: "Жёсткий план может помешать заметить более простой путь.",
    hierophant: "Чужое «так принято» заглушает твой собственный ответ.",
    lovers: "Желание угодить всем мешает сделать честный выбор.",
    chariot: "В спешке легко потерять из виду, куда ты вообще хочешь попасть.",
    strength: "Попытка держаться из последних сил мешает вовремя передохнуть.",
    hermit: "Если долго обдумывать всё в одиночку, можно упустить полезный взгляд со стороны.",
    wheel: "Пока ты ждёшь удачного поворота, часть возможностей проходит мимо.",
    justice: "В поисках идеальной справедливости легко увязнуть в подсчёте, кто кому сколько должен.",
    hanged: "Пауза затягивается. Какого именно сигнала ты ждёшь?",
    death: "Трудно освободить место для нового, пока есть надежда вернуть всё как было.",
    temperance: "В попытке найти компромисс можно уступить в самом важном.",
    devil: "Сиюминутное удовольствие может обойтись дороже, чем кажется.",
    tower: "Страх резких перемен заставляет держаться за то, что уже трещит по швам.",
    star: "Красивая мечта пока обходится без конкретного плана.",
    moon: "Тревога заполняет пробелы в информации. Какие догадки ты принимаешь за факты?",
    sun: "Уверенность в успехе мешает увидеть слабое место в плане.",
    judgement: "Слишком строгая оценка прошлых ошибок мешает попробовать снова.",
    world: "Желание довести всё до совершенства мешает поставить точку.",
    wands_1: "Первый порыв быстро пройдёт, если замахнуться сразу на всё.",
    wands_2: "Сравнивать пути уже привычнее, чем выбрать один.",
    wands_3: "Слишком многое поставлено на ответ, который ещё не пришёл.",
    wands_4: "Ради привычного уюта легко отложить нужный разговор.",
    wands_5: "В споре о том, кто прав, теряется общая цель.",
    wands_6: "Ожидание похвалы может незаметно изменить твой выбор.",
    wands_7: "Защищая свою позицию, можно принять полезный вопрос за нападение.",
    wands_8: "События развиваются быстрее, чем ты успеваешь их осмыслить.",
    wands_9: "После прошлых трудностей подвох мерещится даже там, где его нет.",
    wands_10: "Лишние обязательства забирают силы, нужные для главного.",
    wands_page: "Каждая новая идея отвлекает от предыдущей.",
    wands_knight: "Нетерпение подталкивает пообещать больше, чем получится сделать.",
    wands_queen: "За внешней уверенностью может прятаться страх показать сомнения.",
    wands_king: "Увлечение большой целью мешает учесть возможности других людей.",
    cups_1: "Сильное первое впечатление мешает разглядеть детали.",
    cups_2: "Надежда на взаимность мешает прямо спросить о желаниях другого человека.",
    cups_3: "В шуме дружеских советов трудно расслышать себя.",
    cups_4: "Усталость делает даже интересные предложения скучными.",
    cups_5: "Мысли о потере заслоняют то, что ещё можно сохранить.",
    cups_6: "Ностальгия скрашивает прошлое и делает сравнение с настоящим нечестным.",
    cups_7: "Среди красивых вариантов трудно отличить реальную возможность от фантазии.",
    cups_8: "Уйти трудно, когда уже вложено столько сил.",
    cups_9: "Привычное удовольствие может отвлекать от более важного желания.",
    cups_10: "За красивой картинкой всеобщего счастья легко спрятать разногласия.",
    cups_page: "Случайный знак легко принять за обещание.",
    cups_knight: "Красивые слова могут затмить реальные поступки.",
    cups_queen: "Чужие переживания занимают столько места, что своим уже тесно.",
    cups_king: "Внешнее спокойствие мешает другим понять, что тебя задело.",
    swords_1: "Резкая формулировка может закрыть разговор раньше времени.",
    swords_2: "Откладывая выбор, ты оставляешь его обстоятельствам.",
    swords_3: "Старая обида может придать новым словам болезненный смысл.",
    swords_4: "После долгой паузы трудно вернуться в привычный ритм.",
    swords_5: "Желание оставить за собой последнее слово может стоить доверия.",
    swords_6: "Даже при смене обстановки старые привычки остаются с тобой.",
    swords_7: "Попытка обойти неудобную тему только усложняет дело.",
    swords_8: "Часть ограничений может существовать лишь в твоих предположениях.",
    swords_9: "Мысленное повторение худшего сценария делает его слишком убедительным.",
    swords_10: "После неудачи легко решить, что исчерпаны вообще все пути.",
    swords_page: "Сбор новых сведений уже мешает разобраться в том, что известно.",
    swords_knight: "Быстрая реакция не оставляет времени дослушать собеседника.",
    swords_queen: "Слишком строгие требования отсекают вполне подходящие варианты.",
    swords_king: "В логичном плане может не хватить места для живых чувств.",
    pent_1: "Заметная выгода может заслонить скрытые расходы.",
    pent_2: "Постоянное переключение между делами съедает время.",
    pent_3: "Без ясных договорённостей даже хорошая команда дублирует работу.",
    pent_4: "Страх потерять привычную опору мешает попробовать новое.",
    pent_5: "Неловкость мешает рассказать, какой поддержки тебе сейчас не хватает.",
    pent_6: "За помощью могут стоять невысказанные ожидания.",
    pent_7: "Хочется увидеть результат раньше, чем он успеет созреть.",
    pent_8: "Шлифовка деталей отвлекает от цели всей работы.",
    pent_9: "Привычка справляться самостоятельно мешает принять помощь.",
    pent_10: "Семейные ожидания могут расходиться с твоими планами.",
    pent_page: "Подготовка затягивается, а до практики дело так и не доходит.",
    pent_knight: "Привычный порядок трудно изменить, даже если он перестал помогать.",
    pent_queen: "Бытовые заботы занимают всё время, которое хочется оставить себе.",
    pent_king: "Стремление к надёжности может превратить любую неопределённость в повод отказаться."
  };

  function renderSpread(a, fresh) {
    var row = $("spread"), box = $("a-text"), hint = $("spread-hint");
    row.textContent = "";
    row.hidden = hint.hidden = !a.spread;
    $("share").hidden = false;
    if (!a.spread) return;
    var opened = 0;
    function reveal(i, button, face) {
      var item = a.spread[i], card = MEAN[item.id];
      face.replaceChildren(cardFace(card));
      button.disabled = true;
      button.setAttribute("aria-label", roles[i] + " — " + card.name);
      var part = document.createElement("div");
      var heading = document.createElement("h3");
      heading.className = "hand red";
      heading.textContent = roles[i] + " — " + card.name;
      var body = document.createElement("p");
      body.textContent = item.text;
      part.append(heading, body);
      box.appendChild(part);
      opened++;
      hint.hidden = opened === 3;
      $("share").hidden = !hint.hidden;
      if (!hint.hidden) {
        hint.textContent = "Открой карту «" + roles[opened] + "»";
        if (fresh) row.children[opened].disabled = false;
      }
      if (fresh) {
        face.classList.add("turned");
        haptic("light");
        if (opened === 3 && a.keep !== false) remember(a);
      }
    }
    a.spread.forEach(function (item, i) {
      var button = document.createElement("button");
      button.type = "button";
      button.disabled = i !== 0;
      var face = document.createElement("span");
      face.className = "tc tc-mini";
      face.setAttribute("aria-hidden", "true");
      face.appendChild(cardBack());
      button.append(face, roles[i]);
      row.appendChild(button);
      button.addEventListener("click", function () { reveal(i, button, face); });
      if (!fresh) reveal(i, button, face);
    });
    if (fresh) {
      hint.textContent = "Открой карту «Ситуация»";
      $("share").hidden = true;
    }
  }

  function answerFor(q, d, deep) {
    var p = analyze(q, d, true);
    var a = { q: q, day: isoDate(d), title: p.title || "", text: p.text || "" };
    // На «привет», тяжёлые мысли и горе — без карты, только сам ответ
    if (p.noCard) {
      if (p.note) a.note = p.note;
      if (p.keep === false) a.keep = false;
      return a;
    }
    var seed = normalize(q) + "|" + a.day;
    var id = p.card || drawCards(p.gentle ? TARO.gentle : ALL_CARDS, 1, seed)[0];
    var m = MEAN[id], yn = p.gentle ? "yes" : m.yn;
    a.card = id;
    a.cardText = m.core;
    // Заголовка нет: выпала карта, дальше её трактовка. Готовый ответ («MikleT, конечно»,
    // «Конечно, вместе», какому варианту выпала карта) идёт первой фразой
    a.title = "";
    var first = [sentence(p.say), p.lead, p.style === "when" ? whenOf(m, yn, p.gentle) : "", m[p.sphere] || m.general, p.after];
    a.text = everydayFor(q, p, m) || first.filter(Boolean).join(" ") + "\n" + m.advice;
    if (deep) {
      var pool = (p.gentle ? TARO.gentle : ALL_CARDS).filter(function (x) { return x !== id; });
      var extra = drawCards(pool, 2, "deep|" + seed);
      a.spread = [
        { id: id, text: a.text.split("\n")[0] },
        { id: extra[0], text: obstacles[extra[0]] },
        { id: extra[1], text: MEAN[extra[1]].advice }
      ];
      a.text = a.spread.map(function (part, i) {
        return roles[i] + " — " + MEAN[part.id].name + "\n" + part.text;
      }).join("\n\n");
      a.title = "Глубокий расклад";
      delete a.card;
      delete a.cardText;
    }
    a.note = p.note || "";
    return a;
  }
  // Весь текст ответа; у старых ответов из истории совет лежал отдельно, как «Вывод»
  function answerText(a) { return a.sum ? a.text + "\n" + a.sum : a.text; }

  // «Когда?»: Мечи и Жезлы — скоро, Пентакли — не скоро, трудная карта — придётся подождать
  function whenOf(m, yn, gentle) {
    var W = TARO.when;
    if (gentle) return W.gentle;
    if (LEVEL[yn] <= 1) return W.slow;
    if (!m.suit) return yn === "maybe" ? W.majorMaybe : W.major;
    return W[m.suit];
  }

  // Строка ответа, которая не повторяет слова заголовка (для «привет» и других ответов без карты)
  var STOP = ["карт", "буде", "буду", "тебе", "тебя", "твой", "твоя", "твое", "твои", "очен", "сего", "толь", "може", "чтоб", "когд", "всег", "пото", "этот", "этог", "этой", "этом", "этим", "этих", "прос", "сейч", "здес", "свой", "свое", "своя", "свои", "кажд", "сама", "само", "самы", "сами", "того", "лишь", "тоже", "чем-", "что-", "если", "даже", "знач"];
  function stems(text) {
    var out = {}, m = String(text).toLowerCase().replace(/ё/g, "е").match(/[a-zа-я-]{5,}|🤓|❤️/g) || [];
    for (var i = 0; i < m.length; i++) {
      var w = m[i], st = w.length > 5 ? w.slice(0, 5) : w.length === 5 ? w.slice(0, 4) : w;
      var stop = false;
      for (var k = 0; k < STOP.length && !stop; k++) stop = st.indexOf(STOP[k]) === 0;
      if (!stop) out[st] = true;
    }
    return out;
  }
  function lineFor(lines, r, title) {
    if (!lines || !lines.length) return "";
    var used = stems(title), start = Math.floor(r() * lines.length), best = "", bestScore = Infinity;
    for (var k = 0; k < lines.length; k++) {
      var s = lines[(start + k) % lines.length], st = stems(s), score = 0;
      for (var w in st) if (own(st, w) && used[w]) score++;
      if (score < bestScore) { best = s; bestScore = score; }
      if (!score) break;
    }
    return best;
  }

  // ---------- разбор вопроса ----------
  // Про вас двоих: про него, «мы», чувства, встречу. Тут карты только тёплые
  function isUs(c) {
    if (anyOf("usName", c)) return true;
    if (anyOf("notLove", c)) return !!anyOf(["=его"], c); // «понравлюсь ли я его маме» — про вас, «мы с подругой» — нет
    return !!anyOf("us", c);
  }
  // Про что вопрос: учёба и работа, деньги, самочувствие, чувства и люди или в целом
  function sphereOf(c) {
    if (c.us) return "love";
    var S = Q.spheres;
    if (anyOf(S.work, c)) return "work";
    if (anyOf(S.money, c)) return "money";
    if (anyOf(S.self, c)) return "self";
    if (anyOf(S.love, c)) return "love";
    return "general";
  }
  // Что делать с вопросом: style — что за вопрос, sphere — что карта говорит, gentle — про вас
  function plan(c, style, extra) {
    var p = { style: style, sphere: sphereOf(c), gentle: !!c.us };
    for (var k in extra) if (own(extra, k)) p[k] = extra[k];
    return p;
  }
  function open(c, extra) { return plan(c, "open", extra); }
  function goodWord(c) {
    for (var i = 0; i < c.words.length; i++) {
      var g = goodFor(c.words[i]);
      if (g) return g;
    }
    return null;
  }
  // Ждёт хорошего («Всё будет хорошо?») — вопрос «да или нет».
  // Непонятно, хорошее спросили или плохое («Будет ли контрольная?») — просто что говорит карта
  function yesNo(c, good) {
    if (good || anyOf(Q.positive, c)) return plan(c, "verdict");
    return open(c);
  }

  function analyze(q, d, withEither) {
    var c = context(q, d);
    // Тяжёлые мысли: никаких карт, только забота, и в историю такое не сохраняем
    if (anyOf(Q.crisis.words, c)) return { noCard: true, title: Q.crisis.title, text: Q.crisis.text, keep: false };
    c.us = isUs(c);
    var p = withEither ? eitherPlan(c) : null;
    if (p) return p;
    var t = topicFor(c, "first");
    if (t) return topicPlan(t, c);
    var hit = findBad(c);
    if (hit) return badPlan(hit, c);
    t = topicFor(c, "early");
    if (t) return t.meet ? meetPlan(c, t) : topicPlan(t, c);
    t = topicFor(c, "");
    // «Мне стоит пойти?», «Всё будет хорошо?» — это тоже вопросы да/нет
    if ((!t || t.id === "day") && c.advice) t = topicById("yesno");
    if (!t && c.asked && c.form === "yesno") t = topicById("yesno");
    return formPlan(c) || goodPlan(c) || topicPlan(t || topicById("general"), c);
  }

  function topicMatches(t, c) {
    if (t.maxWords && c.words.length > t.maxWords) return false;
    if (t.need && !anyOf(t.need, c)) return false;
    if (t.unless && anyOf(t.unless, c)) return false;
    var starts = t.starts || [];
    for (var s = 0; s < starts.length; s++) if (c.core.indexOf(starts[s]) === 0) return true;
    return !!anyOf(t.words || [], c);
  }
  function topicFor(c, stage) {
    for (var i = 0; i < Q.topics.length; i++) {
      var t = Q.topics[i];
      if ((t.stage || "") === stage && topicMatches(t, c)) return t;
    }
    return null;
  }

  function topicPlan(t, c) {
    // «Привет», «спасибо», «спокойной ночи»: без карты и не в историю
    if (t.noCard) {
      var title = pick(t.titles, c.r);
      return { noCard: true, title: title, text: lineFor(t.lines, c.r, title), keep: false };
    }
    var id = t.id, good = goodWord(c);
    // «Я красивая?», «мне грустно», «не могу уснуть» — что карта говорит о тебе самой
    // «Я красивая?» — тут MikleT отвечает за карты
    if (t.warm) {
      c.us = true;
      return plan(c, "fixed", { say: pick(t.titles, c.r), sphere: "self" });
    }
    if (t.self) return open(c, { sphere: "self", note: t.care ? TARO.notes.sad : "" });
    if (id === "yay") return plan(c, "fixed", { say: pick(TARO.yay, c.r), lead: TARO.leads.next });
    if (c.advice) return plan(c, "advice");
    // «Найду ли ключи?», «Отменят ли пары?», «Будет ли снег?» — вопросы «да или нет»
    // «Я потеряла телефон», «Где мои ключи?» — найдётся ли
    if (id === "lost" && (!c.asked || c.form === "where")) return plan(c, "verdict");
    if (c.form === "yesno" && t.literal && (c.asked || good)) return plan(c, "verdict");
    if (c.form === "yesno" && (c.asked || id === "yesno")) return yesNo(c, !!good);
    return open(c);
  }

  // Ищем плохое: «сломаю», «заболела», «будет ли больно», «вдруг не сдам»
  function findBad(c) {
    for (var i = 0; i < Q.bad.length; i++) {
      var g = Q.bad[i], hit = null;
      if (g.adviceOnly && !c.advice) continue;
      if (g.need && !anyOf(g.need, c)) continue;
      if (g.unless && anyOf(g.unless, c)) continue;
      var future = g.future || {};
      for (var k in future) {
        if (own(future, k) && hasForm(k, c)) { hit = { tense: "future" }; break; }
      }
      if (!hit && g.past && anyOf(g.past, c)) hit = { tense: "past" };
      if (!hit && g.now && anyOf(g.now, c)) hit = { tense: tenseOf(c, true) };
      if (!hit && g.nouns && anyOf(g.nouns, c)) hit = { tense: tenseOf(c, false) };
      if (hit) {
        hit.group = g;
        hit.texts = g.like ? byId(Q.bad, g.like) : g;
        return hit;
      }
    }
    // «Будет ли больно?» → «Больно не будет»
    for (var s in Q.states) {
      if (!own(Q.states, s) || !matches(s, c.qn, c.words)) continue;
      var v = Q.states[s].split("|");
      var texts = v[1] ? byId(Q.bad, v[1]) : null;
      if (tenseOf(c, false) === "future") return { tense: "future", texts: texts };
      if (texts) return { tense: "now", texts: texts }; // «мне больно» — утешить
    }
    // «Вдруг не сдам?», «он не пишет» — это тот же вопрос «сдам ли?»
    for (var w = 1; w < c.words.length; w++) {
      var good = c.words[w - 1] === "не" ? goodFor(c.words[w]) : null;
      if (good) return { tense: "future", hint: good.hint, notGood: true };
    }
    return null;
  }

  // Плохое: «Сломаю ли я ногу?» — что карта говорит о самочувствии;
  // уже случилось — как пойдёт дальше; ссоры и «он меня бросит» — про вас, только тёплые карты
  var BAD_SPHERE = { skin: "self", injury: "self", pain: "self", illness: "self", fail: "work", things: "general", loss: "money" };
  var HEALTH = ["skin", "injury", "pain", "illness"];
  var PETS = ["=кот", "=кота", "=коту", "котик", "кошк", "собак", "=пес", "=песик", "щенок", "щенк", "хомяк", "попуга", "черепах", "кролик"];
  // Вопрос про здоровье другого человека или питомца, а не про тебя и не про него
  function othersAsked(c) { return !hasExact(c.words, ["я", "меня", "мне", "мной"]) && !!(anyOf("notLove", c) || anyOf(PETS, c)); }
  function healthOthers() { return { noCard: true, title: TARO.healthOthers.title, text: TARO.healthOthers.text, keep: false }; }
  function badPlan(hit, c) {
    var g = hit.group || {}, t = hit.texts || {}, id = t.id || g.id || "";
    if (hit.notGood) {
      if (hit.hint === "open") return open(c, { sphere: "self" });
      if (hit.hint !== "love") {
        if (anyOf("recover", c) && othersAsked(c)) return healthOthers();
        // «Я не справлюсь», «Почему я не высыпаюсь?» — это не вопрос «да или нет»
        if (!c.asked) return open(c, { sphere: "self", note: TARO.notes.sad });
        if (c.form !== "yesno" && (c.form !== "whatif" || /^что /.test(c.core))) return open(c, { sphere: "self" }); // «А если не сдам?» — как «сдам ли?»
        return plan(c, "verdict", { sphere: anyOf("recover", c) ? "self" : sphereOf(c) });
      }
      if (anyOf("notLove", c) && !c.us) return open(c, { sphere: "love" }); // «Вдруг подруга меня не любит?»
      c.us = true;
      return plan(c, "verdict");
    }
    if (id === "death") {
      if (hit.tense === "future") return { noCard: true, title: TARO.death.title, text: TARO.death.text, keep: false };
      return { noCard: true, title: pick(t.healTitles, c.r), text: pick(t.healLines, c.r), keep: false }; // горе: только поддержка
    }
    if ((id === "relationship" || id === "breakup") && !anyOf("notLove", c)) c.us = true;
    // «Бабушка заболеет?» — про здоровье близких карты не гадают
    if (HEALTH.indexOf(id) >= 0 && !c.us && othersAsked(c)) return healthOthers();
    var own = sphereOf(c);
    var extra = { sphere: c.us ? "love" : HEALTH.indexOf(id) >= 0 ? "self" : own !== "general" ? own : BAD_SPHERE[id] || "general" };
    // «Как не упасть?», «Что будет, если завалю?» — что говорит карта; «А если опоздаю?» — как страх
    if (OPEN_FORMS.indexOf(c.form) >= 0 && (c.form !== "whatif" || /^что /.test(c.core))) return open(c, extra);
    if (c.form === "when") return plan(c, "when", extra);
    // Вес и диета: без «да, похудей», только что карта говорит о самочувствии
    if (id === "weight" || id === "diet") return open(c, { sphere: "self" });
    if (g.adviceOnly) {
      if (id === "breakup") return plan(c, "fixed", { say: pick(t.titles, c.r) });
      if (id === "worry") return plan(c, "worry", extra);
      extra.note = TARO.notes.decide;
      return plan(c, "advice", extra);
    }
    if (hit.tense === "future") return plan(c, "fear", extra);
    // Уже случилось: про вас — тёплые слова, остальное — что карта говорит дальше
    if (c.us) return plan(c, "fixed", { say: pick(t.healTitles || ["Скоро станет легче"], c.r) });
    extra.note = TARO.notes.sad;
    return plan(c, "heal", extra);
  }

  // «Сдам ли я?» — вопрос «да или нет», карта говорит про учёбу; «Любит ли он?» — про вас
  function goodPlan(c) {
    if (c.form !== "yesno" || c.advice) return null;
    var g = goodWord(c);
    if (!g) return null;
    if (g.hint === "open") return open(c, { sphere: "self" }); // «Похудею ли я?»
    var recover = !!anyOf("recover", c);
    if (recover && !c.us && othersAsked(c)) return healthOthers(); // «Мама поправится?»
    if (g.hint === "love") {
      if (anyOf("notLove", c) && !c.us) return open(c, { sphere: "love" }); // «Любит ли меня мама?» — что говорит карта
      c.us = true;
    }
    return plan(c, "verdict", { sphere: c.us ? "love" : recover ? "self" : sphereOf(c) });
  }

  // «Когда…», «Сколько…», «Кто…»
  function formPlan(c) {
    var F = Q.forms;
    // «Скоро Новый год?» — тоже вопрос про время
    if (c.words.length <= 5 && /^(а )?(уже )?скоро( |$)/.test(c.core) && anyOf("newYear", c)) return newYearPlan(c);
    if (c.form === "when") {
      if (anyOf("newYear", c)) return newYearPlan(c);
      return plan(c, "when", anyOf("recover", c) ? { sphere: "self" } : null);
    }
    if (c.form === "howmany") {
      if (anyOf("newYear", c)) return newYearPlan(c);
      if (anyOf(["=стоит", "=стоят", "=стоить"], c)) return null; // про цену — что говорит карта о деньгах
      if (anyOf(F.howmanyStudy.words, c) || (anyOf(Q.positive, c) && !anyOf(F.howmanyGood.unless, c))) return plan(c, "howmany");
      return open(c);
    }
    if (c.form === "who") {
      if (anyOf("love", c) || anyOf(F.whoLoveWords, c)) { // «Кто меня любит?», «Кто мне нравится?»
        c.us = true;
        return plan(c, "fixed", { say: pick(F.whoLove.titles, c.r) });
      }
      // «Кто самая красивая?» — тут и гадать нечего
      if (anyOf(F.whoBest.words, c)) {
        c.us = true;
        return plan(c, "fixed", { say: "Ты, конечно", sphere: "self" });
      }
      if (anyOf("win", c)) return plan(c, "verdict");
    }
    return null;
  }
  function newYearPlan(c) {
    var m = c.d.getMonth(), day = c.d.getDate();
    var say = m === 11 && day === 31 ? "Новый год уже сегодня ночью" : "До Нового года " + daysWord(daysToNewYear(c.d));
    return plan(c, "fixed", { say: say, sphere: c.us ? "love" : "general", lead: TARO.leads.newYear });
  }
  // «Когда мы увидимся?» — на Новый год; «Встретим ли мы Новый год вместе?» — конечно, вместе
  function meetPlan(c, t) {
    c.us = true;
    var m = c.d.getMonth(), day = c.d.getDate(), left = daysWord(daysToNewYear(c.d));
    // «Увидимся ли мы скоро?», «MikleT приедет на Новый год?» — «Конечно»
    var say = t.title || (c.form === "yesno" ? "Конечно" : "");
    if (m === 11 && say) return plan(c, "fixed", { say: say, lead: day === 31 ? "Уже совсем скоро." : "До Нового года " + left + "." });
    if (m === 11) return plan(c, "fixed", { say: "На Новый год, " + (day === 31 ? "уже совсем скоро" : "до него " + left) });
    return plan(c, "fixed", { lead: "Тут карты передают слово MikleT: спроси у него лично." });
  }

  // «Пицца или суши?», «Надеть платье или джинсы?»: на каждый вариант своя карта, выбираем сильную
  function isInf(w) { return w.length > 3 && /(ть|ться|ти|тись|чь|чься)$/.test(w); }
  function eitherPlan(c) {
    var s = c.q.replace(/[?!.…"«»()]+/g, " ").replace(/\s+/g, " ").trim();
    var parts = s.split(/\s+или\s+/i);
    if (parts.length < 2 || !parts[0] || !parts[parts.length - 1]) return null;
    var last = parts[parts.length - 1].split(",")[0].trim();
    var lastN = normalize(last);
    // «Сдам или нет?», «Сдам или не сдам?» — это вопрос да/нет
    if (lastN === "нет" || lastN === "не" || lastN.indexOf("не ") === 0) return analyze(parts.slice(0, -1).join(" или "), c.d, false);
    if (anyOf("love", c)) return null; // «любит или нет» — вопрос про вас, ответит тема love
    var head = parts[0];
    var cut = Math.max(head.lastIndexOf(":"), head.lastIndexOf(" — "), head.lastIndexOf(" - "), head.lastIndexOf(";"));
    if (cut >= 0) head = head.slice(cut + 1);
    var chunks = head.split(/\s*,\s*/).filter(function (x) { return normalize(x); });
    // «Как думаешь, пицца…», «Кто прав, я…» — вводная часть, а не вариант
    while (chunks.length > 1 && normalize(chunks[0]).split(" ").every(function (w, i) { return EITHER_LEAD.indexOf(w) >= 0 || (i === 0 && own(WH, w)); })) chunks.shift();
    while (chunks.length > 1 && own(WH, normalize(chunks[0]).split(" ")[0])) chunks.shift();
    var raw = chunks.concat(parts.slice(1, -1), [last]).map(function (x) { return x.replace(/[,;:]+$/, "").trim(); });
    if (raw.length < 2) return null;

    // Что показать в ответе: «Мне пойти в кино» → «в кино», если второй вариант «в театр»
    var shown = raw.slice();
    var L = shown[0].split(" "), R = last.split(" ");
    while (L.length > 1 && EITHER_LEAD.indexOf(normalize(L[0])) >= 0) L.shift();
    if (shown.length === 2 && L.length > R.length) {
      var r0 = normalize(R[0]), at = -1, i;
      if (PREPS.indexOf(r0) >= 0) {
        for (i = L.length - 1; i >= 0; i--) if (normalize(L[i]) === r0) { at = i; break; }
      } else if (isInf(r0)) {
        for (i = 0; i < L.length; i++) if (isInf(normalize(L[i]))) { at = i; break; }
      }
      L = at >= 0 ? L.slice(at) : L.slice(L.length - R.length);
    }
    shown[0] = L.join(" ");
    // «Пицца или суши на ужин» → «суши»
    if (shown.length === 2 && L.length === 1 && R.length > 1 && PREPS.indexOf(normalize(R[1])) >= 0) shown[1] = R[0];
    for (var j = 0; j < shown.length; j++) if (!normalize(shown[j]) || shown[j].split(" ").length > 6) return null;

    // Варианты с плохим («завалю»), с «не» или с кофе карты не выбирают
    var ok = [];
    for (var k = 0; k < raw.length; k++) {
      var oc = context(raw[k], c.d);
      if (oc.words.indexOf("не") < 0 && !anyOf(Q.either.avoid, oc) && !findBad(oc)) ok.push(k);
    }
    if (ok.length === 1) {
      // «Сдам или завалю?» → остаётся «Сдам», отвечаем как на «Сдам?»
      var one = context(raw[ok[0]], c.d);
      if (one.words.indexOf("ли") >= 0 || one.words.some(function (w) { return goodFor(w); })) return analyze(raw[ok[0]], c.d, false);
    }
    if (!ok.length) ok = raw.map(function (x, n) { return n; });
    var E = TARO.either;
    // Первая фраза ответа: какому варианту выпала карта
    var leadOf = function (n) {
      var o = tidyOption(shown[n], shown);
      return o.length <= 26 ? E.lead.replace("{o}", o) : E.leadNth.replace("{n}", ORD[n]);
    };
    // «Кто красивее, я или она?», «Он выберет меня или её?» — про вас: «Ты, конечно», «Тебя, конечно»
    for (var m = 0; m < ok.length; m++) {
      if (anyOf(Q.either.prefer, context(shown[ok[m]], c.d))) {
        c.us = true;
        var mine = tidyOption(shown[ok[m]], shown);
        return plan(c, "fixed", { say: mine.length <= 26 ? mine.charAt(0).toUpperCase() + mine.slice(1) + ", конечно" : "Карты за тебя" });
      }
    }
    var cards = drawCards(c.us ? TARO.gentle : ALL_CARDS, ok.length, normalize(c.q) + "|" + isoDate(c.d));
    var lv = cards.map(function (id) { return c.us ? LEVEL.yes : LEVEL[MEAN[id].yn]; });
    var best = Math.max.apply(null, lv), top = [];
    lv.forEach(function (v, x) { if (v === best) top.push(x); });
    var pickAt = top[Math.floor(c.r() * top.length)];
    var tieBad = best < LEVEL.maybe && top.length > 1;
    var after = "";
    if (ok.length === 2) {
      var other = 1 - pickAt;
      var tpl = best < LEVEL.maybe ? (tieBad ? E.tieBadText : E.bothBad) : lv[other] < best ? E.weaker : E.equal;
      after = tpl.replace("{o}", tidyOption(shown[ok[other]], shown)).replace("{card}", MEAN[cards[other]].name);
    } else if (ok.length > 2) {
      after = best < LEVEL.maybe ? (tieBad ? E.tieBadText : E.bothBad) : top.length > 1 ? E.othersEqual : E.others;
    }
    return plan(c, "fixed", { say: leadOf(ok[pickAt]), card: cards[pickAt], after: after });
  }
  // «мой парень» → «твой парень», «Пицца» → «пицца», если она пишет с маленькой
  function tidyOption(o, all) {
    var s = o.split(" ").filter(function (w) { return normalize(w) !== "ли"; }).map(function (w) {
      var low = w.toLowerCase();
      return own(FLIP, low) ? FLIP[low] : w;
    }).join(" ").replace(/(^| )со тобой/i, "$1с тобой").replace(/(^| )ко тебе/i, "$1к тебе").replace(/(^| )обо тебе/i, "$1о тебе");
    var lower = all.some(function (x) { return x !== o && /^[a-zа-яё]/.test(x); });
    if (lower && /^[A-ZА-ЯЁ][a-zа-яё]/.test(s)) s = s.charAt(0).toLowerCase() + s.slice(1);
    return s;
  }

  // ---------- история (только в этом телефоне) ----------
  function loadHistory() {
    try {
      var a = JSON.parse(localStorage.getItem(STORE_KEY) || "[]");
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }
  function saveHistory(list) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(list.slice(0, HISTORY_MAX))); } catch (e) { /* приватный режим и т.п. */ }
  }
  function remember(a) {
    var list = loadHistory().filter(function (x) { return !(x.q === a.q && x.day === a.day && !!x.spread === !!a.spread); });
    list.unshift(a);
    saveHistory(list);
    renderHistory();
  }
  function renderHistory() {
    var list = loadHistory();
    var ul = $("history-list");
    ul.textContent = "";
    $("history").hidden = list.length === 0;
    list.forEach(function (a) {
      var li = document.createElement("li");
      var b = document.createElement("button");
      b.type = "button";
      b.className = "hist-item";
      var q = document.createElement("span");
      q.textContent = a.q;
      var s = document.createElement("small");
      var card = cardById(a.card);
      s.textContent = [card ? card.name : "", a.title].filter(Boolean).join(" · ");
      b.appendChild(q);
      b.appendChild(s);
      b.addEventListener("click", function () {
        haptic("light");
        showAnswer(a);
      });
      li.appendChild(b);
      ul.appendChild(li);
    });
  }

  // ---------- экран вопроса ----------
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var busy = false;

  // ---------- ожидание ответа: утка раскладывает веер и выбирает карту ----------
  var thinkTimers = [];
  function thinkLater(ms, fn) { thinkTimers.push(setTimeout(fn, ms)); }
  function stopThink() {
    thinkTimers.forEach(clearTimeout);
    thinkTimers = [];
  }
  var FAN = 7;
  function fanPose(x, y, deg, scale) {
    return "translate(" + x.toFixed(1) + "px, " + y.toFixed(1) + "px) rotate(" + deg + "deg) scale(" + scale + ")";
  }
  // Показывает анимацию и возвращает, через сколько мс показать ответ.
  // Блок #thinking к этому моменту уже должен быть виден, иначе переходы не сработают.
  function think(card) {
    stopThink();
    var stage = $("fan-stage"), fan = $("fan"), text = $("thinking-text");
    fan.textContent = "";
    stage.classList.remove("reveal");
    // Без карты (привет, тяжёлые мысли) и без анимаций — просто утка думает
    if (!card || reduceMotion) {
      stage.classList.add("solo");
      text.textContent = "Утка думает…";
      return reduceMotion ? 350 : 1200;
    }
    stage.classList.remove("solo");
    text.textContent = "Утка раскладывает карты…";
    var pick = 2 + hash(card.id) % 3, cards = [], i;
    for (i = 0; i < FAN; i++) {
      var c = span("fan-card"), hop = span("fan-hop"), flip = span("fan-flip"), back = span("fan-side fan-back");
      back.appendChild(cardBack());
      flip.appendChild(back);
      if (i === pick) {
        var front = span("fan-side fan-front");
        front.appendChild(cardFace(card));
        flip.appendChild(front);
      }
      hop.appendChild(flip);
      c.appendChild(hop);
      c.style.transform = fanPose(0, 6, (i - 3) * 1.5, 1);
      c.style.transitionDelay = i * 40 + "ms";
      fan.appendChild(c);
      cards.push(c);
    }
    void fan.offsetWidth;
    // Веер: карты расходятся дугой
    cards.forEach(function (c, n) {
      var deg = (n - 3) * 10, rad = deg * Math.PI / 180, R = 150;
      c.style.transform = fanPose(R * Math.sin(rad), R * (1 - Math.cos(rad)), deg, 1);
    });
    // Подсветка бежит по картам туда и обратно, замедляется и останавливается на нужной
    var path = [], k;
    for (k = 0; k < FAN; k++) path.push(k);
    for (k = FAN - 2; k >= pick; k--) path.push(k);
    var t = 640, gap = 56;
    thinkLater(t, function () {
      text.textContent = "Утка выбирает карту…";
      cards.forEach(function (c) { c.style.transitionDelay = "0ms"; });
    });
    path.forEach(function (n) {
      thinkLater(t, function () {
        cards.forEach(function (c, m) { c.classList.toggle("hot", m === n); });
        haptic("select");
      });
      t += Math.round(gap);
      gap *= 1.1;
    });
    // Выбранная карта выходит вперёд, остальные убираются, карта открывается
    thinkLater(t + 80, function () {
      text.textContent = "Вот она!";
      cards.forEach(function (c, m) {
        if (m === pick) {
          c.classList.remove("hot");
          c.classList.add("chosen");
          c.style.transform = fanPose(0, -18, 0, 1.3);
        } else {
          c.style.transform = fanPose(0, 14, 0, 0.86);
          c.style.opacity = "0";
        }
      });
      haptic("light");
    });
    thinkLater(t + 520, function () {
      cards[pick].classList.add("flipped");
      haptic("medium");
    });
    thinkLater(t + 760, function () {
      stage.classList.add("reveal");
      text.textContent = "Выпала карта: " + card.name;
    });
    return t + 1380;
  }

  function ask(q, deep) {
    q = (q || "").replace(/\s+/g, " ").trim();
    var input = $("q");
    if (!q) {
      $("hint").hidden = false;
      var form = $("ask-form");
      form.classList.remove("shake");
      void form.offsetWidth;
      form.classList.add("shake");
      haptic("error");
      return;
    }
    if (busy) return;
    busy = true;
    $("hint").hidden = true;
    input.blur();
    $("answer").hidden = true;
    $("deep-btn").disabled = $("ask-btn").disabled = true;
    haptic("medium");
    var a = answerFor(q, new Date(), deep);
    var thinking = $("thinking");
    thinking.hidden = false;
    var wait = think(cardById(a.card));
    // Клавиатура успевает спрятаться, потом показываем утку целиком
    setTimeout(function () {
      thinking.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
    }, 220);
    setTimeout(function () {
      busy = false;
      stopThink();
      thinking.hidden = true;
      $("deep-btn").disabled = $("ask-btn").disabled = false;
      input.value = "";
      showAnswer(a, true);
      if (!a.spread && a.keep !== false) remember(a); // «привет» и тяжёлые мысли в историю не пишем
      haptic("success");
    }, wait);
  }

  function showAnswer(a, fresh) {
    current = a;
    $("a-q").textContent = "«" + a.q + "»";
    var card = cardById(a.card);
    $("a-drawn").hidden = !card;
    var mini = $("a-card");
    mini.textContent = "";
    if (card) {
      mini.appendChild(cardFace(card));
      $("a-card-name").textContent = card.name;
    }
    // Что значит карта; у самых старых ответов из истории этого нет
    $("a-cardtext").textContent = a.cardText || "";
    $("a-cardtext").hidden = !(card && a.cardText);
    $("a-line").hidden = !(card && a.cardText);
    // У ответов с картой заголовка нет; он остался у ответов без карты и у старых ответов из истории
    $("a-title").textContent = a.title || "";
    $("a-title").hidden = !a.title;
    var textBox = $("a-text");
    textBox.textContent = "";
    renderSpread(a, fresh);
    if (!a.spread) answerText(a).split("\n").forEach(function (part) {
      var p = document.createElement("p");
      p.textContent = part;
      textBox.appendChild(p);
    });
    // Заметка вроде «Напиши MikleT»; у старых ответов из истории она была про шкалу шанса, её не показываем
    var note = typeof a.chance === "number" ? "" : a.note || "";
    $("a-note").textContent = note;
    $("a-note").hidden = !note;
    var box = $("answer");
    box.hidden = false;
    box.classList.remove("pop");
    void box.offsetWidth;
    box.classList.add("pop");
    box.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }

  function share() {
    if (!current) return;
    var card = cardById(current.card);
    var title = current.title ? current.title + (/[.!?…]$/.test(current.title) ? " " : ". ") : "";
    var text = "Спросила у карт: «" + current.q + "»\n" +
      (card ? "Выпала карта: " + card.name + "\n" : "") +
      (title || !card ? "Ответ: " : "") + title + answerText(current);
    var url = "https://t.me/share/url?url=" + encodeURIComponent(APP_LINK) + "&text=" + encodeURIComponent(text);
    haptic("light");
    if (tg && tg.openTelegramLink) {
      try { tg.openTelegramLink(url); return; } catch (e) { /* ниже запасной путь */ }
    }
    window.open(url, "_blank", "noopener");
  }

  // ---------- вкладки ----------
  function showView(name) {
    var isAsk = name === "ask";
    $("view-today").hidden = isAsk;
    $("view-ask").hidden = !isAsk;
    var tabs = document.querySelectorAll(".tab");
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute("data-view") === name;
      tabs[i].classList.toggle("active", on);
      if (on) tabs[i].setAttribute("aria-current", "page"); else tabs[i].removeAttribute("aria-current");
    }
    window.scrollTo(0, 0);
    if (!isAsk && renderedDay !== isoDate(new Date())) renderToday();
  }

  // ---------- Telegram ----------
  function haptic(kind) {
    try {
      if (!tg || !tg.HapticFeedback) return;
      if (kind === "success" || kind === "error") tg.HapticFeedback.notificationOccurred(kind);
      else if (kind === "select") tg.HapticFeedback.selectionChanged();
      else tg.HapticFeedback.impactOccurred(kind || "light");
    } catch (e) { /* не страшно */ }
  }

  function launchParams() {
    try { return new URLSearchParams(location.hash.slice(1)); } catch (e) { return null; }
  }

  function nameFromLaunch(p) {
    try {
      var data = p && p.get("tgWebAppData");
      var user = data && new URLSearchParams(data).get("user");
      return user ? (JSON.parse(user).first_name || "") : "";
    } catch (e) { return ""; }
  }

  function setHello(name) {
    name = (name || "").trim().slice(0, 24);
    $("hello").textContent = name ? "Привет, " + name + "!" : "Привет!";
    who = name ? nameForms(name) : T.fallbackName;
    renderReading();
  }

  function initTelegram() {
    var w = window.Telegram && window.Telegram.WebApp;
    if (!w) return;
    tg = w;
    try { w.ready(); } catch (e) {}
    try { w.expand(); } catch (e) {}
    try {
      if (w.isVersionAtLeast("6.1")) { w.setHeaderColor("#FBF4E6"); w.setBackgroundColor("#FBF4E6"); }
      if (w.isVersionAtLeast("7.10")) w.setBottomBarColor("#FBF4E6");
      if (w.isVersionAtLeast("7.7")) w.disableVerticalSwipes();
    } catch (e) {}
    try {
      var u = w.initDataUnsafe && w.initDataUnsafe.user;
      if (u && u.first_name) setHello(u.first_name);
      if (w.initDataUnsafe && w.initDataUnsafe.start_param === "ask") showView("ask");
    } catch (e) {}
  }

  function loadTelegram(p) {
    // Скрипт Telegram нужен только внутри Telegram
    if (!p || !(p.get("tgWebAppData") || p.get("tgWebAppVersion"))) return;
    var s = document.createElement("script");
    s.src = "https://telegram.org/js/telegram-web-app.js";
    s.async = true;
    s.onload = initTelegram;
    document.head.appendChild(s);
  }

  // ---------- старт ----------
  function init() {
    var p = launchParams();
    setHello(nameFromLaunch(p));
    renderToday();
    renderHistory();

    var chips = $("chips");
    D.ask.examples.forEach(function (ex) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = ex;
      b.addEventListener("click", function () {
        haptic("select");
        $("q").value = ex;
        ask(ex);
      });
      chips.appendChild(b);
    });

    $("deep-btn").addEventListener("click", function () { ask($("q").value, true); });
    $("ask-form").addEventListener("submit", function (e) {
      e.preventDefault();
      ask($("q").value);
    });
    $("q").addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        ask($("q").value);
      }
    });
    $("q").addEventListener("input", function () { $("hint").hidden = true; });
    $("q").addEventListener("focus", function () { document.body.classList.add("typing"); });
    $("q").addEventListener("blur", function () { document.body.classList.remove("typing"); });
    $("share").addEventListener("click", share);
    $("tarot").addEventListener("click", openCard);

    var clearTimer = null;
    $("clear").addEventListener("click", function () {
      var btn = $("clear");
      if (!btn.classList.contains("armed")) {
        btn.classList.add("armed");
        btn.textContent = "Нажми ещё раз, чтобы удалить";
        clearTimer = setTimeout(function () {
          btn.classList.remove("armed");
          btn.textContent = "Очистить историю";
        }, 3000);
        return;
      }
      clearTimeout(clearTimer);
      saveHistory([]);
      try { localStorage.removeItem(STORE_KEY); } catch (e) {}
      btn.classList.remove("armed");
      btn.textContent = "Очистить историю";
      $("answer").hidden = true;
      current = null;
      renderHistory();
      haptic("success");
    });

    var tabs = document.querySelectorAll(".tab");
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener("click", function () {
        haptic("select");
        showView(this.getAttribute("data-view"));
      });
    }

    if (location.hash === "#ask") showView("ask");
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      if (renderedDay !== isoDate(new Date())) renderToday();
      else scheduleDayRefresh();
    });
    loadTelegram(p);
  }

  init();

  // Для проверки текстов в консоли браузера
  window.__goroskop = { readingFor: readingFor, answerFor: answerFor, analyze: analyze, nameForms: nameForms, fill: fill, deck: DECK, cards: MEAN, cardById: cardById, cardFace: cardFace };
})();
