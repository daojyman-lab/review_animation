@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js가 설치되어 있지 않습니다. 열리는 페이지에서 LTS 버전을 설치한 뒤 이 파일을 다시 실행하세요.
  start https://nodejs.org/ko
  pause
  exit /b
)
if not exist node_modules (
  echo 처음 실행이라 필요한 파일을 설치합니다. 몇 분 걸릴 수 있어요...
  call npm install
)
node scripts\prepare-web.mjs
if "%errorlevel%"=="10" (
  start "" http://localhost:3000
  exit /b 0
)
if errorlevel 1 (
  pause
  exit /b 1
)
if not exist data\frame-review.db (
  echo 데모 데이터를 준비합니다...
  start "seed" /min cmd /c "node scripts\seed.mjs http://localhost:3000"
)
start "" cmd /c "timeout /t 10 >nul & start http://localhost:3000"
echo.
echo 프레임 리뷰를 켰습니다. 브라우저에서 http://localhost:3000 이 열립니다.
echo 데모 계정: animator@demo.local / demo1234
echo 끄려면 이 창을 닫으세요.
echo.
call npm run start -- -p 3000
