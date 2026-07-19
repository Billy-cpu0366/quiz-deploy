#!/bin/bash
set -e

echo "========== 开始部署刷题网站 =========="

# 1. 安装 Node.js（如果还没装）
if ! command -v node &> /dev/null; then
    echo ">>> 正在安装 Node.js..."
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
    echo "Node.js 安装完成: $(node -v)"
else
    echo ">>> Node.js 已安装: $(node -v)"
fi

# 2. 安装 PM2（进程守护）
if ! command -v pm2 &> /dev/null; then
    echo ">>> 正在安装 PM2..."
    npm install -g pm2
    echo "PM2 安装完成"
else
    echo ">>> PM2 已安装: $(pm2 -v)"
fi

# 3. 进入项目目录
cd /opt/quiz

# 4. 如果之前跑过，先停掉旧服务
echo ">>> 清理旧服务..."
pm2 delete quiz-app 2>/dev/null || true

# 5. 启动服务
echo ">>> 启动服务..."
pm2 start server.js --name "quiz-app"
pm2 save
pm2 startup

echo ""
echo "========== 部署完成！=========="
echo "后端运行在: http://127.0.0.1:3000"
echo ""
echo "下一步：去 1panel 配置网站反向代理"
echo "1panel -> 网站 -> 创建网站 -> 反向代理 -> 填你的域名 -> 代理地址 http://127.0.0.1:3000"
