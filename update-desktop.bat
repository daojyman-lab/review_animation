@echo off
setlocal
cd /d "%~dp0"
node desktop\update.mjs
set "result=%errorlevel%"
if not "%result%"=="0" echo Update failed. See the message above.
pause
exit /b %result%
