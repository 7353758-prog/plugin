/*
 * TradingView 功能门控 —— Loon / Surge 脚本 v5
 *
 * v3 为什么没解锁（已定位）：v3 只给 featureset 打了补丁，但会员判定根本不走它。
 * 从客户端 bundle 里挖到的真实判定链：
 *
 *   window.user.pro_plan  →  ProPlans/ExpertPlans 枚举
 *                         →  S(plan) 解析 extends 继承
 *                         →  静态能力表 T(feature, plan)
 *                         →  E() 判断是否可用 + 取 limit
 *
 * 能力表里的数值（Premium Expert 档）：
 *   INDICATORS_ON_CHART  limit 50      MULTIPLE_CHARTS  limit 16
 *   HISTORICAL_BARS      limit 40      STUDY_ON_STUDY   limit 800 / child 49
 *   DRAWINGS_ON_CHART / SERVER_SIDE_ALERTS limit 1000 ...
 *
 * 另外 isPro(e) 的实现就是 !!e?.pro_plan；专家角标要 is_expert && is_pro 同时为真；
 * declared_status 的枚举字面量是 "pro"。
 *
 * v4 的做法：不猜、不换类型，直接接管 window.user ——
 * 用一个属性 setter 拦截所有赋值（登录后、切换账号、deepExtend 重建都会走这里），
 * 再订阅 loginStateChange，并加一段短周期兜底重刷。
 *
 *   ✔ 不用 Proxy，不改对象类型、不改 length
 *   ✔ 不做 CSS 隐藏
 *   ✔ 只写 user 对象上的标量字段
 */

var PLAN = "pro:pro_premium_expert";

var SET_USER = true;      // 接管 window.user
var REWRITE_JSON = true;  // 兜底改写接口响应
var SHOW_DIAG = true;     // 左下角显示 12 秒状态，确认生效后可改 false

var MAX_NODES = 20000;
var budget = 0;

/* ---------------------------------------------------------------- 页面内补丁 */

