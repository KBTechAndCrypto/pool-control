@echo off
rem Start Pool Control without Docker (Windows).
rem Needs Node.js 18 or newer (https://nodejs.org). Open http://localhost:18091 afterwards.
rem Settings are variables - all optional. Remove "rem " in front of a line to use it.
setlocal
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 goto nonode

if not defined WEB_PORT set WEB_PORT=18091
if not defined DATA_DIR set DATA_DIR=%CD%\data

echo Pool Control: http://localhost:%WEB_PORT%   (data in %DATA_DIR%)
node app\server.js
if /i not "%~1"=="hidden" pause
goto :eof

:nonode
echo Node.js 18 or newer is required: https://nodejs.org
pause
goto :eof

