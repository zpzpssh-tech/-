// 네이버 커머스API → 주문 목록 (웹판 서버 기능, Vercel)
// 키는 Vercel 환경 변수에만: NAVER_CLIENT_ID, NAVER_CLIENT_SECRET (화면·GitHub에는 절대 안 들어감)
// GET /api/naver?test=1            → 연결 시험 (토큰 받기 + 이 서버의 바깥 IP 알려 줌)
// GET /api/naver?from=YYYY-MM-DD&to=YYYY-MM-DD → 그 기간에 '발송'된 주문 (+ 취소·반품) 을 표 모양으로
// 개인정보(이름·주소·전화)는 돌려주지 않음: 주문번호·상품·옵션·수량·상태·날짜만
const bcrypt = require('bcryptjs');
const BASE = 'https://api.commerce.naver.com/external';
// 고정 IP 중계 서버(라이트세일)를 거쳐서 접속: Vercel 환경 변수 NAVER_PROXY_URL 이 있으면 그 서버로, 없으면 바로
let PROXY = null;
const net = (url, opt) => {
  const p = process.env.NAVER_PROXY_URL;
  if (!p) return fetch(url, opt);
  const u = require('undici');
  if (!PROXY) PROXY = new u.ProxyAgent(p);
  return u.fetch(url, Object.assign({}, opt, { dispatcher: PROXY })).catch((e) => {
    throw Object.assign(new Error('고정 IP 중계 서버에 연결하지 못했어요. 라이트세일 서버가 켜져 있는지, 방화벽에 TCP 8888이 열려 있는지, NAVER_PROXY_URL 값이 맞는지 확인해 주세요. (' + ((e.cause && e.cause.message) || e.message) + ')'), { code: 'PROXY' });
  });
};

