@echo off
rem FigLoop launcher for Windows.
setlocal
if defined FIGBOARD_PYTHON ("%FIGBOARD_PYTHON%" "%~dp0..\figboard" %* & exit /b)
python -c "" >nul 2>nul
if not errorlevel 1 (python "%~dp0..\figboard" %* & exit /b)
py -3 -c "" >nul 2>nul
if not errorlevel 1 (py -3 "%~dp0..\figboard" %* & exit /b)
echo FigLoop needs Python 3.9 or newer, and no "python" or "py" runs in this shell. 1>&2
echo Run it with any Python you have:  ^<your python^> "%~dp0..\figboard" ^<command^> 1>&2
echo or set FIGBOARD_PYTHON to the full path of python.exe. 1>&2
exit /b 127
