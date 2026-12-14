// Keeps MinusAT reachable from the internet: runs the server, opens a Cloudflare
// quick tunnel to it and publishes the tunnel address to the GitHub Pages link.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const STATE = process.env.MINUSAT_ONLINE_STATE || path.join(HERE, 'state');
const cfg = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));
const PORT = Number(process.env.PORT || 8080);
const LOCK_PORT = Number(process.env.MINUSAT_ONLINE_LOCK || 20323);
const CLOUDFLARED = path.join(ROOT, 'runtime', 'cloudflared', 'cloudflared.exe');
const LOCAL = `http://127.0.0.1:${PORT}`;
const LOG = path.join(STATE, 'online.log');
const PID_FILE = path.join(STATE, 'cloudflared.pid');

fs.mkdirSync(STATE, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(msg) {
  const line = `${new Date().toISOString()}  ${msg}`;
  console.log(line);
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1024 * 1024) fs.renameSync(LOG, `${LOG}.old`);
    fs.appendFileSync(LOG, line + '\n');
  } catch { /* logging must never stop the service */ }
}

function token() {
  if (process.env.MINUSAT_GH_TOKEN) return process.env.MINUSAT_GH_TOKEN.trim();
  const f = path.join(STATE, 'token.txt');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trim() : '';
}

async function reachable(url, ms = 8000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms), redirect: 'manual' });
    return r.status < 500;
  } catch { return false; }
}

async function publish(url) {
  const t = token();
  if (!t) throw new Error('no GitHub token saved; run online\\setup-online.bat');
  const api = `https://api.github.com/repos/${cfg.repo}/contents/${cfg.path}`;
  const headers = { Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'MinusAT-online' };
  const cur = await fetch(`${api}?ref=${cfg.branch}`, { headers, signal: AbortSignal.timeout(20000) });
  if (cur.status !== 200 && cur.status !== 404) throw new Error(`GitHub answered ${cur.status} when reading ${cfg.path}`);
  const sha = cur.status === 200 ? (await cur.json()).sha : undefined;
  const body = JSON.stringify({ url, updated: new Date().toISOString() }) + '\n';
  const put = await fetch(api, { method: 'PUT', headers, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ message: url ? 'MinusAT online address' : 'MinusAT offline', branch: cfg.branch, sha,
      content: Buffer.from(body).toString('base64') }) });
  if (!put.ok) throw new Error(`GitHub answered ${put.status} when saving ${cfg.path}`);
}

if (process.argv.includes('--offline')) {
  try { await publish(''); console.log('Public link now shows MinusAT as offline.'); }
  catch (e) { console.error(`Could not update the public link: ${e.message}`); process.exitCode = 1; }
  process.exit();
}

// Only one copy may run, otherwise two tunnels would fight over the public link.
await new Promise((resolve) => {
  net.createServer().on('error', () => { console.error('MinusAT online is already running.'); process.exit(0); })
    .listen(LOCK_PORT, '127.0.0.1', resolve);
});

function killStaleTunnel() {
  try {
    const pid = Number(fs.readFileSync(PID_FILE, 'utf8'));
    if (!pid) return;
    const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
    if (/cloudflared/i.test(out)) { process.kill(pid); log(`stopped a leftover tunnel (pid ${pid})`); }
  } catch { /* nothing to clean up */ }
}

let server = null, tunnel = null, tunnelUrl = '', tunnelStarted = 0, tunnelFails = 0, nextTunnelAt = 0;
let published = null, lastPublishTry = 0, lastProbe = 0, probeFails = 0, stopping = false;

function saveStatus() {
  try {
    fs.writeFileSync(path.join(STATE, 'status.json'), JSON.stringify({ url: tunnelUrl, published: !!tunnelUrl && published === tunnelUrl,
      link: cfg.link, updated: new Date().toISOString() }, null, 2));
  } catch { /* status file is only informational */ }
}

