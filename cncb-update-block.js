// CNCB inMotion 屏蔽更新检查（改版本号版 v2）
// 原理：更新检查不是单独的 URL，而是走统一网关
//   POST https://mgs.cncbinternational.com:8001/mgw.htm
//   请求头 operation-type: alipay.client.updateVersion
// 本版不再直接拦截：把请求头里的 x-app-version 改成 6.18.19 再放行，
// 让服务器以为你已经是最新版，就不再提示更新。
// 注意：updateVersion 那条请求本身在 HAR 里并没有 x-app-version 请求头，
// 版本号很可能在加密的请求体里（x-mgs-encryption: 1，Loon 改不了），
// 所以这版不一定生效。如果打开 App 还是提示更新，说明服务器看的是
// 请求体里的版本，那就只能换回上一版的 404 拦截做法。
// 用法（Loon）：
//   [Script]
//   http-request https://mgs.cncbinternational.com:8001/mgw.htm script-path=<本文件 raw 链接>, requires-body=false, timeout=10, tag=CNCB屏蔽更新
//   [MITM]
//   hostname = %APPEND% mgs.cncbinternational.com
// 注意：必须开 MITM 并信任证书，否则 HTTPS 请求头看不到、脚本不生效。
// 版本号写死在下面：服务器出了 6.18.20 之后，要把 6.18.19 改成更新的号。

(function () {
    var LATEST = '6.18.19';
    var headers = $request.headers || {};
    var op = headers['operation-type'] || headers['Operation-Type'] || headers['operation-Type'] || '';
    // 所有 mgw 请求统一改版本号，保持一致；updateVersion 那条本身没有
    // x-app-version，这里给它补一个，服务器认不认就看它读不读请求头了。
    headers['x-app-version'] = LATEST;
    headers['X-App-Version'] = LATEST;
    if (String(op).indexOf('updateVersion') !== -1) {
        console.log('[CNCB] 改版本号放行更新检查: ' + op + ' -> ' + LATEST);
    }
    $done({ headers: headers });
})();
