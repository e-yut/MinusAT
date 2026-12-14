@echo off
title MinusAT online - keep this window open
cd /d "%~dp0.."
echo MinusAT online. Keep this window open; closing it takes MinusAT offline.
echo Link to share: https://e-yut.github.io/minusat/
echo.
"runtime\node\node.exe" online\online.mjs
pause
