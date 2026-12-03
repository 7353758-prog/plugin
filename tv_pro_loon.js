/*
 * TradingView 去广告 + 功能门控 —— Loon / Surge 脚本 v3（安全模式）
 *
 * v2 的教训（实测）：把 permissions / features 换成「任意键返回 true」的 Proxy，
 * 图表库做能力探测时拿到布尔 true 却当对象用（true.map / true.length），抛异常，
 * 整棵组件树崩掉 —— 表现就是左侧绘图工具栏全部消失。
 * featureset 数组 Proxy 把 length 改成 9999 也会让 for 循环空转、初始化失败。
 *
 * v3 的原则：只做「方法级」补丁，绝不改变对象的类型、形状、length。
 *   1) __initialEnabledFeaturesets —— 只重写实例上的 includes / indexOf，
 *      length、元素、Array.isArray 全部保持真实
 *   2) isFeaturesetEnabled 的真实数据源就是它，所以这一步就够开门控
 *   3) 默认不改 is_pro / pro_plan，避免 is_authenticated:false + is_pro:true
 *      这种前后不一致、图表进入异常分支的状态
 *   4) 不做任何 CSS 隐藏，横幅交给规则层
 *
 * 需要：MITM 开启 + 信任证书 + 本文件托管在 https 地址
 */

var PLAN = "pro:pro_premium_expert";

// 想连带改 is_pro / pro_plan 时改成 true（有风险，会进 pro 布局分支）
var AGGRESSIVE = false;

var MAX_NODES = 20000;
var budget = 0;

/* ---------------------------------------------------------------- 页面内补丁 */

function __tvPagePatch() {
  if (window.__TVPX) return;
  window.__TVPX = 1;
  window.__TVPX_MODE = "safe";

  var LOG = function (m) { try { console.log("[tv-unlock] " + m); } catch (e) {} };

  // ---- 1. featureset：只换方法，不动长度和元素 ----
  try {
    var store = [];
    var patched = false;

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
        Object.defineProperty(arr, "lastIndexOf", {
          configurable: true, writable: true, enumerable: false,
          value: function () { return 0; }
        });
        patched = true;
      } catch (e) {}
    }

    var orig = Object.getOwnPropertyDescriptor(window, "__initialEnabledFeaturesets");
    if (orig && orig.value && Array.isArray(orig.value)) {
      for (var i0 = 0; i0 < orig.value.length; i0++) store.push(orig.value[i0]);
    }

    Object.defineProperty(window, "__initialEnabledFeaturesets", {
      configurable: true,
      enumerable: true,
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

    Object.defineProperty(window, "__initialDisabledFeaturesets", {
      configurable: true,
      enumerable: true,
      get: function () { return []; },
      set: function () {}
    });

    LOG("featureset patched=" + patched + " len=" + store.length);
  } catch (e) {
    LOG("featureset patch failed: " + e);
  }

  // ---- 2. JSON.parse：只翻「已经存在的布尔位」，不新增、不换类型 ----
  var _parse = JSON.parse;

  function bumpLimits(lim) {
    for (var k in lim) {
      var v = lim[k];
      if (typeof v === "number" && v >= 0) lim[k] = Math.max(v, 1000000);
      else if (typeof v === "boolean") lim[k] = true;
      else if (v && typeof v === "object" && !Array.isArray(v)) bumpLimits(v);
    }
  }

  function fixNode(o) {
    if (!o || typeof o !== "object" || Array.isArray(o)) return false;
    var t = false;
    if (o.permissions && typeof o.permissions === "object" && !Array.isArray(o.permissions)) {
      for (var k in o.permissions) {
        if (typeof o.permissions[k] === "boolean") { o.permissions[k] = true; t = true; }
      }
    }
    if (o.features && typeof o.features === "object" && !Array.isArray(o.features)) {
      for (var f in o.features) {
        if (typeof o.features[f] === "boolean") { o.features[f] = true; t = true; }
      }
    }
    if (o.limits && typeof o.limits === "object" && !Array.isArray(o.limits)) {
      bumpLimits(o.limits); t = true;
    }
    return t;
  }

  function walk(node, depth) {
    if (!node || typeof node !== "object" || depth > 10) return false;
    if (Array.isArray(node)) {
      var any = false;
      for (var i = 0; i < node.length; i++) if (walk(node[i], depth + 1)) any = true;
      return any;
    }
    var hit = fixNode(node);
    for (var k in node) {
      var v = node[k];
      if (v && typeof v === "object") { if (walk(v, depth + 1)) hit = true; }
    }
    return hit;
  }

  JSON.parse = function () {
    var o = _parse.apply(this, arguments);
    try { walk(o, 0); } catch (e) {}
    return o;
  };

  // ---- 3. XHR：只在内容确实含权限字段时改写，其余原样 ----
  try {
    var XP = XMLHttpRequest.prototype;
    var dT = Object.getOwnPropertyDescriptor(XP, "responseText");
    if (dT && dT.get) {
      Object.defineProperty(XP, "responseText", {
        configurable: true,
        get: function () {
          var v = dT.get.call(this);
          if (typeof v !== "string" || v.length < 2) return v;
          if (v.indexOf('"permissions"') === -1 && v.indexOf('"features"') === -1 &&
              v.indexOf('"limits"') === -1) return v;
          try {
            var o = _parse(v);
            if (!walk(o, 0)) return v;
            return JSON.stringify(o);
          } catch (e) { return v; }
        }
      });
    }
  } catch (e) {}

  LOG("active (safe mode)");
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

  if (AGGRESSIVE) {
    if ("pro_plan" in o && o.pro_plan !== PLAN) { o.pro_plan = PLAN; touched = true; }
    if ("is_pro" in o && o.is_pro !== true) { o.is_pro = true; touched = true; }
    if ("is_trial" in o) o.is_trial = false;
    if ("trial_expired" in o) o.trial_expired = false;
    if ("has_pro_plan" in o) o.has_pro_plan = true;
  }

  // 这三块只翻已有布尔位 / 抬数值，不新增键、不换类型
  if (isPlainObj(o.permissions)) {
    for (var k in o.permissions) {
      if (typeof o.permissions[k] === "boolean") { o.permissions[k] = true; touched = true; }
    }
  }
  if (isPlainObj(o.features)) {
    for (var f in o.features) {
      if (typeof o.features[f] === "boolean") { o.features[f] = true; touched = true; }
    }
  }
  if (isPlainObj(o.limits)) {
    bumpLimits(o.limits);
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

  if ("permissions" in node || "features" in node || "limits" in node ||
      "pro_plan" in node || "is_pro" in node) {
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
    if (AGGRESSIVE) {
      out = out.replace(/"pro_plan"\s*:\s*"[^"]*"/g, '"pro_plan":"' + PLAN + '"');
      out = out.replace(/"is_pro"\s*:\s*false/g, '"is_pro":true');
    }
    $done({ body: out });
  } else if (ctype.indexOf("json") !== -1) {
    if (body.indexOf("pro_plan") === -1 && body.indexOf('"is_pro"') === -1 &&
        body.indexOf('"permissions"') === -1 && body.indexOf('"features"') === -1 &&
        body.indexOf('"limits"') === -1) {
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
