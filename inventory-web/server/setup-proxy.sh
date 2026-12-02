#!/bin/bash
# 올투게더나우 고정 IP 중계 서버 설치 (AWS 라이트세일 Ubuntu에서 한 번 실행)
# 웹판(Vercel)이 이 서버를 거쳐 네이버·쿠팡 API에 접속 → 네이버에는 이 서버 주소(고정 IP) 하나만 등록하면 됨.
# - 정해 둔 곳(네이버 커머스API, 쿠팡 API, IP 확인용)으로만 전달, 비밀번호 없이는 사용 불가
# - 주고받는 내용은 처음부터 끝까지 암호화(HTTPS)라 이 서버에서도 내용을 볼 수 없음
set -e
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq tinyproxy curl >/dev/null
CONF=/etc/tinyproxy/tinyproxy.conf
PASS_FILE=/etc/tinyproxy/.atgn-pass
if [ -s "$PASS_FILE" ]; then PASS=$(cat "$PASS_FILE"); else PASS=$(tr -dc 'A-Za-z0-9' </dev/urandom | head -c 28); echo "$PASS" > "$PASS_FILE"; chmod 600 "$PASS_FILE"; fi
cat > /etc/tinyproxy/filter <<'F'
^api\.commerce\.naver\.com$
^api-gateway\.coupang\.com$
^api\.ipify\.org$
F
cat > "$CONF" <<C
User tinyproxy
Group tinyproxy
Port 8888
Listen 0.0.0.0
Timeout 120
MaxClients 40
LogLevel Warning
LogFile "/var/log/tinyproxy/tinyproxy.log"
PidFile "/run/tinyproxy/tinyproxy.pid"
DisableViaHeader Yes
BasicAuth atgn $PASS
ConnectPort 443
Filter "/etc/tinyproxy/filter"
FilterType ere
FilterDefaultDeny Yes
C
systemctl enable tinyproxy >/dev/null 2>&1 || true
systemctl restart tinyproxy
sleep 1
IP=$(curl -s --max-time 10 https://api.ipify.org || true)
TEST=$(curl -s --max-time 10 -x "http://atgn:$PASS@127.0.0.1:8888" https://api.ipify.org || true)
echo
echo "=============================================================="
if [ -n "$TEST" ]; then echo " ✅ 설치 완료"; else echo " ⚠️ 설치는 됐는데 자체 확인이 안 됐어요. 이 화면을 캡처해서 보내 주세요"; fi
echo
echo " 1) 네이버 커머스API센터 'API 호출 IP' 에 넣을 주소:"
echo "      $IP"
echo
echo " 2) Vercel 환경 변수 NAVER_PROXY_URL 값 (아래 한 줄 전체를 복사):"
echo "      http://atgn:$PASS@$IP:8888"
echo
echo " ※ 2번 값은 비밀번호가 들어 있어요. 채팅·카톡에 붙여 넣지 마세요."
echo " ※ 라이트세일 → 네트워킹 → 방화벽(IPv4)에 '사용자 지정 TCP 8888' 규칙을 추가해야 연결돼요."
echo "=============================================================="
