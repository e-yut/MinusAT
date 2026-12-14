@echo off
title MinusAT update
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File "online\update.ps1" & pause & exit /b
