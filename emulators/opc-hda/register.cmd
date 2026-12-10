@echo off
rem Registers the OPC HDA emulator as a COM/DCOM server. Run as Administrator.
cd /d "%~dp0"
OpcHdaEmulator.exe /regserver
pause
