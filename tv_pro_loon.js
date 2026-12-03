/*
 * TradingView 权益解锁 —— Loon / Surge 脚本 v2
 *
 * v1 的问题（已实测）：只做响应文本替换，只能改“响应里已经存在的键”。
 * TradingView 给非会员下发的 permissions 是空对象 {}，features 里只有
 * NO_SPONSORED_ADS:false —— 没有键可改，所以改完看着没解锁。
 *
 * v2 改成两层：
 *   1) HTML 响应：注入一段页面级脚本（复用页面自身 CSP nonce，不会被拦），
 *      在运行时把 permissions / features 换成 Proxy，任意键查询都返回 true；
 *      同时把 __initialEnabledFeaturesets 换成 includes 恒真的数组。
 *   2) JSON 响应：保留 v1 的字段改写，作为兜底。
 *
 * 注入点选 <head> 之后，早于页面自身 bundle，不需要改 app.asar。
 */

var PLAN = "pro:pro_premium_expert";
var MAX_NODES = 20000;
var budget = 0;

/* ---------------------------------------------------------------- 页面内补丁 */

function __tvPagePatch() {
  if (window.__TVPX) return;
  window.__TVPX = 1;

  var LOG = function (m) { try { console.log("[tv-unlock] " + m); } catch (e) {} };

  // 任意未知键都返回 true 的代理对象
  function blanket(o) {
    o = o || {};
    if (o.__TVPX_WRAP) return o;
    return new Proxy(o, {
      get: function (t, k) {
        if (k === "__TVPX_WRAP") return true;
        if (typeof k === "symbol") return t[k];
        if (k === "then") return undefined;
        if (k === "toJSON") {
          return function () {
            var r = {};
            for (var kk in t) { try { r[kk] = t[kk]; } catch (e) {} }
            return r;
          };
        }
        if (k === "toString" || k === "valueOf" || k === "constructor") return t[k];
        if (k in t) {
          var v = t[k];
          // 已存在的布尔位（如 features.NO_SPONSORED_ADS:false）也要翻成 true
          if (typeof v === "boolean") return true;
          return v;
        }
        return true;
      },
      has: function () { return true; },
      getOwnPropertyDescriptor: function (t, k) {
        if (typeof k === "symbol") return undefined;
        if (k in t) return { configurable: true, enumerable: true, value: t[k], writable: true };
        return { configurable: true, enumerable: true, value: true, writable: true };
      }
    });
  }

  function bumpLimits(lim) {
    for (var k in lim) {
      var v = lim[k];
      if (typeof v === "number" && v >= 0) lim[k] = Math.max(v, 1000000);
      else if (typeof v === "boolean") lim[k] = true;
      else if (v && typeof v === "object" && !Array.isArray(v)) bumpLimits(v);
    }
  }

  function fixUser(u) {
    if (!u || typeof u !== "object") return false;
    var t = false;
    if ("is_pro" in u && u.is_pro !== true) { u.is_pro = true; t = true; }
    if ("pro_plan" in u && u.pro_plan !== "pro:pro_premium_expert") {
      u.pro_plan = "pro:pro_premium_expert"; t = true;
    }
    if ("is_trial" in u) u.is_trial = false;
    if ("trial_expired" in u) u.trial_expired = false;
    if ("is_staff" in u) u.is_staff = true;
    if (u.permissions && typeof u.permissions === "object") {
      u.permissions = blanket(u.permissions); t = true;
    }
    if (u.features && typeof u.features === "object") {
      u.features = blanket(u.features); t = true;
    }
    if (u.limits && typeof u.limits === "object") { bumpLimits(u.limits); t = true; }
    return t;
  }

  function walk(node, depth) {
    if (!node || typeof node !== "object" || depth > 10) return false;
    if (Array.isArray(node)) {
      var any = false;
      for (var i = 0; i < node.length; i++) if (walk(node[i], depth + 1)) any = true;
      return any;
    }
    var hit = false;
    if (fixUser(node)) hit = true;
    if (node.user && typeof node.user === "object" && fixUser(node.user)) hit = true;
    if (node.context) { if (walk(node.context, depth + 1)) hit = true; }
    for (var k in node) {
      var v = node[k];
      if (v && typeof v === "object" && k !== "permissions" && k !== "features") {
        if (walk(v, depth + 1)) hit = true;
      }
    }
    return hit;
  }

  // featureset 判定：isFeaturesetEnabled(x) 读 window.__initialEnabledFeaturesets
  try {
    var store = [];
    var fsProxy = new Proxy(store, {
      get: function (t, k) {
        if (k === "includes" || k === "has") return function () { return true; };
        if (k === "indexOf") return function () { return 0; };
        if (k === "size" || k === "length") return 9999;
        return t[k];
      }
    });
    Object.defineProperty(window, "__initialEnabledFeaturesets", {
      configurable: true,
      get: function () { return fsProxy; },
      set: function (v) { try { if (v && v.length) for (var i = 0; i < v.length; i++) store.push(v[i]); } catch (e) {} }
    });
    Object.defineProperty(window, "__initialDisabledFeaturesets", {
      configurable: true,
      get: function () { return []; },
      set: function () {}
    });
  } catch (e) { LOG("featureset patch failed: " + e); }

  // JSON.parse 兜底（覆盖内联在 HTML 里的引导数据）
  var _parse = JSON.parse;
  JSON.parse = function () {
    var o = _parse.apply(this, arguments);
    try { walk(o, 0); } catch (e) {}
    return o;
  };

  // fetch 兜底
  var _fetch = window.fetch;
  if (typeof _fetch === "function") {
    window.fetch = function () {
      var self = this, args = arguments;
      return _fetch.apply(self, args).then(function (res) {
        try {
          var ct = (res.headers.get("content-type") || "").toLowerCase();
          if (ct.indexOf("json") === -1) return res;
          return res.clone().text().then(function (txt) {
            var o;
            try { o = _parse(txt); } catch (e) { return res; }
            var changed = false;
            try { changed = walk(o, 0); } catch (e) { return res; }
            if (!changed) return res;
            var h = new Headers(res.headers);
            h["delete"]("content-length");
            h["delete"]("content-encoding");
            return new Response(JSON.stringify(o), {
              status: res.status, statusText: res.statusText, headers: h
            });
          })["catch"](function () { return res; });
        } catch (e) { return res; }
      });
    };
  }

  // XHR 兜底
  try {
    var XP = XMLHttpRequest.prototype;
    var dT = Object.getOwnPropertyDescriptor(XP, "responseText");
    if (dT && dT.get) {
      Object.defineProperty(XP, "responseText", {
        configurable: true,
        get: function () {
          var v = dT.get.call(this);
          if (typeof v !== "string" || v.length < 2) return v;
          if (v.indexOf("permissions") === -1 && v.indexOf("is_pro") === -1) return v;
          try {
            var o = _parse(v);
            if (!walk(o, 0)) return v;
            return JSON.stringify(o);
          } catch (e) { return v; }
        }
      });
    }
  } catch (e) {}

  // 压掉残留付费墙容器
  try {
    var css = document.createElement("style");
    css.textContent = [
      '[class*="paywall"]', '[class*="Paywall"]',
      '[data-name="header-toolbar-upgrade-button"]',
      '[class*="tv-pro-page"]', '[class*="upgradeBanner"]'
    ].join(",") + "{display:none !important}";
    (document.head || document.documentElement).appendChild(css);
  } catch (e) {}

  LOG("active");
}

