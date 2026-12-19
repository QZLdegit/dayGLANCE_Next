@echo off
cd /d "%~dp0.."
python poc-device\verify_devices.py --review
pause
