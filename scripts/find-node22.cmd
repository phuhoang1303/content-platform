@echo off
rem Puts a Node 22 on PATH for the .cmd launchers. Looks in the nvm-windows folders (the last match wins),
rem then accepts the "node" already on PATH if it is version 22. Returns errorlevel 1 when there is none.
set "NODE22="
for %%R in ("%LOCALAPPDATA%\nvm" "%APPDATA%\nvm" "%NVM_HOME%" "%LOCALAPPDATA%\Author Software\nvm\installs") do (
  if not "%%~R"=="" for /d %%D in ("%%~R\v22.*") do if exist "%%~D\node.exe" set "NODE22=%%~D"
)
if defined NODE22 (
  set "PATH=%NODE22%;%PATH%"
  exit /b 0
)
set "NODE_FOUND="
for /f "delims=" %%V in ('node --version 2^>nul') do set "NODE_FOUND=%%V"
if "%NODE_FOUND:~0,4%"=="v22." exit /b 0
echo Không tìm thấy Node 22. Cài Node 22 (xem docs\SETUP.md, mục 1) rồi chạy lại file này.
if defined NODE_FOUND echo Node đang có trên máy: %NODE_FOUND%
exit /b 1
