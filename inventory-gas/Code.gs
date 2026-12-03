/**
 * 올투게더나우 재고관리 — 구글 Apps Script 서버 코드
 *
 * 이 파일은 "재고DB" 구글 시트에 붙어서 돌아갑니다.
 * 화면(Index.html)이 여기 있는 함수들을 불러 시트를 읽고 씁니다.
 * 모든 기록은 시트 탭(SKU / 거래처 / 기록 / 연결표 / 업로드)에 한 줄씩 쌓이므로,
 * 프로그램이 없어도 시트만 열면 내용을 그대로 볼 수 있습니다.
 *
 * 열은 항상 "맨 뒤에" 추가합니다. 예전 버전으로 만든 시트도 그대로 쓸 수 있습니다.
 */

/* ---------- 처음 한 번: 시트 탭 만들기 ----------
 * 편집기 위쪽 선택칸에서 'setup'을 고르고 ▶ 실행하세요.
 * (이름 끝에 _ 가 붙은 함수는 내부용이라 선택칸에 나오지 않습니다) */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('SHEET_ID', ss.getId());
  Object.values(TABS).forEach((t) => tab_(ss, t));
  if (!rows_(TABS.PARTNER).length) append_(TABS.PARTNER, DEFAULT_PARTNERS.map((p) => [p[0], p[1], p[2], now_()]));
  try { ensureAutoUpdate_(); } catch (e) { /* 자동 업데이트 예약 실패는 무시 */ }
  return '준비 완료: ' + ss.getName();
}
const TABS = {
  SKU: { name: 'SKU', head: ['코드', '상품명', '부위', '옵션', '안전재고', '리드타임(일)', '사용', '수정일', '기준원가', '소매가', '도매가', '기준원가(USD)'] },
  PARTNER: { name: '거래처', head: ['이름', '기본 단가', '메모', '수정일'] },
  MOVE: { name: '기록', head: ['ID', '날짜', '종류', '위치', 'SKU', '수량', '메모', '묶음ID', '묶음이름', '기록시각', '기록자', '거래처', '단가', '외화단가(USD)', '환율'] },
  MAP: { name: '연결표', head: ['ID', '주문서 상품명·옵션', 'SKU', '배수', '수정일'] },
  RULE: { name: '매칭규칙', head: ['ID', '상품명에 포함', '옵션에 포함', 'SKU', '배수', '메모', '수정일'] },
  MEMO: { name: '메모', head: ['내용', '수정시각', '수정자'] },
  PHOTO: { name: '상품사진', head: ['상품키', '상품명', '사진', '수정시각'] },
  CONF: { name: '설정', head: ['항목', '값', '수정시각'] },
  QUOTE: { name: '견적서', head: ['견적번호', '견적일', '받는 곳', '합계(부가세포함)', '공급가액', '부가세', '내용(JSON)', '작성자', '작성시각'] },
  ORDER: { name: '처리주문', head: ['상품주문번호', '출고일', '파일', '기록시각', '기록묶음'] },   // 기록묶음 = 이 주문으로 생긴 입출고 기록 묶음 (기록을 지우면 같이 지움)
  // 클라우드 PC의 주문 수집 프로그램 → 연결 다리(Bridge)가 채우는 탭. 이 프로그램은 읽기만 함
  API: { name: 'API주문', head: ['상품주문번호', '채널', '계정', '주문일시', '주문상태', '클레임상태', '배송속성', '상품번호', '상품명', '옵션정보', '수량', '판매자관리코드', '옵션관리코드', '수정시각'] },
  UPLOAD: { name: '업로드', head: ['서명', '파일명', '차감수량', '기록시각', '기록자', '기록묶음'] },
};
// 시트에는 사람이 읽기 쉬운 한글로 저장하고, 프로그램 안에서는 코드로 씁니다.
const MOVE_LABEL = {
  order: '발주 등록', inbound: '입고', fassto_out: '파스토 이동(출)', fassto_in: '파스토 이동(입)', cp_out: '쿠팡 이동(출)', cp_in: '쿠팡 이동(입)',
  rocket: '로켓 출고', b2b: '거래처 출고', ship: '개별 출고', nsale: 'N배송 판매', csale: '쿠팡 그로스 판매', return: '반품 입고', loss: '불량·폐기', adjust: '실사 조정',
};
const LOC_LABEL = { hq: '본사창고', fassto: '파스토', hck: '쿠팡 휴책', ycu: '쿠팡 유큐어', coupang: '쿠팡(로켓그로스)', pending: '입고예정' };
// 처음 설치할 때 넣어 두는 판매 채널 (대표님 채널 기준, 시트에서 자유롭게 수정 가능)
const DEFAULT_PARTNERS = [
  ['쿠팡 로켓배송', '도매가', '쿠팡 매입(RKT)'],
  ['네이버 스마트스토어', '소매가', ''],
  ['쿠팡 올투게더나우', '소매가', 'CPG'],
  ['쿠팡 휴책', '소매가', 'HCK'],
  ['쿠팡 유큐어', '소매가', 'YCU'],
  ['도매 거래처', '도매가', '병원·센터 등 B2B'],
];
const rev_ = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const MOVE_CODE = rev_(MOVE_LABEL), LOC_CODE = rev_(LOC_LABEL);

/* ---------- 버전 · 자동 업데이트 ----------
 * 프로그램 안의 [업데이트] 버튼을 누르면 GitHub에 올라간 최신 코드를 받아 이 프로젝트에 덮어쓰고 새 버전으로 배포합니다.
 * (코드를 직접 복사·붙여넣기 할 필요 없음)
 * 처음 한 번: https://script.google.com/home/usersettings 에서 'Google Apps Script API'를 '사용'으로 켜 두어야 합니다. */
const APP_VERSION = '2026-12-03.01';
const UPDATE_SRC = 'https://raw.githubusercontent.com/zpzpssh-tech/-/refs/heads/claude/fervent-wozniak-wow6ha/inventory-gas/';
function updateSrc_() { try { return PropertiesService.getScriptProperties().getProperty('UPDATE_SRC') || UPDATE_SRC; } catch (e) { return UPDATE_SRC; } }
function fetchText_(name) {
  const r = UrlFetchApp.fetch(updateSrc_() + name + '?t=' + Date.now(), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error(name + ' 파일을 받지 못했습니다 (' + r.getResponseCode() + ')');
  return r.getContentText('UTF-8');
}
/** 새 버전이 있는지 확인 (화면이 켜질 때 한 번, 10분 동안은 기억해 둔 결과를 씀) */
function checkUpdate(force) {
  if (loaderMode_()) return { current: APP_VERSION, latest: APP_VERSION, notes: '', available: false, loader: true };   // 로더는 항상 최신
  const cache = CacheService.getScriptCache();
  let latest = force ? null : cache.get('latestVersion');
  let notes = force ? null : cache.get('latestNotes');
  if (!latest) {
    const code = fetchText_('Code.gs');
    latest = (code.match(/const APP_VERSION = '([^']+)'/) || [])[1] || '';
    try { notes = fetchText_('CHANGELOG.txt').split(/\r?\n/).filter((l) => l.trim()).slice(0, 8).join('\n'); } catch (e) { notes = ''; }
    cache.put('latestVersion', latest, 600); cache.put('latestNotes', notes || '', 600);   // 10분만 기억 (새 버전을 빨리 알아채도록)
  }
  return { current: APP_VERSION, latest: latest, notes: notes || '', available: !!latest && latest > APP_VERSION };
}
/** 열려 있는 화면이 30초마다 물어봄: GitHub의 최신 버전과 지금 돌고 있는 버전.
 * 로더로 돌 때 새 버전이 보이면 로더의 '최근에 확인함' 표시를 지워서 다음 실행부터 새 코드를 쓰게 함 */
function latestVersion() {
  const c = CacheService.getScriptCache();
  let v = c.get('gh:ver');
  if (!v) {
    try { v = (fetchText_('Code.gs').match(/const APP_VERSION = '([^']+)'/) || [])[1] || APP_VERSION; } catch (e) { v = APP_VERSION; }
    c.put('gh:ver', v, 20);   // 20초만 기억 → 새 버전을 거의 바로 알아챔
  }
  if (loaderMode_()) {
    // 로더: 화면을 열 때(doGet) GitHub에서 받느라 느려지지 않도록, 새 버전은 여기(뒤에서 30초마다 묻는 길)에서 미리 받아 기억해 둠
    if (v !== APP_VERSION) {
      try {
        const fresh = typeof L_fetch === 'function' ? L_fetch() : null, fv = fresh && ((fresh['Code.gs'].match(/const APP_VERSION = '([^']+)'/) || [])[1] || '');
        if (fresh && fv === v) { L_toCache(c, fresh); c.put('L:fresh', v, 21600); try { L_backup(fresh, v); } catch (e) { /* 백업 실패 무시 */ } }
        else c.remove('L:fresh');
      } catch (e) { c.remove('L:fresh'); }
    } else c.put('L:fresh', v, 21600);   // 최신이면 6시간 동안 다시 받지 않음 → 화면이 바로 뜸
  }
  return { running: APP_VERSION, latest: v, loader: loaderMode_() };
}
/** [업데이트] 버튼: GitHub의 최신 프로그램을 지금 바로 받아 둠 (로더) → 화면이 다시 열리면 새 버전 */
function updateNow() {
  const c = CacheService.getScriptCache();
  c.remove('gh:ver');
  let latest = APP_VERSION;
  try { latest = (fetchText_('Code.gs').match(/const APP_VERSION = '([^']+)'/) || [])[1] || APP_VERSION; } catch (e) { throw new Error('GitHub에서 최신 버전을 확인하지 못했습니다: ' + (e.message || e)); }
  if (!loaderMode_()) return { running: APP_VERSION, latest, ready: latest === APP_VERSION, loader: false };
  if (latest !== APP_VERSION) {
    const fresh = L_fetch(), fv = fresh && ((fresh['Code.gs'].match(/const APP_VERSION = '([^']+)'/) || [])[1] || '');
    if (!fresh) throw new Error('최신 프로그램을 받지 못했습니다. 잠시 후 다시 눌러 주세요.');
    L_toCache(c, fresh); c.put('L:fresh', fv, 21600); latest = fv;
    try { L_backup(fresh, fv); } catch (e) { /* 백업 실패 무시 */ }
  } else c.put('L:fresh', latest, 21600);
  c.put('gh:ver', latest, 20);
  return { running: APP_VERSION, latest, ready: true, loader: true };
}
function scriptApi_(method, path, body) {
  const r = UrlFetchApp.fetch('https://script.googleapis.com/v1/projects/' + ScriptApp.getScriptId() + path, {
    method: method, contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, payload: body ? JSON.stringify(body) : undefined,
  });
  const code = r.getResponseCode(), text = r.getContentText();
  if (code >= 300) {
    if (/has not (been used|enabled)|SERVICE_DISABLED|usersettings/i.test(text)) throw new Error('Apps Script API가 꺼져 있습니다. script.google.com/home/usersettings 에서 "Google Apps Script API"를 사용으로 켜고 몇 분 뒤 다시 눌러 주세요. [' + text.replace(/\s+/g, ' ').slice(0, 220) + ']');
    if (/insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(text)) throw new Error('업데이트 권한(scope)이 아직 승인되지 않았습니다. Apps Script 편집기에서 함수 목록의 applyUpdate 를 한 번 ▶실행하고 권한을 허용해 주세요.');
    if (code === 403) throw new Error('업데이트 권한이 없습니다 (' + Session.getActiveUser().getEmail() + '). 프로그램을 만든 계정으로 열었는지 확인하거나, Apps Script 편집기에서 applyUpdate 를 ▶실행해 주세요. [' + text.replace(/\s+/g, ' ').slice(0, 160) + ']');
    throw new Error('업데이트 실패 (' + code + '): ' + text.slice(0, 200));
  }
  return text ? JSON.parse(text) : {};
}
/** 업데이트: 최신 코드 받기 → 프로젝트에 덮어쓰기 → 새 버전 → 지금 쓰는 웹앱 주소(배포)를 새 버전으로 */
function applyUpdate() {
  // 예전에 일부 권한만 허용했으면 여기서 허용 창을 다시 띄움 (편집기 실행 시)
  try { ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, ['https://www.googleapis.com/auth/script.projects', 'https://www.googleapis.com/auth/script.deployments']); } catch (e) { if (!/requireScopes is not a function/.test(String(e))) throw e; }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('다른 업데이트가 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    const code = fetchText_('Code.gs'), html = fetchText_('Index.html'), manifest = fetchText_('appsscript.json');
    const latest = (code.match(/const APP_VERSION = '([^']+)'/) || [])[1] || '';
    if (!latest || html.indexOf('</html>') < 0) throw new Error('받은 파일이 완전하지 않습니다. 잠시 후 다시 시도해 주세요.');
    JSON.parse(manifest);
    scriptApi_('put', '/content', { files: [
      { name: 'appsscript', type: 'JSON', source: manifest },
      { name: 'Code', type: 'SERVER_JS', source: code },
      { name: 'Index', type: 'HTML', source: html },
    ] });
    const ver = scriptApi_('post', '/versions', { description: '자동 업데이트 ' + latest });
    const deps = (scriptApi_('get', '/deployments').deployments || []).filter((d) => d.deploymentConfig && d.deploymentConfig.versionNumber && (d.entryPoints || []).some((e) => e.entryPointType === 'WEB_APP'));
    deps.forEach((d) => scriptApi_('put', '/deployments/' + d.deploymentId, { deploymentConfig: { scriptId: ScriptApp.getScriptId(), versionNumber: ver.versionNumber, manifestFileName: 'appsscript', description: '자동 업데이트 ' + latest } }));
    CacheService.getScriptCache().remove('latestVersion');
    try { ensureAutoUpdate_(); } catch (e) { /* 자동 업데이트 예약 실패는 무시 */ }
    return { ok: true, version: latest, versionNumber: ver.versionNumber, deployments: deps.length };
  } finally { lock.releaseLock(); }
}

/** 자동 업데이트: 매일 새벽 4시에 새 버전이 있으면 알아서 바꿔 끼움 (버튼 누를 필요 없음) */
function autoUpdateTrigger() {
  try {
    const c = checkUpdate(true);
    if (c.available) { const r = applyUpdate(); saveConf({ autoUpdateLog: JSON.stringify({ at: now_(), from: c.current, to: r.version }) }); }
  } catch (e) { try { saveConf({ autoUpdateLog: JSON.stringify({ at: now_(), error: String((e && e.message) || e) }) }); } catch (e2) { /* 무시 */ } }
}
function ensureAutoUpdate_() {
  if (loaderMode_()) return;   // 로더가 알아서 최신 버전을 받으므로 예약 필요 없음
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'autoUpdateTrigger')) ScriptApp.newTrigger('autoUpdateTrigger').timeBased().everyDays(1).atHour(4).create();
}

/* ---------- 웹페이지 열기 ---------- */
/** 한 번만 하는 상품 합치기: 예전 코드의 기록·연결·규칙을 새 코드로 옮기고 예전 상품은 지움 (재고 수량은 합쳐짐) */
const SKU_MERGES = [{ id: 'SH01', to: 'SH01', from: ['SH01-L', 'SH01-R'], option: '', why: '어깨보호대는 좌우 구분 없음' }];
function mergeSkus_() {
  const P = PropertiesService.getScriptProperties();
  SKU_MERGES.forEach((m) => {
    if (P.getProperty('MERGED_' + m.id)) return;
    withLock_(() => {
      const vals = rows_(TABS.SKU), up = (r) => str_(r[0]).toUpperCase();
      const has = vals.map(up), olds = m.from.filter((c) => has.includes(c));
      if (olds.length) {
        const sh = tab_(book_(), TABS.SKU);
        if (!has.includes(m.to)) {   // 첫 번째 예전 상품을 새 코드로 바꿔서 남김 (상품명·사진·가격 유지)
          const i = has.indexOf(olds[0]), o = vals[i].slice();
          o[0] = m.to; o[3] = m.option; o[7] = now_();
          putRow_(TABS.SKU, i, o);
        }
        [[TABS.MOVE, 5], [TABS.MAP, 3], [TABS.RULE, 4]].forEach(([t, col]) => {
          const tsh = tab_(book_(), t), n = tsh.getLastRow() - 1;
          if (n < 1) return;
          const rng = tsh.getRange(2, col, n, 1), v = rng.getValues();
          let changed = false;
          v.forEach((r) => { if (m.from.includes(String(r[0]).trim().toUpperCase())) { r[0] = m.to; changed = true; } });
          if (changed) rng.setValues(v);
        });
        const now = rows_(TABS.SKU);
        for (let i = now.length - 1; i >= 0; i--) if (m.from.includes(up(now[i]))) delRow_(sh, i + 2);
      }
      P.setProperty('MERGED_' + m.id, now_());
    });
  });
}
/** 한 번만 하는 상품 나누기: 좌·우가 다른 상품을 왼쪽(-LT)·오른쪽(-RT) SKU로 나눔.
 * 예전 상품은 '사용 안 함'으로 숨기고(기록은 그대로), 연결표·매칭규칙은 글자에 왼/오/양쪽이 있으면 새 SKU로 바꾸고 아니면 지움.
 * 재고 수량은 새 실사 파일로 넣음 (예전 상품 재고는 그 파일에서 0으로 맞춤) */
const SKU_SPLITS = ['KN06', 'KN07', 'KN13-BK-S', 'KN13-BK-M', 'KN13-BK-L', 'KN13-IV-S', 'KN13-IV-M', 'KN13-IV-L', 'AN01-M', 'AN01-L'];
function splitSkus_() {
  const P = PropertiesService.getScriptProperties();
  if (P.getProperty('SPLIT_LR_1')) return;
  withLock_(() => {
    const vals = rows_(TABS.SKU), up = (r) => str_(r[0]).toUpperCase(), have = new Set(vals.map(up));
    const olds = SKU_SPLITS.filter((c) => have.has(c));
    if (olds.length) {
      const add = [];
      olds.forEach((c) => {
        const i = vals.findIndex((r) => up(r) === c), o = vals[i];
        [['LT', '왼쪽'], ['RT', '오른쪽']].forEach(([suf, side]) => {
          const code = c + '-' + suf;
          if (have.has(code)) return;
          const n = o.slice(); while (n.length < 12) n.push('');
          n[0] = code; n[3] = (str_(o[3]) + ' ' + side).trim(); n[6] = 'Y'; n[7] = now_();
          add.push(n); have.add(code);
        });
        const keep = o.slice(); keep[6] = 'N'; keep[7] = now_(); putRow_(TABS.SKU, i, keep);   // 예전 상품은 숨김
      });
      if (add.length) append_(TABS.SKU, add);
      // 연결표(주문서 글자 → SKU)와 매칭 규칙: 글자에 왼/오/양쪽이 있으면 새 SKU로
      const conv = (sku, text, mult) => {
        const c = String(sku).trim().toUpperCase(); if (olds.indexOf(c) < 0) return null;
        if (/왼|좌측|좌:|: ?좌$/.test(text) && !/양쪽/.test(text)) return { sku: c + '-LT', mult: 1 };
        if (/오른|우측/.test(text) && !/양쪽/.test(text)) return { sku: c + '-RT', mult: 1 };
        if (/양쪽|1set/i.test(text) || mult >= 2) return { sku: c + '-LT+' + c + '-RT', mult: Math.max(1, Math.round(mult / 2)) };
        return 'drop';
      };
      [[TABS.MAP, 1, 2, 3], [TABS.RULE, -1, 3, 4]].forEach(([t, textCol, skuCol, multCol]) => {
        const sh = tab_(book_(), t), rows = rows_(t);
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i], text = textCol >= 0 ? str_(r[textCol]) : str_(r[1]) + ' ' + str_(r[2]);
          const c = conv(r[skuCol], text, num_(r[multCol]) || 1);
          if (!c) continue;
          if (c === 'drop') { delRow_(sh, i + 2); continue; }
          sh.getRange(i + 2, skuCol + 1, 1, 2).setValues([[c.sku, c.mult]]);
          if (t === TABS.RULE) { const memo = str_(r[5]); if (!/배수고정/.test(memo)) sh.getRange(i + 2, 6).setValue(('배수고정 ' + memo).trim()); }
        }
      });
    }
    P.setProperty('SPLIT_LR_1', now_());
  });
}
/** 한 번만: 포장 단위가 다른 상품 나누기 (TFCC WR01 → 1p 포장 WR01-1P · 2p 포장 WR01-2P). 예전 상품은 숨김(기록 그대로).
 * 연결표·매칭규칙은 글자에 2p/양쪽/2개면 2P(1세트), 1p/한쪽/1개면 1P로 바꾸고, 알 수 없으면 지움. 수량은 보정 파일로 넣음 */
