// 올투게더나우 이카운트 연결 프로그램 — 실행기 (사무실 PC에서 1시간마다 실행)
// 실제 일은 ecount-main.js 가 함. 매번 GitHub에서 최신 ecount-main.js 를 받아서 실행하므로 다시 설치할 필요가 없음.
// 인터넷이 안 되면 마지막으로 받아 둔 것을 씀. 키·설정은 이 PC의 %LOCALAPPDATA%\ATGN\ecount.json 에만 저장됨.
'use strict';
const fs = require('fs'), path = require('path');
const SRC = 'https://raw.githubusercontent.com/zpzpssh-tech/-/refs/heads/claude/fervent-wozniak-wow6ha/connector/ecount-main.js';
const DIR = path.join(process.env.LOCALAPPDATA || process.env.HOME || '.', 'ATGN');
const MAIN = path.join(DIR, 'ecount-main.js');
fs.mkdirSync(DIR, { recursive: true });
(async () => {
  try {
    const r = await fetch(SRC + '?t=' + Date.now(), { signal: AbortSignal.timeout(20000) });
    const t = r.ok ? await r.text() : '';
    if (t.includes('module.exports.run')) fs.writeFileSync(MAIN, t, 'utf8');
  } catch (e) { /* 인터넷 안 되면 예전 것으로 */ }
  if (!fs.existsSync(MAIN)) { console.error('프로그램을 받지 못했습니다. 인터넷 연결을 확인해 주세요.'); process.exit(1); }
  delete require.cache[require.resolve(MAIN)];
  await require(MAIN).run(process.argv.slice(2), DIR);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