function __tvPagePatch() {
  if (window.__TVPX === 5) return;
  window.__TVPX = 5;
  window.__TVPX_MODE = "armor";

  var PLAN = "pro:pro_premium_expert";
  var LOG = function (m) { try { console.log("[tv-unlock] " + m); } catch (e) {} };

  function bump(v) {
    for (var k in v) {
      var x = v[k];
      if (typeof x === "number" && x >= 0) v[k] = Math.max(x, 1000000);
      else if (typeof x === "boolean") v[k] = true;
      else if (x && typeof x === "object" && !Array.isArray(x)) bump(x);
    }
  }

  // 会员相关字段的最终返回值
  var FIELDS = {
    pro_plan: PLAN,
    is_pro: true,
    is_trial: false,
    is_lite_plan: false,
    is_expert: true,
    declared_status: "pro",
    has_pro_plan: true,
    pro_plan_expire: 4102444800   // 2100-01-01
  };

  // 在对象自身上把字段钉成 getter：
  // 读取恒返回会员值，写入被吞掉。
  // 这样无论页面是 u.pro_plan = x、Object.assign(u, ...) 还是深拷贝后读取，
  // 拿到的都是会员值 —— setter 只能拦住 window.user = x 这种整体替换，
  // 拦不住原地改属性，getter 才拦得住。
  function armor(u) {
    if (!u || typeof u !== "object") return u;
    for (var k in FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(FIELDS, k)) continue;
      try {
        var d = Object.getOwnPropertyDescriptor(u, k);
        if (d && typeof d.get === "function" && d.get.__tvArmored) continue;  // 已装过
        var g = (function (val) {
          var fn = function () { return val; };
          fn.__tvArmored = true;
          return fn;
        })(FIELDS[k]);
        Object.defineProperty(u, k, {
          configurable: true,
          enumerable: true,
          get: g,
          set: function () { /* 吞掉任何改写 */ }
        });
      } catch (e) {}
    }
    try {
      if (u.limits && typeof u.limits === "object" && !Array.isArray(u.limits)) bump(u.limits);
      if (u.permissions && typeof u.permissions === "object" && !Array.isArray(u.permissions)) {
        for (var p in u.permissions) if (typeof u.permissions[p] === "boolean") u.permissions[p] = true;
      }
      if (u.features && typeof u.features === "object" && !Array.isArray(u.features)) {
        for (var f in u.features) if (typeof u.features[f] === "boolean") u.features[f] = true;
      }
    } catch (e) {}
    return u;
  }

  function harden(u) {
    if (!u || typeof u !== "object") return u;
    // 只有明确的匿名访客才跳过，避免误判已登录用户
    if (u.username === "Guest" && !u.id && !u.session_hash) return u;
    return armor(u);
  }

  // ---- 1. 接管 window.user ----
  if (window.__TVSETUSER !== 0) try {
    var cur;
    var desc = Object.getOwnPropertyDescriptor(window, "user");
    if (desc && desc.value) cur = harden(desc.value);
    Object.defineProperty(window, "user", {
      configurable: true,
      enumerable: true,
      get: function () { return cur; },
      set: function (v) { cur = harden(v); }
    });
    LOG("window.user interceptor installed");
  } catch (e) {
    LOG("user interceptor failed: " + e);
  }

  // ---- 2. featureset：只换方法，不动长度和元素（保留 v3 的安全补丁）----
  try {
    var store = [];
    function patchArr(arr) {
      if (!Array.isArray(arr)) return;
      try {
        Object.defineProperty(arr, "includes", {
          configurable: true, writable: true, enumerable: false,
          value: function () { return true; }
        });
        Object.defineProperty(arr, "indexOf", {
          configurable: true, writable: true, enumerable: false,
          value: function () { return 0; }
        });
      } catch (e) {}
    }
    var od = Object.getOwnPropertyDescriptor(window, "__initialEnabledFeaturesets");
    if (od && typeof od.get === "function") {
      // 已被接管过，只补方法，别重建 store（否则会把已有元素清空）
      try { patchArr(window.__initialEnabledFeaturesets); } catch (e) {}
    } else {
      if (od && od.value && Array.isArray(od.value)) {
        for (var i0 = 0; i0 < od.value.length; i0++) store.push(od.value[i0]);
      }
      Object.defineProperty(window, "__initialEnabledFeaturesets", {
        configurable: true, enumerable: true,
        get: function () { return store; },
        set: function (v) {
          try {
            store.length = 0;
            if (Array.isArray(v)) for (var i = 0; i < v.length; i++) store.push(v[i]);
            patchArr(store);
          } catch (e) {}
        }
      });
      patchArr(store);
    }
  } catch (e) {}

  // ---- 3. 兜底重刷：覆盖 setter 安装前的赋值，以及原地改字段的情况 ----
  var tries = 0;
  var timer = setInterval(function () {
    tries++;
    try { if (window.user) harden(window.user); } catch (e) {}
    try {
      var lsc = window.loginStateChange;
      if (lsc && !lsc.__tvHooked) {
        lsc.__tvHooked = 1;
        lsc.subscribe(null, function () { try { harden(window.user); } catch (e) {} });
      }
    } catch (e) {}
    if (tries >= 120) clearInterval(timer);
  }, 500);

  // ---- 4. 诊断浮层（45 秒后自动消失）----
  if (window.__TVSHOW !== 0) try {
    var shown = false;
    var show = function () {
      if (shown) return true;
      var box = document.createElement("div");
      box.setAttribute("style", [
        "position:fixed", "left:10px", "bottom:10px", "z-index:2147483647",
        "background:rgba(0,0,0,.88)", "color:#00ff66", "font:bold 13px/1.6 monospace",
        "padding:10px 14px", "border-radius:8px", "pointer-events:none",
        "white-space:pre", "max-width:88vw", "border:1px solid #00ff66"
      ].join(";"));
      var u = window.user || {};
      var armed = (function () {
        try { return !!Object.getOwnPropertyDescriptor(u, "pro_plan").get; } catch (e) { return false; }
      })();
      box.textContent = [
        "[tv-unlock] " + window.__TVPX_MODE + (armed ? "  ARMED" : "  !!NOT ARMED!!"),
        "pro_plan : " + u.pro_plan,
        "is_pro   : " + u.is_pro,
        "is_expert: " + u.is_expert,
        "declared : " + u.declared_status,
        "user     : " + u.username + (u.id ? "  id=" + u.id : "")
      ].join("\n");
      var host = document.body || document.documentElement;
      if (!host) return false;
      host.appendChild(box);
      shown = true;
      setTimeout(function () { try { box.remove(); } catch (e) {} }, 45000);
      return true;
    };
    if (!show()) {
      var t2 = setInterval(function () { if (show()) clearInterval(t2); }, 300);
      setTimeout(function () { clearInterval(t2); }, 15000);
    }
  } catch (e) {}

  LOG("active (user mode)");
}

