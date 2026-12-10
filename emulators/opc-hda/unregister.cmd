@echo off
rem Removes the OPC HDA emulator registration. Run as Administrator.
cd /d "%~dp0"
OpcHdaEmulator.exe /unregserver
pause
