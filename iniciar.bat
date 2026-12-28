@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Execute instalar.bat primeiro.
  pause
  exit /b 1
)
echo Abra http://localhost:5050 no navegador.
.venv\Scripts\python.exe app.py
pause