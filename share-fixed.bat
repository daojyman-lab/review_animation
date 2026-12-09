@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 프레임 리뷰 - 고정 주소로 외부 공개
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js가 설치되어 있지 않습니다. 열리는 페이지에서 LTS 버전을 설치한 뒤 다시 실행하세요.
  start https://nodejs.org/ko
  pause
  exit /b
)
if not exist node_modules (
  echo 필요한 파일을 설치합니다...
  call npm install
)
if not exist .next\BUILD_ID (
  echo 배포용으로 준비합니다. 1~2분 걸려요...
  call npm run build
)
node scripts\stop-server.mjs 3000
echo 서버를 켭니다...
start "프레임 리뷰 서버 (닫으면 꺼짐)" /min cmd /k "npx next start -p 3000"
node scripts\funnel.mjs 3000
pause
