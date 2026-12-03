/*
 * TradingView 会员权益改写 —— Loon / Surge 通用脚本
 *
 * 与 tv_pro_unlock.js 的区别：
 *   tv_pro_unlock.js  运行在页面内，hook JSON.parse/fetch/XHR（document-start 注入）
 *   本脚本            运行在代理层，直接改写 HTTP 响应体（http-response）
 *   → 改写规则完全一致，触发方式不同
 *
 * 覆盖两种响应：
 *   1) application/json  —— user / limits / permissions 走这里
 *   2) text/html         —— 内联在页面里的引导数据走这里（正则改写）
 *
 * 需要：MITM 开启 + 信任证书 + 脚本托管在 https 地址
 */

var PLAN = "pro:pro_premium_expert";
var MAX_NODES = 20000;
var budget = 0;

function isPlainObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function bumpLimits(lim) {
  for (var k in lim) {
    if (!Object.prototype.hasOwnProperty.call(lim, k)) continue;
    var v = lim[k];
    if (typeof v === "number" && v >= 0) {
      lim[k] = Math.max(v, 1000000);
    } else if (isPlainObj(v)) {
      bumpLimits(v);
    } else if (typeof v === "boolean") {
      lim[k] = true;
    }
  }
}

function fixUserLike(o) {
  var touched = false;

  if ("pro_plan" in o && o.pro_plan !== PLAN) {
    o.pro_plan = PLAN;
    touched = true;
  }
  if ("is_pro" in o && o.is_pro !== true) {
    o.is_pro = true;
    touched = true;
  }
  if ("plan" in o && typeof o.plan === "string" && o.plan) {
    o.plan = "pro";
    touched = true;
  }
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
  if (isPlainObj(o.limits)) {
    bumpLimits(o.limits);
    touched = true;
  }
  if (isPlainObj(o.permissions)) {
    for (var k in o.permissions) {
      if (typeof o.permissions[k] === "boolean") o.permissions[k] = true;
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
    for (var i = 0; i < node.length; i++) {
      if (walk(node[i], depth + 1)) touched = true;
    }
    return touched;
  }

  if ("pro_plan" in node || ("is_pro" in node && ("limits" in node || "username" in node || "id" in node))) {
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

// 内联在 HTML 里的引导数据：文本级替换
function patchHtmlText(html) {
  var out = html;
  out = out.replace(/"pro_plan"\s*:\s*"[^"]*"/g, '"pro_plan":"' + PLAN + '"');
  out = out.replace(/"is_pro"\s*:\s*false/g, '"is_pro":true');
  out = out.replace(/"is_trial"\s*:\s*true/g, '"is_trial":false');
  out = out.replace(/"trial_expired"\s*:\s*true/g, '"trial_expired":false');
  return out;
}

function patchJsonText(text) {
  var obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  budget = MAX_NODES;
  var changed = false;
  try {
    changed = walk(obj, 0);
  } catch (e) {
    return null;
  }
  if (!changed) return null;
  try {
    return JSON.stringify(obj);
  } catch (e) {
    return null;
  }
}

// ------------------------------------------------------------------ 入口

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
  } else if (ctype.indexOf("json") !== -1) {
    if (body.indexOf("pro_plan") === -1 && body.indexOf('"is_pro"') === -1) {
      $done({});
    } else {
      var j = patchJsonText(body);
      $done(j ? { body: j } : {});
    }
  } else if (ctype.indexOf("html") !== -1) {
    if (body.indexOf("pro_plan") === -1 && body.indexOf('"is_pro"') === -1) {
      $done({});
    } else {
      $done({ body: patchHtmlText(body) });
    }
  } else {
    $done({});
  }
} catch (e) {
  $done({});
}
