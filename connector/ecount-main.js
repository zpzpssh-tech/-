// 올투게더나우 이카운트 연결 프로그램 — 본체 (실행기가 GitHub에서 받아서 실행)
// 하는 일: 이카운트 오픈 API에 로그인 → 정해진 '가져오기'를 실행 → 결과를 구글 드라이브의 ATGN 폴더에 atgn_ecount.json 으로 저장
//          → 재고관리 프로그램(구글)이 그 파일을 읽음. 키는 이 PC에만 있고 파일에는 들어가지 않음.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), readline = require('readline');
const VER = '2026-12-01.3';
const STOCK_NAME = 'atgn_ecount_stock.json';   // 창고별 재고 기록 (최근 96번)
const OUT_NAME = 'atgn_ecount.json';

const ymd = (d) => { const z = new Date(d.getTime() + 9 * 3600000); return z.toISOString().slice(0, 10).replace(/-/g, ''); };   // 한국 날짜
const nowKst = () => new Date(Date.now() + 9 * 3600000).toISOString().replace('T', ' ').slice(0, 19);

function confPath(dir) { return path.join(dir, 'ecount.json'); }
function loadConf(dir) { try { return JSON.parse(fs.readFileSync(confPath(dir), 'utf8')); } catch (e) { return null; } }
function log(dir, msg) { try { fs.appendFileSync(path.join(dir, 'ecount-log.txt'), `[${nowKst()}] ${msg}\r\n`, 'utf8'); } catch (e) { /* 무시 */ } }

/** 구글 드라이브(데스크톱) 폴더 찾기: G:\내 드라이브 또는 G:\My Drive 등 */
function findDrive() {
  const cands = [];
  for (const L of 'DEFGHIJKLMNOPQRSTUVWXYZ') for (const n of ['내 드라이브', 'My Drive']) cands.push(`${L}:\\${n}`);
  const home = os.homedir();
  cands.push(path.join(home, 'Google Drive', '내 드라이브'), path.join(home, 'Google Drive', 'My Drive'), path.join(home, 'Google Drive'));
  return cands.find((p) => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }) || '';
}
async function publicIp() { try { const r = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(10000) }); return (await r.text()).trim(); } catch (e) { return ''; } }

