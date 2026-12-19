@echo off
node "%~dp0poc-device\windows\cli.mjs" %*
exit /b %errorlevel%
