@echo off
rem Double-click to set up (first time, or after an update), start FigLoop and open it in the browser.
call "%~dp0figboard.cmd" setup
if errorlevel 1 (pause & exit /b)
call "%~dp0figboard.cmd" serve --open
pause
