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

  // ---------- случайность, одинаковая для одного дня / одного вопроса ----------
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
  // Каждый день новый вариант; пока список не кончится, повторов нет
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
  var DECK = {};
  T.cards.forEach(function (c) { DECK[c.id] = c; });
  var OPEN_KEY = "rasklad.opened"; // в какой день карта уже открыта (только в этом телефоне)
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

  // Карта дня: одна и та же весь день; свой расклад на дату (custom) и особые дни (special) важнее
  function specialCard(d) {
    var s = T.special && T.special[isoDate(d).slice(5)];
    return (s && s.card) || "";
  }
  function readingFor(d) {
    var iso = isoDate(d), n = dayNumber(d);
    var set = (T.custom && T.custom[iso]) || (T.special && T.special[iso.slice(5)]) || null;
    var card = set && set.card && DECK[set.card];
    if (!card) {
      card = pickDay(T.cards, "tarot", n);
      // За неделю до особого дня и неделю после его карта не выпадает, чтобы не повторяться
      for (var k = -7; k <= 7; k++) {
        if (k && specialCard(new Date(d.getFullYear(), d.getMonth(), d.getDate() + k)) === card.id) {
          card = pickDay(T.cards, "tarot-alt", n);
          break;
        }
      }
    }
    var src = set && set.p1 ? set : card;
    return { card: card, p1: src.p1, p2: src.p2, sum: src.sum, iso: iso, d: d };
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
    6: { s: 32, at: [[29, 17], [71, 17], [29, 50], [71, 50], [29, 83], [71, 83]] },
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
  function loadOpened() { try { return localStorage.getItem(OPEN_KEY) || ""; } catch (e) { return ""; } }
  function saveOpened(iso) { try { localStorage.setItem(OPEN_KEY, iso); } catch (e) { /* не страшно */ } }

  function renderReading() {
    if (!today) return;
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
    var back = $("tarot-back"), front = $("tarot-front");
    back.textContent = "";
    back.appendChild(cardBack());
    front.textContent = "";
    front.appendChild(cardFace(today.card));
    var piles = $("tarot").querySelectorAll(".pile");
    for (var i = 0; i < piles.length; i++) {
      piles[i].textContent = "";
      piles[i].appendChild(cardBack());
      piles[i].style.transform = PILE_REST[i];
    }
    $("card-keys").textContent = today.card.keys || "";
    renderReading();
    showCard(loadOpened() === today.iso, false);
    renderedDay = today.iso;
  }
  var renderedDay = "";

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
    if (!today || drawing || $("tarot").classList.contains("open")) return;
    if (renderedDay !== isoDate(new Date())) renderToday(); // наступил новый день
    saveOpened(today.iso);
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
  var ORD = ["первый", "второй", "третий", "четвёртый", "пятый", "шестой"];
  var DOMAINS = ["study", "event", "weather", "beauty", "money", "love", "day"];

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
    c.advice = ADVICE.some(function (p) { return (" " + qn + " ").indexOf(" " + p + " ") >= 0; });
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

  function answerFor(q, d) {
    var a = analyze(q, d, true);
    var kind = a.kind, key = a.more || a.kind;
    delete a.kind;
    delete a.more;
    a.q = q;
    a.day = isoDate(d);
    // На «привет», тяжёлые мысли и горе — без карты и без расклада, только сам ответ
    if (!kind) return a;
    // К ответу выпадает карта под тему вопроса
    var pool = T.answerCards[kind] || T.answerCards.general;
    a.card = pick(pool, rng(hash("card|" + normalize(q) + "|" + a.day)));
    // Подробности как в маленьком раскладе: что значит карта, ответ и второй абзац,
    // где карта говорит, что видит, и даёт совет
    var M = Q.more[key] || Q.more.general;
    var r = rng(hash("more|" + normalize(q) + "|" + a.day));
    var meaning = cardMeaning(DECK[a.card]);
    var used = stems(a.title + " " + a.text + " " + (a.note || "") + " " + meaning);
    a.cardText = meaning + " " + fresh(M.card || Q.more.general.card, r, used);
    var extra = fresh(M.lines, r, used);
    if (extra) a.text += " " + extra;
    var deep = [fresh((T.says || {})[a.card], r, used), fresh(M.advice, r, used)].filter(Boolean).join(" ");
    if (deep) a.text += "\n" + deep;
    return a;
  }
  // Весь текст ответа; у старых ответов из истории совет лежал отдельно, как «Вывод»
  function answerText(a) { return a.sum ? a.text + "\n" + a.sum : a.text; }

  // Первая фраза описания карты: «Сила — карта внутренней мощи…»
  function cardMeaning(card) {
    var p = card.p1 || "", i = p.indexOf(". ");
    return i > 0 ? p.slice(0, i + 1) : p;
  }
  // Основы слов, чтобы не повторяться: «наладится» и «наладится», «удача» и «удачи»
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
  // Вариант, который меньше всего повторяет уже сказанное; его слова добавляются к сказанному
  function fresh(list, r, used) {
    if (!list || !list.length) return "";
    var start = Math.floor(r() * list.length), best = "", bestScore = Infinity;
    for (var k = 0; k < list.length; k++) {
      var s = list[(start + k) % list.length], st = stems(s), score = 0;
      for (var w in st) if (own(st, w) && used[w]) score++;
      if (score < bestScore) { best = s; bestScore = score; }
      if (!score) break;
    }
    var add = stems(best);
    for (var x in add) if (own(add, x)) used[x] = true;
    return best;
  }
  // Строка ответа, которая не повторяет слова заголовка: «Помиритесь» → не «Вы помиритесь…»
  function lineFor(lines, r, title) { return fresh(lines, r, stems(title)); }

  function analyze(q, d, withEither) {
    var c = context(q, d);
    // Тяжёлые мысли: только забота, и в историю такое не сохраняем
    if (anyOf(Q.crisis.words, c)) return { title: Q.crisis.title, text: Q.crisis.text, keep: false, kind: "" };
    var a = withEither ? eitherAnswer(c) : null;
    if (a) return a;
    var t = topicFor(c, "first");
    if (t) return topicAnswer(t, c);
    var hit = findBad(c);
    if (hit) return hit.tense === "future" ? calmAnswer(hit, c) : healAnswer(hit, c);
    t = topicFor(c, "early");
    if (t) return t.meet ? meetAnswer(c) : topicAnswer(t, c);
    t = topicFor(c, "");
    // «Мне стоит пойти?», «Всё будет хорошо?» — это тоже вопросы да/нет
    if ((!t || t.id === "day") && c.advice) t = topicById("yesno");
    if (!t && c.asked && c.form === "yesno") t = topicById("yesno");
    return formAnswer(c) || goodAnswer(c) || topicAnswer(t || topicById("general"), c);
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
  // Строки темы; у свидания и салона они свои (linesBy)
  function topicLines(t, c) {
    var by = t.linesBy || {};
    for (var k in by) {
      if (own(by, k) && matches(k, c.qn, c.words)) {
        var o = topicById(by[k]);
        if (o && o.lines) return o.lines;
      }
    }
    return t.lines;
  }
  // Тема, про которую вопрос: из неё берём строки к ответу
  function domainTopic(c) {
    for (var i = 0; i < DOMAINS.length; i++) {
      var t = topicById(DOMAINS[i]);
      if (t && topicMatches(t, c)) return t;
    }
    return null;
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
        if (own(future, k) && hasForm(k, c)) { hit = { tense: "future", verb: future[k] }; break; }
      }
      if (!hit && g.past && anyOf(g.past, c)) hit = { tense: "past" };
      if (!hit && g.now && anyOf(g.now, c)) hit = { tense: tenseOf(c, true) };
      if (!hit && g.nouns && anyOf(g.nouns, c)) hit = { tense: tenseOf(c, false), fixed: fixedFor(g, c) };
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
      if (tenseOf(c, false) === "future") return { tense: "future", fixed: v[0], texts: texts };
      if (texts) return { tense: "now", texts: texts }; // «мне больно» — утешить
    }
    // «Вдруг не сдам?», «он не пишет» — это тревога, отвечаем «Сдашь»
    for (var w = 1; w < c.words.length; w++) {
      var good = c.words[w - 1] === "не" ? goodFor(c.words[w]) : null;
      if (good) return { tense: "future", fixed: good.title, hint: good.hint };
    }
    return null;
  }
  function fixedFor(g, c) {
    var f = g.fixed || {};
    for (var k in f) if (own(f, k) && matches(k, c.qn, c.words)) return f[k];
    return "";
  }

  // Строки к ответу: свои у группы, из её темы или из темы вопроса
  function linesFor(t, c, hint) {
    var from = hint || t.linesFrom || "";
    if (from === "love" && t.notLove && anyOf(t.notLove, c)) from = "topic";
    if (from && from !== "topic") {
      var tp = topicById(from);
      if (tp && tp.lines) return tp.lines;
    }
    if (t.lines && !from) return t.lines;
    var m = domainTopic(c);
    return (m && topicLines(m, c)) || t.lines || Q.calm.lines;
  }

  // Какая колода карт подходит к ответу про плохое и какие к нему подробности:
  // учёба, любовь или просто «успокоить» / «утешить». [колода, подробности]
  function badKind(hit, c, heal) {
    var id = (hit.texts && hit.texts.id) || (hit.group && hit.group.id) || "";
    var gid = (hit.group && hit.group.id) || id;
    if (id === "fail") return heal ? ["retry"] : ["study"];
    if (id === "relationship" || id === "breakup") {
      if (anyOf("notLove", c)) return heal ? ["heal"] : ["calm"]; // поссорилась с мамой — без «вы классная пара»
      return heal ? ["love", "loveHeal"] : ["love", "loveCalm"];
    }
    if (id === "death") return heal ? [""] : ["life"]; // горе: без карты
    if (gid === "diet" || id === "weight") return ["compliment", "figure"];
    if (gid === "skip" || gid === "quit") return ["advice", gid];
    if (hit.hint === "love") return ["love"];
    if (!heal) {
      var m = domainTopic(c);
      // «Будет ли экзамен сложным?» — советы к экзамену; «Опоздаю на экзамен?», «Заболею перед парой?» — просто успокоить
      var examish = !hit.group || gid === "mistake" || gid === "generic" || gid === "worry";
      if (m && m.id === "study") return ["study", examish && anyOf("exam", c) ? "study" : "calm"];
      if (hit.fixed && !hit.group && anyOf("recover", c)) return ["heal", "recover"];
      if (hit.fixed && !hit.group && anyOf("can", c)) return ["can"]; // «Я не справлюсь» — справишься
    }
    return heal ? ["heal"] : ["calm"];
  }

  // Спросила про плохое в будущем: «Не сломаешь», «Больно не будет», «Не стоит»
  function calmAnswer(hit, c) {
    var g = hit.group || {}, t = hit.texts || {}, k = badKind(hit, c, false);
    var title;
    if (g.adviceOnly) title = pick(t.titles, c.r);
    else if (hit.verb) title = "Не " + hit.verb;
    else if (hit.fixed) title = hit.fixed;
    else if (c.form === "howmany") title = "Нисколько";
    else if (hasExact(c.words, ["будет", "будут"])) title = "Не будет";
    else if (hasExact(c.words, ["буду"])) title = "Не будешь";
    else title = pick(t.titles || Q.calm.titles, c.r);
    return {
      title: title,
      text: lineFor(linesFor(t, c, hit.hint), c.r, title),
      note: g.adviceOnly ? "Но решать всё равно тебе ❤️" : "",
      kind: k[0],
      more: k[1] || k[0]
    };
  }

  // Плохое уже случилось: утешить
  function healAnswer(hit, c) {
    var t = hit.texts || {};
    var sad = topicById("sad");
    if (!t.healLines) return topicAnswer(sad, c);
    var title = pick(t.healTitles, c.r), text = lineFor(t.healLines, c.r, title);
    var grief = t.id === "death"; // горе: без карты, только поддержка
    var k = badKind(hit, c, true);
    return {
      title: title,
      text: text,
      note: grief || text.indexOf("MikleT") >= 0 ? "" : pick(sad.notes, c.r),
      kind: k[0],
      more: k[1] || k[0]
    };
  }

  // «Сдам ли я?» → «Сдашь», «Напишет ли он?» → «Напишет»
  function goodAnswer(c) {
    if ((c.form !== "yesno" && c.form !== "whatif") || c.advice) return null;
    for (var i = 0; i < c.words.length; i++) {
      var g = goodFor(c.words[i]);
      if (!g) continue;
      var people = g.hint === "love" && anyOf("notLove", c); // «Любит ли меня мама?» — без «он скучает»
      var love = g.hint === "love" && !people;
      var m = love || people ? (love ? topicById("love") : null) : domainTopic(c);
      var health = !love && anyOf("recover", c), can = !love && anyOf("can", c);
      if (health) m = null; // «Поправлюсь ли к Новому году?» — про здоровье, а не про праздник
      return {
        title: g.title,
        text: lineFor(m ? topicLines(m, c) : Q.yes.sureLines, c.r, g.title),
        kind: love ? "love" : people ? "people" : m ? m.id : health ? "heal" : can ? "can" : "general",
        more: love ? "love" : people ? "people" : m ? studyMore(m.id, c) : health ? "recover" : can ? "can" : "general"
      };
    }
    return null;
  }

  // Подробности к теме: у пар без экзаменов, собеседования, салона и Нового года они свои
  function studyMore(id, c) {
    if (id === "study") return anyOf("exam", c) ? "study" : "class";
    if (id === "event") return anyOf("trial", c) ? "trial" : anyOf("salon", c) ? "salon" : anyOf("newYear", c) ? "newYear" : "event";
    return id;
  }

  // «Когда…», «Сколько…», «Почему…», «Кто…»
  function formAnswer(c) {
    var F = Q.forms;
    // «Скоро Новый год?» — тоже вопрос про время
    if (c.words.length <= 5 && /^(а )?(уже )?скоро( |$)/.test(c.core) && anyOf("newYear", c)) return newYearAnswer(c, true);
    if (c.form === "when") {
      if (anyOf("newYear", c)) return newYearAnswer(c, true);
      return anyOf("recover", c) ? simpleAnswer(F.when, c, "heal", "recover") : simpleAnswer(F.when, c, "when");
    }
    if (c.form === "howmany") {
      if (anyOf("newYear", c)) return newYearAnswer(c, false);
      if (anyOf(["=стоит", "=стоят", "=стоить"], c)) return null; // про цену — ответит тема money
      if (anyOf(F.howmanyStudy.words, c)) return simpleAnswer(F.howmanyStudy, c, "study");
      var generous = anyOf(Q.positive, c) && !anyOf(F.howmanyGood.unless, c);
      return simpleAnswer(generous ? F.howmanyGood : F.howmany, c, "general");
    }
    if (c.form === "why") return anyOf(F.whyBest.words, c) ? simpleAnswer(F.whyBest, c, "compliment") : simpleAnswer(F.why, c, "general", "why");
    if (c.form === "who") {
      if (anyOf("love", c)) return simpleAnswer(F.whoLove, c, "love");
      if (anyOf("win", c)) return simpleAnswer(F.whoWin, c, "win");
    }
    return null;
  }
  function simpleAnswer(b, c, kind, more) {
    var title = pick(b.titles, c.r);
    return {
      title: title,
      text: lineFor(b.lines, c.r, title),
      kind: kind,
      more: more || kind
    };
  }
  function newYearAnswer(c, when) {
    var m = c.d.getMonth(), day = c.d.getDate();
    var title = m === 11 && day === 31 ? "Уже сегодня ночью" : (when ? "Через " : "") + daysWord(daysToNewYear(c.d));
    return { title: title, text: lineFor(Q.forms.newYear.lines, c.r, title), kind: "newYear" };
  }

  // «Пицца или суши?», «Надеть платье или джинсы?», «Сдам или завалю?»
  function isInf(w) { return w.length > 3 && /(ть|ться|ти|тись|чь|чься)$/.test(w); }
  function eitherAnswer(c) {
    var s = c.q.replace(/[?!.…"«»()]+/g, " ").replace(/\s+/g, " ").trim();
    var parts = s.split(/\s+или\s+/i);
    if (parts.length < 2 || !parts[0] || !parts[parts.length - 1]) return null;
    var last = parts[parts.length - 1].split(",")[0].trim();
    var lastN = normalize(last);
    // «Сдам или нет?», «Сдам или не сдам?» — это вопрос да/нет
    if (lastN === "нет" || lastN === "не" || lastN.indexOf("не ") === 0) return analyze(parts.slice(0, -1).join(" или "), c.d, false);
    if (anyOf("love", c)) return null; // «любит или нет» ответит тема love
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
    var best = ok.filter(function (n) { return anyOf(Q.either.prefer, context(raw[n], c.d)); });
    if (best.length) ok = best;
    var n = ok[Math.floor(c.r() * ok.length)];
    var o = tidyOption(shown[n], shown);
    var titles = Q.either.titles.filter(function (x) { return !anyOf("them", c) || x.indexOf("Выбирай") < 0; });
    var title = o.length <= 26 ? pick(titles, c.r).replace("{o}", o) : "Карты за " + ORD[n] + " вариант";
    var me = o === "ты"; // «Кто красивее, я или она?» — ты, конечно
    if (me) title = "Ты, конечно";
    return { title: title, text: lineFor(me ? Q.forms.whoWin.lines : Q.either.lines, c.r, title), kind: me ? "win" : "choice", more: me ? "win" : anyOf("them", c) ? "eitherThem" : "either" };
  }
  // «мой парень» → «твой парень», «Пицца» → «пицца», если она пишет с маленькой
  function tidyOption(o, all) {
    var s = o.split(" ").filter(function (w) { return normalize(w) !== "ли"; }).map(function (w) {
      var low = w.toLowerCase();
      return own(FLIP, low) ? FLIP[low] : w;
    }).join(" ");
    var lower = all.some(function (x) { return x !== o && /^[a-zа-яё]/.test(x); });
    if (lower && /^[A-ZА-ЯЁ][a-zа-яё]/.test(s)) s = s.charAt(0).toLowerCase() + s.slice(1);
    return s;
  }

  function topicAnswer(t, c) {
    var r = c.r, noun = null, many = false, fixed = null, k;
    if (t.nouns) {
      for (k in t.nouns) {
        if (own(t.nouns, k) && matches(k, c.qn, c.words)) {
          var v = t.nouns[k].split("|");
          noun = v[0]; many = v[1] === "pl";
          break;
        }
      }
    }
    if (t.nounTitles) {
      for (k in t.nounTitles) {
        if (own(t.nounTitles, k) && matches(k, c.qn, c.words)) { fixed = t.nounTitles[k]; break; }
      }
    }
    var pool = t.titles, lines = topicLines(t, c), more = studyMore(t.id, c);
    if (t.id === "yesno") {
      var Y = Q.yes;
      if (c.advice) {
        pool = c.words.indexOf("можно") >= 0 ? Y.adviceTitles["можно"] : c.words.indexOf("стоит") >= 0 ? Y.adviceTitles["стоит"] : Y.adviceTitles.other;
        lines = Y.adviceLines; more = "yesAdvice";
      } else if (anyOf(Q.positive, c)) {
        pool = Y.sureTitles; lines = Y.sureLines; more = "yesSure";
      } else {
        // Непонятно, хорошее спросили или плохое: ответ, который подходит к любому
        pool = Y.safeTitles; lines = Y.safeLines; more = "yesSafe";
      }
    } else if (t.yesTitles && c.form === "yesno" && !c.advice) {
      pool = t.yesTitles;
    }
    var titles = pool.filter(function (x) { return noun || x.indexOf("{N}") < 0; });
    var title = fixed || pick(titles, r);
    if (noun) {
      title = title.replace("{N}", noun);
      if (many) title = title.replace("пройдёт", "пройдут");
    }
    var text = lineFor(lines, r, title);
    // «Привет», «спасибо»: без карты и не в историю
    if (t.noCard) return { title: title, text: text, keep: false, kind: "" };
    return { title: title, text: text, note: t.notes ? pick(t.notes, r) : "", kind: t.id, more: more };
  }

  function meetAnswer(c) {
    var m = c.d.getMonth(), day = c.d.getDate();
    if (m === 11) {
      var text = day === 31
        ? "Уже совсем скоро. Утка держит кулачки."
        : "Карты уже показали дату. До Нового года " + daysWord(daysToNewYear(c.d)) + ".";
      return { title: "На Новый год", text: text, kind: "meet" };
    }
    return { title: "Это к MikleT", text: "Карты тут передают слово ему. Спроси лично, он точно знает 🤓", kind: "meet" };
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
    var list = loadHistory().filter(function (x) { return !(x.q === a.q && x.day === a.day); });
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
      var card = a.card && DECK[a.card];
      s.textContent = (card ? card.name + " · " : "") + a.title;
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

  function ask(q) {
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
    $("ask-btn").disabled = true;
    haptic("medium");
    var a = answerFor(q, new Date());
    var thinking = $("thinking");
    thinking.hidden = false;
    var wait = think(a.card && DECK[a.card]);
    // Клавиатура успевает спрятаться, потом показываем утку целиком
    setTimeout(function () {
      thinking.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
    }, 220);
    setTimeout(function () {
      busy = false;
      stopThink();
      thinking.hidden = true;
      $("ask-btn").disabled = false;
      input.value = "";
      showAnswer(a);
      if (a.keep !== false) remember(a); // «привет» и тяжёлые мысли в историю не пишем
      haptic("success");
    }, wait);
  }

  function showAnswer(a) {
    current = a;
    $("a-q").textContent = "«" + a.q + "»";
    var card = a.card && DECK[a.card];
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
    $("a-title").textContent = a.title;
    var textBox = $("a-text");
    textBox.textContent = "";
    answerText(a).split("\n").forEach(function (part) {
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
    var title = current.title + (/[.!?…]$/.test(current.title) ? " " : ". ");
    var card = current.card && DECK[current.card];
    var text = "Спросила у карт: «" + current.q + "»\n" +
      (card ? "Выпала карта: " + card.name + "\n" : "") +
      "Ответ: " + title + answerText(current);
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
      if (!document.hidden && !$("view-today").hidden && renderedDay !== isoDate(new Date())) renderToday();
    });
    loadTelegram(p);
  }

  init();

  // Для проверки текстов в консоли браузера
  window.__goroskop = { readingFor: readingFor, answerFor: answerFor, analyze: analyze, nameForms: nameForms, fill: fill, deck: DECK };
})();
