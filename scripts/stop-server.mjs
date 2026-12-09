// 포트(기본 3000)를 잡고 있는 이전 서버를 끕니다. 예전 서버가 켜져 있으면
// 새 서버가 뜨지 못해 업데이트 전 화면이 계속 보이기 때문입니다.
import { execSync } from 'node:child_process';
import { platform } from 'node:os';

export function stopServer(port = 3000) {
  if (platform() !== 'win32') return 0;
  let text = '';
  try { text = execSync('netstat -ano -p tcp', { encoding: 'utf8' }); } catch { return 0; }
  const pids = new Set();
  for (const line of text.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length >= 5 && /LISTENING/i.test(cols[3]) && cols[1].endsWith(':' + port)) {
      const pid = Number(cols[4]);
      if (pid > 0 && pid !== process.pid) pids.add(pid);
    }
  }
  for (const pid of pids) {
    try { execSync(`taskkill /f /t /pid ${pid}`, { stdio: 'ignore' }); } catch {}
  }
  if (pids.size) console.log(`켜져 있던 이전 서버를 껐습니다 (포트 ${port}).`);
  return pids.size;
}

if (process.argv[1]?.endsWith('stop-server.mjs')) {
  stopServer(Number(process.argv[2]) || 3000);
}
