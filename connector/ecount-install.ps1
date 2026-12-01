# 올투게더나우 이카운트 연결 프로그램 설치 (ecount-install.bat 이 내려받아 실행)
# 1) Node.js 확인·설치  2) 프로그램 내려받기  3) 회사코드·ID·키 입력 + 연결 시험  4) 1시간마다 자동 실행 등록
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$src = 'https://raw.githubusercontent.com/zpzpssh-tech/-/refs/heads/claude/fervent-wozniak-wow6ha/connector/'
$dir = Join-Path $env:LOCALAPPDATA 'ATGN'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Write-Host ''
Write-Host '=== 올투게더나우 이카운트 연결 프로그램 설치 ===' -ForegroundColor Cyan

# 1) Node.js (프로그램을 돌리는 무료 실행 도구, 18 이상 필요)
$node = Get-Command node -ErrorAction SilentlyContinue
$major = 0
if ($node) { try { $major = [int]((& $node.Source -v).TrimStart('v').Split('.')[0]) } catch { $major = 0 } }
if ($major -lt 18) {
  Write-Host '[1/4] Node.js 를 설치합니다 (1~2분)...'
  $msi = Join-Path $env:TEMP 'node-lts-x64.msi'
  Invoke-WebRequest -UseBasicParsing 'https://nodejs.org/dist/v20.18.1/node-v20.18.1-x64.msi' -OutFile $msi
  $p = Start-Process msiexec.exe -ArgumentList "/i `"$msi`" /qn /norestart" -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "Node.js 설치 실패 (코드 $($p.ExitCode)). ecount-install.bat 을 마우스 오른쪽 → '관리자 권한으로 실행' 으로 다시 실행해 주세요." }
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  $node = Get-Command node -ErrorAction Stop
} else { Write-Host '[1/4] Node.js 가 이미 있습니다.' }
$nodeExe = $node.Source

# 2) 프로그램 내려받기 (실행기만. 본체는 실행할 때마다 최신으로 받음)
Write-Host '[2/4] 프로그램을 내려받습니다...'
Invoke-WebRequest -UseBasicParsing ($src + 'ecount-launcher.js') -OutFile (Join-Path $dir 'ecount-launcher.js')

# 3) 설정 + 연결 시험
Write-Host '[3/4] 설정을 시작합니다.' -ForegroundColor Yellow
& $nodeExe (Join-Path $dir 'ecount-launcher.js') setup

# 4) 1시간마다 자동 실행 (창이 뜨지 않게 숨겨서)
Write-Host '[4/4] 1시간마다 자동 실행되도록 등록합니다...'
$vbs = Join-Path $dir 'ecount-run-hidden.vbs'
$q = '""'
$vbsBody = "Set sh = CreateObject(""WScript.Shell"")`r`nsh.CurrentDirectory = ""$dir""`r`nsh.Run ""$q$nodeExe$q $q$dir\ecount-launcher.js$q"", 0, True`r`n"
[IO.File]::WriteAllText($vbs, $vbsBody, [Text.Encoding]::Unicode)
schtasks /Create /SC HOURLY /MO 1 /TN 'ATGN-ecount' /TR "wscript.exe `"$vbs`"" /F | Out-Null

Write-Host ''
Write-Host '설치가 끝났습니다. 1시간마다 이카운트에 접속해 결과를 구글 드라이브 ATGN 폴더로 보냅니다.' -ForegroundColor Green
Write-Host ("기록 보기: " + (Join-Path $dir 'ecount-log.txt'))
Write-Host ("설정 다시 하기: 이 설치 파일을 다시 실행")
Write-Host '멈추려면: schtasks /Delete /TN ATGN-ecount /F'
