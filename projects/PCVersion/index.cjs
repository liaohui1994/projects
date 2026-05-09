// 企业微信助手 - PC桌面版服务器
const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const cors = require('cors');

// 获取exe所在目录
const exePath = process.execPath;
const exeDir = path.dirname(exePath);

// 尝试多个可能的资源位置
const possibleDirs = [
    exeDir,                                    // exe所在目录（打包后）
    path.join(exeDir, 'PCVersion'),            // exe所在目录的子目录
    __dirname,                                 // 脚本所在目录（开发环境）
];

// 找到包含index.html的目录
let resourceDir = null;
for (const dir of possibleDirs) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
        resourceDir = dir;
        break;
    }
}

// 如果没找到，回退到脚本目录
if (!resourceDir) {
    resourceDir = __dirname;
}

const indexPath = path.join(resourceDir, 'index.html');
const expoPath = path.join(resourceDir, '_expo');
const assetsPath = path.join(resourceDir, 'assets');

// 调试信息
console.log('========================================');
console.log('程序路径:', process.execPath);
console.log('检测到资源目录:', resourceDir);
console.log('index.html是否存在:', fs.existsSync(indexPath));
console.log('========================================');

// 确保index.html存在
if (!fs.existsSync(indexPath)) {
    console.error('错误: index.html 未找到!');
    process.exit(1);
}

const app = express();
const PORT = 9091;

// 中间件
app.use(cors());

// API路由
app.get('/api/v1/health', (req, res) => {
    res.json({ 
        status: 'ok', 
        timestamp: new Date().toISOString(),
        version: '1.0.0'
    });
});

app.get('/api/v1/config', (req, res) => {
    const configPath = path.join(resourceDir, 'config.json');
    if (fs.existsSync(configPath)) {
        const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
        res.json(config);
    } else {
        res.json({});
    }
});

app.post('/api/v1/config', (req, res) => {
    try {
        const configPath = path.join(resourceDir, 'config.json');
        fs.writeFileSync(configPath, JSON.stringify(req.body, null, 2));
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/v1/rules', (req, res) => {
    const rulesPath = path.join(resourceDir, 'rules.json');
    if (fs.existsSync(rulesPath)) {
        const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf-8'));
        res.json(rules);
    } else {
        res.json([]);
    }
});

app.post('/api/v1/rules', (req, res) => {
    try {
        const rulesPath = path.join(resourceDir, 'rules.json');
        fs.writeFileSync(rulesPath, JSON.stringify(req.body, null, 2));
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 静态文件服务 - 自定义实现
app.use((req, res, next) => {
    let filePath = req.path;
    
    // 跳过API请求
    if (filePath.startsWith('/api/')) {
        return next();
    }
    
    // 移除开头的斜杠
    filePath = filePath.substring(1);
    
    // 安全检查 - 防止路径遍历
    if (filePath.includes('..') || filePath.includes('~')) {
        return res.status(403).send('Forbidden');
    }
    
    // 如果是目录请求，尝试添加index.html
    let fullPath = path.join(resourceDir, filePath);
    
    // 尝试直接文件
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const ext = path.extname(fullPath);
        const contentType = {
            '.html': 'text/html',
            '.js': 'application/javascript',
            '.css': 'text/css',
            '.json': 'application/json',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.ico': 'image/x-icon',
            '.svg': 'image/svg+xml',
            '.woff': 'font/woff',
            '.woff2': 'font/woff2',
            '.ttf': 'font/ttf',
        }[ext] || 'application/octet-stream';
        
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.sendFile(fullPath);
    }
    
    // 尝试_expo目录
    const expoFullPath = path.join(expoPath, filePath);
    if (fs.existsSync(expoFullPath) && fs.statSync(expoFullPath).isFile()) {
        const ext = path.extname(expoFullPath);
        const contentType = {
            '.html': 'text/html',
            '.js': 'application/javascript',
            '.css': 'text/css',
            '.json': 'application/json',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.ico': 'image/x-icon',
            '.svg': 'image/svg+xml',
            '.woff': 'font/woff',
            '.woff2': 'font/woff2',
            '.ttf': 'font/ttf',
        }[ext] || 'application/octet-stream';
        
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.sendFile(expoFullPath);
    }
    
    // 尝试assets目录
    const assetsFullPath = path.join(assetsPath, filePath);
    if (fs.existsSync(assetsFullPath) && fs.statSync(assetsFullPath).isFile()) {
        const ext = path.extname(assetsFullPath);
        const contentType = {
            '.html': 'text/html',
            '.js': 'application/javascript',
            '.css': 'text/css',
            '.json': 'application/json',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.ico': 'image/x-icon',
            '.svg': 'image/svg+xml',
            '.woff': 'font/woff',
            '.woff2': 'font/woff2',
            '.ttf': 'font/ttf',
        }[ext] || 'application/octet-stream';
        
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.sendFile(assetsFullPath);
    }
    
    // 返回index.html（SPA支持）
    res.setHeader('Content-Type', 'text/html');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexPath);
});

// 启动服务器
app.listen(PORT, () => {
    console.log('');
    console.log('========================================');
    console.log('  企业微信助手 - PC桌面版');
    console.log('========================================');
    console.log('');
    console.log('服务已启动: http://localhost:' + PORT);
    console.log('请在浏览器中打开上述地址');
    console.log('');
    console.log('按 Ctrl+C 可停止服务');
    console.log('');
});

// 优雅关闭
process.on('SIGINT', () => {
    console.log('\n正在关闭服务...');
    process.exit(0);
});
