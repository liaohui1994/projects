#!/bin/bash

# 企业微信助手 - 一键更新脚本
# 使用方法: bash update.sh

echo "============================================"
echo "  企业微信助手 - 正在推送更新..."
echo "============================================"

cd /workspace/projects

# 1. 重新构建 Android APK
echo ""
echo "[1/2] 正在构建 Android APK..."
cd client
npx expo export --platform android
cd ..

# 2. 推送 EAS Update
echo ""
echo "[2/2] 正在推送热更新..."
eas update --branch production --message "版本更新"

echo ""
echo "============================================"
echo "  更新推送完成！"
echo "============================================"
