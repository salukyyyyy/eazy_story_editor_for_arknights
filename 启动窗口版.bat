@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

rem ---------------------------------------------------------------
rem ArkStory 桌面窗口版启动器
rem  1) 若存在 python_path.txt（本机自定义解释器，已被 .gitignore 忽略），优先使用；
rem     若同目录有 pythonw.exe 会自动改用它，避免出现黑色控制台窗口。
rem  2) 否则依次尝试 pyw / py / pythonw / python（需已在 PATH 中）。
rem ---------------------------------------------------------------

if exist "%~dp0python_path.txt" (
  for /f "usebackq delims=" %%P in ("%~dp0python_path.txt") do set "PYEXE=%%P"
  if defined PYEXE (
    set "PYWEXE=!PYEXE:python.exe=pythonw.exe!"
    if exist "!PYWEXE!" set "PYEXE=!PYWEXE!"
    if exist "!PYEXE!" (
      start "" "!PYEXE!" app.py
      exit /b 0
    )
  )
)

where pyw >nul 2>&1
if not errorlevel 1 (
  start "" pyw -3 app.py
  exit /b 0
)
where py >nul 2>&1
if not errorlevel 1 (
  start "" py -3 app.py
  exit /b 0
)
where pythonw >nul 2>&1
if not errorlevel 1 (
  start "" pythonw app.py
  exit /b 0
)
where python >nul 2>&1
if not errorlevel 1 (
  start "" python app.py
  exit /b 0
)

echo.
echo [ArkStory] 未找到可用的 Python 3 运行时。
echo   1. 安装 Python 3.10 或更新版本：https://www.python.org/downloads/windows/
echo      安装时务必勾选 "Add python.exe to PATH"（或使用默认的 py 启动器）。
echo   2. 安装依赖：py -3 -m pip install -r requirements.txt
echo   3. 重新双击本文件。
echo.
echo   如果你已在本机其它位置装了 Python，可把 python.exe 的完整路径写入
echo   本目录下的 python_path.txt（一行），本启动器会优先使用它。
echo.
pause
exit /b 1
