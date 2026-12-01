// 올투게더나우 이카운트 연결 프로그램 — 지우기 (이카운트 자동 연동을 없앰, 2026-12-01)
// 사무실 PC의 실행기가 이 파일을 받아 실행하면: 1시간마다 실행 예약을 지우고, 이 PC에 저장한 이카운트 키·설정·프로그램 파일을 지움.
// (구글 드라이브의 atgn_ecount*.json 결과 파일은 대표님 드라이브라 건드리지 않음)
'use strict';
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
module.exports.run = async (args, dir) => {
  const done = [];
  try { execSync('schtasks /Delete /TN ATGN-ecount /F', { stdio: 'ignore' }); done.push('1시간마다 실행 예약 삭제'); } catch (e) { done.push('실행 예약은 관리자 권한으로 지워야 함'); }
  for (const f of ['ecount.json', 'ecount-log.txt', 'ecount-run-hidden.vbs', 'ecount-launcher.js', 'ecount-main.js']) {
    try { fs.unlinkSync(path.join(dir, f)); } catch (e) { /* 없거나 사용 중이면 그대로 */ }
  }
  done.push('이 PC에 저장한 이카운트 키·설정 삭제');
  console.log('이카운트 연결 프로그램을 지웠습니다: ' + done.join(' · '));
};
