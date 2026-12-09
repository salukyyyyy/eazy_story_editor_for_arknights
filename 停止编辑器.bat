@echo off
setlocal enabledelayedexpansion
set "FOUND=0"
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":8737" ^| findstr "LISTENING"') do (
  taskkill /F /PID %%p >nul 2>&1
  echo Stopped ArkStory server PID %%p
  set "FOUND=1"
)
if "!FOUND!"=="0" echo No ArkStory server running on port 8737.
exit /b 0
