import express from "express";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = process.env.PORT || 9091;

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Health check
app.get('/api/v1/health', (req, res) => {
  console.log('Health check success');
  res.status(200).json({ status: 'ok' });
});

// API Routes
app.get('/api/v1/accounts', (req, res) => {
  res.json([
    { id: 1, name: '企业微信助手', status: 'connected', unread: 0 }
  ]);
});

app.get('/api/v1/rules', (req, res) => {
  res.json([]);
});

app.get('/api/v1/templates', (req, res) => {
  res.json([
    { id: 1, name: 'FAQ自动回复', type: 'faq', content: '您好，请问有什么可以帮助您的？' },
    { id: 2, name: '工作时间回复', type: 'time', content: '您好，非工作时间请留言，我们会尽快回复。' }
  ]);
});

app.get('/api/v1/messages', (req, res) => {
  res.json([]);
});

app.get('/api/v1/statistics', (req, res) => {
  res.json({
    todayReplies: 128,
    totalRules: 5,
    activeAccounts: 1
  });
});

app.get('/api/v1/script-groups', (req, res) => {
  res.json([
    { id: 1, name: '客服话术', count: 12 },
    { id: 2, name: '销售话术', count: 8 }
  ]);
});

app.get('/api/v1/settings', (req, res) => {
  res.json({
    notifications: true,
    autoStart: false
  });
});

app.get('/api/v1/do-not-disturb', (req, res) => {
  res.json({
    enabled: false,
    startTime: '22:00',
    endTime: '08:00'
  });
});

// Serve static files (exe所在目录)
const exeDir = path.dirname(process.execPath);
app.use(express.static(exeDir));

// Serve index.html for root path
app.get('/', (req, res) => {
  res.sendFile(path.join(exeDir, 'index.html'));
});
app.get('/', (req, res) => {
  res.sendFile(path.join(staticPath, 'index.html'));
});

app.listen(port, () => {
  console.log('=================================');
  console.log(' Enterprise WeChat Assistant');
  console.log(' PC Version 1.0');
  console.log('=================================');
  console.log(`Server running at http://localhost:${port}/`);
  console.log('');
  console.log('Open http://localhost:9091 in your browser!');
  console.log('');
});
