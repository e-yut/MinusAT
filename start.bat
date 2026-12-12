@echo off
title MinusAT v0.5
cd /d "%~dp0"
rem Address the lab opens MinusAT at (also linked from e-yut.github.io).
if not defined HTTPS_PORT set HTTPS_PORT=323
if not defined MINUSAT_URL set MINUSAT_URL=https://su-ils1-3rd:%HTTPS_PORT%/
if exist "runtime\node\node.exe" (
  "runtime\node\node.exe" server\index.js
) else (
  node server\index.js
)
pause
