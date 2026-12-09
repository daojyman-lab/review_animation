// Publish the local server on a fixed, free https://<pc>.<tailnet>.ts.net address with Tailscale Funnel.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const port = process.argv[2] ?? '3000';
const candidates = ['tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe'];
const bin = candidates.find((candidate) => {
  try { execFileSync(candidate, ['version'], { stdio: 'ignore' }); return true; } catch { return candidate.includes('\\') && existsSync(candidate); }
});
if (!bin) {
  console.log('Tailscale이 설치되어 있지 않습니다. 열리는 페이지에서 Windows용을 설치하고 로그인한 뒤 다시 실행하세요.');
  if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', 'https://tailscale.com/download/windows'], { detached: true, stdio: 'ignore' });
  process.exit(1);
}

let status;
try { status = JSON.parse(execFileSync(bin, ['status', '--json'], { encoding: 'utf8' })); } catch { status = null; }
if (!status || status.BackendState !== 'Running' || !status.Self?.DNSName) {
  console.log('Tailscale에 로그인되어 있지 않습니다. 작업 표시줄의 Tailscale 아이콘에서 Log in 한 뒤 다시 실행하세요.');
  process.exit(1);
}
const url = `https://${status.Self.DNSName.replace(/\.$/, '')}`;

// Wait until the local server answers.
for (let i = 0; ; i++) {
  try { const r = await fetch(`http://localhost:${port}/`); if (r.status < 500) break; } catch { /* not yet */ }
  if (i > 120) { console.error('서버가 켜지지 않았습니다.'); process.exit(1); }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

console.log('\n==============================================');
console.log(' 고정 외부 접속 주소 (매번 같아요)');
console.log(` ${url}`);
console.log('==============================================');
console.log(' 주소는 클립보드에 복사했습니다. 이 창을 닫으면 외부 접속이 끊깁니다.');
console.log(' 처음 한 번은 아래에 Funnel 허용 링크가 나오면 그 링크를 열어 승인해 주세요.\n');
try { if (process.platform === 'win32') execFileSync('clip', { input: url }); } catch { /* ignore */ }

const child = spawn(bin, ['funnel', port], { stdio: 'inherit' });
setTimeout(() => { if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }); }, 4000);
child.on('exit', (code) => { console.log(`외부 공개를 종료했습니다 (${code}).`); process.exit(code ?? 0); });
