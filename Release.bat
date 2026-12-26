@echo off
setlocal
cd /d "%~dp0"

set /p VER="Enter new version (e.g. 26.0.1): "
if "%VER%"=="" (
  echo Version cannot be empty!
  pause
  exit /b 1
)

powershell -NoProfile -Command ^
  "$p='extension\manifest.json'; if(Test-Path $p){$j=Get-Content $p -Raw | ConvertFrom-Json; $j.version='%VER%'; $j | ConvertTo-Json -Depth 10 | Set-Content $p -Encoding UTF8}"

git add .
git commit -m "Release v%VER%"
git tag -f "v%VER%"
git push origin main
git push origin "v%VER%" --force

echo.
echo Done! GitHub Actions is now building Appointment-Badshah-v%VER%.zip
pause