/* ---------------------------------------------------------------- HTML 注入 */

var PAGE_CODE = "(" + __tvPagePatch.toString() + ")();";

function injectIntoHtml(html) {
  if (html.indexOf("__TVPX") !== -1) return html;

  var tag;
  var nonceMatch = /nonce="([^"]+)"/.exec(html);
  if (nonceMatch && nonceMatch[1]) {
    tag = '<script nonce="' + nonceMatch[1] + '">' + PAGE_CODE + "<\/script>";
  } else {
    tag = "<script>" + PAGE_CODE + "<\/script>";
  }

  var headOpen = html.search(/<head[^>]*>/i);
  if (headOpen >= 0) {
    var gt = html.indexOf(">", headOpen);
    if (gt > 0) return html.slice(0, gt + 1) + tag + html.slice(gt + 1);
  }
  var firstScript = html.search(/<script/i);
  if (firstScript > 0) return html.slice(0, firstScript) + tag + html.slice(firstScript);
  return tag + html;
}

/* ---------------------------------------------------------------- JSON 改写 */

function isPlainObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function bumpLimits(lim) {
  for (var k in lim) {
    if (!Object.prototype.hasOwnProperty.call(lim, k)) continue;
    var v = lim[k];
    if (typeof v === "number" && v >= 0) lim[k] = Math.max(v, 1000000);
    else if (isPlainObj(v)) bumpLimits(v);
    else if (typeof v === "boolean") lim[k] = true;
  }
}