async function ensureServer() {
  if (server || await reachable(LOCAL, 3000)) return;
  log('starting the MinusAT server');
  const env = { ...process.env, PORT: String(PORT) };
  if (!env.HTTPS_PORT) env.HTTPS_PORT = '323';
  server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = (d) => String(d).split(/\r?\n/).filter((l) => l.trim()).forEach((l) => log(`[server] ${l.trim()}`));
  server.stdout.on('data', out); server.stderr.on('data', out);
  server.on('exit', (code) => { log(`MinusAT server stopped (code ${code})`); server = null; });
  server.on('error', (e) => { log(`MinusAT server could not start: ${e.message}`); server = null; });
}

function startTunnel() {
  if (!fs.existsSync(CLOUDFLARED)) { log(`cloudflared is missing (${CLOUDFLARED}); run online\\setup-online.bat`); nextTunnelAt = Date.now() + 5 * 60000; return; }
  log('opening a tunnel');
  tunnelUrl = ''; tunnelStarted = Date.now(); probeFails = 0; saveStatus();
  const child = spawn(CLOUDFLARED, ['tunnel', '--no-autoupdate', '--url', LOCAL], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  tunnel = child;
  try { fs.writeFileSync(PID_FILE, String(child.pid)); } catch { /* optional */ }
  const scan = (d) => {
    const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(String(d));
    if (m && tunnel === child && !tunnelUrl) { tunnelUrl = m[0]; lastProbe = Date.now(); log(`tunnel address: ${tunnelUrl}`); saveStatus(); }
  };
  child.stdout.on('data', scan); child.stderr.on('data', scan);
  const gone = (why) => {
    if (tunnel !== child) return;
    const short = Date.now() - tunnelStarted < 5 * 60000;
    tunnelFails = short ? tunnelFails + 1 : 0;
    const wait = Math.min(15000 * 2 ** tunnelFails, 10 * 60000);
    log(`tunnel closed (${why}); retrying in ${Math.round(wait / 1000)} s`);
    tunnel = null; tunnelUrl = ''; nextTunnelAt = Date.now() + wait; saveStatus();
  };
  child.on('exit', (code) => gone(`code ${code}`));
  child.on('error', (e) => gone(e.message));
}

async function tick() {
  await ensureServer();
  if (!tunnel && Date.now() >= nextTunnelAt) startTunnel();
  if (tunnel && !tunnelUrl && Date.now() - tunnelStarted > 2 * 60000) { log('no tunnel address after 2 minutes'); tunnel.kill(); return; }
  if (!tunnelUrl) return;

  if (published !== tunnelUrl && Date.now() - lastPublishTry > 60000 && Date.now() - tunnelStarted > 10000) {
    lastPublishTry = Date.now();
    try {
      await publish(tunnelUrl);
      published = tunnelUrl; saveStatus();
      log(`published; ${cfg.link} will follow within a few minutes`);
    } catch (e) { log(`could not update the public link: ${e.message}`); }
  }

  if (Date.now() - lastProbe > 5 * 60000) {
    lastProbe = Date.now();
    if (await reachable(tunnelUrl, 15000)) probeFails = 0;
    else if (await reachable(LOCAL, 3000) && await reachable('https://api.github.com/zen', 8000)) {
      log(`tunnel address did not answer (${++probeFails}/3)`);
      if (probeFails >= 3) tunnel.kill();
    }
  }
}

function stop() {
  stopping = true;
  try { tunnel?.kill(); } catch { /* already gone */ }
  try { server?.kill(); } catch { /* already gone */ }
  process.exit(0);
}
// SIGHUP is what Windows sends when the console window is closed.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(sig, stop);

killStaleTunnel();
try { fs.writeFileSync(path.join(STATE, 'online.pid'), String(process.pid)); } catch { /* optional */ }
log(`MinusAT online starting; public link ${cfg.link}`);
while (!stopping) {
  try { await tick(); } catch (e) { log(`unexpected error: ${e.message}`); }
  await sleep(tunnelUrl && published === tunnelUrl ? 20000 : 5000);
}
