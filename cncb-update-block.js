// CNCB inMotion 屏蔽更新检查
// 功能：拦截更新检查，让 App 继续用 6.18.18 旧版，不弹更新提示。
// 原理：更新检查走统一网关 POST https://mgs.cncbinternational.com:8001/mgw.htm，
// 请求头 operation-type 为 alipay.client.updateVersion；只拦截这一项，
// 其他登录、查询等业务接口原样放行。

(function () {
    var headers = $request.headers || {};
    var op = headers['operation-type'] || headers['Operation-Type'] || headers['operation-Type'] || '';
    if (String(op).indexOf('updateVersion') !== -1) {
        $done({ response: { status: 404, headers: { 'Content-Type': 'application/json' }, body: '{}' } });
    } else {
        $done({});
    }
})();
