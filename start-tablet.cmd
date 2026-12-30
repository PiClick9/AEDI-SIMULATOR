@echo off
setlocal
cd /d "%~dp0"
echo AEDI-A Revenue Scanner
echo Connect your tablet to the same private network and open the Tablet URL below.
echo Keep this window open while testing. Press Ctrl+C to stop.
python -B server.py --lan
if errorlevel 1 pause
