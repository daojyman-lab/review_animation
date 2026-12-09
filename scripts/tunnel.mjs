// Open the local server to the internet with a free Cloudflare quick tunnel and print the address.
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import path from 'node:path';

const port = process.argv[2] ?? '3000';
const isWin = process.platform === 'win32';
const toolsDir = path.resolve('tools');
const exe = path.join(toolsDir, isWin ? 'cloudflared.exe' : 'cloudflared');

async function ensureCloudflared() {
  if (existsSync(exe)) return exe;
  try { execSync(isWin ? 'where cloudflared' : 'which cloudflared', { stdio: 'ignore' }); return 'cloudflared'; } catch { /* download */ }
  if (!isWin) throw new Error('cloudflared를 설치해 주세요: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/');
  console.log('Cloudflare 터널 프로그램을 내려받는 중...');
  mkdirSync(toolsDir, { recursive: true });
  const response = await fetch('https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe');
  if (!response.ok) throw new Error(`내려받기 실패 (${response.status})`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(exe));
  return exe;
}

// Wait until the local server answers.
for (let i = 0; ; i++) {
  try { const r = await fetch(`http://localhost:${port}/`); if (r.status < 500) break; } catch { /* not yet */ }
  if (i > 120) { console.error('서버가 켜지지 않았습니다.'); process.exit(1); }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const bin = await ensureCloudflared();
const child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
let shown = false;
const onData = (chunk) => {
  const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(String(chunk));
  if (match && !shown) {
    shown = true;
    const url = match[0];
    console.log('\n==============================================');
    console.log(' 외부 접속 주소 (팀원에게 이 주소를 보내세요)');
    console.log(` ${url}`);
    console.log('==============================================');
    console.log(' 주소는 클립보드에 복사했습니다. 이 창을 닫으면 외부 접속이 끊깁니다.\n');
    try { if (isWin) execSync('clip', { input: url }); } catch { /* ignore */ }
    if (isWin) spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
  }
};
child.stdout.on('data', onData);
child.stderr.on('data', onData);
child.on('exit', (code) => { console.log(`터널이 종료되었습니다 (${code}).`); process.exit(code ?? 0); });
