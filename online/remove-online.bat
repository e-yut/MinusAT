@echo off
title MinusAT online removal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-online.ps1" -Remove