async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(30000) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { json = null; }
  return { code: r.status, json, text: json ? '' : text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200) };
}
const hideSess = (t) => String(t || '').replace(/SESSION_ID=[^'"\s&]+/g, 'SESSION_ID=…');
const errOf = (j) => { if (!j) return ''; const e = j.Error || (j.Errors && j.Errors[0]); return e ? hideSess(String(e.Message || e.MESSAGE || JSON.stringify(e)).slice(0, 300)) : ''; };

async function login(c) {
  const pre = c.test ? 'sboapi' : 'oapi';
  let z = await post(`https://${pre}.ecount.com/OAPI/V2/Zone`, { COM_CODE: c.com });
  if (!(z.json && z.json.Data && z.json.Data.ZONE) && pre !== 'oapi') z = await post('https://oapi.ecount.com/OAPI/V2/Zone', { COM_CODE: c.com });
  const zone = z.json && z.json.Data && z.json.Data.ZONE;
  if (!zone) throw new Error('서버 위치(Zone)를 못 찾음: ' + (errOf(z.json) || z.text || 'HTTP ' + z.code));
  const host = `https://${pre}${zone}.ecount.com/OAPI/V2/`;
  const l = await post(host + 'OAPILogin', { COM_CODE: c.com, USER_ID: c.user, API_CERT_KEY: c.key, LAN_TYPE: 'ko-KR', ZONE: zone });
  const d = l.json && l.json.Data, sess = d && d.Datas && d.Datas.SESSION_ID;
  if (!sess) throw new Error('로그인 실패: ' + ((d && d.Message) || errOf(l.json) || l.text || 'HTTP ' + l.code));
  return { host, sess, zone };
}
const call = (s, p, body) => post(s.host + p + '?SESSION_ID=' + encodeURIComponent(s.sess), body);
function listOf(j) {
  const d = j && j.Data; let a = d && (d.Result || d.Datas || d.DataList || d.Data);
  if (a && !Array.isArray(a) && typeof a === 'object') a = Object.values(a).find(Array.isArray) || null;
  return Array.isArray(a) ? a : null;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 가져오기 목록. 결과는 '몇 건 · 칸 이름'만 저장 (값은 저장 안 함) — 어떤 API가 되는지 확인용 */
function probes() {
  const day = ymd(new Date()), from = ymd(new Date(Date.now() - 3 * 86400000));
  return [
    ['품목 목록', 'InventoryBasic/GetBasicProductsList', {}],
    ['재고현황', 'InventoryBalance/GetListInventoryBalanceStatus', { BASE_DATE: day }],
    ['창고별 재고현황', 'InventoryBalance/GetListInventoryBalanceStatusByLocation', { BASE_DATE: day }],
  ];   // 판매·쇼핑몰 주문 조회 API는 이카운트에 없음 (12/1 확인) → 창고별 재고 변화로 출고를 잡음
}

/** 창고별 재고를 기록 (재고가 줄어든 만큼 = 이카운트에서 나간 것 → 재고관리 프로그램이 차감에 씀). 품목 이름표도 같이 */
function saveStock(c, rows, prods, at) {
  if (!c.outDir || !Array.isArray(rows)) return '';
  const file = path.join(c.outDir, STOCK_NAME);
  let old = {}; try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { old = {}; }
  const wh = Object.assign({}, old.wh || {}), names = Object.assign({}, old.names || {});
  const snap = { at, rows: rows.map((r) => { wh[r.WH_CD] = r.WH_DES || wh[r.WH_CD] || ''; names[r.PROD_CD] = [r.PROD_DES || '', r.PROD_SIZE_DES || ''].filter(Boolean).join(' ') || names[r.PROD_CD] || ''; return [String(r.WH_CD), String(r.PROD_CD), Number(r.BAL_QTY) || 0]; }) };
  (prods || []).forEach((p) => { if (p.PROD_CD && !names[p.PROD_CD]) names[p.PROD_CD] = [p.PROD_DES || '', p.SIZE_DES || ''].filter(Boolean).join(' '); });
  const snaps = (old.snaps || []).concat([snap]).slice(-96);
  fs.writeFileSync(file, JSON.stringify({ ver: VER, at, wh, names, snaps }), 'utf8');
  return file;
}
async function job(dir, c, quiet) {
  const ip = await publicIp();
  const out = { ver: VER, at: nowKst(), pc: os.hostname(), ip, test: !!c.test, com: c.com, user: c.user, ok: false, error: '', probe: [] };
  try {
    let s;
    try { s = await login(c); } catch (e) {
      // '테스트용 인증키입니다' = 테스트 키를 실제 서버로 보냄 (또는 반대) → 서버를 바꿔서 한 번 더
      if (!/테스트|test|실서버|운영/i.test(String(e.message))) throw e;
      c.test = !c.test; s = await login(c); out.test = c.test;
      try { fs.writeFileSync(confPath(dir), JSON.stringify(c, null, 1), 'utf8'); } catch (e2) { /* 무시 */ }
    }
    out.zone = s.zone; out.ok = true;
    const got = {};
    for (const [label, p, body] of probes()) {
      await sleep(1200);
      let row = { label, path: p };
      try {
        const r = await call(s, p, body), a = listOf(r.json);
        got[p] = a;
        row = Object.assign(row, { http: r.code, status: r.json ? String(r.json.Status || '') : '', error: errOf(r.json) || (r.json ? '' : r.text), count: a ? a.length : null, fields: a && a[0] ? Object.keys(a[0]).slice(0, 40) : [] });
      } catch (e) { row.error = hideSess(e.message || e); }
      out.probe.push(row);
    }
    out.stockFile = saveStock(c, got['InventoryBalance/GetListInventoryBalanceStatusByLocation'], got['InventoryBasic/GetBasicProductsList'], out.at);
  } catch (e) { out.error = String(e.message || e); }
  const file = c.outDir ? path.join(c.outDir, OUT_NAME) : '';
  if (file) { try { fs.mkdirSync(c.outDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(out, null, 1), 'utf8'); } catch (e) { out.error += ' · 드라이브 폴더에 저장 실패: ' + e.message; } }
  log(dir, out.ok ? `로그인 OK (zone ${out.zone}) · ` + out.probe.map((p) => `${p.label}:${p.error ? '안됨' : p.count + '건'}`).join(', ') : '실패: ' + out.error);
  if (!quiet) {
    console.log('');
    console.log(`이 PC의 인터넷 주소(IP): ${ip || '(확인 못 함)'}`);
    if (!out.ok) console.log('결과: ' + out.error);
    else { console.log(`로그인 성공 (서버 ${out.zone} · ${c.test ? '테스트 키' : '실제 키'})`); for (const p of out.probe) console.log(` - ${p.label}: ${p.error ? '안 됨 (' + p.error + ')' : (p.count == null ? '됨' : p.count + '건')}`); }
    console.log(file ? `결과 파일: ${file}` : '구글 드라이브 폴더를 못 찾아서 결과 파일은 저장하지 않았습니다.');
  }
  return out;
}

function ask(rl, q) { return new Promise((res) => rl.question(q, (a) => res(String(a || '').trim()))); }
async function setup(dir) {
  const old = loadConf(dir) || {};
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('\n=== 이카운트 연결 설정 === (붙여넣기: 마우스 오른쪽 클릭, 그대로 두려면 Enter)');
  const com = (await ask(rl, `회사코드${old.com ? ` [${old.com}]` : ''}: `)) || old.com || '';
  const user = (await ask(rl, `사용자 ID (API 발급ID)${old.user ? ` [${old.user}]` : ''}: `)) || old.user || '';
  const key = (await ask(rl, `API 인증키${old.key ? ' [저장된 키 그대로: Enter]' : ''}: `)) || old.key || '';
  const t = (await ask(rl, `테스트 키인가요? (y/n)${old.test !== undefined ? ` [${old.test ? 'y' : 'n'}]` : ' [y]'}: `)).toLowerCase().replace(/[^a-zㄱ-힣]/g, '');
  const test = /^(y|ㅛ|예|네)/.test(t) ? true : /^(n|ㅜ|아니)/.test(t) ? false : old.test !== undefined ? !!old.test : true;   // 엉뚱한 글자는 그대로 (어차피 틀리면 자동으로 바꿔 접속)
  let drive = findDrive(), outDir = old.outDir || (drive ? path.join(drive, 'ATGN') : '');
  if (!outDir) {
    console.log('\n구글 드라이브(데스크톱) 폴더를 찾지 못했습니다. https://www.google.com/drive/download/ 에서 "Google Drive 데스크톱"을 설치하고,');
    console.log('재고DB를 만든 구글 계정으로 로그인한 뒤 다시 설치해 주세요. (또는 아래에 드라이브 폴더 경로를 직접 넣어도 됩니다)');
    outDir = await ask(rl, '드라이브 폴더 경로 (예: G:\\내 드라이브\\ATGN): ');
  } else console.log(`\n결과를 저장할 구글 드라이브 폴더: ${outDir}`);
  rl.close();
  if (!com || !user || !key) throw new Error('회사코드·ID·인증키가 모두 있어야 합니다. 설치를 다시 실행해 주세요.');
  const c = { com, user, key, test, outDir };
  fs.writeFileSync(confPath(dir), JSON.stringify(c, null, 1), 'utf8');
  console.log('설정을 이 PC에 저장했습니다. 연결을 시험합니다...');
  const r = await job(dir, c, false);
  if (!r.ok && /IP/i.test(r.error)) console.log(`\n▶ 이카운트 → ERP → API인증키발급 → IP등록 에 이 주소를 등록하세요: ${r.ip}\n  등록 뒤에는 1시간 안에 자동으로 다시 시도합니다 (지금 바로: 시작 메뉴에서 'ATGN-ecount' 작업 실행).`);
}

module.exports.run = async (args, dir) => {
  if (args[0] === 'setup') return setup(dir);
  const c = loadConf(dir);
  if (!c) { console.log('설정이 없습니다. 설치 파일을 다시 실행해 주세요.'); return; }
  await job(dir, c, args[0] !== 'show');
};
