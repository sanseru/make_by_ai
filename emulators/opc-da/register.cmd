@echo off
rem Registers the OPC DA emulator as a COM/DCOM server. Run as Administrator.
cd /d "%~dp0"
OpcDaEmulator.exe /regserver
pause
