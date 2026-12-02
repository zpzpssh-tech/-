/*
 * 웹판 연결부: 구글판 화면(Index.html)을 그대로 쓰면서, 구글 서버 대신 Supabase(db.js)로 읽고 씀.
 *  - 화면은 google.script.run.rpc('함수', [값]) 으로 부르는데, 여기서 그 이름 그대로 DB.API 로 보냄
 *  - 로그인 안 됐으면 이메일 로그인 화면을 먼저 보여 줌 (등록된 이메일만)
 *  - 대표 계정이면 '엑셀 불러오기' 화면에 '예전 프로그램(구글 시트)에서 옮겨 오기' 칸을 붙임
 */
(function () {
  'use strict';
  window.__WEB = true;
  let ready = null;   // 로그인 확인이 끝날 때까지 화면의 첫 요청을 잠시 기다리게 함
  const ensure = () => (ready = ready || (async () => {
    if (!window.DB || !DB.ready) throw new Error('데이터베이스 설정(SUPABASE_URL)이 없습니다. Vercel 환경 변수를 확인해 주세요.');
    const who = await DB.whoami();
    if (!who) { showLogin(); return new Promise(() => {}); }               // 로그인할 때까지 멈춤
    if (!who.role) { showLogin('이 이메일(' + who.email + ')은 아직 등록되지 않았습니다. 대표님께 등록을 요청해 주세요.', true); return new Promise(() => {}); }
    return who;
  })());
  // 화면이 부르는 모양 (구글 Apps Script의 google.script.run 흉내)
  window.google = { script: { get run() {
    let ok = () => {}, bad = () => {};
    const p = new Proxy({}, { get: (t, k) => {
      if (k === 'withSuccessHandler') return (f) => { ok = f; return p; };
      if (k === 'withFailureHandler') return (f) => { bad = f; return p; };
      return (...args) => {
        const [fn, a] = k === 'rpc' ? [args[0], args[1] || []] : [k, args];
        ensure().then(() => { const f = DB.API[fn]; if (!f) throw new Error('알 수 없는 기능: ' + fn); return f(...a); })
          .then((v) => ok(v === undefined ? null : JSON.parse(JSON.stringify(v))), (e) => bad(e instanceof Error ? e : new Error(String(e))));
      };
    } });
    return p;
  } } };

  /* ---------- 로그인 화면 ---------- */
  function showLogin(msg, out) {
    const go = () => {
      let el = document.getElementById('web-login');
      if (!el) { el = document.createElement('div'); el.id = 'web-login'; document.body.appendChild(el); }
      el.style.cssText = 'position:fixed;inset:0;z-index:100000;display:grid;place-items:center;background:var(--bg,#f6f7fb);font-family:inherit';
      el.innerHTML = `<form style="background:var(--surface,#fff);border:1px solid var(--line,#ddd);border-radius:16px;padding:28px;width:min(360px,92vw);display:grid;gap:12px;box-shadow:0 10px 30px rgba(0,0,0,.08)">
        <b style="font-size:18px">올투게더나우 재고관리</b>
        <span style="font-size:13px;color:var(--muted,#777)">${msg ? msg.replace(/</g, '&lt;') : '등록된 이메일로 로그인 링크를 보내 드립니다. 메일의 링크를 누르면 바로 들어와요.'}</span>
        ${out ? '<button type="button" id="web-out">다른 이메일로 로그인</button>' : `<input type="email" id="web-email" required placeholder="이메일 주소" autocomplete="username" style="height:40px;padding:0 12px;border:1px solid var(--line-strong,#ccc);border-radius:10px">
        <input type="password" id="web-pw" placeholder="비밀번호 (있으면 바로 로그인)" autocomplete="current-password" style="height:40px;padding:0 12px;border:1px solid var(--line-strong,#ccc);border-radius:10px">
        <button type="submit" class="primary" style="height:40px">로그인</button>
        <span style="font-size:12px;color:var(--muted,#777)">비밀번호를 비워 두면 이메일로 로그인 링크를 보내 드려요.</span>`}<span id="web-msg" style="font-size:13px"></span></form>`;
      const f = el.querySelector('form');
      f.addEventListener('submit', async (e) => {
        e.preventDefault(); const m = el.querySelector('#web-msg'), email = el.querySelector('#web-email').value.trim(), pw = (el.querySelector('#web-pw') || {}).value || '';
        try {
          if (pw) { m.textContent = '로그인 중…'; await DB.signInPw(email, pw); location.replace(location.origin + location.pathname); return; }
          await DB.signIn(email); m.textContent = '메일을 보냈습니다. 받은편지함에서 링크를 눌러 주세요.';
        } catch (err) { m.textContent = (pw ? '로그인하지 못했습니다: ' : '보내지 못했습니다: ') + (/rate limit/i.test(err.message) ? '로그인 메일을 너무 자주 보냈습니다 (무료 요금제는 1시간에 몇 통만). 비밀번호로 로그인하거나 잠시 뒤 다시 해 주세요.' : err.message); }
      });
      const o = el.querySelector('#web-out'); if (o) o.addEventListener('click', async () => { await DB.signOut(); location.reload(); });
    };
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
  }
  if (window.DB && DB.onAuth) DB.onAuth((ev) => { if (ev === 'SIGNED_IN' && document.getElementById('web-login')) location.replace(location.origin + location.pathname); });

  /* ---------- 대표: 예전 프로그램(구글 시트)에서 옮겨 오기 ---------- */
  document.addEventListener('DOMContentLoaded', () => {
    ensure().then((who) => {
      // 오른쪽 위: 로그인한 이메일 · 로그아웃
      const top = document.getElementById('reload');
      if (top && !document.getElementById('web-me') && !who.open) { const s = document.createElement('span'); s.id = 'web-me'; s.className = 'small muted'; s.style.cssText = 'margin-left:6px;white-space:nowrap'; s.innerHTML = `${who.email.split('@')[0]} · <a href="#" id="web-logout">로그아웃</a>`; top.insertAdjacentElement('afterend', s); s.querySelector('#web-logout').addEventListener('click', async (e) => { e.preventDefault(); await DB.signOut(); location.reload(); }); }
      // 엑셀 입출고 화면 맨 위: 구글 '자동 처리 담당' 연결 상태 (1분마다 다시 확인)
      const bridgeBox = async () => {
        const host = document.querySelector('#v-excel .panel'); if (!host) return;
        let el = document.getElementById('web-bridge');
        if (!el) { el = document.createElement('div'); el.id = 'web-bridge'; el.className = 'banner'; el.style.cssText = 'margin-bottom:10px'; host.insertAdjacentElement('afterbegin', el); }
        let st; try { st = await DB.bridgeStatus(); } catch (e) { return; }
        el.className = 'banner ' + (st.alive ? 'info' : 'warn');
        el.innerHTML = st.alive
          ? `✅ <b>구글 자동 처리 담당 연결됨</b> <span class="small">· 마지막 확인 ${String(st.tick).slice(5, 16)} · 네이버·쿠팡 자동 출고와 중국 입고가 웹판에 바로 들어옵니다</span>`
          : `⚠️ <b>구글 자동 처리 담당이 연결되지 않았어요</b><br><span class="small">지금은 자동 출고가 예전 구글 시트에 들어가고 웹판 재고는 안 빠집니다. 구글 앱 주소 끝에 <b>?web=connect</b> 를 붙여 열고 Supabase 주소·공개 키를 넣어 [연결]을 눌러 주세요.${st.tick ? ' (마지막 확인 ' + String(st.tick).slice(5, 16) + ')' : ''}</span>`;
      };
      bridgeBox(); setInterval(bridgeBox, 60000);
      if (who.role !== 'owner') return;
      const host = document.querySelector('#v-excel .panel'); if (!host || document.getElementById('web-mig')) return;
      const box = document.createElement('div'); box.id = 'web-mig'; box.className = 'banner info'; box.style.cssText = 'display:grid;gap:8px';
      box.innerHTML = `<b>예전 프로그램(구글 시트 '재고DB')에서 옮겨 오기</b>
        <span class="small">재고DB 구글 시트 → <b>파일 → 다운로드 → Microsoft Excel(.xlsx)</b>로 받은 파일을 올리세요. 상품·기록·연결표·규칙·설정·견적서·사진을 그대로 옮깁니다 (같은 내용은 덮어씀, 여러 번 해도 겹치지 않음).</span>
        <div class="row"><input type="file" id="web-mig-file" accept=".xlsx"><button class="primary" id="web-mig-go" disabled>이대로 옮기기</button></div><span class="small" id="web-mig-msg"></span>`;
      host.insertAdjacentElement('afterbegin', box);
      let plan = null; const msg = box.querySelector('#web-mig-msg');
      box.querySelector('#web-mig-file').addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        msg.textContent = '읽는 중…';
        if (!window.XLSX) await new Promise((r, j) => { const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'; sc.onload = r; sc.onerror = j; document.head.appendChild(sc); });
        const wb = XLSX.read(await f.arrayBuffer());
        plan = DB.planImport(wb, XLSX);
        msg.innerHTML = `상품 <b>${plan.skus.length}</b> · 기록 <b>${plan.moves.length}</b> · 연결표 ${plan.maps.length} · 규칙 ${plan.rules.length} · 처리주문 ${plan.orders_done.length} · 설정 ${plan.conf.length} · 견적서 ${plan.quotes.length} · 사진 ${plan.photos.length}`;
        box.querySelector('#web-mig-go').disabled = false;
      });
      box.querySelector('#web-mig-go').addEventListener('click', async (e) => {
        if (!plan) return; e.target.disabled = true;
        try { await DB.runImport(plan, (t, n) => { msg.textContent = `${t} ${n}줄 옮기는 중…`; }); msg.innerHTML = '<b>다 옮겼습니다.</b> 화면을 새로 불러옵니다…'; setTimeout(() => location.reload(), 1200); }
        catch (err) { msg.textContent = '옮기지 못했습니다: ' + err.message; e.target.disabled = false; }
      });
    }).catch(() => {});
  });
})();
