@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

rem ---------------------------------------------------------------
rem ArkStory 浏览器版启动器：后台启动本地服务，再用默认浏览器打开。
rem 解释器查找顺序：python_path.txt → py → python。
rem ---------------------------------------------------------------

set "PYEXE="
if exist "%~dp0python_path.txt" (
  for /f "usebackq delims=" %%P in ("%~dp0python_path.txt") do set "PYEXE=%%P"
  if defined PYEXE if not exist "!PYEXE!" set "PYEXE="
)
if defined PYEXE (
  start "ArkStory Server" /min "!PYEXE!" server.py
  timeout /t 3 /nobreak >nul
  start "" "http://127.0.0.1:8737/"
  exit /b 0
)

where py >nul 2>&1
if not errorlevel 1 (
  start "ArkStory Server" /min py -3 server.py
  timeout /t 3 /nobreak >nul
  start "" "http://127.0.0.1:8737/"
  exit /b 0
)
where python >nul 2>&1
if not errorlevel 1 (
  start "ArkStory Server" /min python server.py
  timeout /t 3 /nobreak >nul
  start "" "http://127.0.0.1:8737/"
  exit /b 0
)

echo.
echo [ArkStory] 未找到可用的 Python 3 运行时。
echo   1. 安装 Python 3.10 或更新版本：https://www.python.org/downloads/windows/
echo   2. 安装依赖：py -3 -m pip install -r requirements.txt
echo   3. 重新双击本文件。
echo.
pause
exit /b 1
