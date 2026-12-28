@echo off
cd /d "%~dp0"
.venv\Scripts\python.exe -m pip install nodejs-wheel==24.19.0
pause