const SKU_PACKS = [{ from: 'WR01', to: [['WR01-1P', '1p', /1\s*p|한쪽|1\s*개|1\s*세트/i], ['WR01-2P', '2p', /2\s*p|양쪽|2\s*개|2\s*세트/i]] }];
/** 본사창고는 낱개(1p)로만 셈: 본사에서 나가는 2p 세트는 1p 2개로 뺌 (판매·이동 모두. 실사 조정은 그대로) */
const HQ_AS = { 'WR01-2P': ['WR01-1P', 2] };
const hqAs_ = (sku) => { sku = String(sku || '').toUpperCase(); return HQ_AS[sku] || (/-2P$/.test(sku) ? [sku.replace(/-2P$/, '-1P'), 2] : null); };   // 본사창고는 낱개(1p)로만 셈
function hqPack_(m) {
  const a = m && m.loc === 'hq' && m.type !== 'adjust' && hqAs_(m.sku);
  if (!a) return m;
  return Object.assign({}, m, { sku: a[0], qty: Number(m.qty) * a[1], price: Number(m.price) ? Number(m.price) / a[1] : m.price, usd: Number(m.usd) ? Number(m.usd) / a[1] : m.usd, memo: ((m.memo ? m.memo + ' · ' : '') + m.sku + ' ' + Math.abs(Number(m.qty)) + '세트 → ' + a[0] + ' ' + Math.abs(Number(m.qty) * a[1]) + '개 (본사는 1p로 셈)').slice(0, 300) });
}
/** 예전에 본사창고에서 2p로 빠진 기록을 1p×2로 바꿈 (한 번만) */
function hqPackFix_() {
  const P = PropertiesService.getScriptProperties();
  if (P.getProperty('HQ_PACK_1')) return;
  withLock_(() => {
    const sh = tab_(book_(), TABS.MOVE), vals = rows_(TABS.MOVE);
    vals.forEach((r, i) => {
      const a = HQ_AS[str_(r[4]).toUpperCase()];
      if (!a || str_(r[3]) !== LOC_LABEL.hq || str_(r[2]) === MOVE_LABEL.adjust) return;
      const m = hqPack_({ loc: 'hq', type: 'x', sku: str_(r[4]), qty: num_(r[5]), memo: str_(r[6]) });
      sh.getRange(i + 2, 5, 1, 3).setValues([[m.sku, m.qty, m.memo]]);
    });
    P.setProperty('HQ_PACK_1', now_());
  });
}
/** 2차 1p·2p 나누기 (12/2): 포장이 1p·2p 따로 있는 상품. 예전 상품은 숨기고, 연결표·매칭규칙은 배수 2 → 2P, 1 → 1P 로 바꿈.
 * 재고: 예전 상품에 남은 수량은 모두 1P(낱개)로 옮김 (packMove_). 파스토·쿠팡의 2p 세트 수는 보정 엑셀로 따로 맞춤 */
const PACK2 = ['KN01-BK', 'KN01-BL', 'KN01-RD', 'EL01-BK', 'EL01-BL', 'EL01-RD', 'KN05-S', 'KN05-M', 'KN05-L', 'KN05-XL', 'KN02', 'EL03', 'WR04', 'SH01'];
function splitPack2_() {
  const P = PropertiesService.getScriptProperties();
  if (P.getProperty('SPLIT_PACK_2')) return;
  withLock_(() => {
    const vals = rows_(TABS.SKU), up = (r) => str_(r[0]).toUpperCase(), have = new Set(vals.map(up)), add = [], base = new Set(PACK2);
    PACK2.forEach((code) => {
      const i = vals.findIndex((r) => up(r) === code); if (i < 0) return;
      const o = vals[i];
      [['-1P', '1p'], ['-2P', '2p']].forEach(([suf, lab]) => { if (have.has(code + suf)) return; const n = o.slice(); while (n.length < 12) n.push(''); n[0] = code + suf; n[3] = (str_(o[3]) ? str_(o[3]) + ' ' : '') + lab; n[6] = 'Y'; n[7] = now_(); add.push(n); have.add(code + suf); });
      const keep = o.slice(); keep[6] = 'N'; keep[7] = now_(); putRow_(TABS.SKU, i, keep);
    });
    if (add.length) append_(TABS.SKU, add);
    // 연결표(3: SKU, 4: 배수) · 매칭규칙(4: SKU, 5: 배수, 6: 메모)
    [[TABS.MAP, 2, 3], [TABS.RULE, 3, 4]].forEach(([t, skuCol, multCol]) => {
      const sh = tab_(book_(), t), rows = rows_(t);
      rows.forEach((r, k) => {
        const sk = str_(r[skuCol]).toUpperCase(); if (!base.has(sk)) return;
        const mult = num_(r[multCol]) || 1, to = mult === 2 ? sk + '-2P' : sk + '-1P', nm = mult === 2 || mult === 1 ? 1 : mult;
        sh.getRange(k + 2, skuCol + 1, 1, 2).setValues([[to, nm]]);
        if (t === TABS.RULE && !/배수고정/.test(str_(r[5]))) sh.getRange(k + 2, 6).setValue(('배수고정 ' + str_(r[5])).trim());
      });
    });
    P.setProperty('SPLIT_PACK_2', now_());
  });
}
/** 숨긴 예전 상품(PACK2)에 남은 수량 → 같은 창고의 1P(낱개)로 옮김. 화면을 열 때·뒤에서 정리할 때 (예전 규칙으로 들어온 기록도 정리) */
function packMove_() {
  if (!PropertiesService.getScriptProperties().getProperty('SPLIT_PACK_2')) return;
  const base = new Set(PACK2), bal = {}, last = {};
  rows_(TABS.MOVE).forEach((r) => { const sk = str_(r[4]).toUpperCase(), loc = LOC_CODE[str_(r[3])] || ''; if (!base.has(sk) || !loc || loc === 'pending') return; const k = sk + '|' + loc, d = str_(r[1]).slice(0, 10); bal[k] = (bal[k] || 0) + num_(r[5]); if (d && (!last[k] || d > last[k])) last[k] = d; });
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'), list = [];
  // 날짜 = 그 창고에서 예전 상품의 마지막 기록 날 (보정 엑셀의 기준일 계산이 언제 올려도 맞도록)
  Object.keys(bal).forEach((k) => { const q = Math.round(bal[k]); if (!q) return; const [sk, loc] = k.split('|'), day = last[k] || today; list.push({ date: day, type: 'adjust', loc, sku: sk, qty: -q, memo: `1p·2p로 나눔: ${sk} → ${sk}-1P (낱개)` }, { date: day, type: 'adjust', loc, sku: sk + '-1P', qty: q, memo: `1p·2p로 나눔: ${sk} → ${sk}-1P (낱개)` }); });
  if (list.length) withLock_(() => append_(TABS.MOVE, moveRows_(list, '1p·2p 나누기')));
}
/** 크기 나누기 (12/2): 찜질팩 AC09 → AC09-S(작은 사이즈) · AC09-L(큰 사이즈). 지금 재고는 모두 작은 사이즈.
 * 연결표·매칭규칙의 AC09 → '큰·대형'이 적혀 있으면 AC09-L, 아니면 AC09-S. 예전 AC09 재고는 같은 창고의 AC09-S로 옮김 */
const SIZE_SPLITS = [{ from: 'AC09', small: 'AC09-S', large: 'AC09-L', sOpt: '작은 사이즈', lOpt: '큰 사이즈', bigRe: /큰|대형|빅|large/i }];
function splitSize_() {
  const P = PropertiesService.getScriptProperties();
  if (P.getProperty('SPLIT_SIZE_1')) return;
  withLock_(() => {
    const vals = rows_(TABS.SKU), up = (r) => str_(r[0]).toUpperCase(), have = new Set(vals.map(up)), add = [];
    SIZE_SPLITS.forEach((sp) => {
      const i = vals.findIndex((r) => up(r) === sp.from); if (i < 0) return;
      const o = vals[i];
      [[sp.small, sp.sOpt], [sp.large, sp.lOpt]].forEach(([code, opt]) => { if (have.has(code)) return; const n = o.slice(); while (n.length < 12) n.push(''); n[0] = code; n[3] = opt; n[6] = 'Y'; n[7] = now_(); add.push(n); have.add(code); });
      const keep = o.slice(); keep[6] = 'N'; keep[7] = now_(); putRow_(TABS.SKU, i, keep);
      [[TABS.MAP, 2, (r) => str_(r[1])], [TABS.RULE, 3, (r) => str_(r[1]) + ' ' + str_(r[2])]].forEach(([t, skuCol, text]) => {
        const sh = tab_(book_(), t);
        rows_(t).forEach((r, k) => { if (str_(r[skuCol]).toUpperCase() === sp.from) sh.getRange(k + 2, skuCol + 1).setValue(sp.bigRe.test(text(r)) ? sp.large : sp.small); });
      });
    });
    if (add.length) append_(TABS.SKU, add);
    P.setProperty('SPLIT_SIZE_1', now_());
  });
}
/** 크기로 나눈 예전 상품(AC09)에 남은 수량 → 같은 창고의 작은 사이즈로 옮김 */
function sizeMove_() {
  if (!PropertiesService.getScriptProperties().getProperty('SPLIT_SIZE_1')) return;
  const to = new Map(SIZE_SPLITS.map((sp) => [sp.from, sp.small])), bal = {}, last = {};
  rows_(TABS.MOVE).forEach((r) => { const sk = str_(r[4]).toUpperCase(), loc = LOC_CODE[str_(r[3])] || ''; if (!to.has(sk) || !loc || loc === 'pending') return; const k = sk + '|' + loc, d = str_(r[1]).slice(0, 10); bal[k] = (bal[k] || 0) + num_(r[5]); if (d && (!last[k] || d > last[k])) last[k] = d; });
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'), list = [];
  Object.keys(bal).forEach((k) => { const q = Math.round(bal[k]); if (!q) return; const [sk, loc] = k.split('|'), day = last[k] || today, dst = to.get(sk); list.push({ date: day, type: 'adjust', loc, sku: sk, qty: -q, memo: `크기 나눔: ${sk} → ${dst} (지금 재고는 작은 사이즈)` }, { date: day, type: 'adjust', loc, sku: dst, qty: q, memo: `크기 나눔: ${sk} → ${dst} (지금 재고는 작은 사이즈)` }); });
  if (list.length) withLock_(() => append_(TABS.MOVE, moveRows_(list, '크기 나누기')));
}
/** 1p·2p로 나눈 예전 상품(WR01)에 남은 숫자를 0으로 정리 (한 번만).
 * 1p·2p 재고는 이미 판매를 뺀 숫자로 맞춰 넣었으므로, 예전 상품에 남은 판매 기록(-)은 겹치는 것 → 실사 조정으로 0 */
function packResidue_() {
  const P = PropertiesService.getScriptProperties();
  if (P.getProperty('PACK_RESIDUE_1') || !P.getProperty('SPLIT_PACK_1')) return;
  withLock_(() => {
    const olds = new Set(SKU_PACKS.map((sp) => sp.from)), bal = {};
    rows_(TABS.MOVE).forEach((r) => {
      const sku = str_(r[4]).toUpperCase(), loc = LOC_CODE[str_(r[3])] || '';
      if (!olds.has(sku) || !loc || loc === 'pending') return;
      const k = sku + '|' + loc; bal[k] = (bal[k] || 0) + num_(r[5]);
    });
    const day = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'), list = [];
    Object.keys(bal).forEach((k) => { if (Math.round(bal[k])) { const [sku, loc] = k.split('|'); list.push({ date: day, type: 'adjust', loc: loc, sku: sku, qty: -bal[k], memo: '1p·2p로 나눈 예전 ' + sku + ' 정리 (판매는 1p·2p 재고에 이미 반영됨)' }); } });
    if (list.length) append_(TABS.MOVE, moveRows_(list, '예전 상품 정리'));
    P.setProperty('PACK_RESIDUE_1', now_());
  });
}
function splitPackSkus_() {
  const P = PropertiesService.getScriptProperties();
  if (P.getProperty('SPLIT_PACK_1')) return;
  withLock_(() => {
    const vals = rows_(TABS.SKU), up = (r) => str_(r[0]).toUpperCase(), have = new Set(vals.map(up));
    SKU_PACKS.forEach((sp) => {
      if (!have.has(sp.from)) return;
      const i = vals.findIndex((r) => up(r) === sp.from), o = vals[i], add = [];
      sp.to.forEach(([code, opt]) => { if (have.has(code)) return; const n = o.slice(); while (n.length < 12) n.push(''); n[0] = code; n[3] = opt; n[6] = 'Y'; n[7] = now_(); add.push(n); have.add(code); });
      const keep = o.slice(); keep[6] = 'N'; keep[7] = now_(); putRow_(TABS.SKU, i, keep);
      if (add.length) append_(TABS.SKU, add);
      const pick = (text) => { const two = sp.to.find((t) => /2P$/.test(t[0])), one = sp.to.find((t) => /1P$/.test(t[0])); return two[2].test(text) ? two[0] : one[2].test(text) ? one[0] : ''; };
      [[TABS.MAP, 1, 2, 3], [TABS.RULE, -1, 3, 4]].forEach(([t, textCol, skuCol, multCol]) => {
        const sh = tab_(book_(), t), rows = rows_(t), del = [];
        for (let k = rows.length - 1; k >= 0; k--) {
          const r = rows[k]; if (str_(r[skuCol]).toUpperCase() !== sp.from) continue;
          const to = pick(textCol >= 0 ? str_(r[textCol]) : str_(r[1]) + ' ' + str_(r[2]));
          if (!to) { del.push(k + 2); continue; }
          sh.getRange(k + 2, skuCol + 1, 1, 2).setValues([[to, 1]]);
          if (t === TABS.RULE && !/배수고정/.test(str_(r[5]))) sh.getRange(k + 2, 6).setValue(('배수고정 ' + str_(r[5])).trim());
        }
        delRows_(sh, del);
      });
    });
    P.setProperty('SPLIT_PACK_1', now_());
  });
}
/** 로더(자동 최신 버전)로 돌고 있는지: 로더가 L_html 함수를 갖고 있음 */
function loaderMode_() { return typeof L_html === 'function'; }
/** 화면이 부르는 모든 기능의 입구 (로더로 돌 때도, 코드를 직접 붙였을 때도 똑같이 동작) */
function rpc(fn, args) {
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(String(fn))) throw new Error('알 수 없는 기능: ' + fn);
  const f = eval(fn);
  if (typeof f !== 'function') throw new Error('알 수 없는 기능: ' + fn);
  return f.apply(null, args || []);
}
/** 한 번만 하는 정리(상품 합치기·나누기 등). 다 끝나면 MAINT_VER를 적어 두고, 다음부터는 속성 하나만 보고 바로 넘어감 (화면이 빨리 뜨게).
 * 새 정리 작업을 추가하면 MAINT_VER 값을 바꿀 것 */
const MAINT_VER = '2026-12-02b';
function maintain_() {
  const P = PropertiesService.getScriptProperties();
  if (P.getProperty('MAINT_VER') === MAINT_VER) return;
  let ok = true;
  [mergeSkus_, splitSkus_, splitPackSkus_, hqPackFix_, packResidue_, splitPack2_, packMove_, splitSize_, sizeMove_].forEach((f) => { try { f(); } catch (e) { ok = false; } });
  try { ['EC_COM', 'EC_USER', 'EC_KEY', 'EC_TEST'].forEach((k) => { if (P.getProperty(k) !== null) P.deleteProperty(k); }); } catch (e) { /* 이카운트 자동 연동 없앰 → 저장해 둔 키 지움 */ }
  if (ok) P.setProperty('MAINT_VER', MAINT_VER);
}
/* ---------- 웹판 연결 ('자동 처리 담당') ----------
 * 구글 프로그램 주소 끝에 ?web=connect 를 붙여 열면 연결 화면. 연결하면 이 구글 프로그램은 화면 대신
 * 5분마다 웹판 데이터베이스의 설정을 보고 네이버·쿠팡 자동 출고, 중국 발주서 자동 입고를 대신 해 줌.
 * 웹판에서 [지금 실행]을 누르면 설정(conf)에 runReq 를 남기고, 여기서 다음 차례(최대 5분)에 처리 → runResult */
