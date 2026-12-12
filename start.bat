@echo off
title MinusAT v0.3
cd /d "%~dp0"
if exist "runtime\node\node.exe" (
  "runtime\node\node.exe" server\index.js
) else (
  node server\index.js
)
pause
