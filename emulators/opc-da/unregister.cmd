@echo off
rem Removes the OPC DA emulator registration. Run as Administrator.
cd /d "%~dp0"
OpcDaEmulator.exe /unregserver
pause