async function token() {
  const id = process.env.NAVER_CLIENT_ID, secret = process.env.NAVER_CLIENT_SECRET;
  if (!id || !secret) throw Object.assign(new Error('Vercel 환경 변수 NAVER_CLIENT_ID / NAVER_CLIENT_SECRET 이 없습니다'), { code: 'NO_KEY' });
  const ts = Date.now();
  const sign = Buffer.from(bcrypt.hashSync(`${id}_${ts}`, secret)).toString('base64');
  const body = new URLSearchParams({ client_id: id, timestamp: String(ts), client_secret_sign: sign, grant_type: 'client_credentials', type: 'SELF' });
  const r = await net(BASE + '/v1/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw Object.assign(new Error(j.message || ('토큰 실패 ' + r.status)), { code: j.code || 'TOKEN_' + r.status });
  return j.access_token;
}
async function call(tk, method, path, body) {
  for (let i = 0; i < 4; i++) {
    const r = await net(BASE + path, { method, headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 700 * (i + 1))); continue; }   // 너무 자주 부르면 잠깐 쉬고 다시
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.message || ('네이버 오류 ' + r.status)), { code: j.code || 'HTTP_' + r.status });
    return j;
  }
  throw Object.assign(new Error('네이버가 잠시 바쁩니다. 조금 뒤 다시 시도해 주세요'), { code: 'RATE' });
}
const kst = (d) => new Date(new Date(d).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
const STATUS = { PAYMENT_WAITING: '입금대기', PAYED: '결제완료', DELIVERING: '배송중', DELIVERED: '배송완료', PURCHASE_DECIDED: '구매확정', EXCHANGED: '교환', CANCELED: '취소', RETURNED: '반품', CANCELED_BY_NOPAYMENT: '미입금취소' };
const ATTR = { ARRIVAL_GUARANTEE: '도착보장(N배송)', NORMAL: '일반배송', TODAY: '오늘출발', OPTION_TODAY: '오늘출발', HOPE: '희망일배송', TODAY_ARRIVAL: '당일배송', DAWN_ARRIVAL: '새벽배송', PRE_ORDER: '예약구매', SELLER_GUARANTEE: '판매자 보장배송', HOPE_SELLER_GUARANTEE: '희망일 판매자 보장배송', PICKUP: '픽업', QUICK: '퀵배송' };
const CLAIM = { CANCEL_REQUEST: '취소요청', CANCELING: '취소중', CANCEL_DONE: '취소완료', CANCEL_REJECT: '취소철회', RETURN_REQUEST: '반품요청', COLLECTING: '수거중', COLLECT_DONE: '수거완료', RETURN_DONE: '반품완료', RETURN_REJECT: '반품철회', EXCHANGE_REQUEST: '교환요청', EXCHANGE_DONE: '교환완료', EXCHANGE_REJECT: '교환철회' };

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  try {
    if (q.test) {
      let ip = ''; try { ip = (await (await net('https://api.ipify.org?format=json')).json()).ip; } catch (e) { /* 몰라도 됨 */ }
      const via = process.env.NAVER_PROXY_URL ? 'proxy' : 'direct';
      try { await token(); return res.status(200).json({ ok: true, ip, via }); }
      catch (e) { return res.status(200).json({ ok: false, ip, via, code: e.code || '', error: e.message }); }
    }
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const from = day.test(q.from || '') ? q.from : kst(Date.now() - 86400e3), to = day.test(q.to || '') ? q.to : kst(Date.now());
    const byOrder = q.basis !== 'ship';   // 기준: 결제일(기본, 판매관리 결제일과 같음) / 발송일
    const tk = await token();
    // 1) 기간 안에 상태가 바뀐 상품주문번호 모으기 (네이버는 한 번에 24시간까지) — 발송 뒤 배송완료·구매확정으로 바뀐 것도 잡히게 끝은 지금까지
    const ids = new Set();
    let t = new Date(from + 'T00:00:00+09:00').getTime();
    const end = Math.min(Date.now(), new Date(to + 'T00:00:00+09:00').getTime() + 4 * 86400e3);
    while (t < end) {
      const t2 = Math.min(t + 86400e3 - 1, end);
      const iso = (x) => new Date(x + 9 * 3600e3).toISOString().replace('Z', '+09:00');
      let more = null, pages = 0;
      do {
        if (++pages > 40) break;   // 안전장치: 하루 12,000건 넘게는 안 읽음
        const p = new URLSearchParams({ lastChangedFrom: more ? more.moreFrom : iso(t), lastChangedTo: iso(t2), limitCount: '300' });
        if (more && more.moreSequence) p.set('moreSequence', more.moreSequence);
        const j = await call(tk, 'GET', '/v1/pay-order/seller/product-orders/last-changed-statuses?' + p.toString());
        const d = j.data || {};
        (d.lastChangeStatuses || []).forEach((x) => ids.add(String(x.productOrderId)));
        more = d.more && d.more.moreFrom ? d.more : null;
      } while (more);
      t = t2 + 1;
    }
    // 2) 상세 (300개씩)
    const head = ['상품주문번호', byOrder ? '결제일' : '발송처리일', '주문일시', '주문상태', '클레임상태', '배송속성', '상품번호', '상품명', '옵션정보', '수량', '판매자관리코드', '옵션관리코드'];
    const rows = [];
    const list = [...ids];
    for (let i = 0; i < list.length; i += 300) {
      const j = await call(tk, 'POST', '/v1/pay-order/seller/product-orders/query', { productOrderIds: list.slice(i, i + 300) });
      (j.data || []).forEach((x) => {
        const po = x.productOrder || {}, o = x.order || {}, dv = x.delivery || {};
        // 발송일 기준: 이 기간에 발송된 것만 (아직 안 보낸 주문은 보낸 뒤에) · 결제일 기준: 이 기간에 결제된 것 (입금 대기는 뺌)
        const pay = o.paymentDate ? kst(o.paymentDate) : '';
        const day = byOrder ? (po.productOrderStatus === 'PAYMENT_WAITING' ? '' : pay) : (dv.sendDate ? kst(dv.sendDate) : '');
        if (!day || day < from || day > to) return;
        rows.push([String(po.productOrderId || ''), day, o.orderDate ? kst(o.orderDate) : '', STATUS[po.productOrderStatus] || po.productOrderStatus || '', CLAIM[po.claimStatus] || po.claimStatus || '',
          ATTR[po.deliveryAttributeType] || po.deliveryAttributeType || '', String(po.productId || ''), po.productName || '', po.productOption || '', Number(po.quantity) || 0, po.sellerProductCode || '', po.optionManageCode || '']);
      });
    }
    rows.sort((a, b) => a[1].localeCompare(b[1]));
    return res.status(200).json({ ok: true, basis: byOrder ? 'order' : 'ship', from, to, title: '네이버 API', tab: from === to ? from : from + '~' + to, missing: [], values: [head, ...rows] });
  } catch (e) {
    return res.status(200).json({ ok: false, code: e.code || '', error: e.message });
  }
};
module.exports.config = { maxDuration: 60 };
