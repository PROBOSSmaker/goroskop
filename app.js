(function () {
  "use strict";

  // Всё считается прямо в телефоне. Вопросы и ответы хранятся только в localStorage
  // этого устройства и никуда не отправляются.
  var D = window.GOROSKOP_DATA;
  var APP_LINK = "https://t.me/adm52_bot";
  var STORE_KEY = "goroskop.history.v1";
  var HISTORY_MAX = 20;
  var tg = null;
  var current = null; // ответ, который сейчас на экране

  var WEEKDAYS = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
  var MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
  var LABELS = { sad: "Шанс, что всё наладится", love: "Уверенность звёзд", yesno: "Уверенность звёзд" };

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

  // ---------- гороскоп на день ----------
  function horoscopeFor(d) {
    var n = dayNumber(d), iso = isoDate(d);
    var custom = (D.custom && D.custom[iso]) || {};
    var special = (D.special && D.special[iso.slice(5)]) || {};
    var m = d.getMonth(), day = d.getDate(), dow = d.getDay();
    var holiday = (m === 0 && day <= 8) || (m === 11 && day === 31);
    var weekend = dow === 0 || dow === 6;
    var love = m === 11 ? D.love.concat(D.loveBeforeNY) : D.love;
    var study = holiday ? D.studyHoliday : weekend ? D.studyWeekend : D.study;
    var r = rng(hash("extra:" + n));
    function text(key, list, name) { return custom[key] || special[key] || pickDay(list, name, n); }
    return {
      main: text("main", D.main, "main"),
      love: text("love", love, "love"),
      study: text("study", study, holiday ? "studyH" : weekend ? "studyW" : "study"),
      beauty: text("beauty", D.beauty, "beauty"),
      advice: text("advice", D.advice, "advice"),
      talisman: pickDay(D.talismans, "talisman", n),
      color: pickDay(D.colors, "color", n),
      number: 1 + Math.floor(r() * 33),
      energy: 74 + Math.floor(r() * 26)
    };
  }

  function countdownText(d) {
    var m = d.getMonth(), day = d.getDate();
    if (m === 11 && day === 31) return "Новый год уже сегодня ночью";
    if (m === 11) return "До Нового года " + daysWord(daysToNewYear(d));
    if (m === 0 && day === 1) return "С Новым годом!";
    return "";
  }

  function renderToday() {
    var d = new Date();
    var h = horoscopeFor(d);
    $("date").textContent = WEEKDAYS[d.getDay()] + ", " + d.getDate() + " " + MONTHS[d.getMonth()];
    var cd = countdownText(d);
    $("countdown").textContent = cd;
    $("countdown").hidden = !cd;
    $("h-main").textContent = h.main;
    $("h-love").textContent = h.love;
    $("h-study").textContent = h.study;
    $("h-beauty").textContent = h.beauty;
    $("h-advice").textContent = h.advice;
    $("h-talisman").textContent = h.talisman;
    $("h-number").textContent = h.number;
    $("h-color").textContent = h.color[0];
    $("h-swatch").style.background = h.color[1];
    $("h-energy").textContent = h.energy + "%";
    $("h-energy-note").textContent = h.energy >= 92 ? "Заряд на максимум" : h.energy >= 84 ? "Хватит на всё" : "Хватит, если не спешить";
    $("h-energy-meter").setAttribute("aria-valuenow", h.energy);
    requestAnimationFrame(function () { $("h-energy-bar").style.width = h.energy + "%"; });
    renderedDay = isoDate(d);
  }
  var renderedDay = "";

  // ---------- ответы на вопросы ----------
  function normalize(s) {
    return s.toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
  }
  function normWord(w) {
    var exact = w.charAt(0) === "=";
    return (exact ? "=" : "") + w.slice(exact ? 1 : 0).toLowerCase().replace(/ё/g, "е");
  }
  function matches(rawWord, qn, words) {
    var w = normWord(rawWord);
    if (w.indexOf(" ") >= 0) return (" " + qn + " ").indexOf(" " + w) >= 0;
    if (w.charAt(0) === "=") return words.indexOf(w.slice(1)) >= 0;
    for (var i = 0; i < words.length; i++) if (words[i].indexOf(w) === 0) return true;
    return false;
  }
  function topicFor(qn, words) {
    var topics = D.ask.topics;
    for (var i = 0; i < topics.length; i++) {
      var t = topics[i];
      var starts = t.starts || [];
      for (var s = 0; s < starts.length; s++) if (qn.indexOf(starts[s]) === 0) return t;
      var list = t.words || [];
      for (var j = 0; j < list.length; j++) if (matches(list[j], qn, words)) return t;
    }
    return topics[topics.length - 1];
  }

  function answerFor(q, d) {
    var qn = normalize(q);
    var words = qn ? qn.split(" ") : [];
    var t = topicFor(qn, words);
    var r = rng(hash(qn + "|" + isoDate(d)));
    var a = t.id === "meet" ? meetAnswer(d, r) : topicAnswer(t, qn, words, r);
    a.q = q;
    a.day = isoDate(d);
    return a;
  }

  function topicAnswer(t, qn, words, r) {
    var noun = null, many = false;
    if (t.nouns) {
      for (var k in t.nouns) {
        if (Object.prototype.hasOwnProperty.call(t.nouns, k) && matches(k, qn, words)) {
          var v = t.nouns[k].split("|");
          noun = v[0]; many = v[1] === "pl";
          break;
        }
      }
    }
    var fixed = null;
    if (t.nounTitles) {
      for (var f in t.nounTitles) {
        if (Object.prototype.hasOwnProperty.call(t.nounTitles, f) && matches(f, qn, words)) { fixed = t.nounTitles[f]; break; }
      }
    }
    var titles = t.titles.filter(function (x) { return noun || x.indexOf("{N}") < 0; });
    var title = pick(titles, r);
    if (fixed) title = fixed;
    if (noun) {
      title = title.replace("{N}", noun);
      if (many) title = title.replace("пройдёт", "пройдут");
    }
    var text = pick(t.lines, r);
    var chance = 86 + Math.floor(r() * 14);
    var note = pick(t.notes || D.ask.notes, r).replace("{r}", String(100 - chance));
    return { title: title, text: text, chance: chance, note: note, label: LABELS[t.id] || "Шанс на успех" };
  }

  function meetAnswer(d, r) {
    var m = d.getMonth(), day = d.getDate();
    if (m === 11) {
      var text = day === 31
        ? "Уже совсем скоро. Звёзды держат кулачки."
        : "Звёзды уже отметили в календаре. До Нового года " + daysWord(daysToNewYear(d)) + ".";
      return { title: "На Новый год", text: text, chance: 100, note: "Тут звёзды уверены на все сто.", label: "Шанс, что звёзды правы" };
    }
    var chance = 95 + Math.floor(r() * 5);
    return {
      title: "Это к MikleT",
      text: "Звёзды тут передают слово ему. Спроси лично, он точно знает 🤓",
      chance: chance,
      note: "",
      label: "Уверенность звёзд"
    };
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
      s.textContent = a.title + " · " + a.chance + "%";
      b.appendChild(q);
      b.appendChild(s);
      b.addEventListener("click", function () {
        haptic("light");
        showAnswer(a, true);
      });
      li.appendChild(b);
      ul.appendChild(li);
    });
  }

  // ---------- экран вопроса ----------
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var busy = false;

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
    $("thinking").hidden = false;
    $("ask-btn").disabled = true;
    haptic("medium");
    var a = answerFor(q, new Date());
    setTimeout(function () {
      busy = false;
      $("thinking").hidden = true;
      $("ask-btn").disabled = false;
      input.value = "";
      showAnswer(a, false);
      remember(a);
      haptic("success");
    }, reduceMotion ? 350 : 1300);
  }

  function showAnswer(a, fromHistory) {
    current = a;
    $("a-q").textContent = "«" + a.q + "»";
    $("a-title").textContent = a.title;
    $("a-text").textContent = a.text;
    $("a-label").textContent = a.label || "Шанс на успех";
    $("a-chance").textContent = a.chance + "%";
    $("a-meter").setAttribute("aria-valuenow", a.chance);
    $("a-meter").setAttribute("aria-label", a.label || "Шанс на успех");
    $("a-note").textContent = a.note || "";
    var box = $("answer");
    box.hidden = false;
    box.classList.remove("pop");
    void box.offsetWidth;
    box.classList.add("pop");
    $("a-bar").style.width = "0";
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { $("a-bar").style.width = a.chance + "%"; });
    });
    box.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: fromHistory ? "start" : "nearest" });
  }

  function share() {
    if (!current) return;
    var text = "Спросила у звёзд: «" + current.q + "»\n" +
      "Ответ: " + current.title + ". " + current.text + "\n" +
      (current.label || "Шанс на успех") + ": " + current.chance + "%";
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
  window.__goroskop = { horoscopeFor: horoscopeFor, answerFor: answerFor };
})();
