@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 프레임 리뷰 - 업데이트
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js가 설치되어 있지 않습니다. 열리는 페이지에서 LTS 버전을 설치한 뒤 다시 실행하세요.
  start https://nodejs.org/ko
  pause
  exit /b
)
echo 서버 창이 켜져 있다면 먼저 닫아 주세요.
echo.
rem 이 파일 자체도 업데이트로 바뀔 수 있어서, 마지막 줄 하나로 실행을 끝냅니다.
node scripts\update.mjs & pause & exit /b