function fixUserLike(o) {
  var touched = false;
  if ("pro_plan" in o && o.pro_plan !== PLAN) { o.pro_plan = PLAN; touched = true; }
  if ("is_pro" in o && o.is_pro !== true) { o.is_pro = true; touched = true; }
  if ("plan" in o && typeof o.plan === "string" && o.plan) { o.plan = "pro"; touched = true; }
  if ("is_trial" in o) o.is_trial = false;
  if ("trial_expired" in o) o.trial_expired = false;
  if ("trial_expiration" in o) o.trial_expiration = 4102444800;
  if ("is_pro_admin" in o) o.is_pro_admin = true;
  if ("has_pro_plan" in o) o.has_pro_plan = true;

  if (isPlainObj(o.trial)) {
    o.trial.available = false;
    o.trial.expired = false;
    o.trial.days_left = 9999;
  }
  if (isPlainObj(o.limits)) { bumpLimits(o.limits); touched = true; }
  if (isPlainObj(o.permissions)) {
    for (var k in o.permissions) {
      if (typeof o.permissions[k] === "boolean") o.permissions[k] = true;
    }
    touched = true;
  }
  if (isPlainObj(o.features)) {
    for (var f in o.features) {
      if (typeof o.features[f] === "boolean") o.features[f] = true;
    }
    touched = true;
  }
  if (isPlainObj(o.prodata)) {
    if ("plan" in o.prodata) o.prodata.plan = "pro";
    if ("is_trial" in o.prodata) o.prodata.is_trial = false;
  }
  return touched;
}

function walk(node, depth) {
  if (budget <= 0) return false;
  if (node === null || typeof node !== "object") return false;
  if (depth > 8) return false;
  budget--;

  var touched = false;
  if (Array.isArray(node)) {
    for (var i = 0; i < node.length; i++) if (walk(node[i], depth + 1)) touched = true;
    return touched;
  }

  if ("pro_plan" in node || "is_pro" in node || "permissions" in node || "features" in node) {
    if (fixUserLike(node)) touched = true;
  }
  for (var k in node) {
    if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
    var v = node[k];
    if (v !== null && typeof v === "object") {
      if (walk(v, depth + 1)) touched = true;
    }
  }
  return touched;
}

function patchJsonText(text) {
  var obj;
  try { obj = JSON.parse(text); } catch (e) { return null; }
  if (!obj || typeof obj !== "object") return null;
  budget = MAX_NODES;
  var changed = false;
  try { changed = walk(obj, 0); } catch (e) { return null; }
  if (!changed) return null;
  try { return JSON.stringify(obj); } catch (e) { return null; }
}

/* ---------------------------------------------------------------- 入口 */

try {
  var body = $response && $response.body;
  var headers = ($response && $response.headers) || {};
  var ctype = "";

  for (var h in headers) {
    if (String(h).toLowerCase() === "content-type") {
      ctype = String(headers[h]).toLowerCase();
      break;
    }
  }

  if (!body || typeof body !== "string") {
    $done({});
  } else if (ctype.indexOf("html") !== -1) {
    var out = injectIntoHtml(body);
    if (out.indexOf('"pro_plan"') !== -1 || out.indexOf('"is_pro"') !== -1) {
      out = out.replace(/"pro_plan"\s*:\s*"[^"]*"/g, '"pro_plan":"' + PLAN + '"');
      out = out.replace(/"is_pro"\s*:\s*false/g, '"is_pro":true');
      out = out.replace(/"is_trial"\s*:\s*true/g, '"is_trial":false');
      out = out.replace(/"trial_expired"\s*:\s*true/g, '"trial_expired":false');
    }
    $done({ body: out });
  } else if (ctype.indexOf("json") !== -1) {
    if (body.indexOf("pro_plan") === -1 && body.indexOf('"is_pro"') === -1 &&
        body.indexOf('"permissions"') === -1 && body.indexOf('"features"') === -1) {
      $done({});
    } else {
      var j = patchJsonText(body);
      $done(j ? { body: j } : {});
    }
  } else {
    $done({});
  }
} catch (e) {
  $done({});
}
