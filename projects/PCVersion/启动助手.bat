@echo off
chcp 65001 >nul
title 企业微信助手 - PC桌面版

echo.
echo ========================================
echo   企业微信助手 - PC桌面版
echo ========================================
echo.

REM 检查Node.js
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo [错误] 未检测到Node.js环境
    echo.
    echo 请先安装Node.js:
    echo 1. 打开浏览器访问: https://nodejs.org/
    echo 2. 下载LTS版本(Windows Installer)
    echo 3. 安装时全部选择默认选项
    echo 4. 重新运行此脚本
    echo.
    pause
    exit /b 1
)

echo [成功] Node.js 已安装
echo.

REM 获取当前目录
set CURRENT_DIR=%~dp0
cd /d "%CURRENT_DIR%"

REM 安装依赖
echo [安装] 正在安装依赖（首次运行需要）...
if not exist "node_modules" (
    echo {"dependencies":{"express":"^4.18.2","cors":"^2.8.5"}}> package.json
    call npm install --silent
    if %errorlevel% neq 0 (
        echo.
        echo [警告] 依赖安装可能有问题，尝试继续...
    )
) else (
    echo [跳过] 依赖已安装
)

REM 启动服务器
echo.
echo [启动] 正在启动服务器...
echo.

REM 启动Node.js服务器在新窗口
start "企业微信助手服务" cmd /k "title 企业微信助手 - 服务窗口 && node index.cjs"

REM 等待服务器启动
echo 请稍候...
timeout /t 5 /nobreak >nul

REM 打开浏览器
start http://localhost:9091

echo.
echo ========================================
echo   服务已启动！
echo.
echo   浏览器应已自动打开应用界面
echo   如果没有，请手动访问: http://localhost:9091
echo.
echo   关闭服务: 关闭标题为"企业微信助手服务"的窗口
echo ========================================
echo.
pause
