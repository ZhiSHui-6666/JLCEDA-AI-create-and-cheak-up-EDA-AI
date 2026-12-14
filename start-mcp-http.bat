@echo off
setlocal
chcp 65001 >nul
title CLI eda - MCP HTTP 服务 (请勿关闭)
echo ============================================================
echo   CLI eda   嘉立创 EDA 专业版   MCP HTTP 服务
echo ============================================================
if not exist "%~dp0lib\start-mcp-http.mjs" (
  echo [启动失败] 找不到启动模块。请先解压整个 ZIP，再从解压目录双击启动。
  goto failed
)
where.exe node.exe >nul 2>&1
if errorlevel 1 (
  echo [启动失败] 找不到 Node.js，请安装 Node.js 20 或更新版本并加入 PATH。
  goto failed
)
node "%~dp0lib\start-mcp-http.mjs"
if not "%ERRORLEVEL%"=="0" goto failed
exit /b 0

:failed
echo.
echo 请按任意键关闭此窗口。
pause >nul
exit /b 1
