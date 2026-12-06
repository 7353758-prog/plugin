// CNCB inMotion 屏蔽更新检查
// 原理：更新检查不是单独的 URL，而是走统一网关
//   POST https://mgs.cncbinternational.com:8001/mgw.htm
//   请求头 operation-type: alipay.client.updateVersion
// 这个网关同时负责登录、查询等所有业务，绝不能整站屏蔽，
// 只能按 operation-type 精确拦截这一项。
// 用法（Loon）：
//   [Script]
//   http-request https://mgs.cncbinternational.com:8001/mgw.htm script-path=<本文件 raw 链接>, requires-body=false, timeout=10, tag=CNCB屏蔽更新
//   [MITM]
//   hostname = %APPEND% mgs.cncbinternational.com
// 注意：必须开 MITM 并信任证书，否则 HTTPS 请求头看不到、脚本不生效。

(function () {
    var headers = $request.headers || {};
    var op = headers['operation-type'] || headers['Operation-Type'] || headers['operation-Type'] || '';
    if (String(op).indexOf('updateVersion') !== -1) {
        console.log('[CNCB] 拦截更新检查: ' + op);
        // 返回 404，让 App 认为更新检查失败、继续用旧版。
        // 如果 App 因此弹错，改成 status 200 + body '{}' 再试。
        $done({ response: { status: 404, headers: { 'Content-Type': 'application/json' }, body: '{}' } });
    } else {
        $done({});
    }
})();
