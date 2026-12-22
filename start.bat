@echo off
rem Opens Six String Notebook through a small local web server so YouTube videos can play inside it.
rem Double-click this file. Keep the window open while you use the app; close it to stop.
cd /d "%~dp0"
where python >nul 2>nul && (set PY=python) || (set PY=py)
start "" http://localhost:8765/
echo Six String Notebook is running at http://localhost:8765
echo Keep this window open while you play. Close it to stop.
%PY% -m http.server 8765 --bind 127.0.0.1