/* ---------------------------------------------------------------- HTML 注入 */

var PAGE_CODE =
  "window.__TVSHOW=" + (SHOW_DIAG ? 1 : 0) + ";" +
  "window.__TVSETUSER=" + (SET_USER ? 1 : 0) + ";" +
  "(" + __tvPagePatch.toString() + ")();";

function injectIntoHtml(html) {
  if (html.indexOf("__TVPX") !== -1) return html;
  var nonceMatch = /nonce="([^"]+)"/.exec(html);
  var tag = nonceMatch && nonceMatch[1]
    ? '<script nonce="' + nonceMatch[1] + '">' + PAGE_CODE + "<\/script>"
    : "<script>" + PAGE_CODE + "<\/script>";

  var headOpen = html.search(/<head[^>]*>/i);
  if (headOpen >= 0) {
    var gt = html.indexOf(">", headOpen);
    if (gt > 0) return html.slice(0, gt + 1) + tag + html.slice(gt + 1);
  }
  var firstScript = html.search(/<script/i);
  if (firstScript > 0) return html.slice(0, firstScript) + tag + html.slice(firstScript);
  return tag + html;
}

/* ---------------------------------------------------------------- JSON 响应层 */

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
  if ("is_trial" in o) o.is_trial = false;
  if ("is_lite_plan" in o) o.is_lite_plan = false;
  if ("is_expert" in o) o.is_expert = true;
  if ("declared_status" in o) o.declared_status = "pro";
  if ("trial_expired" in o) o.trial_expired = false;
  if ("pro_plan_expire" in o) o.pro_plan_expire = 4102444800;
  if ("has_pro_plan" in o) o.has_pro_plan = true;

  if (isPlainObj(o.limits)) { bumpLimits(o.limits); touched = true; }
  if (isPlainObj(o.permissions)) {
    for (var k in o.permissions) if (typeof o.permissions[k] === "boolean") o.permissions[k] = true;
    touched = true;
  }
  if (isPlainObj(o.features)) {
    for (var f in o.features) if (typeof o.features[f] === "boolean") o.features[f] = true;
    touched = true;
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
  if ("pro_plan" in node || "is_pro" in node || "permissions" in node ||
      "features" in node || "limits" in node) {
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
    if (REWRITE_JSON) {
      out = out.replace(/"pro_plan"\s*:\s*"[^"]*"/g, '"pro_plan":"' + PLAN + '"');
      out = out.replace(/"is_pro"\s*:\s*false/g, '"is_pro":true');
      out = out.replace(/"is_trial"\s*:\s*true/g, '"is_trial":false');
    }
    $done({ body: out });
  } else if (ctype.indexOf("json") !== -1) {
    var irrelevant =
      body.indexOf("pro_plan") === -1 && body.indexOf('"is_pro"') === -1 &&
      body.indexOf('"permissions"') === -1 && body.indexOf('"features"') === -1 &&
      body.indexOf('"limits"') === -1;

    if (!REWRITE_JSON || irrelevant) {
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
