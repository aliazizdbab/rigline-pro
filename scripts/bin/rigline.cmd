@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
if exist "%~dp0..\..\RigLine Pro.exe" (
  "%~dp0..\..\RigLine Pro.exe" "%~dp0..\dist-agent\cli.mjs" %*
  exit /b %ERRORLEVEL%
)
node "%~dp0..\dist-agent\cli.mjs" %*
exit /b %ERRORLEVEL%
