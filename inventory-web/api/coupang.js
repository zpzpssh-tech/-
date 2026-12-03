// 쿠팡 WING Open API → 판매 목록 (웹판 서버 기능, Vercel). 고정 IP 중계 서버(라이트세일)를 거쳐 접속.
// 키는 Vercel 환경 변수에만 (계정마다 3개):
//   COUPANG_HCK_ACCESS_KEY / COUPANG_HCK_SECRET_KEY / COUPANG_HCK_VENDOR_ID   (휴책)
//   COUPANG_YCU_...   (유큐어)      COUPANG_CPG_...   (올투게더나우)
// GET /api/coupang?test=1                         → 계정별 연결 시험
// GET /api/coupang?from=YYYY-MM-DD&to=YYYY-MM-DD  → 그 기간 '결제일' 기준 판매 (로켓그로스 + 판매자배송), 매출장과 같은 표 모양
// 개인정보(받는 사람·주소·전화)는 돌려주지 않음
const crypto = require('crypto');
const HOST = 'https://api-gateway.coupang.com';
const ACCTS = [
  { id: 'HCK', name: '휴책', loc: '쿠팡 휴책' },
  { id: 'YCU', name: '유큐어', loc: '쿠팡 유큐어' },
  { id: 'CPG', name: '올투게더나우', loc: '' },   // 매출장 방식과 같게: 올투게더나우 그로스도 본사창고
];
let PROXY = null;
const net = (url, opt) => {
  const p = process.env.PROXY_URL || process.env.NAVER_PROXY_URL;
  if (!p) return fetch(url, opt);
  const u = require('undici');
  if (!PROXY) PROXY = new u.ProxyAgent(p);
  return u.fetch(url, Object.assign({}, opt, { dispatcher: PROXY })).catch((e) => {
    throw Object.assign(new Error('고정 IP 중계 서버에 연결하지 못했어요 (' + ((e.cause && e.cause.message) || e.message) + ')'), { code: 'PROXY' });
  });
};
const keys = (a) => ({ ak: process.env[`COUPANG_${a.id}_ACCESS_KEY`], sk: process.env[`COUPANG_${a.id}_SECRET_KEY`], vid: process.env[`COUPANG_${a.id}_VENDOR_ID`] });
// 쿠팡 서명: 시각(UTC yyMMddTHHmmssZ) + 방식 + 경로 + 질의 → HMAC-SHA256 (16진수)
function auth(k, method, path, query) {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  const dt = `${String(d.getUTCFullYear()).slice(2)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  const sig = crypto.createHmac('sha256', k.sk).update(dt + method + path + query).digest('hex');
  return `CEA algorithm=HmacSHA256, access-key=${k.ak}, signed-date=${dt}, signature=${sig}`;
}
async function get(k, path, params) {
  const query = Object.entries(params).filter(([, v]) => v !== undefined && v !== '').map(([a, v]) => `${encodeURIComponent(a)}=${encodeURIComponent(String(v))}`).join('&');
  for (let i = 0; i < 4; i++) {
    const r = await net(HOST + path + (query ? '?' + query : ''), { headers: { Authorization: auth(k, 'GET', path, query), Accept: 'application/json' } });
    if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 800 * (i + 1))); continue; }
    const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch (e) { j = { message: text.slice(0, 200) }; }
    if (!r.ok || String(j.code || '').toUpperCase() === 'ERROR') throw Object.assign(new Error(j.message || ('쿠팡 오류 ' + r.status)), { code: String(j.code || 'HTTP_' + r.status) });
    return j;
  }
  throw Object.assign(new Error('쿠팡이 잠시 바쁩니다. 조금 뒤 다시 시도해 주세요'), { code: 'RATE' });
}
const kst = (t) => new Date(new Date(t).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
const shift = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 86400e3).toISOString().slice(0, 10);
const HEAD = ['상품주문번호', '결제일', '주문상태', '계정', '판매방식', '상품명', '옵션정보', '수량', '위치', '옵션ID'];
const MP_STATUS = { ACCEPT: '결제완료', INSTRUCT: '상품준비중', DEPARTURE: '배송지시', DELIVERING: '배송중', FINAL_DELIVERY: '배송완료', NONE_TRACKING: '업체직송' };

async function rocketGrowth(a, k, from, to, rows, dbg) {
  const path = `/v2/providers/rg_open_api/apis/api/v1/vendors/${k.vid}/rg/orders`;
  let next = '', pages = 0;
  do {
    const j = await get(k, path, { paidDateFrom: from.replace(/-/g, ''), paidDateTo: to.replace(/-/g, ''), nextToken: next });
    (j.data || []).forEach((o) => {
      if (!dbg.rgOrder) dbg.rgOrder = Object.keys(o);
      const day = o.paidAt ? kst(typeof o.paidAt === 'string' && /^\d+$/.test(o.paidAt) ? Number(o.paidAt) : o.paidAt) : '';
      (o.orderItems || []).forEach((it) => {
        if (!dbg.rgItem) dbg.rgItem = Object.keys(it);
        const q = Number(it.salesQuantity) || 0; if (!q || !day) return;
        rows.push([`CPA-${a.id}-${o.orderId}-${it.vendorItemId}`, day, '', a.name, '로켓그로스', String(it.productName || ''), String(it.itemName || it.vendorItemName || ''), String(q), a.loc || '본사창고', String(it.vendorItemId || '')]);
      });
    });
    next = j.nextToken || '';
  } while (next && ++pages < 60);
}
async function marketplace(a, k, from, to, rows, dbg) {
  const path = `/v2/providers/openapi/apis/api/v5/vendors/${k.vid}/ordersheets`;
  const seen = new Set();
  for (const st of Object.keys(MP_STATUS)) {
    let next = '', pages = 0;
    do {
      // 주문일로만 찾을 수 있어서 3일 앞부터 찾고, 결제일이 기간 안인 것만 씀
      const j = await get(k, path, { createdAtFrom: shift(from, -3) + '+09:00', createdAtTo: to + '+09:00', status: st, maxPerPage: 50, nextToken: next });
      (j.data || []).forEach((o) => {
        const day = o.paidAt ? kst(o.paidAt) : ''; if (!day || day < from || day > to) return;
        (o.orderItems || []).forEach((it) => {
          if (!dbg.mpItem) dbg.mpItem = Object.keys(it);
          const key = `CPA-${a.id}-${o.orderId}-${it.vendorItemId}`; if (seen.has(key)) return; seen.add(key);
          const q = Number(it.shippingCount) || 0; if (!q) return;
          rows.push([key, day, MP_STATUS[st], a.name, '판매자배송', String(it.sellerProductName || ''), String(it.sellerProductItemName || it.vendorItemName || ''), String(q), '본사창고', String(it.vendorItemId || '')]);
        });
      });
      next = j.nextToken || '';
    } while (next && ++pages < 60);
  }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  const ready = ACCTS.filter((a) => { const k = keys(a); return k.ak && k.sk && k.vid; });
  try {
    if (q.test) {
      let ip = ''; try { ip = (await (await net('https://api.ipify.org?format=json')).json()).ip; } catch (e) { /* 몰라도 됨 */ }
      const y = kst(Date.now() - 86400e3), out = [];
      for (const a of ACCTS) {
        const k = keys(a);
        if (!(k.ak && k.sk && k.vid)) { out.push({ name: a.name, ok: false, code: 'NO_KEY' }); continue; }
        try { const rows = []; await rocketGrowth(a, k, y, y, rows, {}); out.push({ name: a.name, ok: true, rg: rows.length }); }
        catch (e) { out.push({ name: a.name, ok: false, code: e.code || '', error: e.message }); }
      }
      return res.status(200).json({ ok: out.some((x) => x.ok), ip, accounts: out });
    }
    if (!ready.length) return res.status(200).json({ ok: false, code: 'NO_KEY', error: 'Vercel 환경 변수에 쿠팡 키가 없습니다' });
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const from = day.test(q.from || '') ? q.from : kst(Date.now() - 86400e3), to = day.test(q.to || '') ? q.to : from;
    const rows = [], dbg = {}, errors = [];
    for (const a of ready) {
      const k = keys(a);
      try { await rocketGrowth(a, k, from, to, rows, dbg); } catch (e) { errors.push(`${a.name} 로켓그로스: ${e.message}`); }
      try { await marketplace(a, k, from, to, rows, dbg); } catch (e) { errors.push(`${a.name} 판매자배송: ${e.message}`); }
    }
    rows.sort((x, y) => x[1].localeCompare(y[1]));
    return res.status(200).json({ ok: true, from, to, title: '쿠팡 API', tab: (from === to ? from.slice(5) : from.slice(5) + '~' + to.slice(5)) + ` (${ready.map((a) => a.name).join('·')})`, missing: errors, values: [HEAD, ...rows], fields: dbg });
  } catch (e) {
    return res.status(200).json({ ok: false, code: e.code || '', error: e.message });
  }
};
module.exports.config = { maxDuration: 60 };
