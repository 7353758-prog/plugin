/*
 * TradingView 去广告 —— 页面内残留广告容器隐藏（可选）
 *
 * 用途：域名 REJECT 之后，TradingView 页面里可能留下空的广告位/灰色遮罩。
 *       这个脚本在 HTML 响应里注入一段 CSS，把广告容器直接压成 0 尺寸。
 *
 * 使用前提：
 *   1. Loon 已开启 MITM，且 hostname 包含 www.tradingview.com / cn.tradingview.com
 *   2. 系统已安装并信任 Loon 的根证书（macOS：钥匙串 → 系统 → 该证书 → 始终信任）
 *   3. 把本文件放到一个可访问的 https 地址（gist / 自己的对象存储），
 *      然后在 .plugin 的 [Script] 里把 SCRIPT_URL 换成该地址并取消注释
 *
 * Loon 脚本接口：Surge 兼容（$response / $done）
 */

var CSS = [
  "iframe[src*='doubleclick']",
  "iframe[src*='googlesyndication']",
  "iframe[src*='amazon-adsystem']",
  "iframe[src*='adsterra']",
  "iframe[src*='ladsp']",
  "iframe[id^='google_ads']",
  "iframe[name^='google_ads']",
  "ins.adsbygoogle",
  "div[id^='div-gpt-ad']",
  "div[class*='gpt-ad']",
  "[data-name='ad']",
  "[data-widget-name='ad']",
  ".tv-ad",
  ".js-ad-slot",
  "#ad-slot",
  "[class*='advertisement']"
].join(",") + "{display:none!important;visibility:hidden!important;width:0!important;height:0!important;pointer-events:none!important;}";

var STYLE = '<style id="tv-adblock-css">' + CSS + "</style>";

try {
  var body = $response.body;

  if (typeof body === "string" && /<head[\s>]/i.test(body)) {
    if (body.indexOf("tv-adblock-css") === -1) {
      body = body.replace(/<\/head>/i, STYLE + "</head>");
    }
    $done({ body: body });
  } else {
    $done({});
  }
} catch (e) {
  $done({});
}
