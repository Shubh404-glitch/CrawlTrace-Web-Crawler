@echo off
setlocal
cd /d "%~dp0"
echo.
echo  ==========================================
echo       CRAWLTRACE - WEB CRAWLER 1.4
echo  ==========================================
echo.
where py >nul 2>nul
if %errorlevel%==0 (
  set PYTHON=py
) else (
  where python >nul 2>nul
  if errorlevel 1 (
    echo Python was not found. Install Python 3.10+ from https://www.python.org/downloads/
    echo During installation, enable "Add Python to PATH".
    pause
    exit /b 1
  )
  set PYTHON=python
)
if not exist ".venv\Scripts\python.exe" (
  echo [1/3] Creating virtual environment...
  %PYTHON% -m venv .venv
  if errorlevel 1 goto error
)
echo [2/3] Installing / checking dependencies...
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto error
echo [3/3] Starting crawler...
echo Open http://127.0.0.1:8000 in your browser. Keep this window open.
start "" http://127.0.0.1:8000
".venv\Scripts\python.exe" -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
goto end
:error
echo.
echo Setup failed. Check your Python installation and internet connection.
pause
:end
endlocal
