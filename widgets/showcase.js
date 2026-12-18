/* KP showcase view: renders show_kp_listings results. Plain script, no build step. */
(function () {
  "use strict";

  var VERSION = "2.0.0";
  var KP_ORIGIN = "https://www.kupujemprodajem.com/";
  var IMG_PREFIX = "https://images.kupujemprodajem.com/photos/";
  var IMG_ORIGIN = "https://images.kupujemprodajem.com";
  var PREVIEWS_KEY = "io.osrc.kp/previews";
  var THUMB = "tmb-300x300-";
  var BIG = "big-";
  var CARDS_PAGE = 6;
  var SPECS_VISIBLE = 8;

  var ExtApps = globalThis.ExtApps;
  var app = new ExtApps.App({ name: "kp-showcase", version: VERSION }, {}, { autoResize: true });
  var root = document.getElementById("root");

  // ---------- i18n ----------
  var DICT = {
    sr: {
      cards: "Kartice", compare: "Uporedi", fullscreen: "Ceo ekran", exitFullscreen: "Zatvori ceo ekran",
      ai: "AI komentar", pick: "Preporuka", openKp: "Otvori na KP", kpShort: "KP", similar: "Nađi slične",
      sellerAds: "Ostali oglasi prodavca", back: "Nazad", details: "Detalji", showMore: "Prikaži više",
      showLess: "Prikaži manje", showAll: "Prikaži sve", moreCards: "Prikaži još ", unavailable: "Oglas više nije dostupan",
      reasons: { not_found: "Oglas je uklonjen ili ne postoji.", invalid_ref: "Neispravan ID ili link oglasa.", fetch_failed: "Oglas trenutno nije moguće učitati." },
      incomplete: "KP je vratio nepotpune podatke za ovaj oglas.",
      specs: "Karakteristike", description: "Opis", seller: "Prodavac", privateSeller: "Privatno lice", business: "Firma",
      memberSince: "Na KP od ", phoneVerified: "Verifikovan telefon", bankVerified: "Verifikovan račun", views: "pregleda",
      saves: "sačuvalo", validUntil: "Ističe ", posted: "Postavljen ", renewed: "Obnovljen ", today: "danas", yesterday: "juče",
      daysAgo: function (n) { return "pre " + n + " dana"; }, monthAgo: "pre mesec dana",
      monthsAgo: function (n) { return "pre " + n + (n < 5 ? " meseca" : " meseci"); }, yearAgo: "pre više od godinu dana",
      fixed: "Fiksna cena", exchange: "Moguća zamena", immediate: "Dostupno odmah", courier: "Dostava", pickup: "Lično preuzimanje",
      promoted: "Promovisan", shop: "Prodavnica", noPhotos: "Nema fotografija", photos: "Fotografije", prevPhoto: "Prethodna fotografija",
      nextPhoto: "Sledeća fotografija", photoN: function (i, n) { return "Fotografija " + i + " od " + n; },
      loading: "Učitavam oglase sa KP…", cancelled: "Prikaz je otkazan.", error: "Oglasi nisu prikazani", pros: "Prednosti", cons: "Mane",
      price: "Cena", condition: "Stanje", location: "Lokacija", date: "Objavljen", popularity: "Pregledi", delivery: "Preuzimanje",
      deliveryShort: "Isporuka",
      verdict: "AI ocena", lowest: "najniža", of: " od ", rsd: "din", eur: "€", features: "Oprema", prevListing: "Prethodni oglas",
      nextListing: "Sledeći oglas", none: "—", scrollHint: "Prevucite tabelu bočno →", badData: "Prikaz nije dobio ispravne podatke.",
      cond: { "new": "Novo", "as-new": "Kao novo", used: "Polovno", damaged: "Oštećeno" }, listings: "oglasa"
    },
    en: {
      cards: "Cards", compare: "Compare", fullscreen: "Fullscreen", exitFullscreen: "Exit fullscreen",
      ai: "AI notes", pick: "Top pick", openKp: "Open on KP", kpShort: "KP", similar: "Find similar",
      sellerAds: "Seller's other listings", back: "Back", details: "Details", showMore: "Show more",
      showLess: "Show less", showAll: "Show all", moreCards: "Show ", unavailable: "Listing no longer available",
      reasons: { not_found: "The listing was removed or does not exist.", invalid_ref: "Not a valid KP listing id or link.", fetch_failed: "The listing could not be loaded right now." },
      incomplete: "KP returned incomplete data for this listing.",
      specs: "Specifications", description: "Description", seller: "Seller", privateSeller: "Private seller", business: "Business",
      memberSince: "On KP since ", phoneVerified: "Phone verified", bankVerified: "Bank account verified", views: "views",
      saves: "saved", validUntil: "Expires ", posted: "Posted ", renewed: "Renewed ", today: "today", yesterday: "yesterday",
      daysAgo: function (n) { return n + " days ago"; }, monthAgo: "a month ago",
      monthsAgo: function (n) { return n + " months ago"; }, yearAgo: "over a year ago",
      fixed: "Fixed price", exchange: "Swap possible", immediate: "Available now", courier: "Delivery", pickup: "Local pickup",
      promoted: "Promoted", shop: "Shop", noPhotos: "No photos", photos: "Photos", prevPhoto: "Previous photo",
      nextPhoto: "Next photo", photoN: function (i, n) { return "Photo " + i + " of " + n; },
      loading: "Loading listings from KP…", cancelled: "The view was cancelled.", error: "Listings could not be shown", pros: "Pros", cons: "Cons",
      price: "Price", condition: "Condition", location: "Location", date: "Listed", popularity: "Views", delivery: "Delivery",
      deliveryShort: "Delivery",
      verdict: "AI verdict", lowest: "lowest", of: " of ", rsd: "RSD", eur: "EUR", features: "Equipment", prevListing: "Previous listing",
      nextListing: "Next listing", none: "—", scrollHint: "Scroll the table sideways →", badData: "The view did not receive valid data.",
      cond: { "new": "New", "as-new": "Like new", used: "Used", damaged: "Damaged" }, listings: "listings"
    }
  };
  DICT.sr.moreSuffix = ""; DICT.en.moreSuffix = " more";
  var T = DICT.sr;

  // ---------- state ----------
  var S = {
    phase: "idle",        // idle | pending | ready | error | cancelled
    args: null,           // tool input arguments
    payload: null,        // ShowPayload
    errorText: "",
    mode: "cards",        // detail | cards | compare
    detail: -1,           // item index shown in detail view
    from: null,           // view to return to from detail: cards | compare | null
    shown: CARDS_PAGE,
    ctx: {},
    caps: undefined,
    gallery: {},          // listing id -> photo index
    cardPhoto: {},        // listing id -> photo index on its card
    expanded: {}          // ui toggles keyed by string
  };

  // ---------- DOM helpers: element creation and textContent only, never HTML strings ----------
  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) {
      for (var k in props) {
        var v = props[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = String(v);
        else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c === null || c === undefined || c === false || c === "") return;
    if (Array.isArray(c)) { for (var i = 0; i < c.length; i++) append(el, c[i]); return; }
    el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  }

  var ICONS = {
    left: ["M15 18l-6-6 6-6"], right: ["M9 18l6-6-6-6"], check: ["M5 12.5l4.5 4.5L19 7.5"], x: ["M6 6l12 12", "M18 6L6 18"],
    star: ["M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"],
    ext: ["M14 4h6v6", "M20 4l-9 9", "M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"],
    expand: ["M4 9V4h5", "M20 9V4h-5", "M4 15v5h5", "M20 15v5h-5"], shrink: ["M9 4v5H4", "M15 4v5h5", "M9 20v-5H4", "M15 20v-5h5"],
    pin: ["M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z", "M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"],
    eye: ["M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
    heart: ["M12 20s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.6-7.5 10-7.5 10z"],
    clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7.5V12l3 2"],
    cal: ["M5 6h14v14H5z", "M5 10h14", "M9 3.5v4", "M15 3.5v4"],
    camera: ["M4 8h3l2-2.5h6L17 8h3v11H4z", "M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"],
    image: ["M4 5h16v14H4z", "M4 16l4.5-4.5 4 4 2.5-2.5L20 18", "M15.5 9.5a1.5 1.5 0 1 0 0-.01"],
    sparkle: ["M12 3.5l1.8 5 5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8z", "M19 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"],
    phone: ["M7 3.5h10v17H7z", "M11 17.5h2"], bank: ["M4 9.5L12 5l8 4.5", "M5 10v8", "M9.5 10v8", "M14.5 10v8", "M19 10v8", "M4 19.5h16"],
    shield: ["M12 3.5l7 2.5v5.5c0 4.4-3 7.8-7 9-4-1.2-7-4.6-7-9V6z", "M9 12l2.2 2.2L15.5 10"],
    grid: ["M4 4h7v7H4z", "M13 4h7v7h-7z", "M4 13h7v7H4z", "M13 13h7v7h-7z"], cols: ["M4 4h16v16H4z", "M9.5 4v16", "M14.5 4v16"],
    chat: ["M5 5h14v10H9l-4 4z"], search: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M20 20l-4-4"],
    truck: ["M3 6.5h11v9H3z", "M14 9.5h4l3 3v3h-7", "M7 18.5a1.5 1.5 0 1 0 0-.01", "M17.5 18.5a1.5 1.5 0 1 0 0-.01"],
    hand: ["M8 11V5.5a1.5 1.5 0 0 1 3 0V11", "M11 10V4.5a1.5 1.5 0 0 1 3 0V11", "M14 10.5V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6 7-2.5 0-4-1.3-5.5-3.5L4 14a1.5 1.5 0 0 1 2.4-1.8L8 14"],
    swap: ["M4 8h13l-3-3", "M20 16H7l3 3"], bolt: ["M13 3L5 13.5h6L10 21l9-11h-6z"], tag: ["M3.5 12.5V4h8.5l8.5 8.5-8.5 8.5z", "M8 8.5a.5.5 0 1 0 0-.01"],
    store: ["M4 9.5L5.5 4h13L20 9.5", "M4 9.5h16v1a2.7 2.7 0 0 1-5.3 0 2.7 2.7 0 0 1-5.4 0A2.7 2.7 0 0 1 4 10.5z", "M5.5 13v7h13v-7"],
    megaphone: ["M4 10v4h3l7 4V6l-7 4z", "M17.5 9.5a3.5 3.5 0 0 1 0 5"], ban: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M5.6 5.6l12.8 12.8"],
    alert: ["M12 3.5L21.5 20h-19z", "M12 10v4.5", "M12 17.3v.01"], user: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4.5 20.5a7.5 7.5 0 0 1 15 0"],
    chevron: ["M9 6l6 6-6 6"], hash: ["M5 9h14", "M5 15h14", "M10 4l-2 16", "M16 4l-2 16"]
  };
  function icon(name, cls) {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "i" + (cls ? " " + cls : ""));
    svg.setAttribute("aria-hidden", "true");
    (ICONS[name] || []).forEach(function (d) {
      var p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      svg.appendChild(p);
    });
    return svg;
  }

  // ---------- formatting ----------
  function fmtInt(n) {
    var s = String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, T === DICT.sr ? "." : ",");
    return n < 0 ? "-" + s : s;
  }
  function convPrice(l, rate) {
    if (l.price === null || l.price === undefined || !l.currency || !(rate > 0)) return "";
    if (l.currency === "eur") return "≈ " + fmtInt(l.price * rate) + " " + T.rsd;
    var eur = typeof l.priceEur === "number" ? l.priceEur : l.price / rate;
    return "≈ " + fmtInt(eur) + " " + T.eur;
  }
  function parseWall(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(s || ""));
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
  }
  var MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function absDate(s, withTime) {
    var d = parseWall(s);
    if (!d) return "";
    var hm = withTime && /[T ]\d{2}:\d{2}/.test(s) ? (T === DICT.sr ? " u " : ", ") + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0") : "";
    if (T === DICT.sr) return d.getDate() + ". " + (d.getMonth() + 1) + ". " + d.getFullYear() + "." + hm;
    return d.getDate() + " " + MONTHS_EN[d.getMonth()] + " " + d.getFullYear() + hm;
  }
  function relDate(s) {
    var d = parseWall(s);
    if (!d) return "";
    var now = new Date();
    var a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var b = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var days = Math.round((a - b) / 86400000);
    if (days <= 0) return T.today;
    if (days === 1) return T.yesterday;
    if (days < 30) return T.daysAgo(days);
    if (days < 60) return T.monthAgo;
    if (days < 365) return T.monthsAgo(Math.floor(days / 30));
    return T.yearAgo;
  }
  function dateLabel(l) {
    return (l.renewed ? T.renewed : T.posted) + relDate(l.posted);
  }
  function place(s) { return String(s || "").replace(/\s*\|\s*/g, ", "); }
  function isKpUrl(u) { return typeof u === "string" && u.indexOf(KP_ORIGIN) === 0; }
  function photoUrl(l, i, variant) {
    var f = l.photoFiles && l.photoFiles[i];
    if (!f || typeof l.photoDir !== "string" || l.photoDir.indexOf(IMG_PREFIX) !== 0) return null;
    return l.photoDir + (variant === "big" ? BIG : THUMB) + f;
  }
  function photoCount(l) { return (l.photoFiles && l.photoFiles.length) || 0; }
  function hasAnnotation(a) {
    return !!(a && (a.verdict || a.note || a.label || a.pick || (a.pros && a.pros.length) || (a.cons && a.cons.length)));
  }
  function initial(name) { var c = String(name || "?").trim().charAt(0); return c ? c.toUpperCase() : "?"; }
  var CARD_ATTRS = [
    ["carManufactureYear", "carKm", "carFuelType", "carPowerHp", "carGearbox"],
    ["realEstateArea", "realEstateApartmentNumberOfRooms", "realEstateFloorInfo"]
  ];
  function cardAttrs(l) {
    var a = l.attributes || {};
    for (var g = 0; g < CARD_ATTRS.length; g++) {
      var vals = CARD_ATTRS[g].filter(function (c) { return a[c]; }).map(function (c) { return a[c]; });
      if (vals.length) return vals.slice(0, 3);
    }
    return (l.specs || []).slice(0, 3).map(function (s) { return s.value; });
  }

  // ---------- images: previews, then direct remote URL, then kp_load_images, then placeholder ----------
  var Images = (function () {
    var resolved = new Map();   // url -> data URL | null (failed)
    var subs = new Map();       // url -> Set<callback>
    var queue = [];
    var queued = new Set();
    var attempts = new Map();
    var brokenDirect = new Set();
    var inflight = 0;
    var timer = 0;
    var direct = false;
    var tool = false;

    function allowed(u) { return typeof u === "string" && u.indexOf(IMG_PREFIX) === 0 && u.length < 512 && !/[?#]/.test(u); }
    function notify(url, src) {
      var set = subs.get(url);
      if (set) set.forEach(function (cb) { cb(src); });
    }
    function set(url, src) {
      resolved.set(url, src);
      queued.delete(url);
      notify(url, src);
    }
    function schedule() {
      if (!timer && queue.length) timer = setTimeout(flush, 60);
    }
    function enqueue(url, front) {
      if (!tool) { set(url, null); return; }
      if (queued.has(url)) return;
      queued.add(url);
      if (front) queue.unshift(url); else queue.push(url);
      schedule();
    }
    function flush() {
      timer = 0;
      while (inflight < 2 && queue.length) {
        var batch = queue.splice(0, 8);
        inflight++;
        run(batch);
      }
      schedule();
    }
    function run(batch) {
      app.callServerTool({ name: "kp_load_images", arguments: { urls: batch } }).then(function (res) {
        var sc = res && !res.isError ? res.structuredContent : null;
        var images = sc && sc.images && typeof sc.images === "object" ? sc.images : {};
        var deferred = sc && Array.isArray(sc.deferred) ? sc.deferred : [];
        batch.forEach(function (url) {
          var v = images[url];
          if (typeof v === "string" && /^data:image\//.test(v)) { set(url, v); return; }
          var n = (attempts.get(url) || 0) + 1;
          attempts.set(url, n);
          if (sc && deferred.indexOf(url) >= 0 && n < 5) { queued.delete(url); enqueue(url, true); return; }
          if (!sc && n < 2) { queued.delete(url); enqueue(url, false); return; }
          set(url, null);
        });
      }, function () {
        batch.forEach(function (url) {
          var n = (attempts.get(url) || 0) + 1;
          attempts.set(url, n);
          queued.delete(url);
          if (n < 2) enqueue(url, false); else set(url, null);
        });
      }).then(function () { inflight--; schedule(); });
    }
    return {
      configure: function (caps) {
        var domains = caps && caps.sandbox && caps.sandbox.csp && caps.sandbox.csp.resourceDomains;
        direct = Array.isArray(domains) && domains.some(function (d) {
          return d === IMG_ORIGIN || d === "https://*.kupujemprodajem.com";
        });
        tool = caps === undefined || !!(caps && caps.serverTools);
      },
      seed: function (map) {
        if (!map || typeof map !== "object") return;
        Object.keys(map).forEach(function (url) {
          var v = map[url];
          if (allowed(url) && typeof v === "string" && /^data:image\/(webp|jpeg|png|gif|avif);base64,/.test(v)) set(url, v);
        });
      },
      // Calls cb with a usable src (maybe several times as better sources arrive) or null when failed.
      get: function (url, cb) {
        if (!allowed(url)) { cb(null); return; }
        var s = subs.get(url);
        if (!s) { s = new Set(); subs.set(url, s); }
        s.add(cb);
        if (resolved.has(url)) { cb(resolved.get(url)); return; }
        if (direct && !brokenDirect.has(url)) { cb(url); return; }
        enqueue(url, false);
      },
      release: function (url, cb) { var s = subs.get(url); if (s) s.delete(cb); },
      // The remote URL failed under the host CSP: switch this URL to the tool.
      directFailed: function (url) {
        if (brokenDirect.has(url)) return;
        brokenDirect.add(url);
        if (!resolved.has(url)) enqueue(url, true);
      },
      prefetch: function (url) {
        if (!allowed(url) || resolved.has(url)) return;
        if (direct && !brokenDirect.has(url)) { var im = new Image(); im.src = url; return; }
        enqueue(url, false);
      }
    };
  })();

  // An image slot: placeholder icon until a source arrives; urls go from lowest to highest quality.
  function imageSlot(cls, alt) {
    var img = h("img", { alt: alt || "", decoding: "async", draggable: "false" });
    var wrap = h("div", { class: "ph loading" + (cls ? " " + cls : "") }, h("div", { class: "ph-icon" }, icon("image")), img);
    var bound = [];
    img.addEventListener("load", function () { wrap.classList.add("loaded"); wrap.classList.remove("loading"); });
    img.addEventListener("error", function () {
      var url = img.getAttribute("data-url");
      var src = img.getAttribute("src") || "";
      if (url && src.indexOf("https:") === 0) Images.directFailed(url);
    });
    function set(urls) {
      bound.forEach(function (b) { Images.release(b[0], b[1]); });
      bound = [];
      var srcs = urls.map(function () { return undefined; });
      wrap.classList.remove("failed");
      if (!urls.length) { wrap.classList.remove("loading"); wrap.classList.add("failed"); return; }
      function update() {
        for (var i = urls.length - 1; i >= 0; i--) {
          if (srcs[i]) {
            if (img.getAttribute("src") !== srcs[i]) { img.setAttribute("data-url", urls[i]); img.src = srcs[i]; }
            return;
          }
        }
        if (srcs.every(function (s) { return s === null; })) {
          wrap.classList.remove("loading", "loaded");
          wrap.classList.add("failed");
          img.removeAttribute("src");
        }
      }
      urls.forEach(function (u, i) {
        var cb = function (src) { srcs[i] = src; update(); };
        bound.push([u, cb]);
        Images.get(u, cb);
      });
    }
    return { el: wrap, img: img, set: set };
  }

  // ---------- language, host context, capabilities ----------
  var SR_HINT = /[čćžšđ]|\b(je|nije|za|ali|ili|samo|cena|cenu|dobar|dobra|odličan|odlično|preporuka|prodavac|oglas|stanje|jeftin\w*|skup\w*|vredi|bolji|najbolji)\b/gi;
  var EN_HINT = /\b(the|and|is|for|with|but|only|price|good|great|seller|listing|condition|cheap\w*|best|worth|better|value)\b/gi;
  function detectLang(src) {
    if (!src) return null;
    var parts = [src.title, src.summary];
    var list = Array.isArray(src.listings) ? src.listings : Array.isArray(src.items) ? src.items.map(function (i) { return i && i.annotation; }) : [];
    list.forEach(function (a) {
      if (!a) return;
      parts.push(a.verdict, a.note, a.label);
      if (Array.isArray(a.pros)) parts.push.apply(parts, a.pros);
      if (Array.isArray(a.cons)) parts.push.apply(parts, a.cons);
    });
    var text = parts.filter(function (p) { return typeof p === "string"; }).join(" ").toLowerCase();
    if (!text.trim()) return null;
    var sr = (text.match(SR_HINT) || []).length;
    var en = (text.match(EN_HINT) || []).length;
    return sr === en ? null : sr > en ? "sr" : "en";
  }
  // Explicit language, then the language of the AI's own text, then the host locale, then the server default.
  function pickLang() {
    var a = S.args && S.args.language;
    if (a === "sr" || a === "en") return a;
    var d = detectLang(S.args) || detectLang(S.payload);
    if (d) return d;
    var loc = S.ctx.locale;
    if (typeof loc === "string" && loc) return /^(sr|bs|hr|cnr|me)\b/i.test(loc) ? "sr" : "en";
    var p = S.payload && S.payload.language;
    return p === "en" ? "en" : "sr";
  }
  function applyContext() {
    var theme = S.ctx.theme;
    var dark = theme ? theme === "dark" : !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.classList.toggle("fs", S.ctx.displayMode === "fullscreen");
    T = DICT[pickLang()];
    document.documentElement.lang = T === DICT.sr ? "sr" : "en";
  }
  function caps() { return S.caps || {}; }
  function canOpen() { return !!caps().openLinks; }
  function canMessage() { return !!caps().message; }
  function canFullscreen() {
    var m = S.ctx.availableDisplayModes;
    return Array.isArray(m) && m.indexOf("fullscreen") >= 0;
  }
  function isFullscreen() { return S.ctx.displayMode === "fullscreen"; }

  // ---------- actions ----------
  function openKp(url) {
    if (!isKpUrl(url) || !canOpen()) return;
    app.openLink({ url: url }).catch(function () {});
  }
  function say(text) {
    if (!canMessage()) return;
    app.sendMessage({ role: "user", content: [{ type: "text", text: text }] }).catch(function () {});
  }
  // Messages carry only numeric ids and fixed wording: listing titles and seller names are seller-written text.
  function idOf(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; }
  function askSeller(l) {
    var sid = idOf(l.seller && l.seller.id);
    if (sid !== null) say("Show me other KP listings from the seller with sellerId " + sid + ".");
  }
  function askSimilar(l) {
    var id = idOf(l.id);
    if (id !== null) say("Find KP listings similar to listing #" + id + ".");
  }
  var ctxTimer = 0;
  function tellViewing(l) {
    if (!caps().updateModelContext) return;
    var id = idOf(l.id);
    if (id === null) return;
    clearTimeout(ctxTimer);
    ctxTimer = setTimeout(function () {
      app.updateModelContext({ content: [{ type: "text", text: "User is viewing KP listing #" + id + " in the view." }] }).catch(function () {});
    }, 800);
  }
  function toggleFullscreen() {
    if (!canFullscreen() && !isFullscreen()) return;
    var mode = isFullscreen() ? "inline" : "fullscreen";
    app.requestDisplayMode({ mode: mode }).then(function (r) {
      S.ctx.displayMode = (r && r.mode) || mode;
      applyContext();
      render();
    }).catch(function () {});
  }

  // ---------- shared pieces ----------
  function items() { return (S.payload && S.payload.items) || []; }
  function okItems() { return items().filter(function (i) { return i.status === "ok"; }); }
  function rate() { return (S.payload && S.payload.eurRate) || 0; }

  function headerTools() {
    var tools = [];
    if (S.phase === "ready" && items().length > 1 && S.mode !== "detail") {
      var seg = h("div", { class: "seg", role: "group", "aria-label": T.cards + " / " + T.compare });
      [["cards", "grid", T.cards], ["compare", "cols", T.compare]].forEach(function (m) {
        seg.appendChild(h("button", {
          type: "button", "aria-pressed": String(S.mode === m[0]), "data-focus": "seg-" + m[0],
          onclick: function () { if (S.mode !== m[0]) { S.mode = m[0]; render(); } }
        }, icon(m[1]), m[2]));
      });
      tools.push(seg);
    }
    if (S.phase === "ready" && (canFullscreen() || isFullscreen())) {
      tools.push(h("button", {
        type: "button", class: "icon-btn", "data-focus": "fs", title: isFullscreen() ? T.exitFullscreen : T.fullscreen,
        "aria-label": isFullscreen() ? T.exitFullscreen : T.fullscreen, onclick: toggleFullscreen
      }, icon(isFullscreen() ? "shrink" : "expand")));
    }
    return tools;
  }
  function header(src) {
    var title = src && typeof src.title === "string" ? src.title : "";
    var summary = src && typeof src.summary === "string" ? src.summary : "";
    var tools = headerTools();
    if (!title && !summary && !tools.length) return null;
    return h("header", { class: "hdr" },
      h("div", { class: "hdr-text" }, title ? h("h1", { text: title }) : null, summary ? h("p", { text: summary }) : null),
      tools.length ? h("div", { class: "hdr-tools" }, tools) : null);
  }
  function ribbon() { return h("span", { class: "ribbon", title: T.pick }, icon("star"), h("span", { class: "rt", text: T.pick })); }
  function labelChip(a) {
    if (!a || !a.label) return null;
    var tone = a.tone === "positive" || a.tone === "warning" ? a.tone : "neutral";
    return h("span", { class: "chip " + tone, text: a.label });
  }
  function priceBlock(l) {
    var alt = convPrice(l, rate());
    return [h("span", { class: "price", text: l.priceText || T.none }), alt ? h("span", { class: "price-alt", text: alt }) : null];
  }
  function listingChips(l) {
    var c = [];
    if (l.condition && T.cond[l.condition]) c.push(h("span", { class: "chip", text: T.cond[l.condition] }));
    if (l.priceFixed) c.push(h("span", { class: "chip" }, icon("tag"), T.fixed));
    if (l.exchange) c.push(h("span", { class: "chip" }, icon("swap"), T.exchange));
    if (l.immediate) c.push(h("span", { class: "chip positive" }, icon("bolt"), T.immediate));
    if (l.delivery && l.delivery.courier) c.push(h("span", { class: "chip" }, icon("truck"), T.courier));
    if (l.delivery && l.delivery.localPickup) c.push(h("span", { class: "chip" }, icon("hand"), T.pickup));
    if (l.promoted) c.push(h("span", { class: "chip warning" }, icon("megaphone"), T.promoted));
    if (l.shop) c.push(h("span", { class: "chip accent" }, icon("store"), T.shop));
    return c.length ? h("div", { class: "chips" }, c) : null;
  }
  function prosCons(a, compact) {
    var pros = (a && Array.isArray(a.pros) ? a.pros : []).filter(Boolean);
    var cons = (a && Array.isArray(a.cons) ? a.cons : []).filter(Boolean);
    if (!pros.length && !cons.length) return null;
    function li(t, kind) {
      return h("li", { class: kind, title: compact ? t : null }, icon(kind === "pro" ? "check" : "x"),
        compact ? h("span", { text: t }) : t);
    }
    if (compact) {
      return h("ul", { class: "c-pc" },
        pros.slice(0, 3).map(function (t) { return li(t, "pro"); }),
        cons.slice(0, 3).map(function (t) { return li(t, "con"); }));
    }
    return h("div", { class: "pc" + (pros.length && cons.length ? "" : " one") },
      pros.length ? h("ul", { "aria-label": T.pros }, pros.map(function (t) { return li(t, "pro"); })) : null,
      cons.length ? h("ul", { "aria-label": T.cons }, cons.map(function (t) { return li(t, "con"); })) : null);
  }
  function aiBox(a) {
    if (!hasAnnotation(a)) return null;
    return h("section", { class: "ai", "aria-label": T.ai },
      h("div", { class: "ai-cap" }, icon("sparkle"), h("span", { text: T.ai }), h("span", { class: "grow" }), labelChip(a)),
      a.verdict ? h("div", { class: "ai-verdict", text: a.verdict }) : null,
      a.note ? h("div", { class: "ai-note", text: a.note }) : null,
      prosCons(a, false));
  }

  // ---------- gallery ----------
  function gallery(l, picked) {
    var n = photoCount(l);
    if (!n) {
      return h("div", { class: "gal" }, h("div", { class: "gal-empty" }, icon("camera"), T.noPhotos),
        picked ? h("div", { class: "over tl" }, ribbon()) : null);
    }
    var idx = Math.min(S.gallery[l.id] || 0, n - 1);
    var bg = imageSlot("bg");
    var main = imageSlot("", l.title);
    var counter = h("span", { class: "pill", "aria-live": "polite" });
    var zoom = canFullscreen() && !isFullscreen();
    var stage = h("div", {
      class: "gal-main" + (zoom ? " zoomable" : ""), tabindex: "0", role: "region", "data-focus": "gal-" + l.id,
      "aria-roledescription": "carousel", "aria-label": T.photos
    }, bg.el, main.el);
    var thumbs = [];
    var strip = null;
    if (n > 1) {
      stage.appendChild(h("button", { type: "button", class: "gal-arrow prev", "aria-label": T.prevPhoto, onclick: function (e) { e.stopPropagation(); go(idx - 1); } }, icon("left")));
      stage.appendChild(h("button", { type: "button", class: "gal-arrow next", "aria-label": T.nextPhoto, onclick: function (e) { e.stopPropagation(); go(idx + 1); } }, icon("right")));
      strip = h("div", { class: "gal-strip", role: "tablist", "aria-label": T.photos });
      for (var i = 0; i < n; i++) {
        (function (k) {
          var slot = imageSlot("");
          slot.set([photoUrl(l, k, "thumb")].filter(Boolean));
          var b = h("button", { type: "button", role: "tab", "aria-label": T.photoN(k + 1, n), onclick: function () { go(k); } }, slot.el);
          thumbs.push(b);
          strip.appendChild(b);
        })(i);
      }
    }
    stage.appendChild(h("div", { class: "over br" }, counter));
    var tl = [];
    if (picked) tl.push(ribbon());
    if (tl.length) stage.appendChild(h("div", { class: "over tl" }, tl));
    if (canOpen() && isKpUrl(l.url)) {
      stage.appendChild(h("div", { class: "over tr" },
        h("button", { type: "button", class: "pill", onclick: function (e) { e.stopPropagation(); openKp(l.url); } }, T.kpShort, icon("ext"))));
    }

    function go(i) {
      idx = (i + n) % n;
      S.gallery[l.id] = idx;
      var thumb = photoUrl(l, idx, "thumb");
      var big = photoUrl(l, idx, "big");
      main.set([thumb, big].filter(Boolean));
      bg.set([thumb].filter(Boolean));
      counter.textContent = "";
      counter.appendChild(icon("camera"));
      counter.appendChild(document.createTextNode((idx + 1) + " / " + n));
      thumbs.forEach(function (b, k) { b.setAttribute("aria-current", String(k === idx)); b.setAttribute("aria-selected", String(k === idx)); });
      if (strip && thumbs[idx]) {
        var t = thumbs[idx];
        var left = t.offsetLeft - strip.clientWidth / 2 + t.offsetWidth / 2;
        strip.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
      }
      var next = photoUrl(l, (idx + 1) % n, "big");
      if (n > 1 && next) Images.prefetch(next);
    }

    // Swipe on touch, click to zoom.
    var sx = 0, sy = 0, swiped = false;
    stage.addEventListener("pointerdown", function (e) { sx = e.clientX; sy = e.clientY; swiped = false; });
    stage.addEventListener("pointerup", function (e) {
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (n > 1 && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) { swiped = true; go(idx + (dx < 0 ? 1 : -1)); }
    });
    stage.addEventListener("click", function (e) {
      if (swiped || e.target.closest("button")) return;
      if (canFullscreen() && !isFullscreen()) toggleFullscreen();
    });
    stage.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { e.preventDefault(); go(idx - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); go(idx + 1); }
    });
    activeGallery = { go: function (d) { go(idx + d); } };
    var el = h("div", { class: "gal" }, stage, strip);
    requestAnimationFrame(function () { go(idx); });
    go(idx);
    return el;
  }
  var activeGallery = null;

  // ---------- detail view ----------
  function specsSection(l) {
    var specs = Array.isArray(l.specs) ? l.specs : [];
    var feats = (Array.isArray(l.features) ? l.features : []).filter(function (f) { return f && Array.isArray(f.items) && f.items.length; });
    if (!specs.length && !feats.length) return null;
    var key = "specs-" + l.id;
    var all = !!S.expanded[key];
    var shown = all ? specs : specs.slice(0, SPECS_VISIBLE);
    var sec = h("section", null);
    if (specs.length) {
      sec.appendChild(h("h3", { class: "sec-t" }, T.specs));
      sec.appendChild(h("div", { class: "specs" }, shown.map(function (s) {
        return h("div", { class: "spec" }, h("span", { class: "k", text: s.label }), h("span", { class: "v", text: s.value }));
      })));
      if (specs.length > SPECS_VISIBLE) {
        sec.appendChild(h("div", { class: "more-row" }, h("button", {
          type: "button", class: "link-btn", "data-focus": key,
          onclick: function () { S.expanded[key] = !all; render(); }
        }, all ? T.showLess : T.showAll + " (" + specs.length + ")")));
      }
    }
    feats.forEach(function (f, fi) {
      var fk = "feat-" + l.id + "-" + fi;
      var open = !!S.expanded[fk];
      sec.appendChild(h("div", { class: "feat" },
        h("button", { type: "button", class: "feat-toggle", "aria-expanded": String(open), "data-focus": fk,
          onclick: function () { S.expanded[fk] = !open; render(); } },
          icon("chevron"), f.label || T.features, h("span", { class: "count", text: String(f.items.length) })),
        open ? h("div", { class: "chips" }, f.items.map(function (t) { return h("span", { class: "chip", text: t }); })) : null));
    });
    return sec;
  }
  function descriptionSection(l) {
    var text = typeof l.description === "string" ? l.description.trim() : "";
    if (!text) return null;
    var key = "desc-" + l.id;
    var open = !!S.expanded[key];
    var body = h("div", { class: "desc" + (open ? "" : " clamp"), text: text });
    var toggle = h("button", { type: "button", class: "link-btn", "data-focus": key, hidden: true,
      onclick: function () { S.expanded[key] = !open; render(); } }, open ? T.showLess : T.showMore);
    requestAnimationFrame(function () {
      if (open || body.scrollHeight > body.clientHeight + 2) toggle.hidden = false;
    });
    return h("section", null, h("h3", { class: "sec-t" }, T.description), body, h("div", { class: "more-row" }, toggle));
  }
  function sellerCard(l) {
    var s = l.seller;
    if (!s) return null;
    var pos = Number(s.reviewsPositive) || 0, neg = Number(s.reviewsNegative) || 0;
    var total = pos + neg;
    var facts = [];
    if (s.memberSince) facts.push(h("span", null, icon("cal"), T.memberSince + String(s.memberSince).slice(0, 4)));
    if (s.location) facts.push(h("span", null, icon("pin"), place(s.location)));
    if (s.phoneVerified) facts.push(h("span", null, icon("phone"), T.phoneVerified));
    if (s.bankVerified) facts.push(h("span", null, icon("shield"), T.bankVerified));
    if (s.responseInfo) facts.push(h("span", null, icon("chat"), s.responseInfo));
    var bar = h("div", { class: "rev-bar" + (total ? "" : " none") });
    if (total) bar.appendChild(h("i", { style: "width:" + Math.round((pos / total) * 100) + "%" }));
    return h("section", { class: "seller", "aria-label": T.seller },
      h("div", { class: "seller-top" },
        h("div", { class: "avatar", "aria-hidden": "true", text: initial(s.username) }),
        h("div", { class: "seller-name" }, h("b", { text: s.username || T.seller }), h("span", { text: s.business ? T.business : T.privateSeller })),
        h("div", { class: "rev", title: "+" + pos + " / -" + neg },
          h("div", { class: "rev-num" }, h("span", { class: "pos", text: "+" + fmtInt(pos) }), " / ", h("span", { class: "neg", text: "−" + fmtInt(neg) })),
          bar)),
      facts.length ? h("div", { class: "seller-facts" }, facts) : null,
      s.about ? h("div", { class: "seller-about clamp", text: s.about }) : null,
      canMessage() && s.id ? h("button", { type: "button", class: "btn sm", onclick: function () { askSeller(l); } }, icon("user"), T.sellerAds) : null);
  }
  function metaRow(l) {
    var m = [];
    if (l.location) m.push(h("span", null, icon("pin"), place(l.location)));
    if (l.posted) m.push(h("span", { title: absDate(l.posted, true) }, icon("clock"), dateLabel(l)));
    m.push(h("span", null, icon("eye"), fmtInt(l.views || 0) + " " + T.views));
    m.push(h("span", null, icon("heart"), fmtInt(l.favorites || 0) + " " + T.saves));
    if (l.validUntil) m.push(h("span", null, icon("cal"), T.validUntil + absDate(l.validUntil, false)));
    m.push(h("span", null, icon("hash"), "ID " + l.id));
    return h("div", { class: "meta" }, m);
  }
  function detailView(index) {
    var item = items()[index];
    if (!item || item.status !== "ok") return null;
    var l = item.listing, a = item.annotation;
    var picked = !!(a && a.pick);
    var nav = null;
    if (S.from) {
      var oks = items().map(function (it, i) { return it.status === "ok" ? i : -1; }).filter(function (i) { return i >= 0; });
      var pos = oks.indexOf(index);
      nav = h("div", { class: "d-nav" },
        h("button", { type: "button", class: "btn ghost sm", "data-focus": "back", onclick: back }, icon("left"), T.back),
        h("span", { class: "pos", text: (pos + 1) + T.of + oks.length }),
        h("button", { type: "button", class: "icon-btn", "aria-label": T.prevListing, title: T.prevListing, disabled: pos <= 0,
          onclick: function () { openDetail(oks[pos - 1], S.from); } }, icon("left")),
        h("button", { type: "button", class: "icon-btn", "aria-label": T.nextListing, title: T.nextListing, disabled: pos >= oks.length - 1,
          onclick: function () { openDetail(oks[pos + 1], S.from); } }, icon("right")));
    }
    var crumb = [l.categoryName, l.groupName].filter(Boolean).map(place).join(" › ");
    var body = h("div", { class: "d-body" },
      h("div", { class: "d-top" },
        crumb ? h("div", { class: "crumb", text: crumb }) : null,
        h("h2", { class: "d-title", text: l.title }),
        h("div", { class: "price-row" }, priceBlock(l), l.pricePerUnit ? h("span", { class: "price-unit", text: l.pricePerUnit }) : null),
        listingChips(l)),
      aiBox(a),
      specsSection(l),
      descriptionSection(l),
      sellerCard(l),
      metaRow(l),
      h("div", { class: "actions" },
        canOpen() && isKpUrl(l.url) ? h("button", { type: "button", class: "btn primary", onclick: function () { openKp(l.url); } }, T.openKp, icon("ext")) : null,
        canMessage() ? h("button", { type: "button", class: "btn", onclick: function () { askSimilar(l); } }, icon("search"), T.similar) : null));
    var wide = isFullscreen();
    return h("article", { class: "detail" + (picked ? " picked" : "") }, nav,
      wide ? h("div", { class: "d-split" }, gallery(l, picked), body) : [gallery(l, picked), body]);
  }
  function openDetail(index, from) {
    S.mode = "detail";
    S.detail = index;
    S.from = from;
    var it = items()[index];
    if (it && it.status === "ok") tellViewing(it.listing);
    render();
    var b = document.querySelector("[data-focus=back]");
    if (b) b.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function back() {
    var leaving = S.detail;
    S.mode = S.from || "cards";
    S.from = null;
    if (S.mode === "cards" && leaving >= S.shown) S.shown = leaving + 1;
    render();
    var el = document.querySelector("[data-focus=open-" + leaving + "]");
    if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: "nearest" }); }
  }

  // ---------- cards ----------
  function goneCard(item, index) {
    var a = item.annotation;
    var reason = item.incomplete ? T.incomplete : T.reasons[item.reason] || "";
    return h("article", { class: "card gone" },
      h("div", { class: "gone-box" }, icon("ban"), h("span", { text: reason })),
      h("div", { class: "c-body" },
        h("div", { class: "c-title", text: T.unavailable }),
        h("div", { class: "c-facts", text: "#" + (index + 1) + (item.id ? " · ID " + item.id : "") }),
        a && a.verdict ? h("div", { class: "ai-verdict", text: a.verdict }) : null,
        a && a.note ? h("div", { class: "ai-note clamp", style: "-webkit-line-clamp:3", text: a.note }) : null));
  }
  function card(item, index) {
    if (item.status !== "ok") return goneCard(item, index);
    var l = item.listing, a = item.annotation || {};
    var n = photoCount(l);
    var pi = Math.min(S.cardPhoto[l.id] || 0, Math.max(0, n - 1));
    var slot = imageSlot("", l.title);
    var count = h("span", { class: "pill" });
    function show(i) {
      pi = n ? (i + n) % n : 0;
      S.cardPhoto[l.id] = pi;
      slot.set([photoUrl(l, pi, "thumb")].filter(Boolean));
      count.textContent = "";
      count.appendChild(icon("camera"));
      count.appendChild(document.createTextNode(n > 1 ? (pi + 1) + "/" + n : String(l.photoCount || n)));
    }
    show(pi);
    var photo = h("div", { class: "c-photo" }, slot.el,
      h("div", { class: "over tl" }, h("span", { class: "rank", text: String(index + 1) }), a.pick ? ribbon() : null),
      n ? h("div", { class: "over br" }, count) : null);
    if (n > 1) {
      photo.appendChild(h("button", { type: "button", class: "c-arrow prev", "aria-label": T.prevPhoto, onclick: function () { show(pi - 1); } }, icon("left")));
      photo.appendChild(h("button", { type: "button", class: "c-arrow next", "aria-label": T.nextPhoto, onclick: function () { show(pi + 1); } }, icon("right")));
    }
    var facts = [l.condition && T.cond[l.condition], place(l.location), relDate(l.posted)].filter(Boolean).join(" · ");
    var attrs = cardAttrs(l).join(" · ");
    var hasAi = a.verdict || a.note || (a.pros && a.pros.length) || (a.cons && a.cons.length);
    var openThis = function () { openDetail(index, S.mode === "compare" ? "compare" : "cards"); };
    return h("article", { class: "card" + (a.pick ? " picked" : "") }, photo,
      h("div", { class: "c-body" },
        labelChip(a) ? h("div", { class: "c-label" }, labelChip(a)) : null,
        h("h3", { class: "c-title clamp" }, h("button", { type: "button", onclick: openThis, text: l.title })),
        h("div", { class: "c-price" }, priceBlock(l)),
        facts ? h("div", { class: "c-facts", title: facts, text: facts }) : null,
        attrs ? h("div", { class: "c-attrs", title: attrs, text: attrs }) : null),
      hasAi ? h("div", { class: "c-ai" },
        a.verdict ? h("div", { class: "ai-verdict", text: a.verdict }) : null,
        a.note ? h("div", { class: "ai-note clamp", text: a.note }) : null,
        prosCons(a, true)) : null,
      h("div", { class: "c-grow" }),
      h("div", { class: "c-foot" },
        h("button", { type: "button", class: "btn sm", "data-focus": "open-" + index, onclick: openThis }, T.details),
        canOpen() && isKpUrl(l.url) ? h("button", { type: "button", class: "btn sm ghost", "aria-label": T.openKp, title: T.openKp,
          onclick: function () { openKp(l.url); } }, T.kpShort, icon("ext")) : null));
  }
  function cardsView() {
    var all = items();
    var shown = all.slice(0, Math.max(S.shown, CARDS_PAGE));
    var rest = all.length - shown.length;
    return [
      h("div", { class: "grid" }, shown.map(function (it) { return card(it, all.indexOf(it)); })),
      rest > 0 ? h("div", { class: "show-more" }, h("button", { type: "button", class: "btn", "data-focus": "more",
        onclick: function () { S.shown = all.length; render(); } }, T.moreCards + rest + T.moreSuffix)) : null
    ];
  }

  // ---------- compare ----------
  function compareView() {
    var all = items();
    var cols = all.length;
    var priced = all.map(function (it) { return it.status === "ok" && typeof it.listing.priceEur === "number" ? it.listing.priceEur : null; });
    var nums = priced.filter(function (p) { return p !== null; });
    var min = nums.length > 1 ? Math.min.apply(null, nums) : null;
    var pickCol = all.map(function (it) { return !!(it.annotation && it.annotation.pick); });

    function cell(i, content, cls) {
      return h("td", { class: [cls, pickCol[i] ? "pickcol" : ""].filter(Boolean).join(" ") || null }, content);
    }
    var head = h("tr", null, h("th", { class: "rh", scope: "col" }, h("span", { class: "sr", text: T.details })));
    all.forEach(function (it, i) {
      if (it.status !== "ok") {
        head.appendChild(h("th", { scope: "col", class: pickCol[i] ? "pickcol" : null },
          h("div", { class: "gone-h" }, h("div", { class: "gone-box", style: "aspect-ratio:4/3;border-radius:6px" }, icon("ban")),
            h("b", { text: T.unavailable }), h("span", { text: (it.id ? "ID " + it.id + " · " : "") + (it.incomplete ? T.incomplete : T.reasons[it.reason] || "") }))));
        return;
      }
      var l = it.listing;
      var slot = imageSlot("", l.title);
      slot.set([photoUrl(l, 0, "thumb")].filter(Boolean));
      var openThis = function () { openDetail(i, "compare"); };
      head.appendChild(h("th", { scope: "col", class: pickCol[i] ? "pickcol" : null }, h("div", { class: "h-cell" },
        h("div", { class: "h-photo" }, slot.el, pickCol[i] ? h("div", { class: "over tl" }, ribbon()) : null),
        h("div", { class: "h-title clamp", title: l.title, text: l.title }),
        h("span", { class: "price", text: l.priceText || T.none }),
        convPrice(l, rate()) ? h("span", { class: "price-alt", text: convPrice(l, rate()) }) : null,
        h("div", { class: "h-btns" },
          h("button", { type: "button", class: "btn sm", "data-focus": "open-" + i, onclick: openThis }, T.details),
          canOpen() && isKpUrl(l.url) ? h("button", { type: "button", class: "btn sm ghost", title: T.openKp, "aria-label": T.openKp,
            onclick: function () { openKp(l.url); } }, T.kpShort, icon("ext")) : null))));
    });

    // Each row: label, per-column content (null = empty), per-column comparison key (diff highlight), extra class.
    var rows = [];
    function row(label, fn, opts) {
      var contents = [], keys = [];
      all.forEach(function (it, i) {
        var r = it.status === "ok" ? fn(it.listing, it.annotation || {}, i) : (opts && opts.gone ? fn(null, it.annotation || {}, i) : null);
        contents.push(r ? r[0] : null);
        keys.push(r ? r[1] : null);
      });
      if (contents.every(function (c) { return c === null || c === undefined || c === ""; })) return;
      rows.push({ label: label, contents: contents, keys: keys, cls: opts && opts.cls, diff: !(opts && opts.nodiff) });
    }
    row(T.verdict, function (l, a) {
      if (!a.verdict && !a.note && !a.label) return null;
      return [[labelChip(a) ? h("div", { style: "margin-bottom:6px" }, labelChip(a)) : null,
        a.verdict ? h("div", { class: "v-strong", text: a.verdict }) : null,
        a.note ? h("div", { class: "sub", text: a.note }) : null], null];
    }, { nodiff: true, cls: "ai-row", gone: true });
    row(T.pros, function (l, a) { return a.pros && a.pros.length ? [prosCons({ pros: a.pros }, true), null] : null; }, { nodiff: true });
    row(T.cons, function (l, a) { return a.cons && a.cons.length ? [prosCons({ cons: a.cons }, true), null] : null; }, { nodiff: true });
    row(T.price, function (l, a, i) {
      var best = min !== null && priced[i] === min;
      return [[h("span", { class: best ? "best" : "v-strong", text: l.priceText }), best ? h("span", { class: "tag", text: T.lowest }) : null,
        l.pricePerUnit ? h("div", { class: "sub", text: l.pricePerUnit }) : null,
        l.priceFixed || l.exchange ? h("div", { class: "sub", text: [l.priceFixed ? T.fixed : "", l.exchange ? T.exchange : ""].filter(Boolean).join(" · ") }) : null], l.priceText];
    });
    row(T.condition, function (l) { return l.condition ? [T.cond[l.condition] || l.condition, l.condition] : null; });
    row(T.location, function (l) { return l.location ? [place(l.location), l.location] : null; });
    row(T.date, function (l) { return l.posted ? [h("span", { title: absDate(l.posted, true), text: dateLabel(l) }), dateLabel(l)] : null; });
    row(T.popularity, function (l) {
      return [[h("span", { text: fmtInt(l.views || 0) + " " + T.views }), h("div", { class: "sub", text: fmtInt(l.favorites || 0) + " " + T.saves })], null];
    }, { nodiff: true });
    row(T.seller, function (l) {
      var s = l.seller;
      if (!s) return null;
      var badges = [s.business ? T.business : T.privateSeller, s.bankVerified ? T.bankVerified : "", s.memberSince ? T.memberSince + String(s.memberSince).slice(0, 4) : ""].filter(Boolean);
      return [[h("div", { class: "v-strong", text: s.username }),
        h("div", null, h("span", { class: "best", text: "+" + fmtInt(s.reviewsPositive || 0) }), " / ",
          h("span", { style: "color:var(--bad);font-weight:700", text: "−" + fmtInt(s.reviewsNegative || 0) })),
        h("div", { class: "sub", text: badges.join(" · ") })], null];
    }, { nodiff: true });
    row(T.deliveryShort, function (l) {
      var d = l.delivery || {};
      var v = [d.courier ? T.courier : "", d.localPickup ? T.pickup : "", l.immediate ? T.immediate : ""].filter(Boolean).join(", ");
      return v ? [v, v] : null;
    });
    var labels = [];
    all.forEach(function (it) {
      if (it.status !== "ok" || !Array.isArray(it.listing.specs)) return;
      it.listing.specs.forEach(function (s) { if (labels.indexOf(s.label) < 0) labels.push(s.label); });
    });
    labels.forEach(function (lab) {
      row(lab, function (l) {
        var s = (l.specs || []).filter(function (x) { return x.label === lab; })[0];
        return s ? [s.value, s.value] : null;
      });
    });

    var body = h("tbody", null);
    rows.forEach(function (r) {
      var present = r.keys.filter(function (k) { return k !== null; });
      var differs = r.diff && (present.length !== cols || new Set(present).size > 1) && present.length > 0 && cols > 1;
      var tr = h("tr", { class: [r.cls, differs ? "diff" : ""].filter(Boolean).join(" ") || null },
        h("th", { class: "rh", scope: "row", text: r.label }));
      r.contents.forEach(function (c, i) { tr.appendChild(c === null ? cell(i, T.none, "na") : cell(i, c)); });
      body.appendChild(tr);
    });
    var labelW = window.innerWidth < 560 ? 96 : 116;
    var colW = window.innerWidth < 560 ? 172 : 190;
    var table = h("table", { class: "cmp", style: "min-width:" + (labelW + cols * colW) + "px" }, h("thead", null, head), body);
    var wrap = h("div", { class: "cmp-wrap" }, table);
    var hint = h("div", { class: "cmp-hint", text: T.scrollHint });
    requestAnimationFrame(function () { hint.hidden = wrap.scrollWidth <= wrap.clientWidth + 2; });
    return [wrap, hint];
  }

  // ---------- states ----------
  function skeleton() {
    var n = S.args && Array.isArray(S.args.listings) ? S.args.listings.length : 3;
    var layout = S.args && S.args.layout;
    var single = layout === "detail" || (n === 1 && layout !== "cards");
    var note = h("div", { class: "loading-note" }, h("span", { class: "spin", "aria-hidden": "true" }), T.loading);
    if (single) {
      return [h("div", { class: "detail" }, h("div", { class: "sk", style: "aspect-ratio:4/3;max-height:420px;border-radius:0" }),
        h("div", { class: "d-body" }, h("div", { class: "sk sk-line", style: "width:70%;height:20px" }),
          h("div", { class: "sk sk-line", style: "width:30%;height:24px" }), h("div", { class: "sk sk-line", style: "width:90%" }),
          h("div", { class: "sk sk-line", style: "width:80%" }))), note];
    }
    var cards = [];
    for (var i = 0; i < Math.min(n, CARDS_PAGE); i++) {
      cards.push(h("div", { class: "sk-card" }, h("div", { class: "sk" }), h("div", { class: "sk", style: "width:85%" }),
        h("div", { class: "sk", style: "width:45%;height:16px" }), h("div", { class: "sk", style: "width:70%" })));
    }
    return [h("div", { class: "grid" }, cards), note];
  }
  function stateCard(kind, title, text) {
    return h("div", { class: "state" + (kind === "err" ? " err" : ""), role: kind === "err" ? "alert" : null },
      h("div", { class: "st-head" }, icon(kind === "err" ? "alert" : "ban"), title), text ? h("p", { text: text }) : null);
  }

  // ---------- render ----------
  function render() {
    var focusKey = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute("data-focus");
    activeGallery = null;
    applyContext();
    var out = [];
    if (S.phase === "idle") out.push(skeleton());
    else if (S.phase === "pending") { out.push(header(S.args)); out.push(skeleton()); }
    else if (S.phase === "cancelled") { out.push(header(S.args)); out.push(stateCard("muted", T.cancelled, "")); }
    else if (S.phase === "error") { out.push(header(S.args)); out.push(stateCard("err", T.error, S.errorText)); }
    else {
      out.push(header(S.payload));
      if (S.mode === "detail") out.push(detailView(S.detail));
      else if (S.mode === "compare") out.push(compareView());
      else out.push(cardsView());
    }
    root.textContent = "";
    append(root, out);
    if (focusKey) {
      var el = document.querySelector('[data-focus="' + focusKey.replace(/"/g, "") + '"]');
      if (el) el.focus({ preventScroll: true });
    }
  }

  // ---------- payload intake ----------
  // Same rule as the server: a real id, a title and the listing's own KP URL. URLs are never built from an id.
  function completeListing(l) {
    var id = l ? idOf(l.id) : null;
    return id !== null && typeof l.title === "string" && l.title.trim() !== "" && isKpUrl(l.url) &&
      new RegExp("/oglas/" + id + "(?:[/?#]|$)").test(l.url);
  }
  // Anything incomplete becomes the unavailable card; it never renders as a normal card.
  function normalizeItem(it) {
    if (!it || typeof it !== "object") return null;
    if (it.status === "unavailable") return it;
    var l = it.listing;
    if (it.status === "ok" && completeListing(l)) {
      if (!Array.isArray(l.photoFiles)) l.photoFiles = [];
      return it;
    }
    var id = l && typeof l === "object" ? idOf(l.id) : null;
    return { status: "unavailable", ref: id !== null ? String(id) : "", id: id, reason: "fetch_failed", incomplete: true, annotation: it.annotation };
  }
  function validPayload(p) {
    return !!(p && typeof p === "object" && Array.isArray(p.items) && p.items.length);
  }
  function firstText(result) {
    var c = result && Array.isArray(result.content) ? result.content : [];
    for (var i = 0; i < c.length; i++) if (c[i] && c[i].type === "text" && typeof c[i].text === "string") return c[i].text;
    return "";
  }
  function onResult(result) {
    if (!result) return;
    if (result.isError) {
      S.phase = "error";
      S.errorText = firstText(result);
      render();
      return;
    }
    var p = result.structuredContent;
    if (!validPayload(p)) {
      S.phase = "error";
      S.errorText = T.badData;
      render();
      return;
    }
    p = Object.assign({}, p, { items: p.items.map(normalizeItem).filter(Boolean) });
    if (!p.items.length) {
      S.phase = "error";
      S.errorText = T.badData;
      render();
      return;
    }
    S.payload = p;
    var meta = result._meta && result._meta[PREVIEWS_KEY];
    Images.configure(S.caps);
    Images.seed(meta && typeof meta === "object" ? meta : p.previews);
    S.phase = "ready";
    S.shown = CARDS_PAGE;
    S.from = null;
    var layout = p.layout === "detail" || p.layout === "compare" ? p.layout : "cards";
    if (!okItems().length) layout = "cards";
    if (layout === "detail") {
      var first = p.items.findIndex(function (it) { return it.status === "ok"; });
      S.mode = "detail";
      S.detail = first;
      if (okItems().length > 1) S.from = items().length <= 3 ? "compare" : "cards";
      var it = p.items[first];
      if (it && it.status === "ok") tellViewing(it.listing);
    } else {
      S.mode = layout;
    }
    render();
  }

  // ---------- lifecycle ----------
  app.ontoolinput = function (params) {
    S.args = params && params.arguments && typeof params.arguments === "object" ? params.arguments : null;
    if (S.phase === "idle") S.phase = "pending";
    render();
  };
  app.ontoolresult = function (result) { onResult(result); };
  app.ontoolcancelled = function () {
    if (S.phase === "ready") return;
    S.phase = "cancelled";
    render();
  };
  app.onhostcontextchanged = function (ctx) {
    var was = S.ctx.displayMode;
    S.ctx = Object.assign({}, S.ctx, ctx || {});
    if (S.phase !== "ready" || was === S.ctx.displayMode) { applyContext(); }
    render();
  };
  document.addEventListener("keydown", function (e) {
    if (S.mode !== "detail" || !activeGallery || e.defaultPrevented) return;
    var t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); activeGallery.go(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); activeGallery.go(1); }
    else if (e.key === "Escape" && S.from) { e.preventDefault(); back(); }
  });
  if (window.matchMedia) {
    var mq = window.matchMedia("(prefers-color-scheme: dark)");
    if (mq.addEventListener) mq.addEventListener("change", function () { if (!S.ctx.theme) applyContext(); });
  }

  render();
  app.connect().then(function () {
    S.ctx = Object.assign({}, app.getHostContext() || {}, S.ctx);
    S.caps = app.getHostCapabilities();
    Images.configure(S.caps);
    render();
  }, function () {
    S.phase = S.phase === "ready" ? S.phase : "error";
    S.errorText = S.errorText || T.badData;
    render();
  });
})();
