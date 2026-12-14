@echo off
title MinusAT online setup (no administrator rights)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-online.ps1" -NoAdmin
