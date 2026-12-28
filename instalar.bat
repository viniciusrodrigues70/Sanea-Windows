@echo off
cd /d "%~dp0"
py -3.12 -m venv .venv
if errorlevel 1 goto fail
.venv\Scripts\python.exe -m pip install --upgrade pip
if errorlevel 1 goto fail
.venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 goto fail
.venv\Scripts\python.exe baixar_modelos.py
if errorlevel 1 goto fail
echo.
echo Instalacao concluida. Abra iniciar.bat
pause
exit /b 0
:fail
echo.
echo A instalacao falhou. Confira a mensagem acima.
echo Instale Python 3.12 com o Python Launcher se o comando py falhou.
pause
exit /b 1