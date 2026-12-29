@echo off
rem Trial run (M5): the same app on a COPY of the data in .data-trial (see docs/SETUP.md).
rem The real app must be closed first: both use the same .next folder and port 3000.
chcp 65001 >nul
title Content Platform - BAN THU
cd /d "%~dp0"

netstat -ano | findstr /r /c:"127\.0\.0\.1:3000 .*LISTENING" >nul
if not errorlevel 1 (
  echo App đang chạy trên cổng 3000. Đóng cửa sổ app thật trước, rồi chạy lại file này.
  pause
  exit /b 1
)
if not exist ".data-trial\app.db" (
  echo Không có bản sao dữ liệu trong .data-trial. Hãy nhờ Claude chuẩn bị bản thử trước.
  pause
  exit /b 1
)

call "%~dp0scripts\find-node22.cmd"
if errorlevel 1 (
  pause
  exit /b 1
)
set "DATA_DIR=.data-trial"

echo Content Platform - BẢN THỬ (dữ liệu: .data-trial)
node --version
echo Đang khởi động... trình duyệt sẽ mở http://localhost:3000 sau khoảng 40 giây.
echo Đóng cửa sổ này (hoặc Ctrl+C) để dừng bản thử.
echo.
start "" /min cmd /c "timeout /t 40 >nul & start "" http://localhost:3000"
call npm run dev
echo.
echo Bản thử đã dừng.
pause