function connectWeb(url, key) {
  url = String(url || '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, ''); key = String(key || '').trim();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) throw new Error('주소는 https://xxxx.supabase.co 모양이어야 합니다 (Supabase → Project Settings → API 의 Project URL).');
  if (key.length < 20) throw new Error('공개 키(publishable 또는 anon)를 넣어 주세요.');
  if (/^sb_secret_|service_role/.test(key)) throw new Error('비밀 키(secret/service_role)는 넣지 마세요. 공개 키(publishable)만 넣으면 됩니다.');
  const P = PropertiesService.getScriptProperties();
  P.setProperties({ SB_URL: url, SB_KEY: key, STORE: 'supabase' }); SB_ON = null;
  try { sbReq_('get', 'conf?select=key&limit=1'); }
  catch (e) { P.deleteProperty('STORE'); SB_ON = null; throw new Error('웹판 데이터베이스에 연결하지 못했습니다: ' + (e && e.message || e)); }
  saveConf({ gasUrl: appUrl_(), bridgeAt: now_() });
  syncAutoTriggers_();
  return webStatus();
}
function disconnectWeb() {
  PropertiesService.getScriptProperties().deleteProperty('STORE'); SB_ON = null;
  try { syncAutoTriggers_(); } catch (e) { /* 시트 설정으로 예약 다시 맞추기 실패해도 연결은 끊김 */ }
  return { on: false };
}
function webStatus() {
  if (!sbOn_()) return { on: false };
  const c = confMap_(), j = (v) => { try { return v ? JSON.parse(v) : null; } catch (e) { return null; } };
  return { on: true, url: PropertiesService.getScriptProperties().getProperty('SB_URL'), webUrl: c.webUrl || '', tick: c.bridgeTick || '',
    naver: c.naverAuto === 'on', coupang: c.coupangAuto === 'on', po: c.poAuto === 'on',
    logs: { naver: j(c.naverAutoLog), coupang: j(c.coupangAutoLog), po: j(c.poAutoLog), run: j(c.runResult) } };
}
/** 웹판의 [지금 실행] 요청 처리 (한 요청은 한 번만) */
function runWebReq_(c, onlyId) {
  let q = null; try { q = c.runReq ? JSON.parse(c.runReq) : null; } catch (e) { q = null; }
  if (!q || !q.id || c.runDone === q.id || (onlyId && onlyId !== q.id)) return null;
  saveConf({ runDone: q.id });   // 먼저 표시 (오래 걸려도 두 번 안 돌게)
  let out;
  try {
    const res = q.kind === 'po' ? autoPoInbound_() : autoNaverShip_({ kind: q.kind === 'coupang' ? 'coupang' : '', from: q.from || '', to: q.to || '' });
    out = { id: q.id, at: now_(), kind: q.kind, res };
  } catch (e) { out = { id: q.id, at: now_(), kind: q.kind, error: String(e && e.message || e) }; }
  saveConf({ runResult: JSON.stringify(out) });
  return out;
}
const esc_ = (v) => String(v === null || v === undefined ? '' : v).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
function webPage_(e) {
  const p = (e && e.parameter) || {};
  if (p.run && sbOn_()) {   // 웹판이 바로 실행을 부탁할 때 (요청 번호가 맞을 때만)
    let r = null; try { r = runWebReq_(confMap_(), String(p.run)); } catch (err) { r = { error: String(err && err.message || err) }; }
    return ContentService.createTextOutput(JSON.stringify(r || { skip: true })).setMimeType(ContentService.MimeType.JSON);
  }
  const st = (() => { try { return webStatus(); } catch (err) { return { on: true, error: String(err && err.message || err) }; } })();
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
body{font-family:-apple-system,'Malgun Gothic',sans-serif;background:#f5f6f8;margin:0;padding:24px 16px;color:#222}.box{max-width:560px;margin:0 auto;background:#fff;border-radius:14px;padding:22px;box-shadow:0 2px 10px #0001}
h2{margin:0 0 6px;font-size:20px}p{line-height:1.6;color:#555;font-size:14px}label{display:block;font-size:13px;font-weight:600;margin:14px 0 4px}input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #ccd;border-radius:8px;font-size:14px}
button{margin-top:16px;padding:11px 18px;border:0;border-radius:9px;background:#2f6fed;color:#fff;font-size:15px;font-weight:600;cursor:pointer}button.gray{background:#888}.ok{color:#178a3c;font-weight:700}.err{color:#c0392b;white-space:pre-wrap}
li{font-size:14px;line-height:1.7}a.big{display:inline-block;margin-top:10px;padding:10px 16px;background:#178a3c;color:#fff;border-radius:9px;text-decoration:none;font-weight:600}</style></head><body><div class="box">
${st.on ? `<h2>✅ 웹판과 연결됨</h2><p>이 구글 프로그램은 이제 <b>자동 처리 담당</b>이에요. 5분마다 웹판 설정을 보고 아래 일을 대신 합니다. 재고 보기·입출고는 웹판에서 하세요.</p>
<ul><li>네이버 자동 출고: ${st.naver ? '<span class="ok">켜짐</span>' : '꺼짐'}</li><li>쿠팡 자동 출고: ${st.coupang ? '<span class="ok">켜짐</span>' : '꺼짐'}</li><li>중국 발주서 자동 입고: ${st.po ? '<span class="ok">켜짐</span>' : '꺼짐'}</li><li>마지막 확인: ${esc_(st.tick || '아직 없음 (5분 안에 첫 확인)')}</li></ul>
${st.error ? `<p class="err">${esc_(st.error)}</p>` : ''}${st.webUrl ? `<a class="big" href="${esc_(st.webUrl)}" target="_blank">웹판 열기</a>` : ''}
<p style="margin-top:22px;font-size:12px">켜고 끄기는 웹판의 엑셀 입출고 화면에서 합니다. 예전 구글 시트 방식으로 되돌리려면 → <button class="gray" onclick="dis()">연결 끊기</button></p>`
    : `<h2>웹판 연결하기</h2><p>Supabase 주소와 <b>공개 키(publishable)</b>를 넣으면, 이 구글 프로그램이 자동 출고·입고를 웹판 데이터베이스에 바로 기록합니다.<br>찾는 곳: Supabase → <b>Project Settings → API Keys</b> (주소는 <b>Data API</b> 또는 Vercel 환경 변수 SUPABASE_URL 과 같은 값)</p>
<label>Project URL</label><input id="u" placeholder="https://xxxx.supabase.co"><label>공개 키 (sb_publishable_… 또는 anon)</label><input id="k" placeholder="sb_publishable_..."><button onclick="go()">연결</button>`}
<p id="msg"></p></div><script>
function msg(t,c){var m=document.getElementById('msg');m.className=c||'';m.textContent=t;}
function go(){msg('연결 중…');google.script.run.withSuccessHandler(function(){msg('연결됐어요! 새로고침합니다','ok');setTimeout(function(){location.reload()},1200)}).withFailureHandler(function(e){msg(e.message||e,'err')}).rpc('connectWeb',[document.getElementById('u').value,document.getElementById('k').value]);}
function dis(){if(!confirm('웹판 연결을 끊고 예전 구글 시트 방식으로 돌아갈까요?'))return;google.script.run.withSuccessHandler(function(){location.reload()}).withFailureHandler(function(e){msg(e.message||e,'err')}).rpc('disconnectWeb',[]);}
</script></body></html>`;
  return HtmlService.createHtmlOutput(html).setTitle('올투게더나우 자동 처리 담당').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
/** 화면이 뜬 뒤에 뒤에서 하는 정리 (화면 여는 속도에 영향 없게) */
function bgMaintain() {
  if (sbOn_()) return true; try { pruneOrphanMarks_(); } catch (e) { /* 무시 */ } try { packMove_(); } catch (e) { /* 무시 */ } try { sizeMove_(); } catch (e) { /* 무시 */ } return true; }
function doGet(e) {
  if (sbOn_() || (e && e.parameter && e.parameter.web === 'connect')) return webPage_(e);   // 웹판 연결 모드: 화면 대신 연결 상태
  try { maintain_(); } catch (e) { /* 정리 실패해도 화면은 열림 (다음에 다시 시도) */ }
  return (loaderMode_() ? HtmlService.createHtmlOutput(L_html()) : HtmlService.createHtmlOutputFromFile('Index'))
    .setTitle('올투게더나우 재고관리')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// 속도: 시트 열기와 탭 찾기는 한 번 실행 안에서 한 번만 하고 다시 씀 (예전엔 탭마다 시트를 새로 열었음)
let BOOK_ = null;
const SHEET_ = {};
let LITE_ = false;
// 탭 제목줄 점검은 프로그램이 바뀌었을 때 한 번만 (매번 하면 탭마다 읽기가 한 번씩 늘어남). 탭/열을 추가하면 이 값을 바꿀 것.
const SCHEMA_VER = '2026-12-01';
let SCHEMA_OK_ = null;
function schemaOk_() { if (SCHEMA_OK_ === null) SCHEMA_OK_ = PropertiesService.getScriptProperties().getProperty('SCHEMA') === SCHEMA_VER; return SCHEMA_OK_; }   // true면 getData가 사진을 빼고 보냄 (저장할 때마다 큰 사진을 다시 받지 않도록)
function book_() {
  if (BOOK_) return BOOK_;
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('재고DB 시트를 찾지 못했습니다. Apps Script 편집기에서 setup 함수를 한 번 실행해 주세요.');
  BOOK_ = ss;
  return ss;
}
function tab_(ss, t) {
  if (SHEET_[t.name]) return SHEET_[t.name];
  const sh0 = tabOpen_(ss, t);
  SHEET_[t.name] = sh0;
  return sh0;
}
function tabOpen_(ss, t) {
  let sh = ss.getSheetByName(t.name);
  if (!sh) {
    sh = ss.insertSheet(t.name);
    sh.getRange(1, 1, 1, t.head.length).setValues([t.head]).setFontWeight('bold');
    sh.setFrozenRows(1);
    // 날짜·코드가 자동으로 숫자/날짜로 바뀌지 않게 글자 형식으로 고정
    sh.getRange(1, 1, sh.getMaxRows(), t.head.length).setNumberFormat('@');
  } else if (!schemaOk_()) {
    // 예전 버전 시트: 새로 생긴 열 제목만 뒤에 채워 넣기
    const cur = sh.getRange(1, 1, 1, t.head.length).getValues()[0];
    if (String(cur[t.head.length - 1] || '') === '') {
      sh.getRange(1, 1, 1, t.head.length).setValues([t.head]).setFontWeight('bold');
      sh.getRange(1, 1, sh.getMaxRows(), t.head.length).setNumberFormat('@');
    }
  }
  return sh;
}
/* ===================== 웹판(Supabase) 저장소 =====================
 * '자동 처리 담당' 모드(스크립트 속성 STORE = 'supabase'): 구글 시트 대신 웹판 데이터베이스(Supabase)에 읽고 씀.
 * rows_ · append_ · putRow_ 가 같은 모양(시트 한 줄 = 배열)으로 돌려주므로, 자동 출고·입고 규칙은 그대로 씀.
 * 웹판이 '로그인 없이 쓰기'(open) 상태라 공개 키(publishable)로 읽고 씀. 주소·키는 스크립트 속성에만 저장 */
let SB_ON = null; const SB_CACHE = {};
const sbTab_ = (t) => sbOn_() && !!SB_MAP[sbKeyOf_(t)];   // 웹판으로 옮긴 탭만 (API주문 탭 등은 계속 시트)
function sbOn_() { if (SB_ON === null) { const P = PropertiesService.getScriptProperties(); SB_ON = P.getProperty('STORE') === 'supabase' && !!P.getProperty('SB_URL') && !!P.getProperty('SB_KEY'); } return SB_ON; }
function sbReq_(method, path, body, prefer) {
  const P = PropertiesService.getScriptProperties(), key = P.getProperty('SB_KEY');
  const r = UrlFetchApp.fetch(P.getProperty('SB_URL').replace(/\/$/, '') + '/rest/v1/' + path, { method, muteHttpExceptions: true, contentType: 'application/json',
    headers: Object.assign({ apikey: key, Authorization: 'Bearer ' + key }, prefer ? { Prefer: prefer } : {}), payload: body === undefined ? undefined : JSON.stringify(body) });
  const code = r.getResponseCode(), text = r.getContentText('UTF-8');
  if (code >= 300) throw new Error('웹판 데이터베이스 오류 (' + code + '): ' + text.slice(0, 200));
  return text ? JSON.parse(text) : null;
}
const KST_ = (t) => { t = str_(t); if (!t) return new Date().toISOString(); if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(t)) return t.replace(' ', 'T') + (t.length === 16 ? ':00' : '') + '+09:00'; return t; };
const FROM_ISO_ = (t) => { if (!t) return ''; const d = new Date(t); return isNaN(d) ? String(t) : Utilities.formatDate(d, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss'); };
// 탭 ↔ 표: [표 이름, 기본 키, 줄→객체, 객체→줄]
const SB_MAP = {
  SKU: ['skus', 'code', (r) => ({ code: str_(r[0]).toUpperCase(), name: str_(r[1]), part: str_(r[2]), option: str_(r[3]), safety: num_(r[4]), lead: num_(r[5]) || 50, active: str_(r[6]) !== 'N', updated_at: KST_(r[7]), cost: num_(r[8]), retail: num_(r[9]), wholesale: num_(r[10]), cost_usd: num_(r[11]) }),
    (o) => [o.code, o.name, o.part, o.option, o.safety, o.lead, o.active === false ? 'N' : 'Y', FROM_ISO_(o.updated_at), o.cost || '', o.retail || '', o.wholesale || '', o.cost_usd || '']],
  PARTNER: ['partners', 'name', (r) => ({ name: str_(r[0]), basis: str_(r[1]) || '직접입력', memo: str_(r[2]), updated_at: KST_(r[3]) }), (o) => [o.name, o.basis, o.memo, FROM_ISO_(o.updated_at)]],
  MOVE: ['moves', 'id', (r) => ({ id: str_(r[0]), date: str_(r[1]).slice(0, 10), type: MOVE_CODE[str_(r[2])] || str_(r[2]), loc: LOC_CODE[str_(r[3])] || str_(r[3]), sku: str_(r[4]), qty: num_(r[5]), memo: str_(r[6]), batch: str_(r[7]), batch_label: str_(r[8]), at: KST_(r[9]), by: str_(r[10]), partner: str_(r[11]), price: num_(r[12]), usd: num_(r[13]), fx: num_(r[14]) }),
    (o) => [o.id, o.date, MOVE_LABEL[o.type] || o.type, LOC_LABEL[o.loc] || o.loc, o.sku, o.qty, o.memo, o.batch, o.batch_label, FROM_ISO_(o.at), o.by, o.partner, o.price || '', o.usd || '', o.fx || '']],
  MAP: ['maps', 'id', (r) => ({ id: str_(r[0]), key: str_(r[1]), sku: str_(r[2]), mult: num_(r[3]) || 1, updated_at: KST_(r[4]) }), (o) => [o.id, o.key, o.sku, o.mult, FROM_ISO_(o.updated_at)]],
  RULE: ['rules', 'id', (r) => ({ id: str_(r[0]), name: str_(r[1]), opt: str_(r[2]), sku: str_(r[3]).toUpperCase(), mult: num_(r[4]) || 1, memo: str_(r[5]), updated_at: KST_(r[6]) }), (o) => [o.id, o.name, o.opt, o.sku, o.mult, o.memo, FROM_ISO_(o.updated_at)]],
  CONF: ['conf', 'key', (r) => ({ key: str_(r[0]), value: String(r[1] === null || r[1] === undefined ? '' : r[1]), updated_at: KST_(r[2]) }), (o) => [o.key, o.value, FROM_ISO_(o.updated_at)]],
  ORDER: ['orders_done', 'order_key', (r) => ({ order_key: str_(r[0]), day: str_(r[1]).slice(0, 10) || null, file: str_(r[2]), at: KST_(r[3]), batch: str_(r[4]) }), (o) => [o.order_key, o.day || '', o.file, FROM_ISO_(o.at), o.batch || '']],
  UPLOAD: ['uploads', 'sig', (r) => ({ sig: str_(r[0]), file: str_(r[1]), units: num_(r[2]), at: KST_(r[3]), by: str_(r[4]), batch: str_(r[5]) }), (o) => [o.sig, o.file, o.units, FROM_ISO_(o.at), o.by, o.batch || '']],
  MEMO: ['memo', 'id', (r) => ({ id: 1, text: str_(r[0]), at: KST_(r[1]), by: str_(r[2]) }), (o) => [o.text, FROM_ISO_(o.at), o.by]],
  PHOTO: ['photos', 'key', (r) => ({ key: str_(r[0]), name: str_(r[1]), data: String(r[2] || ''), updated_at: KST_(r[3]) }), (o) => [o.key, o.name, o.data, FROM_ISO_(o.updated_at)]],
  QUOTE: ['quotes', 'no', (r) => { let b = {}; try { b = JSON.parse(String(r[6] || '{}')); } catch (e) { b = {}; } return { no: str_(r[0]), date: str_(r[1]).slice(0, 10) || null, to_name: str_(r[2]), total: num_(r[3]), supply: num_(r[4]), vat: num_(r[5]), body: b, by: str_(r[7]), at: KST_(r[8]) }; },
    (o) => [o.no, o.date || '', o.to_name, o.total, o.supply, o.vat, typeof o.body === 'string' ? o.body : JSON.stringify(o.body || {}), o.by, FROM_ISO_(o.at)]],
};
const sbKeyOf_ = (t) => Object.keys(TABS).find((k) => TABS[k] === t);
function sbRows_(t) {
  const k = sbKeyOf_(t), m = SB_MAP[k]; if (!m) return [];
  if (SB_CACHE[k]) return SB_CACHE[k];
  const out = [];
  const ord = k === 'MOVE' ? 'at.asc,id.asc' : m[1] + '.asc';
  for (let off = 0; ; off += 1000) { const part = sbReq_('get', `${m[0]}?select=*&order=${ord}&limit=1000&offset=${off}`) || []; out.push(...part); if (part.length < 1000) break; }
  return (SB_CACHE[k] = out.map(m[3]));
}
function sbWrite_(t, rows, upsert) {
  const k = sbKeyOf_(t), m = SB_MAP[k]; if (!m || !rows.length) return;
  delete SB_CACHE[k];
  const objs = rows.map(m[2]);
  for (let i = 0; i < objs.length; i += 500) sbReq_('post', m[0] + (upsert ? '?on_conflict=' + m[1] : ''), objs.slice(i, i + 500), upsert ? 'resolution=merge-duplicates,return=minimal' : 'return=minimal');
}
function rows_(t) {
  if (sbTab_(t)) return sbRows_(t).map((r) => r.slice());
  const sh = tab_(book_(), t);
  const v = sh.getDataRange().getValues();
  if (v.length < 2) return [];
  const w = t.head.length;
  return v.slice(1).map((r) => (r.length === w ? r : r.length > w ? r.slice(0, w) : r.concat(new Array(w - r.length).fill(''))));
}
function append_(t, rows) {
  if (!rows.length) return;
  if (sbTab_(t)) { sbWrite_(t, rows, ['SKU', 'PARTNER', 'MAP', 'RULE', 'CONF', 'ORDER', 'UPLOAD', 'MEMO', 'PHOTO', 'QUOTE'].includes(sbKeyOf_(t))); return; }
  const sh = tab_(book_(), t);
  const start = sh.getLastRow() + 1;
  // 줄마다 칸 수가 달라도 저장되게: 제목 칸 수와 가장 긴 줄 중 큰 쪽에 맞춰 빈칸을 채움 (칸 수가 다르면 구글 시트가 거부함)
  const w = Math.max(t.head.length, ...rows.map((r) => r.length));
  const rng = sh.getRange(start, 1, rows.length, w);
  rng.setNumberFormat('@');
  rng.setValues(rows.map((r) => { const o = r.map((c) => (c === null || c === undefined ? '' : String(c))); while (o.length < w) o.push(''); return o; }));
}
/** 줄 지우기. 구글 시트는 '제목 줄 빼고 남은 줄을 전부' 지우는 것을 거부함 → 그럴 땐 빈 줄을 하나 더 만들어 두고 지움.
 * 여러 줄은 붙어 있는 줄끼리 묶어서 한 번에 지움 (빠름) */
function delRows_(sh, rows) {
  const list = [...new Set(rows)].sort((a, b) => b - a);
  if (!list.length) return;
  const keep = Math.max(1, sh.getFrozenRows());
  if (sh.getMaxRows() - keep <= list.length) sh.insertRowsAfter(sh.getMaxRows(), 1);
  for (let i = 0; i < list.length;) {
    let j = i; while (j + 1 < list.length && list[j + 1] === list[j] - 1) j++;
    const start = list[j], n = j - i + 1;
    if (n === 1) sh.deleteRow(start); else sh.deleteRows(start, n);
    i = j + 1;
  }
}
const delRow_ = (sh, row) => delRows_(sh, [row]);
function putRow_(t, rowIndex0, row) {
  if (sbTab_(t)) { sbWrite_(t, [row], true); return; }   // 웹판: 기본 키로 덮어쓰기
  const r = tab_(book_(), t).getRange(rowIndex0 + 2, 1, 1, row.length);
  r.setNumberFormat('@');
  r.setValues([row.map((c) => (c === null || c === undefined ? '' : String(c)))]);
}
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('다른 사람이 기록 중입니다. 잠시 후 다시 시도해 주세요.');
  LITE_ = true;
  try { return fn(); } finally { lock.releaseLock(); LITE_ = false; }
}
const str_ = (v) => {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v === null || v === undefined ? '' : v).trim();
};
const num_ = (v) => Number(String(v === null || v === undefined ? '' : v).replace(/[^\d.-]/g, '')) || 0;
const now_ = () => Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
const me_ = () => { try { return Session.getActiveUser().getEmail() || ''; } catch (e) { return ''; } };
const appUrl_ = () => { try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; } };

/* ---------- 읽기: 화면이 쓰는 데이터 전체 ---------- */
// 빠른 저장: 화면이 먼저 반영하고 서버엔 저장만 시킴 → 저장 뒤 전체 데이터를 다시 읽지 않음
let FAST_ = false;
function runFast(name, args) {
  const FN = { saveSkus, deleteSku, deleteBatch, savePartner, deletePartner, saveRules, deleteRule, saveMaps, deleteMap, saveConf, deleteConf, saveQuote, deleteQuote, saveMemo, applyUpload, editSku, deleteAllSkus, setAutoNaver, addMoves };
  if (!FN[name]) throw new Error('빠른 저장을 지원하지 않는 기능: ' + name);
  FAST_ = true;
  try { FN[name].apply(null, args || []); } finally { FAST_ = false; }
  return { ok: true };
}
/** 기본 매칭 규칙 — 네이버 + 쿠팡 매출장 상품명 (상품명 단어, 옵션 단어, SKU, 배수) — '매칭규칙' 탭에 맞는 게 없을 때 씁니다. 배수는 적힌 그대로(1쌍=재고 1 같은 상품 포함). 등록된 SKU에만 적용 */
const BASE_RULES = [["슬개건 마사지볼","블랙 양쪽","KN01-BK-2P",1],["슬개건 마사지볼","블랙 한쪽","KN01-BK-1P",1],["슬개건 마사지볼","블루 양쪽","KN01-BL-2P",1],["슬개건 마사지볼","블루 한쪽","KN01-BL-1P",1],["슬개건 마사지볼","레드 양쪽","KN01-RD-2P",1],["슬개건 마사지볼","레드 한쪽","KN01-RD-1P",1],["자바라 런닝","블랙 양쪽","KN02-2P",1],["자바라 런닝","블랙 한쪽","KN02-1P",1],["4세대 영자","블랙 XL(1p)","KN03-BK-XL",1],["4세대 영자","블랙 L(1p)","KN03-BK-L",1],["4세대 영자","블랙 M(1p)","KN03-BK-M",1],["4세대 영자","화이트 XL(1p)","KN03-WH-XL",1],["4세대 영자","화이트 L(1p)","KN03-WH-L",1],["4세대 영자","화이트 M(1p)","KN03-WH-M",1],["8세대 영자","XL 양쪽","KN04-XL",2],["8세대 영자","XL 한쪽","KN04-XL",1],["8세대 영자","L 양쪽","KN04-L",2],["8세대 영자","L 한쪽","KN04-L",1],["8세대 영자","M 양쪽","KN04-M",2],["8세대 영자","M 한쪽","KN04-M",1],["베나 니슬리브","사이즈: XL 2p","KN05-XL-2P",1],["베나 니슬리브","사이즈: XL 1p","KN05-XL-1P",1],["베나 니슬리브","사이즈: L 2p","KN05-L-2P",1],["베나 니슬리브","사이즈: L 1p","KN05-L-1P",1],["베나 니슬리브","사이즈: M 2p","KN05-M-2P",1],["베나 니슬리브","사이즈: M 1p","KN05-M-1P",1],["베나 니슬리브","사이즈: S 2p","KN05-S-2P",1],["베나 니슬리브","사이즈: S 1p","KN05-S-1P",1],["벡터 러닝","양쪽(1set) 사이즈: M","KN06-LT+KN06-RT",1],["벡터 러닝","왼쪽 사이즈: M","KN06-LT",1],["벡터 러닝","오른쪽 사이즈: M","KN06-RT",1],["벡터 러닝","양쪽(1set) 사이즈: L","KN07-LT+KN07-RT",1],["벡터 러닝","왼쪽 사이즈: L","KN07-LT",1],["벡터 러닝","오른쪽 사이즈: L","KN07-RT",1],["코지","1쌍 사이즈: XL","KN08-XL",1],["코지","1쌍 사이즈: L","KN08-L",1],["코지","1쌍 사이즈: M","KN08-M",1],["코지","1쌍 사이즈: S","KN08-S",1],["쫀쫀 무릎","양쪽 핑크","KN09",2],["쫀쫀 무릎","한쪽 핑크","KN09",1],["큐디아 무릎","2p 사이즈: XL","KN10-XL",2],["큐디아 무릎","1p 사이즈: XL","KN10-XL",1],["큐디아 무릎","2p 사이즈: L","KN10-L",2],["큐디아 무릎","1p 사이즈: L","KN10-L",1],["큐디아 무릎","2p 사이즈: M","KN10-M",2],["큐디아 무릎","1p 사이즈: M","KN10-M",1],["큐디아 무릎","2p 사이즈: S","KN10-S",2],["큐디아 무릎","1p 사이즈: S","KN10-S",1],["슬개골 슬개건 스트랩","컬러: 블루","KN01-BL-1P",1],["슬개골 슬개건 스트랩","컬러: 레드","KN01-RD-1P",1],["슬개골 슬개건 스트랩","컬러: 블랙","KN01-BK-1P",1],["아치 업 깔창","L(250","AN05-L",1],["아치 업 깔창","M(225","AN05-M",1],["다이얼 압박","L(무릎둘레","KN11-L",1],["다이얼 압박","M(무릎둘레","KN11-M",1],["큐디아 PN","S-M","KN12-S-M",1],["큐디아 PN","L-XL","KN12-L-XL",1],["영자 무릎보호대 양쪽","블랙 사이즈: L","KN13-BK-L-LT+KN13-BK-L-RT",1],["영자 무릎보호대 양쪽","블랙 사이즈: M","KN13-BK-M-LT+KN13-BK-M-RT",1],["영자 무릎보호대 양쪽","블랙 사이즈: S","KN13-BK-S-LT+KN13-BK-S-RT",1],["영자 무릎보호대 양쪽","아이보리 사이즈: L","KN13-IV-L-LT+KN13-IV-L-RT",1],["영자 무릎보호대 양쪽","아이보리 사이즈: M","KN13-IV-M-LT+KN13-IV-M-RT",1],["영자 무릎보호대 양쪽","아이보리 사이즈: S","KN13-IV-S-LT+KN13-IV-S-RT",1],["영자 무릎보호대 크로스핏","블랙 사이즈: L 왼쪽","KN13-BK-L-LT",1],["영자 무릎보호대 크로스핏","블랙 사이즈: L 오른쪽","KN13-BK-L-RT",1],["영자 무릎보호대 크로스핏","블랙 사이즈: M 왼쪽","KN13-BK-M-LT",1],["영자 무릎보호대 크로스핏","블랙 사이즈: M 오른쪽","KN13-BK-M-RT",1],["영자 무릎보호대 크로스핏","블랙 사이즈: S 왼쪽","KN13-BK-S-LT",1],["영자 무릎보호대 크로스핏","블랙 사이즈: S 오른쪽","KN13-BK-S-RT",1],["영자 무릎보호대 크로스핏","아이보리 사이즈: L 왼쪽","KN13-IV-L-LT",1],["영자 무릎보호대 크로스핏","아이보리 사이즈: L 오른쪽","KN13-IV-L-RT",1],["영자 무릎보호대 크로스핏","아이보리 사이즈: M 왼쪽","KN13-IV-M-LT",1],["영자 무릎보호대 크로스핏","아이보리 사이즈: M 오른쪽","KN13-IV-M-RT",1],["영자 무릎보호대 크로스핏","아이보리 사이즈: S 왼쪽","KN13-IV-S-LT",1],["영자 무릎보호대 크로스핏","아이보리 사이즈: S 오른쪽","KN13-IV-S-RT",1],["전완근 엘보우","블랙 양팔","EL01-BK-2P",1],["전완근 엘보우","블랙 한팔","EL01-BK-1P",1],["전완근 엘보우","레드 양팔","EL01-RD-2P",1],["전완근 엘보우","레드 한팔","EL01-RD-1P",1],["전완근 엘보우","블루 양팔","EL01-BL-2P",1],["전완근 엘보우","블루 한팔","EL01-BL-1P",1],["발란스 팔꿈치","블랙 양팔","EL02-BK",2],["발란스 팔꿈치","블랙 한팔","EL02-BK",1],["발란스 팔꿈치","블루 양팔","EL02-BL",2],["발란스 팔꿈치","블루 한팔","EL02-BL",1],["쫀쫀 엘보","양팔","EL03-2P",1],["쫀쫀 엘보","한팔","EL03-1P",1],["꽉쪼아 팔꿈치","사이즈: XL 블랙","EL04-BK-XL",1],["꽉쪼아 팔꿈치","사이즈: L 블랙","EL04-BK-L",1],["꽉쪼아 팔꿈치","사이즈: M 블랙","EL04-BK-M",1],["꽉쪼아 팔꿈치","사이즈: XL 레드","EL04-RD-XL",1],["꽉쪼아 팔꿈치","사이즈: L 레드","EL04-RD-L",1],["꽉쪼아 팔꿈치","사이즈: M 레드","EL04-RD-M",1],["ATN 팔꿈치","양팔","EL05",2],["ATN 팔꿈치","한팔","EL05",1],["팔꿈치 엘보 보호대","양팔 블랙","EL05",2],["팔꿈치 엘보 보호대","한팔 블랙","EL05",1],["TFCC","일자형 양쪽","WR01-2P",1],["TFCC","일자형 한쪽","WR01-1P",1],["쫀쫀 손목","색상: 블랙","WR02-BK",1],["쫀쫀 손목","색상: 그레이","WR02-GY",1],["쫀쫀 손목","색상: 핑크","WR02-PK",1],["견인 손목","","WR03",1],["마이핏 손목","2p","WR04-2P",1],["마이핏 손목","1p","WR04-1P",1],["고정 손목","오른쪽 사이즈: M","WR05-R-M",1],["고정 손목","오른쪽 사이즈: S","WR05-R-S",1],["고정 손목","왼쪽 사이즈: M","WR05-L-M",1],["고정 손목","왼쪽 사이즈: S","WR05-L-S",1],["세이즈 손목","블랙 양쪽","WR06-BK",2],["세이즈 손목","블랙 한쪽","WR06-BK",1],["세이즈 손목","핑크 양쪽","WR06-PK",2],["세이즈 손목","핑크 한쪽","WR06-PK",1],["꽉쪼아 손목","양손","WR07-LH+WR07-RH",1],["꽉쪼아 손목","오른손","WR07-RH",1],["꽉쪼아 손목","왼손","WR07-LH",1],["큐디아 손목","아이보리","WR08-IV",1],["큐디아 손목","라벤더","WR08-LV",1],["벡터 임산부 손목","2개","WR09",2],["벡터 임산부 손목","1개","WR09",1],["디스크 바른요","회색XL","WA01-XL",1],["디스크 바른요","회색L","WA01-L",1],["디스크 바른요","회색M","WA01-M",1],["디스크 바른요","회색S","WA01-S",1],["더나은","사이즈: XL","WA02-XL",1],["더나은","사이즈: L","WA02-L",1],["더나은","사이즈: M","WA02-M",1],["요추 디스크 복대 임산부","사이즈: XL","WA03-XL",1],["요추 디스크 복대 임산부","사이즈: L","WA03-L",1],["요추 디스크 복대 임산부","사이즈: M","WA03-M",1],["올바른 척추","사이즈: XL","WA04-XL",1],["올바른 척추","사이즈: L","WA04-L",1],["올바른 척추","사이즈: M","WA04-M",1],["올바른 척추","사이즈: S","WA04-S",1],["디스크 블랙","사이즈: XL","WA05-XL",1],["디스크 블랙","사이즈: L","WA05-L",1],["디스크 블랙","사이즈: M","WA05-M",1],["원와이어","사이즈: XL","WA06-XL",1],["원와이어","사이즈: L","WA06-L",1],["원와이어","사이즈: M","WA06-M",1],["원와이어","사이즈: S","WA06-S",1],["힐링허그","2세트","WA07",2],["힐링허그","1세트","WA07",1],["가벼운 허리","사이즈: XXL","WA08-XXL",1],["가벼운 허리","사이즈: XL","WA08-XL",1],["가벼운 허리","사이즈: L","WA08-L",1],["가벼운 허리","사이즈: M","WA08-M",1],["바른자세 허리","사이즈: XL","WA09-XL",1],["바른자세 허리","사이즈: L","WA09-L",1],["바른자세 허리","사이즈: S","WA09-S",1],["얇은 허리 보호대","사이즈: M","WA10-M",1],["발열 허리","사이즈: XL","WA11-XL",1],["발열 허리","사이즈: L","WA11-L",1],["발열 허리","사이즈: M","WA11-M",1],["회전근개","2p","SH01-2P",1],["회전근개","1p","SH01-1P",1],["자세펴","사이즈: L","SH02-L",1],["자세펴","사이즈: M","SH02-M",1],["경추 목","사이즈: L","NK01-L",1],["경추 목","사이즈: M","NK01-M",1],["축구 발목","양쪽 L(250","AN01-L-LT+AN01-L-RT",1],["축구 발목","양쪽 M(225","AN01-M-LT+AN01-M-RT",1],["자바라 발목","사이즈: L","AN02-L",1],["자바라 발목","사이즈: M","AN02-M",1],["엄지 발가락","좌우 선택: 양쪽","AN03-L+AN03-R",1],["엄지 발가락","선택:_좌","AN03-L",1],["엄지 발가락","선택:_우","AN03-R",1],["발아치패드","2쌍 스킨 + 마사지볼","AN04-SK",2],["발아치패드","2쌍 블랙 + 마사지볼","AN04-BK",2],["발아치패드","1쌍 스킨","AN04-SK",1],["발아치패드","1쌍 블랙","AN04-BK",1],["손가락","여성용 사이즈 S","FG01-S",1],["손가락","남성용 사이즈 L","FG01-L",1],["땅콩 싱글","땅콩 그린","AC07-GN",1],["땅콩 싱글","싱글 그린","AC06-GN",1],["땅콩 싱글","땅콩 블랙","AC07-BK",1],["땅콩 싱글","싱글 블랙","AC06-BK",1],["땅콩 싱글","땅콩 블루","AC07-BL",1],["땅콩 싱글","싱글 블루","AC06-BL",1],["땅콩 싱글","땅콩 핑크","AC07-PK",1],["땅콩 싱글","싱글 핑크","AC06-PK",1],["","요가링: 하드 옐로우","AC05-HD-YE",1],["케이티 테이프","베이지","OT02-BE",1],["케이티 테이프","블랙","OT02-BK",1],["케이티 테이프","라임","OT02-LM",1],["케이티 테이프","퍼플","OT02-PP",1],["케이티 테이프","핑크","OT02-PK",1],["쿨파스","롤온형","OT01-ROLL",1],["쿨파스","튜브형","OT01-TUBE",1],["베노핏","사이즈: M","OT03-M",1],["베노핏","사이즈: L","OT03-L",1],["교체 스트랩","","AC03",1],["트위스트바","","AC04",1],["a형 악력기","","AC02",1],["마사지볼 블랙","","AC01",1],["","[추가구매] 슬개건보호대 1세트 더","KN01-BK-2P",1],["","[추가구매] 엘보보호대 1세트 더","EL01-BK-2P",1],["","[추가구매] 손목보호대 1세트 더","WR01-1P",1],["","찍찍이 스트랩 1쌍","AC03",2],["","찍찍이 스트랩","AC03",1],["","아치 깔창 1쌍 L(250","AN05-L",1],["","아치 깔창 1쌍 M(225","AN05-M",1],["","바르는 파스 롤","OT01-ROLL",1],["","바르는 파스 튜브형","OT01-TUBE",1],["","아치패드 + 마사지볼: 1쌍","AN04-BK",1],["","쫀쫀 손목보호대","WR02-BK",1],["","손목보호대 1쌍 + 마사지볼","WR02-BK",1],["","손목보호대 1쌍 + 악력기","WR02-BK",1],["","손목 보호대 1쌍 + 마사지볼","WR02-BK",1],["","엘보 보호대 + 악력기","EL01-BK-1P",1],["","엘보 팔꿈치 보호대 + 악력기","EL01-BK-1P",1],["","엘보보호대 + 악력기","EL01-BK-1P",1],["","슬개건 무릎 보호대 + 마사지볼","KN01-BK-1P",1],["","슬개건 무릎보호대 + 마사지볼","KN01-BK-1P",1],["","슬개골 무릎 보호대 + 마사지볼: 레드","KN01-RD-1P",1],["","바른요 허리보호대: XL","WA01-XL",1],["","바른요 허리보호대: L","WA01-L",1],["","바른요 허리보호대: M","WA01-M",1],["","바른요 허리보호대: S","WA01-S",1],["","찜질팩 큰","AC09-L",1],["","찜질팩 대형","AC09-L",1],["찜질팩","큰","AC09-L",1],["찜질팩","대형","AC09-L",1],["","허리보호대 전용 냉·온 찜질팩","AC09-S",1],["","이상근","AC01",1],["","마사지볼(사용권장)","AC01",1],["","A형 악력기: 블랙","AC02",1],["","비틀기 운동 도구","AC04",1],["","플러서바","AC04",1],["","플렉서바","AC04",1],["","큐디아 무릎보호대 1p: L","KN10-L",1],["","TFCC 손목보호대: 2p","WR01-2P",1],["","TFCC 손목보호대: 1p","WR01-1P",1],["","쫀쫀 엘보 보호대: 2p","EL03-2P",1],["","쫀쫀 엘보 보호대: 1p","EL03-1P",1],["","중급 허리보호대 + 마사지볼: XL","WA03-XL",1],["","중급 허리보호대 + 마사지볼: L","WA03-L",1],["","중급 허리보호대 + 마사지볼: M","WA03-M",1],["","자바라 무릎보호대: 블랙 한쪽","KN02-1P",1],["보호대연구소 쫀쫀 손목","블랙,_2개","WR02-BK",2],["보호대연구소 쫀쫀 손목","블랙,_2세트","WR02-BK",2],["보호대연구소 쫀쫀 손목","블랙,_1개","WR02-BK",1],["보호대연구소 쫀쫀 손목","블랙,_1세트","WR02-BK",1],["보호대연구소 쫀쫀 손목","그레이,_2개","WR02-GY",2],["보호대연구소 쫀쫀 손목","그레이,_2세트","WR02-GY",2],["보호대연구소 쫀쫀 손목","그레이,_1개","WR02-GY",1],["보호대연구소 쫀쫀 손목","그레이,_1세트","WR02-GY",1],["보호대연구소 쫀쫀 손목","핑크,_2개","WR02-PK",2],["보호대연구소 쫀쫀 손목","핑크,_2세트","WR02-PK",2],["보호대연구소 쫀쫀 손목","핑크,_1개","WR02-PK",1],["보호대연구소 쫀쫀 손목","핑크,_1세트","WR02-PK",1],["유큐어 손목 압박 보호대 아대 2p 1set 블랙",",_2개","WR02-BK",2],["유큐어 손목 압박 보호대 아대 2p 1set 블랙",",_1개","WR02-BK",1],["휴책 보호대연구소 무릎보호대 슬개건",",_2개,_블랙","KN01-BK-2P",1],["휴책 보호대연구소 무릎보호대 슬개건",",_1개,_블랙","KN01-BK-1P",1],["휴책 보호대연구소 스트랩 벡터","왼쪽_M","KN06-LT",1],["휴책 보호대연구소 스트랩 벡터","왼쪽_L","KN07-LT",1],["휴책 보호대연구소 스트랩 벡터","오른쪽_M","KN06-RT",1],["휴책 보호대연구소 스트랩 벡터","오른쪽_L","KN07-RT",1],["휴책 보호대연구소 스트랩 벡터","양쪽_M","KN06-LT+KN06-RT",1],["휴책 보호대연구소 스트랩 벡터","양쪽_L","KN07-LT+KN07-RT",1],["휴책 보호대연구소 아치업",",_2세트,_L_(250","AN05-L",2],["휴책 보호대연구소 아치업",",_2세트,_M_(225","AN05-M",2],["휴책 보호대연구소 아치업",",_1세트,_L_(250","AN05-L",1],["휴책 보호대연구소 아치업",",_1세트,_M_(225","AN05-M",1],["휴책 보호대연구소 의료용 허리보호대",",_1개,_XL","WA01-XL",1],["휴책 보호대연구소 의료용 허리보호대",",_1개,_L","WA01-L",1],["휴책 보호대연구소 의료용 허리보호대",",_1개,_M","WA01-M",1],["휴책 보호대연구소 의료용 허리보호대",",_1개,_S","WA01-S",1],["유큐어 TFCC 손목 보호대",",_2개","WR01-2P",1],["유큐어 손목보호대 TFCC",",_2개","WR01-2P",1],["유큐어 대퇴 슬개 압박 무릎보호대",",_2개","KN02-2P",1],["유큐어 슬개건 압박 무릎보호대",",_2개","KN01-BK-2P",1],["유큐어 쫀쫀 엘보",",_2개","EL03-2P",1],["유큐어 팔꿈치보호대 전완근 엘보",",_2개","EL01-BK-2P",1],["유큐어 주상골 압박 아치패드",",_2세트","AN04-SK",2],["유큐어 TFCC 손목 보호대",",_1개","WR01-1P",1],["유큐어 손목보호대 TFCC",",_1개","WR01-1P",1],["유큐어 대퇴 슬개 압박 무릎보호대",",_1개","KN02-1P",1],["유큐어 슬개건 압박 무릎보호대",",_1개","KN01-BK-1P",1],["유큐어 쫀쫀 엘보",",_1개","EL03-1P",1],["유큐어 팔꿈치보호대 전완근 엘보",",_1개","EL01-BK-1P",1],["유큐어 주상골 압박 아치패드",",_1세트","AN04-SK",1],["유큐어 더나은 허리보호대",",_XL,","WA02-XL",1],["바른요 허리보호대",",_XL,","WA01-XL",1],["바른요 허리 보호대",",_XL,","WA01-XL",1],["유큐어 더나은 허리보호대",",_L,","WA02-L",1],["바른요 허리보호대",",_L,","WA01-L",1],["바른요 허리 보호대",",_L,","WA01-L",1],["유큐어 더나은 허리보호대",",_M,","WA02-M",1],["바른요 허리보호대",",_M,","WA01-M",1],["바른요 허리 보호대",",_M,","WA01-M",1],["바른요 허리보호대",",_S,","WA01-S",1],["바른요 허리 보호대",",_S,","WA01-S",1],["유큐어 중급 허리보호대",",_1개,_XL","WA03-XL",1],["유큐어 검정 허리보호대",",_1개,_XL","WA05-XL",1],["유큐어 자가발열 허리",",_1개,_XL","WA11-XL",1],["유큐어 중급 허리보호대",",_1개,_L","WA03-L",1],["유큐어 검정 허리보호대",",_1개,_L","WA05-L",1],["유큐어 자가발열 허리",",_1개,_L","WA11-L",1],["유큐어 중급 허리보호대",",_1개,_M","WA03-M",1],["유큐어 검정 허리보호대",",_1개,_M","WA05-M",1],["유큐어 자가발열 허리",",_1개,_M","WA11-M",1],["8세대 영자 무릎 보호대",",_2개,_XL","KN04-XL",2],["8세대 영자 무릎 보호대",",_1개,_XL","KN04-XL",1],["4세대 영자 무릎 보호대",",_XL,_2개","KN03-BK-XL",2],["4세대 영자 무릎 보호대",",_XL,_1개","KN03-BK-XL",1],["8세대 영자 무릎 보호대",",_2개,_L","KN04-L",2],["8세대 영자 무릎 보호대",",_1개,_L","KN04-L",1],["4세대 영자 무릎 보호대",",_L,_2개","KN03-BK-L",2],["4세대 영자 무릎 보호대",",_L,_1개","KN03-BK-L",1],["8세대 영자 무릎 보호대",",_2개,_M","KN04-M",2],["8세대 영자 무릎 보호대",",_1개,_M","KN04-M",1],["4세대 영자 무릎 보호대",",_M,_2개","KN03-BK-M",2],["4세대 영자 무릎 보호대",",_M,_1개","KN03-BK-M",1],["엄지 발가락 보호대",",_1개,_좌측","AN03-L",1],["엄지 발가락 보호대",",_1개,_우측","AN03-R",1],["엄지 발가락 보호대","양쪽","AN03-L+AN03-R",1],["영자 무릎보호대 아대",",_블랙,_양쪽,_L,","KN13-BK-L-LT+KN13-BK-L-RT",1],["영자 무릎보호대 아대",",_블랙,_왼쪽,_L,","KN13-BK-L-LT",1],["영자 무릎보호대 아대",",_블랙,_오른쪽,_L,","KN13-BK-L-RT",1],["영자 무릎보호대 아대",",_블랙,_양쪽,_M,","KN13-BK-M-LT+KN13-BK-M-RT",1],["영자 무릎보호대 아대",",_블랙,_왼쪽,_M,","KN13-BK-M-LT",1],["영자 무릎보호대 아대",",_블랙,_오른쪽,_M,","KN13-BK-M-RT",1],["영자 무릎보호대 아대",",_블랙,_양쪽,_S,","KN13-BK-S-LT+KN13-BK-S-RT",1],["영자 무릎보호대 아대",",_블랙,_왼쪽,_S,","KN13-BK-S-LT",1],["영자 무릎보호대 아대",",_블랙,_오른쪽,_S,","KN13-BK-S-RT",1],["영자 무릎보호대 아대",",_아이보리,_양쪽,_L,","KN13-IV-L-LT+KN13-IV-L-RT",1],["영자 무릎보호대 아대",",_아이보리,_왼쪽,_L,","KN13-IV-L-LT",1],["영자 무릎보호대 아대",",_아이보리,_오른쪽,_L,","KN13-IV-L-RT",1],["영자 무릎보호대 아대",",_아이보리,_양쪽,_M,","KN13-IV-M-LT+KN13-IV-M-RT",1],["영자 무릎보호대 아대",",_아이보리,_왼쪽,_M,","KN13-IV-M-LT",1],["영자 무릎보호대 아대",",_아이보리,_오른쪽,_M,","KN13-IV-M-RT",1],["영자 무릎보호대 아대",",_아이보리,_양쪽,_S,","KN13-IV-S-LT+KN13-IV-S-RT",1],["영자 무릎보호대 아대",",_아이보리,_왼쪽,_S,","KN13-IV-S-LT",1],["영자 무릎보호대 아대",",_아이보리,_오른쪽,_S,","KN13-IV-S-RT",1],["코지 무릎 보호대",",_XL,_2세트","KN08-XL",2],["코지 무릎 보호대",",_XL,_1세트","KN08-XL",1],["코지 무릎 보호대",",_L,_2세트","KN08-L",2],["코지 무릎 보호대",",_L,_1세트","KN08-L",1],["코지 무릎 보호대",",_M,_2세트","KN08-M",2],["코지 무릎 보호대",",_M,_1세트","KN08-M",1],["코지 무릎 보호대",",_S,_2세트","KN08-S",2],["코지 무릎 보호대",",_S,_1세트","KN08-S",1],["유큐어_허리보호대_복대",",_1개,_XL","WA03-XL",1],["올투게더나우_허리보호대_복대",",_XL,","WA03-XL",1],["유큐어 이중 스트랩 허리보호대",",_XL,","WA05-XL",1],["유큐어_허리보호대_복대",",_1개,_L","WA03-L",1],["올투게더나우_허리보호대_복대",",_L,","WA03-L",1],["유큐어 이중 스트랩 허리보호대",",_L,","WA05-L",1],["유큐어_허리보호대_복대",",_1개,_M","WA03-M",1],["올투게더나우_허리보호대_복대",",_M,","WA03-M",1],["유큐어 이중 스트랩 허리보호대",",_M,","WA05-M",1],["유큐어 이중압박 허리 보호대",",_1개,_XL","WA01-XL",1],["유큐어 이중압박 허리 보호대",",_1개,_L","WA01-L",1],["유큐어 이중압박 허리 보호대",",_1개,_M","WA01-M",1],["유큐어 이중압박 허리 보호대",",_1개,_S","WA01-S",1],["앞날창창 무릎보호대",",_XL,_2개","KN03-BK-XL",2],["앞날창창 무릎보호대",",_XL,_1개","KN03-BK-XL",1],["앞날창창 무릎보호대",",_L,_2개","KN03-BK-L",2],["앞날창창 무릎보호대",",_L,_1개","KN03-BK-L",1],["앞날창창 무릎보호대",",_M,_2개","KN03-BK-M",2],["앞날창창 무릎보호대",",_M,_1개","KN03-BK-M",1],["실리콘 손목 보호대","","__skip",1],["국내 생산 무릎 슬리브",",_3개,_XL","KN10-XL",3],["국내 생산 무릎 슬리브",",_2개,_XL","KN10-XL",2],["국내 생산 무릎 슬리브",",_1개,_XL","KN10-XL",1],["국내 생산 무릎 슬리브",",_3개,_L","KN10-L",3],["국내 생산 무릎 슬리브",",_2개,_L","KN10-L",2],["국내 생산 무릎 슬리브",",_1개,_L","KN10-L",1],["국내 생산 무릎 슬리브",",_3개,_M","KN10-M",3],["국내 생산 무릎 슬리브",",_2개,_M","KN10-M",2],["국내 생산 무릎 슬리브",",_1개,_M","KN10-M",1],["국내 생산 무릎 슬리브",",_3개,_S","KN10-S",3],["국내 생산 무릎 슬리브",",_2개,_S","KN10-S",2],["국내 생산 무릎 슬리브",",_1개,_S","KN10-S",1]];
function baseRules_() { return BASE_RULES.map((r) => ({ name: r[0].toLowerCase(), opt: r[1].toLowerCase(), sku: r[2], mult: r[3], fix: true })); }

function getData() {
  if (FAST_) return { fast: true };
  const skus = rows_(TABS.SKU).filter((r) => str_(r[0])).map((r) => ({
    code: str_(r[0]), name: str_(r[1]), part: str_(r[2]), option: str_(r[3]),
    safety: num_(r[4]), lead: num_(r[5]) || 50, active: str_(r[6]) !== 'N',
    cost: num_(r[8]), retail: num_(r[9]), wholesale: num_(r[10]), costUsd: num_(r[11]),
  }));
  const partners = rows_(TABS.PARTNER).filter((r) => str_(r[0])).map((r) => ({ name: str_(r[0]), basis: str_(r[1]) || '직접입력', memo: str_(r[2]) }));
  const moves = rows_(TABS.MOVE).filter((r) => str_(r[0])).map((r) => ({
    id: str_(r[0]), date: str_(r[1]), type: MOVE_CODE[str_(r[2])] || str_(r[2]), loc: LOC_CODE[str_(r[3])] || str_(r[3]),
    sku: str_(r[4]), qty: num_(r[5]), memo: str_(r[6]), batch: str_(r[7]) || str_(r[0]), batchLabel: str_(r[8]),
    at: str_(r[9]), by: str_(r[10]), partner: str_(r[11]), price: num_(r[12]), usd: num_(r[13]), fx: num_(r[14]),
  }));
  const maps = rows_(TABS.MAP).filter((r) => str_(r[0])).map((r) => ({ id: str_(r[0]), key: str_(r[1]), sku: str_(r[2]), mult: num_(r[3]) || 1 }));
  const uploads = rows_(TABS.UPLOAD).filter((r) => str_(r[0])).map((r) => ({ sig: str_(r[0]), file: str_(r[1]), units: num_(r[2]), at: str_(r[3]), batch: str_(r[5]) }));
  const rules = rows_(TABS.RULE).filter((r) => str_(r[0]) && str_(r[3])).map((r) => ({ id: str_(r[0]), name: str_(r[1]), opt: str_(r[2]), sku: str_(r[3]).toUpperCase(), mult: num_(r[4]) || 1, memo: str_(r[5]) }));
  const mr = rows_(TABS.MEMO)[0] || [];
  const memo = { text: str_(mr[0]), at: str_(mr[1]), by: str_(mr[2]) };
  let photos;
  let photoNames;
  if (!LITE_) { photos = {}; photoNames = {}; rows_(TABS.PHOTO).forEach((r) => { if (str_(r[0]) && r[2]) { photos[str_(r[0])] = String(r[2]); photoNames[str_(r[0])] = str_(r[1]); } }); }
  const conf = {};
  rows_(TABS.CONF).forEach((r) => { if (str_(r[0])) conf[str_(r[0])] = String(r[1] === null || r[1] === undefined ? '' : r[1]); });
  const quotes = rows_(TABS.QUOTE).filter((r) => str_(r[0])).map((r) => ({ no: str_(r[0]), date: str_(r[1]), to: str_(r[2]), total: num_(r[3]), body: String(r[6] || ''), by: str_(r[7]), at: str_(r[8]) }));
  // 이미 재고에서 뺀 주문번호 (최근 것만 보내도 충분: 최대 2만 건)
  // 기록 묶음이 지워진 표시(남은 찌꺼기)는 무시 → 지운 주문은 바로 다시 올릴 수 있음
  const liveB = new Set(moves.map((m) => m.batch).filter(Boolean));
  const orderRows = rows_(TABS.ORDER).slice(-20000).filter((r) => !str_(r[4]) || liveB.has(str_(r[4])));
  const orderDone = orderRows.map((r) => str_(r[0])).filter(Boolean);
  const orderBatch = {}; orderRows.forEach((r) => { if (str_(r[0]) && str_(r[4])) orderBatch[str_(r[0])] = str_(r[4]); });   // 주문번호 → 기록 묶음 (기록 지우면 화면에서도 바로 풀기)
  const orderDays = {}; orderRows.forEach((r) => { const d = str_(r[1]); if (d) orderDays[d] = (orderDays[d] || 0) + 1; });
  if (!LITE_ && !schemaOk_()) { PropertiesService.getScriptProperties().setProperty('SCHEMA', SCHEMA_VER); SCHEMA_OK_ = true; }
  return { skus, partners, moves, maps, uploads, rules, memo, conf, quotes, photos, photoNames, orderDone, orderDays, orderBatch, baseRules: BASE_RULES, appVersion: APP_VERSION, me: me_(), sheetUrl: book_().getUrl(), appUrl: appUrl_() };
}

/* ---------- 쓰기 ---------- */
function moveRows_(list, batchLabel) {
  const given = (list.find((m) => m && m.batch) || {}).batch;
  const batch = given ? String(given).slice(0, 40) : Utilities.getUuid().slice(0, 13), at = now_(), by = me_();
  list = list.map(hqPack_);
  return list.map((m) => [
    m.id ? String(m.id).slice(0, 40) : Utilities.getUuid().slice(0, 13), m.date, MOVE_LABEL[m.type] || m.type, LOC_LABEL[m.loc] || m.loc,
    m.sku, Number(m.qty), m.memo || '', batch, batchLabel || '', at, by, m.partner || '', Number(m.price) || '', Number(m.usd) || '', Number(m.fx) || '',
  ]);
}
function addMoves(list, batchLabel) {
  return withLock_(() => { append_(TABS.MOVE, moveRows_(list, batchLabel)); return getData(); });
}
/** 빠른 저장: 기록만 붙이고, 전체 데이터를 다시 읽지 않고 방금 저장한 줄만 돌려줌 (입출고 창 저장 버튼용) */
function addMovesFast(list, batchLabel) {
  return withLock_(() => {
    const rows = moveRows_(list, batchLabel);
    append_(TABS.MOVE, rows);
    return { ok: true, moves: rows.map((r, i) => ({ id: r[0], date: r[1], type: list[i].type, loc: list[i].loc, sku: r[4], qty: Number(r[5]), memo: r[6], batch: r[7], batchLabel: r[8], at: r[9], by: r[10], partner: r[11], price: Number(r[12]) || 0, usd: Number(r[13]) || 0, fx: Number(r[14]) || 0 })) };
  });
}
function deleteBatch(batch) {
  return withLock_(() => {
    const sh = tab_(book_(), TABS.MOVE);
    const vals = rows_(TABS.MOVE), ats = new Set(), del = [];
    for (let i = vals.length - 1; i >= 0; i--) {
      if (str_(vals[i][7]) === batch || (!str_(vals[i][7]) && str_(vals[i][0]) === batch)) { ats.add(str_(vals[i][9])); del.push(i + 2); }
    }
    delRows_(sh, del);
    // 이 기록으로 '이미 뺀 주문'·'올린 파일'로 표시해 둔 것도 지움 → 같은 주문서를 다시 올릴 수 있음
    dropMarks_((r, bcol, atcol) => str_(r[bcol]) === batch || (!str_(r[bcol]) && nearAt_(str_(r[atcol]), ats)));
    return getData();
  });
}
/** 기록 시각이 거의 같은지 (같은 저장에서 나온 줄은 1~2초 안) */
function nearAt_(at, ats) {
  if (!at || !ats.size) return false;
  if (ats.has(at)) return true;
  const t = Date.parse(at.replace(' ', 'T'));
  if (isNaN(t)) return false;
  for (const a of ats) { const u = Date.parse(String(a).replace(' ', 'T')); if (!isNaN(u) && Math.abs(u - t) <= 2000) return true; }
  return false;
}
/** 처리주문(기록묶음 5번째 칸, 시각 4번째)·업로드(기록묶음 6번째, 시각 4번째) 표시 중 조건에 맞는 줄 지우기 */
function dropMarks_(match) {
  [[TABS.ORDER, 4, 3], [TABS.UPLOAD, 5, 3]].forEach(([t, bcol, atcol]) => {
    const sh = tab_(book_(), t), rows = rows_(t);
    const del = []; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], bcol, atcol)) del.push(i + 2);
    delRows_(sh, del);
  });
}
/** 기록이 없어진 '이미 뺀 주문'·'올린 파일' 표시 정리 (지운 기록·저장 도중 실패한 기록의 남은 표시). 화면을 열 때 최대 1시간에 한 번 */
function pruneOrphanMarks_() {
  const C = CacheService.getScriptCache();
  if (C.get('pruneMarks')) return;
  C.put('pruneMarks', '1', 3600);
  withLock_(() => {
    const mv = rows_(TABS.MOVE), batches = new Set(mv.map((r) => str_(r[7])).filter(Boolean)), ats = new Set(mv.map((r) => str_(r[9])).filter(Boolean));
    dropMarks_((r, bcol, atcol) => (str_(r[bcol]) ? !batches.has(str_(r[bcol])) : !nearAt_(str_(r[atcol]), ats)));
  });
}
function saveSkus(list) {
  return withLock_(() => {
    const vals = rows_(TABS.SKU);
    const idx = new Map(vals.map((r, i) => [str_(r[0]).toUpperCase(), i]));
    const add = [];
    list.forEach((s) => {
      const code = String(s.code || '').trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9_\-.]{0,39}$/.test(code) || !String(s.name || '').trim()) return;
      const row = [code, s.name, s.part || '', s.option || '', Math.max(0, num_(s.safety)), Math.max(1, num_(s.lead) || 50),
        s.active === false ? 'N' : 'Y', now_(), num_(s.cost) || '', num_(s.retail) || '', num_(s.wholesale) || '', num_(s.costUsd) || ''];
      if (idx.has(code) && idx.get(code) >= 0) putRow_(TABS.SKU, idx.get(code), row);
      else if (!idx.has(code)) { add.push(row); idx.set(code, -1); }
    });
    append_(TABS.SKU, add);
    return getData();
  });
}
/** SKU 삭제: 기록이 하나도 없는 SKU만 지울 수 있음 (있으면 '미사용'으로 숨기기) */
/** 상품 전체 삭제. 지우기 전에 탭마다 '백업_탭이름_날짜' 복사본을 만들어 둠 (잘못 지웠을 때 되살릴 수 있게) */
function deleteAllSkus(opt) {
  return withLock_(() => {
    opt = opt || {};
    const ss = book_(), stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyMMdd_HHmm');
    const targets = [TABS.SKU];
    if (opt.moves) targets.push(TABS.MOVE, TABS.ORDER, TABS.UPLOAD);
    if (opt.maps) targets.push(TABS.MAP, TABS.RULE);
    if (opt.photos) targets.push(TABS.PHOTO);
    const done = [];
    targets.forEach((t) => {
      const sh = tab_(ss, t), n = sh.getLastRow() - 1;
      if (n < 1) return;
      sh.copyTo(ss).setName(`백업_${t.name}_${stamp}`);
      sh.getRange(2, 1, n, Math.max(sh.getLastColumn(), t.head.length)).clearContent();
      done.push(`${t.name} ${n}줄`);
    });
    LITE_ = false;
    const d = getData();
    d.deleted = { done: done, backup: stamp };
    return d;
  });
}
function deleteSku(code) {
  return withLock_(() => {
    code = String(code || '').trim().toUpperCase();
    const used = rows_(TABS.MOVE).filter((r) => str_(r[4]).toUpperCase() === code).length;
    if (used) throw new Error(`${code}는 입출고 기록이 ${used}건 있어서 지울 수 없습니다. 수정에서 '사용 중' 체크를 풀어 숨겨 주세요.`);
    const sh = tab_(book_(), TABS.SKU);
    const vals = rows_(TABS.SKU);
    for (let i = vals.length - 1; i >= 0; i--) if (str_(vals[i][0]).toUpperCase() === code) delRow_(sh, i + 2);
    // 이 SKU로 연결해 둔 주문서 연결도 함께 정리
    const msh = tab_(book_(), TABS.MAP);
    const mv = rows_(TABS.MAP);
    for (let i = mv.length - 1; i >= 0; i--) if (str_(mv[i][2]).toUpperCase() === code) delRow_(msh, i + 2);
    return getData();
  });
}
function savePartner(p, oldName) {
  return withLock_(() => {
    const name = String(p.name || '').trim();
    if (!name) throw new Error('거래처 이름을 적어 주세요');
    const vals = rows_(TABS.PARTNER);
    const i = vals.findIndex((r) => str_(r[0]) === (oldName || name));
    const row = [name, p.basis || '직접입력', p.memo || '', now_()];
    if (i >= 0) putRow_(TABS.PARTNER, i, row); else append_(TABS.PARTNER, [row]);
    return getData();
  });
}
function deletePartner(name) {
  return withLock_(() => {
    const sh = tab_(book_(), TABS.PARTNER);
    const vals = rows_(TABS.PARTNER);
    for (let i = vals.length - 1; i >= 0; i--) if (str_(vals[i][0]) === name) delRow_(sh, i + 2);
    return getData();
  });
}
function upsertMaps_(list, at) {
  const vals = rows_(TABS.MAP);
  const idx = new Map(vals.map((r, i) => [str_(r[0]), i]));
  const add = [];
  (list || []).forEach((m) => {
    const row = [m.id, m.key, m.sku, Math.max(1, num_(m.mult) || 1), at];
    if (idx.has(m.id) && idx.get(m.id) >= 0) putRow_(TABS.MAP, idx.get(m.id), row);
    else if (!idx.has(m.id)) { add.push(row); idx.set(m.id, -1); }
  });
  append_(TABS.MAP, add);
}
/** 매칭 규칙 저장 (같은 ID면 고쳐 쓰기) */
function saveRules(list) {
  return withLock_(() => {
    const vals = rows_(TABS.RULE);
    const idx = new Map(vals.map((r, i) => [str_(r[0]), i]));
    const add = [], at = now_();
    (list || []).forEach((x) => {
      if (!x.id || !x.sku) return;
      const row = [x.id, x.name || '', x.opt || '', String(x.sku).toUpperCase(), Math.max(1, num_(x.mult) || 1), x.memo || '', at];
      if (idx.has(x.id) && idx.get(x.id) >= 0) putRow_(TABS.RULE, idx.get(x.id), row);
      else if (!idx.has(x.id)) { add.push(row); idx.set(x.id, -1); }
    });
    append_(TABS.RULE, add);
    return getData();
  });
}
function deleteRule(id) {
  return withLock_(() => {
    const sh = tab_(book_(), TABS.RULE);
    const vals = rows_(TABS.RULE);
    for (let i = vals.length - 1; i >= 0; i--) if (str_(vals[i][0]) === id) delRow_(sh, i + 2);
    return getData();
  });
}
/** 홈 화면 메모 (모두가 같이 보는 메모 한 장) */
/** 설정(회사 정보·도장 등) 저장: 항목별로 고쳐 쓰기 */
function saveConf(obj) {
  if (sbOn_()) {   // 웹판 연결 모드: 한 번에 덮어쓰기, 화면 데이터는 안 돌려줌 (화면은 웹판)
    const at = now_(), add = Object.keys(obj || {}).map((k) => [k, String(obj[k] === null || obj[k] === undefined ? '' : obj[k]), at]);
    append_(TABS.CONF, add);
    return true;
  }
  return withLock_(() => {
    const vals = rows_(TABS.CONF);
    const idx = new Map(vals.map((r, i) => [str_(r[0]), i]));
    const add = [], at = now_();
    Object.keys(obj || {}).forEach((k) => {
      const v = String(obj[k] === null || obj[k] === undefined ? '' : obj[k]);
      if (v.length > 49000) throw new Error('저장할 내용이 너무 큽니다 (시트 한 칸은 약 5만 글자까지). 도장 이미지는 도장 부분만 잘라서 다시 올려 주세요.');
      if (idx.has(k)) putRow_(TABS.CONF, idx.get(k), [k, v, at]); else add.push([k, v, at]);
    });
    append_(TABS.CONF, add);
    return getData();
  });
}
/** 상품 사진 저장 (상품 하나에 한 장, 화면에서 작게 줄여서 보냄) */
/** 상품 정보 수정 (재고 보기 카드에서). 코드를 바꾸면 기록·연결표·매칭규칙의 코드도 같이 바꿉니다. 숨겨 둔 원가 칸은 그대로 둡니다. */
function editSku(oldCode, s) {
  return withLock_(() => {
    oldCode = String(oldCode || '').trim().toUpperCase();
    const code = String(s.code || '').trim().toUpperCase(), name = String(s.name || '').trim();
    if (!/^[A-Z0-9][A-Z0-9_\-.]{0,39}$/.test(code)) throw new Error('코드는 영문 대문자·숫자·하이픈(-)만 쓸 수 있습니다.');
    if (!name) throw new Error('상품명을 적어 주세요.');
    const vals = rows_(TABS.SKU);
    const i = vals.findIndex((r) => str_(r[0]).toUpperCase() === oldCode);
    if (i < 0) throw new Error('수정할 상품을 찾지 못했습니다. 새로고침 후 다시 시도해 주세요.');
    if (code !== oldCode && vals.some((r) => str_(r[0]).toUpperCase() === code)) throw new Error(`${code} 코드는 이미 다른 상품이 쓰고 있습니다.`);
    const o = vals[i];
    // 사진은 같은 상품 묶음('f' + 묶음 이름)으로 저장됨. 예전 사진은 'p' + (부위|상품명)
    const fk = (nm) => 'f' + HASH_(famName_(nm));
    const oldKey = fk(str_(o[1])), newKey = fk(name), oldLegacy = 'p' + HASH_(`${str_(o[2]) || '기타'}|${str_(o[1])}`);
    const newLegacy = 'p' + HASH_(`${String(s.part || '').trim() || '기타'}|${name}`);
    putRow_(TABS.SKU, i, [code, name, String(s.part || '').trim(), String(s.option || '').trim(), Math.max(0, num_(s.safety)), Math.max(1, num_(s.lead) || 50),
      s.active === false ? 'N' : 'Y', now_(), o[8], s.retail === undefined ? o[9] : num_(s.retail) || '', s.wholesale === undefined ? o[10] : num_(s.wholesale) || '', o[11]]);
    if (code !== oldCode) {
      // 기록(SKU 5번째 칸) · 연결표(3번째) · 매칭규칙(4번째)의 코드 바꾸기
      [[TABS.MOVE, 5], [TABS.MAP, 3], [TABS.RULE, 4]].forEach(([t, col]) => {
        const sh = tab_(book_(), t), n = sh.getLastRow() - 1;
        if (n < 1) return;
        const rng = sh.getRange(2, col, n, 1), v = rng.getValues();
        let changed = false;
        v.forEach((r) => { if (String(r[0]).trim().toUpperCase() === oldCode) { r[0] = code; changed = true; } });
        if (changed) rng.setValues(v);
      });
    }
    // 상품명·부위가 바뀌면: 새 묶음에 사진이 없을 때 지금 사진(묶음 사진 또는 예전 방식 사진)을 새 묶음 이름으로 복사해 붙임
    if (oldKey !== newKey || oldLegacy !== newLegacy) {
      LITE_ = false;
      const ph = rows_(TABS.PHOTO);
      if (!ph.some((r) => str_(r[0]) === newKey)) {
        const src = ph.find((r) => str_(r[0]) === oldKey) || ph.find((r) => str_(r[0]) === oldLegacy);
        if (src) append_(TABS.PHOTO, [[newKey, name, src[2], now_()]]);
      }
    }
    return getData();
  });
}
function savePhoto(key, name, data) {
  return withLock_(() => {
    if (String(data || '').length > 49000) throw new Error('사진이 너무 큽니다. 다른 사진으로 다시 시도해 주세요.');
    // 속도: 다른 사진들(큰 글자 덩어리)은 읽지 않고 '상품키' 칸만 읽어서 자리를 찾음. 전체 데이터도 다시 보내지 않음
    const i = photoKeys_().indexOf(key);
    const row = [key, name || '', data || '', now_()];
    if (i >= 0) putRow_(TABS.PHOTO, i, row); else append_(TABS.PHOTO, [row]);
    return { ok: true, key: key };
  });
}
function deletePhoto(key) {
  return withLock_(() => {
    const sh = tab_(book_(), TABS.PHOTO);
    const del = new Set([].concat(key));
    const keys = photoKeys_();
    for (let i = keys.length - 1; i >= 0; i--) if (del.has(keys[i])) delRow_(sh, i + 2);
    return { ok: true, key: key };
  });
}
function photoKeys_() {
  const sh = tab_(book_(), TABS.PHOTO), n = sh.getLastRow() - 1;
  return n < 1 ? [] : sh.getRange(2, 1, n, 1).getValues().map((r) => str_(r[0]));
}
/** 오늘 달러 환율 (구글 파이낸스): 설정 탭 빈 칸에 잠깐 수식을 넣어 읽고 지움 */
function getFx() {
  const sh = tab_(book_(), TABS.CONF);
  const cell = sh.getRange('F1');
  cell.setFormula('=GOOGLEFINANCE("CURRENCY:USDKRW")');
  SpreadsheetApp.flush();
  let v = Number(cell.getValue());
  for (let k = 0; k < 3 && !(v > 0); k++) { Utilities.sleep(800); SpreadsheetApp.flush(); v = Number(cell.getValue()); }
  cell.clearContent();
  if (!(v > 0)) throw new Error('오늘 환율을 가져오지 못했습니다. 환율 칸에 직접 입력해 주세요.');
  return Math.round(v * 100) / 100;
}
/** 설정 항목 지우기 (예: 공급자 회사 삭제) */
function deleteConf(key) {
  return withLock_(() => {
    const sh = tab_(book_(), TABS.CONF);
    const vals = rows_(TABS.CONF);
    for (let i = vals.length - 1; i >= 0; i--) if (str_(vals[i][0]) === key) delRow_(sh, i + 2);
    return getData();
  });
}
/** 견적서 저장 (같은 번호면 고쳐 쓰기) */
function saveQuote(q) {
  return withLock_(() => {
    const vals = rows_(TABS.QUOTE);
    const i = vals.findIndex((r) => str_(r[0]) === q.no);
    const row = [q.no, q.date, q.to, num_(q.total), num_(q.supply), num_(q.vat), JSON.stringify(q.body || {}), me_(), now_()];
    if (i >= 0) putRow_(TABS.QUOTE, i, row); else append_(TABS.QUOTE, [row]);
    return getData();
  });
}
function deleteQuote(no) {
  return withLock_(() => {
    const sh = tab_(book_(), TABS.QUOTE);
    const vals = rows_(TABS.QUOTE);
    for (let i = vals.length - 1; i >= 0; i--) if (str_(vals[i][0]) === no) delRow_(sh, i + 2);
    return getData();
  });
}
/** 견적서 PDF를 구글 드라이브 '올투게더나우 견적서' 폴더에 저장하고 주소를 돌려줌 */
function savePdf(base64, filename) {
  const name = '올투게더나우 견적서';
  const it = DriveApp.getFoldersByName(name);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(name);
  const blob = Utilities.newBlob(Utilities.base64Decode(base64), 'application/pdf', filename);
  return folder.createFile(blob).getUrl();
}
/** 네이버 원가 관리 시트에서 시작일~종료일이 걸친 달 탭(예: '202610월', '202611월')을 읽어 한 표로 합쳐 돌려줌 (날짜 거르기는 화면에서) */
function readNaverSheet(url, from, to) {
  if (String(url || '').trim().toUpperCase() === 'API') return readApiOrders_(from, to || from);
  const id = (String(url || '').match(/[-\w]{25,}/) || [])[0];
  if (!id) throw new Error('구글 시트 주소를 확인해 주세요.');
  let ss;
  try { ss = SpreadsheetApp.openById(id); } catch (e) { throw new Error('시트를 열 수 없습니다. 주소와 공유 권한을 확인해 주세요.'); }
  to = to || from;
  const months = [];
  let y = Number(String(from).slice(0, 4)), m = Number(String(from).slice(5, 7));
  const ey = Number(String(to).slice(0, 4)), em = Number(String(to).slice(5, 7));
  for (let k = 0; k < 24 && (y < ey || (y === ey && m <= em)); k++) { months.push(String(y) + String(m).padStart(2, '0')); m++; if (m > 12) { m = 1; y++; } }
  const sheets = ss.getSheets(), tabs = [], missing = [];
  let base = null; const out = [];
  months.forEach((ym) => {
    // 탭 이름 모양이 달라도 찾음: 202611월 · 2026/11월 · 2026-11 · 2026.11 · 2026년 11월
    const sh = sheets.find((x) => { const m = x.getName().match(/^\s*(20\d{2})\s*[\/.\-_년]?\s*(\d{1,2})(?!\d)/); return m && m[1] + m[2].padStart(2, '0') === ym; });
    if (!sh) { missing.push(ym); return; }
    tabs.push(sh.getName());
    const v = sh.getDataRange().getDisplayValues();
    if (!v.length) return;
    if (!base) { base = v[0].map((h) => String(h).trim()); out.push(base); }
    // 달마다 열 순서가 달라도 제목 이름으로 맞춰 붙임
    const idx = base.map((h) => v[0].map((x) => String(x).trim()).indexOf(h));
    for (let r = 1; r < v.length; r++) out.push(idx.map((c) => (c >= 0 ? v[r][c] : '')));
  });
  if (!tabs.length) throw new Error(`${months.map((x) => x.slice(0, 4) + '/' + x.slice(4) + '월').join(', ')} 탭을 찾지 못했습니다. 시트에 그 달 탭이 있는지 확인해 주세요.`);
  return { title: ss.getName(), tab: tabs.join(' + '), missing: missing, values: out };
}


/* ===================== 쿠팡 매출장 =====================
 * 계정별 '일별 매출장' 시트(탭 이름 = 20261128 처럼 날짜)에서 옵션별 판매량을 읽어 네이버 주문서와 같은 모양의 표로 바꿈.
 * 판매방식이 로켓그로스면 그 계정의 쿠팡 창고(쿠팡 휴책·쿠팡 유큐어), 판매자배송이면 본사창고에서 뺌.
 * 매출장에는 주문번호가 없어서 '계정·날짜·판매방식·옵션'으로 고유번호를 만들어 같은 날을 두 번 읽어도 두 번 빠지지 않게 함. */
const CP_HEAD = ['상품주문번호', '주문일', '주문상태', '계정', '판매방식', '상품명', '옵션정보', '수량', '위치'];
function cpKey_(acct, day, how, name, opt) { return 'CP-' + HASH_([acct, day, how, name, opt].join('|')); }
function coupangSheetsConf_(conf) { try { const a = JSON.parse((conf || confMap_()).coupangSheets || '[]'); return Array.isArray(a) ? a.filter((x) => x && x.url) : []; } catch (e) { return []; } }
function readCoupangSheets(list, from, to) {
  to = to || from;
  const accts = list && list.length ? list : coupangSheetsConf_();
  if (!accts.length) throw new Error('쿠팡 매출장 시트 주소가 없습니다. 엑셀 입출고 화면의 쿠팡 칸에 주소를 넣어 주세요.');
  const out = [CP_HEAD], tabs = [], missing = [], titles = [];
  const days = []; for (let d = from, k = 0; d <= to && k < 62; d = dayShift_(d, 1), k++) days.push(d);
  accts.forEach((a) => {
    const id = (String(a.url || '').match(/[-\w]{25,}/) || [])[0];
    if (!id) throw new Error(`${a.name} 매출장 주소를 확인해 주세요.`);
    let ss; try { ss = SpreadsheetApp.openById(id); } catch (e) { throw new Error(`${a.name} 매출장을 열 수 없습니다. 주소와 공유 권한을 확인해 주세요.`); }
    titles.push(ss.getName());
    const byName = new Map(ss.getSheets().map((x) => [x.getName().replace(/[^\d]/g, ''), x]));
    days.forEach((d) => {
      const sh = byName.get(d.replace(/-/g, ''));
      if (!sh) { missing.push(`${a.name} ${d.slice(5)}`); return; }
      const v = sh.getDataRange().getDisplayValues(); if (v.length < 2) { missing.push(`${a.name} ${d.slice(5)}`); return; }
      tabs.push(`${a.name} ${d.slice(5)}`);
      const h = v[0].map(NORM_), ci = (n) => h.indexOf(n);
      const cFull = ci('옵션명'), cName = ci('상품명'), cHow = ci('판매방식'), cQty = ci('판매량') >= 0 ? ci('판매량') : ci('수량'), cView = ci('조회');
      if (cName < 0 || cQty < 0) return;
      const agg = new Map(), main = new Map();
      for (let i = 1; i < v.length; i++) {
        const r = v[i], q = num_(r[cQty]); if (!q) continue;
        const name = NORM_(r[cName]), full = cFull >= 0 ? NORM_(r[cFull]) : name, how = cHow >= 0 ? NORM_(r[cHow]) : '';
        const opt = full.indexOf(name) === 0 ? full.slice(name.length) : ', ' + full;
        const k = [how, name, opt].join('¦');
        // 로켓그로스는 같은 옵션이 여러 줄이면 반품 상품(쿠팡이 할인해서 파는 것)이 섞인 것 → 제일 많이 팔린 줄 하나만 우리 판매로 봄
        if (/그로스/.test(how) && q > 0) { const m = main.get(k), vw = cView >= 0 ? num_(r[cView]) : 0; if (!m || q > m.q || (q === m.q && vw > m.vw)) main.set(k, { q, vw }); continue; }
        agg.set(k, (agg.get(k) || 0) + q);
      }
      for (const [k, m] of main) agg.set(k, (agg.get(k) || 0) + m.q);
      for (const [k, q] of agg) {
        if (!q) continue;   // 마이너스 = 그날 반품·취소가 더 많음 → 자동 출고에서 '반품 입고'로 되돌림
        const [how, name, opt] = k.split('¦');
        const loc = /그로스/.test(how) ? (a.loc || '본사창고') : '본사창고';
        out.push([cpKey_(a.name, d, how, name, opt), d, '', a.name, how, name, opt, String(q), loc]);
      }
    });
  });
  return { title: '쿠팡 매출장', tab: tabs.length ? `${from === to ? from.slice(5) : from.slice(5) + '~' + to.slice(5)} (${accts.map((a) => a.name).join('·')})` : '', missing, values: out, titles };
}
const LOC_OF_ = (t) => { t = NORM_(t); return /휴책/.test(t) ? 'hck' : /유큐어/.test(t) ? 'ycu' : /쿠팡|로켓/.test(t) ? 'coupang' : /파스토|fassto/i.test(t) ? 'fassto' : 'hq'; };
/* ===================== 네이버 자동 출고 =====================
 * 매일 정해진 시각에 autoNaverTrigger 가 실행됩니다 (켜기: 화면의 '매일 자동 출고 켜기').
 * 화면(Index.html)의 주문서 출고와 같은 규칙으로 처리합니다:
 *   주문일시로 날짜 거르기 · 취소/반품/교환 제외 · 이미 뺀 주문(주문열쇠) 제외 · 연결표 → SKU 코드 → 매칭 규칙 순으로 SKU 찾기
 * 연결 못 한 주문은 빼지 않고 '확인 필요'로 남깁니다 (화면에서 한 번 연결하면 다음부터 자동).
 */
/** 옵션 글자로 실제 개수 짐작: 한쪽·한팔·1p = 1개 · 1쌍·양쪽·양팔 = 2개 · 2쌍 = 4개 · 3p/3개 = 3개 (연결표에 저장된 배수가 있으면 그게 우선) */
function packMult(name, opt) {
  const f = (t) => {
    t = String(t || ''); let m = t.match(/(\d+)\s*쌍/);
    if (m && Number(m[1])) return Number(m[1]) * 2;
    if (/양쪽|양팔|양발|양손|한\s*쌍/.test(t)) return 2;
    if (/한쪽|한팔|한발|한손|외발/.test(t)) return 1;
    m = t.match(/(\d+)\s*(?:p|pcs|ea|개입|개)(?![a-z])/i);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= 10) return Number(m[1]);
    return 0;
  };
  return f(opt) || (String(name || '').length <= 20 ? f(name) : 0) || 1;
}
// 같은 상품 묶음 이름: 끝에 붙은 사이즈·색상·수량 글자를 뗌 (예: '바른요 허리 XL' → '바른요 허리', '엘보 보호대 SET' → '엘보 보호대')
const FAM_TAIL_ = /^(?:(?:x{0,3}s|m|x{0,3}l|[2-5]xl|free|f|프리|소|중|대|특대|소형|중형|대형|\d+\s*p|\d+\s*개입?|\d+\s*쌍|set|세트|한쪽|양쪽|한팔|양팔|좌|우|왼쪽|오른쪽|블랙|검정|화이트|흰색|그레이|회색|네이비|베이지|블루|레드|핑크|스킨|그린|브라운|퍼플|옐로우)(?:\(.*\))?|\(.*\)|\[.*\])$/i;
function famName_(name) {
  const t = String(name || '').replace(/\s+/g, ' ').trim().split(' ');
  while (t.length > 1 && FAM_TAIL_.test(t[t.length - 1])) t.pop();
  let s = t.join(' ');
  const m = s.match(/^(.*[가-힣])(?:x{0,3}s|m|x{0,3}l|[2-5]xl)$/i);   // 붙여 쓴 사이즈: '허리XL' → '허리'
  if (m && m[1].trim()) s = m[1];
  return s.trim().toLowerCase();
}
const HASH_ = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const NORM_ = (s) => String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim();
function dayOf_(v) {
  const t = NORM_(v); let m = t.match(/(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return '';
}
function confMap_() { const c = {}; rows_(TABS.CONF).forEach((r) => { if (str_(r[0])) c[str_(r[0])] = String(r[1] === null || r[1] === undefined ? '' : r[1]); }); return c; }
function dayShift_(d, n) { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return Utilities.formatDate(x, Session.getScriptTimeZone(), 'yyyy-MM-dd').slice(0, 10); }
/** 네이버 API로 받은 주문(API주문 탭)을 원가 관리 시트와 같은 모양의 표로 돌려줌 */
function readApiOrders_(from, to) {
  if (sbOn_()) {   // 웹판 연결 모드: 웹판 서버(/api/naver)가 네이버 커머스API에 직접 물어봄
    const cf = confMap_(), web = String(cf.webUrl || '').replace(/\/+$/, ''), basis = cf.naverBasis === 'order' ? 'order' : 'ship';
    if (!web) throw new Error('웹판 주소를 아직 모릅니다. 웹판을 한 번 열어 주세요.');
    const r = UrlFetchApp.fetch(`${web}/api/naver?from=${from}&to=${to}&basis=${basis}`, { muteHttpExceptions: true });
    let j = {}; try { j = JSON.parse(r.getContentText('UTF-8')); } catch (e) { j = { ok: false, error: '웹판 서버 응답 ' + r.getResponseCode() }; }
    if (!j.ok) throw new Error('네이버 API: ' + (j.error || '') + (j.code ? ' (' + j.code + ')' : ''));
    return { title: '네이버 API', tab: j.tab || '', missing: [], values: j.values || [] };
  }
  const head = ['상품주문번호', '주문일시', '주문상태', '클레임상태', '배송속성', '상품번호', '상품명', '옵션정보', '수량', '판매자관리코드', '옵션관리코드'];
  const out = [head];
  rows_(TABS.API).forEach((r) => {
    if (!str_(r[0])) return;
    const d = dayOf_(r[3]);
    if (from && (!d || d < from)) return;
    if (to && d > to) return;
    out.push([str_(r[0]), str_(r[3]), str_(r[4]), str_(r[5]), str_(r[6]), str_(r[7]), str_(r[8]), str_(r[9]), str_(r[10]), str_(r[11]), str_(r[12])]);
  });
  return { title: '네이버 API', tab: 'API주문', missing: [], values: out };
}
/** 자동 출고.
 *  - 원가 관리 시트 방식(naverSource 없음): 매일 정한 시각에, 마지막 처리일 다음날 ~ 어제 주문
 *  - 네이버 API 방식(naverSource = 'api'): 10분마다, 최근 7일 주문 중 아직 안 뺀 것 + 취소·반품 확정된 것은 되돌림 */
function autoNaverShip_(opt) {
  opt = opt || {};
  const conf = confMap_(), cp = opt.kind === 'coupang', api = !cp && conf.naverSource === 'api';
  const tz = Session.getScriptTimeZone(), todayStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd').slice(0, 10);
  if (cp && !coupangSheetsConf_(conf).length) throw new Error('쿠팡 매출장 시트 주소가 저장되어 있지 않습니다. 엑셀 입출고 화면의 쿠팡 칸에서 한 번 [매출장에서 가져오기]를 해 주세요.');
  if (!cp && !api && !conf.naverSheet) throw new Error('네이버 원가 관리 시트 주소가 저장되어 있지 않습니다. 엑셀 입출고 화면에서 한 번 [시트에서 가져오기]를 해 주세요.');
  const yest = opt.to || (api ? todayStr : dayShift_(todayStr, -1));
  // 쿠팡: 매출장이 늦게 채워질 수 있어 최근 3일을 다시 읽음 (고유번호로 이미 뺀 줄은 건너뜀). 처음 켠 날보다 앞은 안 읽음
  let from = opt.from || (api ? dayShift_(todayStr, -6) : cp ? (conf.coupangAutoLast ? dayShift_(conf.coupangAutoLast, -2) : yest) : (conf.naverAutoLast ? dayShift_(conf.naverAutoLast, 1) : yest));
  if (cp && !opt.from && conf.coupangAutoFrom && from < conf.coupangAutoFrom) from = conf.coupangAutoFrom;
  const floor = dayShift_(yest, -13); if (from < floor) from = floor;
  if (from > yest) return { from, to: yest, units: 0, moves: 0, pending: [], note: '처리할 새 날짜가 없습니다' };
  const sheet = cp ? readCoupangSheets(null, from, yest) : api ? readApiOrders_(from, yest) : readNaverSheet(conf.naverSheet, from, yest), v = sheet.values;
  const head = (v[0] || []).map(NORM_);
  const col = (names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } for (const n of names) { const i = head.findIndex((h) => h.indexOf(n) >= 0); if (i >= 0) return i; } return -1; };
  const cDate = col(['발송처리일', '발송일', '발송일시', '출고일', '배송시작일', '주문일시', '주문일', '결제일']), cStatus = col(['상품주문상태', '주문상태', '배송상태']), cClaim = col(['클레임상태']);
  const cPno = col(['상품번호']), cName = col(['상품명', '노출상품명', '등록상품명', '제품명', '품명']), cOpt = col(['옵션정보', '등록옵션명', '노출옵션명', '옵션명', '옵션']), cQty = col(['수량', '구매수(수량)', '주문수량', '구매수량']);
  const cNo = col(['상품주문번호']), cAttr = col(['배송속성', '배송구분', '배송방법']), cCode1 = col(['판매자관리코드']), cCode2 = col(['옵션관리코드']), cLoc = head.indexOf('위치');
  if (cDate < 0 || cName < 0 || cQty < 0) throw new Error('주문일시·상품명·수량 열을 찾지 못했습니다.');
  const liveB = new Set(rows_(TABS.MOVE).map((r) => str_(r[7])).filter(Boolean));
  const done = new Set(rows_(TABS.ORDER).filter((r) => !str_(r[4]) || liveB.has(str_(r[4]))).map((r) => str_(r[0])));   // 기록 묶음이 지워진 표시는 무시
  const skus = new Set(rows_(TABS.SKU).map((r) => str_(r[0]).toUpperCase()).filter(Boolean));
  const maps = new Map(rows_(TABS.MAP).filter((r) => str_(r[0])).map((r) => [str_(r[0]), { sku: str_(r[2]), mult: num_(r[3]) || 1 }]));
  const rules = rows_(TABS.RULE).filter((r) => str_(r[0]) && str_(r[3])).map((r) => ({ name: str_(r[1]).toLowerCase(), opt: str_(r[2]).toLowerCase(), sku: str_(r[3]).toUpperCase(), mult: num_(r[4]) || 1, fix: /배수고정/.test(str_(r[5])) })).concat(baseRules_());
  const words = (s) => s.split(' ').filter(Boolean).map((w) => w.replace(/_/g, ' '));   // '_' = 띄어쓰기
  const skuOk = (v) => v === '__skip' || String(v).split('+').every((x) => skus.has(x.trim()));   // 'A+B' 묶음 (양쪽 = 왼+오) · '__skip' = 차감 안 함
  const seen = new Map(), agg = new Map(), orderNos = [], pending = [];
  let rowsUsed = 0, reversed = 0;
  for (let i = 1; i < v.length; i++) {
    const r = v[i];
    if (!r.some((c) => NORM_(c))) continue;
    let key;
    if (cNo >= 0) key = NORM_(r[cNo]);
    else { const base = [cDate, cPno, cName, cOpt, cQty].map((c) => (c >= 0 ? NORM_(r[c]) : '')).join('|'); const k = (seen.get(base) || 0) + 1; seen.set(base, k); key = 'S' + HASH_(base) + '-' + k; }
    const d = dayOf_(r[cDate]); if (!d || d < from || d > yest) continue;
    const st = `${cStatus >= 0 ? r[cStatus] : ''} ${cClaim >= 0 ? r[cClaim] : ''}`;
    const cancelled = /취소|반품|교환|환불/.test(st);
    // API 방식: 이미 뺀 주문이 나중에 '취소 완료'·'반품 완료'되면 재고를 되돌림 (취소 요청·교환은 그대로 둠)
    const finalCancel = api && key && done.has(key) && !done.has(key + ':R') && /(^|\s)(취소|반품)(\s|$)|취소완료|반품완료/.test(st) && !/교환/.test(st);
    if (cancelled && !finalCancel) continue;
    if (!finalCancel && key && done.has(key)) continue;
    const name = NORM_(r[cName]), op = cOpt >= 0 ? NORM_(r[cOpt]) : '', qty = num_(r[cQty]);
    if (!name || !qty || (qty < 0 && !cp)) continue;
    const mkey = op ? `${name} ¦ ${op}` : name;
    let hit = maps.get(HASH_(mkey));
    // 판매자관리코드·옵션관리코드에 SKU 코드를 적어 두면 바로 연결
    if (!hit) { const code = [cCode2, cCode1].map((c) => (c >= 0 ? NORM_(r[c]).toUpperCase() : '')).find((x) => x && skus.has(x)); if (code) hit = { sku: code, mult: 1 }; }
    if (!hit) { const t = (`${name} ${op}`.toUpperCase().match(/[A-Z0-9][A-Z0-9_\-.]*/g) || []).find((x) => skus.has(x)); if (t) hit = { sku: t, mult: packMult(name, op) }; }
    if (!hit) { const n = name.toLowerCase(), o = op.toLowerCase(); const rule = rules.find((x) => skuOk(x.sku) && (x.name || x.opt) && words(x.name).every((w) => n.indexOf(w) >= 0) && words(x.opt).every((w) => o.indexOf(w) >= 0)); if (rule) hit = { sku: rule.sku, mult: rule.mult > 1 || rule.fix || rule.sku.indexOf('+') > 0 ? rule.mult : packMult(name, op) }; }
    if (!hit || !hit.sku) { if (!finalCancel) pending.push({ day: d, name, opt: op, qty }); continue; }
    const loc = cLoc >= 0 && NORM_(r[cLoc]) ? LOC_OF_(r[cLoc]) : cAttr >= 0 && /N\s*배송|도착보장|풀필먼트|NFA|파스토|FASSTO/i.test(NORM_(r[cAttr])) ? 'fassto' : 'hq';
    if (cp && qty < 0) {   // 쿠팡 반품: 그 창고에 되돌림
      if (key) orderNos.push({ no: key, day: d }); reversed++;
      if (hit.sku !== '__skip') for (const k of hit.sku.split('+')) { const ak = k.trim() + '|' + loc + '|' + d + '|R'; agg.set(ak, (agg.get(ak) || 0) - qty * hit.mult); }
      continue;
    }
    if (finalCancel) {
      orderNos.push({ no: key + ':R', day: d }); reversed++;
      if (hit.sku !== '__skip') for (const k of hit.sku.split('+')) { const ak = k.trim() + '|' + loc + '|' + d + '|R'; agg.set(ak, (agg.get(ak) || 0) + qty * hit.mult); }
      continue;
    }
    rowsUsed++;
    if (key) orderNos.push({ no: key, day: d });
    if (hit.sku === '__skip') continue;
    for (const k of hit.sku.split('+')) { const ak = k.trim() + '|' + loc + '|' + d; agg.set(ak, (agg.get(ak) || 0) + qty * hit.mult); }
  }
  const src = cp ? '쿠팡 매출장' : api ? '네이버 API' : '네이버 원가 관리';
  const list = [...agg].map(([k, q]) => {
    const [sku, loc, d, rev] = k.split('|');
    if (rev) return { sku, loc, qty: q, type: 'return', date: d, memo: `${src} · ${d.slice(5)} ${cp ? '반품' : '주문 취소·반품'} 되돌림 (자동)` };
    return { sku, loc, qty: -q, type: loc === 'fassto' ? 'nsale' : loc === 'hck' || loc === 'ycu' || loc === 'coupang' ? 'csale' : 'ship', date: d, memo: `${src} · ${d.slice(5)} ${cp ? '판매분' : '주문분'} (자동)` };
  }).sort((a, b) => a.date.localeCompare(b.date));
  const units = list.filter((m) => m.qty < 0).reduce((a, m) => a - m.qty, 0);
  withLock_(() => {
    const at = now_(), batch = Utilities.getUuid().slice(0, 13);
    list.forEach((m) => { m.batch = batch; });
    if (list.length) append_(TABS.MOVE, moveRows_(list, `${cp ? '쿠팡 자동 출고' : api ? '네이버 API 자동 출고' : '네이버 자동 출고'} (${from === yest ? yest : from + '~' + yest})`));
    if (orderNos.length) append_(TABS.ORDER, orderNos.map((n) => [n.no, n.day, cp ? '쿠팡 자동 출고' : api ? '네이버 API' : '네이버 자동 출고', at, list.length ? batch : '']));
  });
  const log = { at: now_(), from, to: yest, units, moves: list.length, orders: rowsUsed, reversed, pending: pending.slice(0, 200), pendingCount: pending.length, tab: sheet.tab, source: cp ? 'coupang' : api ? 'api' : 'sheet', missing: (sheet.missing || []).slice(0, 20) };
  const save = cp ? { coupangAutoLog: JSON.stringify(log), coupangAutoLast: yest } : { naverAutoLog: JSON.stringify(log) };
  if (cp && !conf.coupangAutoFrom) save.coupangAutoFrom = from;
  if (!cp && !api) save.naverAutoLast = yest;
  saveConf(save);
  return log;
}
/** 시간 트리거가 부르는 함수 (실패해도 기록만 남김) */
function autoNaverTrigger() {
  if (sbOn_()) { try { runWebReq_(confMap_()); } catch (e) { /* 결과는 runResult 에 */ } }
  const c = confMap_(), tz = Session.getScriptTimeZone(), now = new Date(), hour = Number(Utilities.formatDate(now, tz, 'H')), today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  // 네이버: 켜져 있고 (API 방식이거나) 정한 시각이 지났고 오늘 아직 안 했으면
  const nvOn = c.naverAuto === 'on', nvApi = c.naverSource === 'api';
  if (nvOn && ((nvApi && nvTick_()) || (!nvApi && hour >= (Number(c.naverAutoHour) || 9) && c.naverAutoRan !== today))) {
    try { autoNaverShip_({}); if (!nvApi) saveConf({ naverAutoRan: today }); }
    catch (e) { try { saveConf({ naverAutoLog: JSON.stringify({ at: now_(), error: String(e && e.message || e) }) }); } catch (e2) { /* 무시 */ } }
  }
  // 중국 발주서 입고: 켜져 있으면 매번 (새 입고 줄만)
  if (c.poAuto === 'on' && poTick_()) { try { autoPoInbound_(); } catch (e) { try { saveConf({ poAutoLog: JSON.stringify({ at: now_(), error: String(e && e.message || e) }) }); } catch (e2) { /* 무시 */ } } }
  // 쿠팡: 켜져 있고 정한 시각이 지났고 오늘 아직 안 했으면
  if (c.coupangAuto === 'on' && hour >= (Number(c.coupangAutoHour) || 11) && c.coupangAutoRan !== today) {
    try { autoNaverShip_({ kind: 'coupang' }); saveConf({ coupangAutoRan: today }); }
    catch (e) { try { saveConf({ coupangAutoLog: JSON.stringify({ at: now_(), error: String(e && e.message || e) }) }); } catch (e2) { /* 무시 */ } }
  }
  if (sbOn_()) { try { saveConf({ bridgeTick: now_() }); } catch (e) { /* 무시 */ } }
}
/** 중국 발주서는 1시간에 한 번만 읽음 (웹판 연결 모드는 5분마다 깨어나므로) */
function nvTick_() { if (!sbOn_()) return true; const C = CacheService.getScriptCache(); if (C.get('nvTick')) return false; C.put('nvTick', '1', 1700); return true; }
function poTick_() { if (!sbOn_()) return true; const C = CacheService.getScriptCache(); if (C.get('poTick')) return false; C.put('poTick', '1', 3300); return true; }
/* ---------- 중국 발주서 시트 '입고' 탭 → 본사창고 입고 ----------
 * 탭 이름이 'YYYY-MM-DD 입고'인 탭만 읽음 (그 날짜 = 입고일). 시작일(기본: 11/27 실사 다음 날)보다 앞 탭은 안 읽음.
 * 줄마다 열쇠 'PO-탭이름-줄번호' → 처리주문 탭에 표시해서 같은 줄은 두 번 안 들어감 (기록을 지우면 표시도 풀림) */
const PO_TAB_RE = /^\s*(\d{4})[-.\/]\s*(\d{1,2})[-.\/]\s*(\d{1,2})\s*입고/;
/** 입고 수량 칸 나누기: 'S - 100, M - 150' → [['S',100],['M',150]] · '블랙 - M 100, L 200' → [['블랙 M',100],['블랙 L',200]] · '500' → [['',500]] */
function poSplit_(t) {
  t = NORM_(t); if (!t) return [];
  if (/^[\d,]+\s*(개|pcs|ea|세트|set|쌍)?$/i.test(t)) return [['', Number(t.replace(/[^\d]/g, '')) || 0]];
  const out = []; let prefix = '';
  const num = (x) => Number(String(x).replace(/[^\d]/g, '')) || 0;
  String(t).split(/\s*,\s*(?!\d{3}(?!\d))|[\/\n·;]+/).forEach((seg) => {   // 쉼표로 나누되 1,000 같은 숫자 쉼표는 그대로
    seg = NORM_(seg); if (!seg) return;
    const m = seg.match(/^([^\d][^-:=]*?)\s*[-:=]\s*(.+)$/);
    if (m) {
      const r = m[2].match(/^(.*?)\s*(\d[\d,]*)\s*(개|pcs|ea|세트|set|쌍)?$/i); if (!r) return;
      if (NORM_(r[1])) { prefix = NORM_(m[1]); out.push([prefix + ' ' + NORM_(r[1]), num(r[2])]); } else { prefix = ''; out.push([NORM_(m[1]), num(r[2])]); }
      return;
    }
    const r = seg.match(/^(.*?)\s*(\d[\d,]*)\s*(개|pcs|ea|세트|set|쌍)?$/i); if (!r) return;
    out.push([NORM_((prefix ? prefix + ' ' : '') + NORM_(r[1])), num(r[2])]);
  });
  return out.filter((x) => x[1] > 0);
}
function readPoSheet(url, from) {
  const id = (String(url || '').match(/[-\w]{25,}/) || [])[0];
  if (!id) throw new Error('중국 발주서 시트 주소를 확인해 주세요.');
  let ss; try { ss = SpreadsheetApp.openById(id); } catch (e) { throw new Error('중국 발주서 시트를 열 수 없습니다. 주소와 공유 권한을 확인해 주세요.'); }
  const tabs = ss.getSheets().map((sh) => { const m = sh.getName().match(PO_TAB_RE); return m ? { sh, name: sh.getName(), date: `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` } : null; })
    .filter((t) => t && (!from || t.date >= from)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let head = null; const rows = [];
  tabs.forEach((t) => {
    const rg = t.sh.getDataRange(), v = rg.getDisplayValues();
    // 병합된 칸은 왼쪽 위에만 글자가 있음 → 병합 범위 전체에 같은 글자를 채움 (상품명이 여러 줄에 걸쳐 병합된 경우)
    try { rg.getMergedRanges().forEach((m) => { const r0 = m.getRow() - 1, c0 = m.getColumn() - 1, val = (v[r0] || [])[c0]; for (let i = 0; i < m.getNumRows(); i++) for (let j = 0; j < m.getNumColumns(); j++) if (v[r0 + i] && !NORM_(v[r0 + i][c0 + j])) v[r0 + i][c0 + j] = val; }); } catch (e) { /* 무시 */ }
    let hi = v.findIndex((r) => r.some((c) => /제품|품명|품목|모델|상품|수량|내용|DESCRIPTION|QTY/i.test(String(c))));   // 제목 줄 (없으면 첫 줄부터 내용)
    const own = hi >= 0 ? v[hi].map((c, i) => NORM_(c) || `열 ${i + 1}`) : null;
    if (!head && own) head = own;
    for (let i = hi + 1; i < v.length; i++) { const r = v[i]; if (!r.some((c) => NORM_(c))) continue; rows.push([t.date, t.name, ...r.map(NORM_), 'PO-' + t.name.replace(/\s+/g, '') + '-' + (i + 1)]); }
  });
  const w = Math.max(head ? head.length : 0, ...rows.map((r) => r.length - 3), 1);
  const h = Array.from({ length: w }, (_, i) => (head && head[i]) || `열 ${i + 1}`);
  const fix = (r) => { const mid = r.slice(2, -1); while (mid.length < w) mid.push(''); return [r[0], r[1], ...mid.slice(0, w), r[r.length - 1]]; };
  // 수량 칸에 'S - 100, M - 150'처럼 여러 개가 적혀 있으면 한 줄씩 나눔 → '옵션(수량 칸)'·'수량(나눔)' 열, 열쇠 끝에 -1, -2 …
  let qi = -1; h.forEach((x, i) => { if (/수량|QTY/i.test(x)) qi = i; });
  const out = [];
  rows.map(fix).forEach((r) => {
    const parts = qi >= 0 ? poSplit_(r[2 + qi]) : [];
    if (!parts.length) { out.push([...r.slice(0, -1), '', qi >= 0 ? '' : '', r[r.length - 1]]); return; }
    parts.forEach(([op, q], k) => out.push([...r.slice(0, -1), op, String(q), r[r.length - 1] + (parts.length > 1 || op ? '-' + (k + 1) : '')]));
  });
  return { title: ss.getName(), tabs: tabs.map((t) => t.name), values: [['입고일', '입고 탭', ...h, '옵션(수량 칸)', '수량(나눔)', '입고 열쇠'], ...out] };
}
/** 자동 입고: 화면에서 한 번 연결해 둔 것(연결표·매칭 규칙)으로 새 입고 줄을 본사창고에 넣음. 모르는 상품은 넣지 않고 '연결 필요'로 남김 */
function autoPoInbound_() {
  const c = confMap_();
  if (!c.poSheet) throw new Error('중국 발주서 시트 주소가 저장되어 있지 않습니다.');
  let cols = {}; try { cols = JSON.parse(c.poCols || '{}'); } catch (e) { cols = {}; }
  const t = readPoSheet(c.poSheet, c.poFrom || ''), v = t.values, head = v[0] || [];
  const ci = (name) => (name ? head.indexOf(name) : -1), cNo = head.length - 1;
  // 열 위치: 화면에서 정한 것 → 없으면 제목으로 짐작 (상품명: 품목명·제품명…, 수량: 입고수량·수량…)
  const guess = (names) => { for (const n of names) { const i = head.findIndex((h, k) => k >= 2 && k < cNo && String(h).indexOf(n) >= 0); if (i >= 0) return i; } return -1; };
  let cName = ci(cols.name), cOpt = ci(cols.opt), cQty = ci(cols.qty);
  if (cName < 0) cName = guess(['품목명', '제품명', '품명', '상품명', '모델명', '품목', '제품', '모델', '내용', 'DESCRIPTION']);
  if (cQty < 0) cQty = guess(['입고수량', '수량', '총수량', 'QTY']);
  if (cName < 0 && v.length > 1) cName = 2;
  if (cName < 0 || cQty < 0) throw new Error('입고 탭의 상품명·수량 열을 모릅니다. 화면에서 [입고 탭 가져오기]로 한 번 넣어 주세요.');
  const liveB = new Set(rows_(TABS.MOVE).map((r) => str_(r[7])).filter(Boolean));
  const done = new Set(rows_(TABS.ORDER).filter((r) => !str_(r[4]) || liveB.has(str_(r[4]))).map((r) => str_(r[0])));
  const skus = new Set(rows_(TABS.SKU).map((r) => str_(r[0]).toUpperCase()).filter(Boolean));
  const maps = new Map(rows_(TABS.MAP).filter((r) => str_(r[0])).map((r) => [str_(r[0]), { sku: str_(r[2]), mult: num_(r[3]) || 1 }]));
  const rules = rows_(TABS.RULE).filter((r) => str_(r[0]) && str_(r[3])).map((r) => ({ name: str_(r[1]).toLowerCase(), opt: str_(r[2]).toLowerCase(), sku: str_(r[3]).toUpperCase(), mult: num_(r[4]) || 1, fix: /배수고정/.test(str_(r[5])) }));
  const words = (x) => x.split(' ').filter(Boolean).map((w) => w.replace(/_/g, ' '));
  const skuOk = (x) => x === '__skip' || String(x).split('+').every((k) => skus.has(k.trim()));
  const agg = new Map(), marks = [], pending = [];
  for (let i = 1; i < v.length; i++) {
    const r = v[i], key = str_(r[cNo]), day = str_(r[0]);
    if (!key || done.has(key)) continue;
    const name = NORM_(r[cName]), op = cOpt >= 0 ? NORM_(r[cOpt]) : '', qty = num_(r[cQty]);
    if (!name || !(qty > 0)) continue;
    let hit = maps.get(HASH_(op ? `${name} ¦ ${op}` : name));
    if (!hit) { const tk = (`${name} ${op}`.toUpperCase().match(/[A-Z0-9][A-Z0-9_\-.]*/g) || []).find((x) => skus.has(x)); if (tk) hit = { sku: tk, mult: 1 }; }
    if (!hit) { const n = name.toLowerCase(), o = op.toLowerCase(); const ru = rules.find((x) => skuOk(x.sku) && (x.name || x.opt) && words(x.name).every((w) => n.indexOf(w) >= 0) && words(x.opt).every((w) => o.indexOf(w) >= 0)); if (ru) hit = { sku: ru.sku, mult: ru.mult || 1 }; }
    if (!hit || !hit.sku || !skuOk(hit.sku)) { pending.push({ day, tab: str_(r[1]), name, opt: op, qty }); continue; }
    marks.push({ no: key, day });
    if (hit.sku === '__skip') continue;
    hit.sku.split('+').forEach((k) => { const ak = k.trim() + '|' + day + '|' + str_(r[1]); agg.set(ak, (agg.get(ak) || 0) + qty * (hit.mult || 1)); });
  }
  const list = [];
  if (agg.size) {
    const pend = {}; rows_(TABS.MOVE).forEach((r) => { if (str_(r[3]) === LOC_LABEL.pending) { const k = str_(r[4]).toUpperCase(); pend[k] = (pend[k] || 0) + num_(r[5]); } });
    agg.forEach((q, ak) => {
      const [sku, day, tab] = ak.split('|');
      list.push({ sku, loc: 'hq', qty: q, type: 'inbound', date: day, memo: `중국 발주서 입고 · ${tab}` });
      const left = Math.max(0, pend[sku] || 0), cut = Math.min(q, left);
      if (cut > 0) { list.push({ sku, loc: 'pending', qty: -cut, type: 'inbound', date: day, memo: `중국 발주서 · ${tab} (오는 중에서 뺌)` }); pend[sku] = left - cut; }
    });
  }
  if (marks.length || list.length) withLock_(() => { const at = now_(), batch = Utilities.getUuid().slice(0, 13); list.forEach((m) => { m.batch = batch; }); if (marks.length) append_(TABS.ORDER, marks.map((m) => [m.no, m.day, t.title, at, batch])); if (list.length) append_(TABS.MOVE, moveRows_(list, '중국 발주서 자동 입고')); });
  const res = { at: now_(), units: list.filter((m) => m.loc === 'hq').reduce((a, m) => a + m.qty, 0), rows: marks.length, pendingCount: pending.length, pending: pending.slice(0, 30) };
  saveConf({ poAutoLog: JSON.stringify(res) });
  return res;
}
function runAutoPo() { const res = autoPoInbound_(); const d = getData(); d.autoResult = res; return d; }
function setAutoPo(on) { const ch = { poAuto: on ? 'on' : 'off' }; saveConf(ch); syncAutoTriggers_(ch); return getData(); }
/** 자동 출고 예약 맞추기: 네이버·쿠팡 시각마다 autoNaverTrigger 하나씩 (같은 시각이면 하나) */
function syncAutoTriggers_(changed) {   // changed = 방금 바꾼 설정 (같은 실행 안에서는 시트를 다시 읽으면 예전 값이 나올 수 있어 직접 넘김)
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === 'autoNaverTrigger').forEach((t) => ScriptApp.deleteTrigger(t));
  if (sbOn_()) { ScriptApp.newTrigger('autoNaverTrigger').timeBased().everyMinutes(5).create(); return; }   // 웹판 연결: 5분마다 설정·[지금 실행] 요청 확인
  const c = Object.assign(confMap_(), changed || {}), hours = new Set();
  if (c.naverAuto === 'on') { if (c.naverSource === 'api') { ScriptApp.newTrigger('autoNaverTrigger').timeBased().everyMinutes(10).create(); return; } hours.add(Number(c.naverAutoHour) || 9); }
  if (c.coupangAuto === 'on') hours.add(Number(c.coupangAutoHour) || 11);
  if (c.poAuto === 'on') { ScriptApp.newTrigger('autoNaverTrigger').timeBased().everyHours(1).create(); return; }   // 중국 입고는 1시간마다 확인 (네이버·쿠팡은 정한 시각이 지나면 그날 한 번)
  hours.forEach((h) => ScriptApp.newTrigger('autoNaverTrigger').timeBased().everyDays(1).atHour(Math.max(0, Math.min(23, h))).create());
}
/** 화면: 지금 바로 자동 출고 실행 */
function runAutoNaver(from, to) { const res = autoNaverShip_({ from: from || '', to: to || '' }); const d = getData(); d.autoResult = res; return d; }
/** 화면: 매일 자동 출고 켜기/끄기 */
function setAutoNaver(on, hour, source) {
  const conf = confMap_();
  const src = source === undefined || source === null ? (conf.naverSource || '') : (source === 'api' ? 'api' : '');
  const ch = { naverAuto: on ? 'on' : 'off', naverAutoHour: String(Number(hour) || 9), naverSource: src };
  saveConf(ch);
  syncAutoTriggers_(ch);
  return getData();
}
/** 화면: 쿠팡 매일 자동 출고 켜기/끄기 */
function setAutoCoupang(on, hour) {
  const ch = { coupangAuto: on ? 'on' : 'off', coupangAutoHour: String(Number(hour) || 11) };
  saveConf(ch);
  syncAutoTriggers_(ch);
  return getData();
}
/** 화면: 쿠팡 지금 바로 자동 출고 */
function runAutoCoupang(from, to) { const res = autoNaverShip_({ kind: 'coupang', from: from || '', to: to || '' }); const d = getData(); d.autoResult = res; return d; }

function saveMemo(text) {
  return withLock_(() => { putRow_(TABS.MEMO, 0, [String(text || '').slice(0, 5000), now_(), me_()]); return getData(); });
}
/** 연결표 여러 개 저장 (인보이스 원가 계산 등에서 고른 연결 기억) */
function saveMaps(list) {
  return withLock_(() => { upsertMaps_(list, now_()); return getData(); });
}
function deleteMap(id) {
  return withLock_(() => {
    const sh = tab_(book_(), TABS.MAP);
    const vals = rows_(TABS.MAP);
    for (let i = vals.length - 1; i >= 0; i--) if (str_(vals[i][0]) === id) delRow_(sh, i + 2);
    return getData();
  });
}
/** 주문서 차감: 기록 + 새 연결 + 중복 방지용 서명을 한 번에 저장 */
function applyUpload(list, newMaps, sig, file, label, orderNos, orderDay) {
  return withLock_(() => {
    const at = now_(), batch = ((list || []).find((m) => m && m.batch) || {}).batch || Utilities.getUuid().slice(0, 13);
    (list || []).forEach((m) => { m.batch = batch; });
    if (orderNos && orderNos.length) append_(TABS.ORDER, orderNos.map((n) => (typeof n === 'object' ? [n.no, n.day || orderDay || '', file, at, batch] : [n, orderDay || '', file, at, batch])));
    append_(TABS.MOVE, moveRows_(list, label || '주문서 차감'));
    append_(TABS.UPLOAD, [[sig, file, list.filter((m) => m.loc !== 'pending').reduce((a, m) => a + Math.abs(Number(m.qty)), 0), at, me_(), batch]]);
    upsertMaps_(newMaps, at);
    return getData();
  });
}
/** 표를 재고DB 시트의 탭으로 저장 (엑셀 다운로드는 시트에서 파일 → 다운로드) */
function exportSheet(name, aoa) {
  const ss = book_();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name); else sh.clear();
  const w = Math.max(...aoa.map((r) => r.length));
  const rows = aoa.map((r) => { const x = r.slice(); while (x.length < w) x.push(''); return x; });
  sh.getRange(1, 1, rows.length, w).setValues(rows);
  sh.getRange(1, 1, 1, w).setFontWeight('bold');
  sh.getRange(rows.length + 2, 1).setValue('작성: ' + now_());
  sh.setFrozenRows(1);
  return ss.getUrl() + '#gid=' + sh.getSheetId();
}
