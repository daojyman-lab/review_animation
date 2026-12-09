@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 새로 받은 코드로 다시 준비합니다...
call npm install
call npm run build
echo 완료했습니다. share-online.bat 을 실행하세요.
pause
