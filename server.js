const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'requests.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const clients = new Set();
let requests = [];
let writeQueue = Promise.resolve();

async function loadRequests() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const stored = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
    requests = Array.isArray(stored) ? stored : [];
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await fs.writeFile(DATA_FILE, '[]\n', 'utf8');
  }
}

function persist() {
  writeQueue = writeQueue.then(async () => {
    const tempFile = `${DATA_FILE}.tmp`;
    await fs.writeFile(tempFile, `${JSON.stringify(requests, null, 2)}\n`, 'utf8');
    await fs.rename(tempFile, DATA_FILE);
  });
  return writeQueue;
}

function json(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(JSON.stringify(value));
}

function broadcast() {
  const message = `event: requests\ndata: ${JSON.stringify(requests)}\n\n`;
  for (const client of clients) client.write(message);
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 16_384) throw Object.assign(new Error('请求内容过大'), { status: 413 });
  }
  try {
    return JSON.parse(body || '{}');
  } catch {
    throw Object.assign(new Error('请求格式无效'), { status: 400 });
  }
}

function text(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

async function serveStatic(req, res, pathname) {
  const route = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(PUBLIC_DIR, `.${route}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) return json(res, 404, { error: '未找到页面' });
  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
    res.end(content);
  } catch (error) {
    json(res, error.code === 'ENOENT' ? 404 : 500, { error: '未找到页面' });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/api/requests') {
      return json(res, 200, requests);
    }

    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write(`event: requests\ndata: ${JSON.stringify(requests)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/requests') {
      const body = await readJson(req);
      const itemName = text(body.itemName, 100);
      const specification = text(body.specification, 120);
      const requester = text(body.requester, 80);
      const notes = text(body.notes, 500);
      const quantity = Number(body.quantity);
      const unit = text(body.unit, 20);
      if (!itemName || !Number.isInteger(quantity) || quantity < 1 || quantity > 9999) {
        return json(res, 400, { error: '请填写配件名称，并输入 1–9999 的整数数量。' });
      }
      const item = {
        id: randomUUID(), itemName, specification, quantity,
        unit: unit || '件', requester, notes,
        status: 'pending', createdAt: new Date().toISOString(), completedAt: null
      };
      requests.unshift(item);
      await persist();
      broadcast();
      return json(res, 201, item);
    }

    const dispatchMatch = url.pathname.match(/^\/api\/requests\/([0-9a-f-]+)\/dispatch$/i);
    if (req.method === 'PATCH' && dispatchMatch) {
      const item = requests.find((entry) => entry.id === dispatchMatch[1]);
      if (!item) return json(res, 404, { error: '申请单不存在或已处理。' });
      if (item.status !== 'pending') return json(res, 409, { error: '该申请单已处理。' });
      item.status = 'dispatched';
      item.completedAt = new Date().toISOString();
      await persist();
      broadcast();
      return json(res, 200, item);
    }

    if (req.method === 'GET') return serveStatic(req, res, url.pathname);
    return json(res, 405, { error: '不支持的请求方式' });
  } catch (error) {
    if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : '服务器暂时无法处理请求' });
    else res.end();
    if (!error.status) console.error(error);
  }
});

loadRequests().then(() => {
  server.listen(PORT, HOST, () => console.log(`配件下发系统已启动：http://localhost:${PORT}`));
}).catch((error) => {
  console.error('读取申请记录失败：', error);
  process.exitCode = 1;
});
