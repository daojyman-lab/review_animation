import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// All three Windows launchers use the same production listener. A dev server
// can return the initial HTML through Funnel while its HMR connection is blocked.
export async function webStatus(port, buildId) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      redirect: 'manual', signal: AbortSignal.timeout(5000),
    });
    const page = await response.text();
    return response.ok && buildId && page.includes('<title>프레임 리뷰</title>') && page.includes(buildId)
      ? 'ready' : 'occupied';
  } catch (error) {
    return error.cause?.code === 'ECONNREFUSED' ? 'free' : 'occupied';
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const buildId = () => existsSync('.next/BUILD_ID') ? readFileSync('.next/BUILD_ID', 'utf8').trim() : '';
  const state = await webStatus(3000, buildId());
  if (state === 'occupied') {
    console.error('3000번 포트에서 다른 서버가 실행 중이거나 응답하지 않습니다. 기존 서버 창을 확인한 뒤 다시 실행하세요.');
    process.exitCode = 2;
  } else if (state === 'ready') {
    console.log('실행 중인 프레임 리뷰 서버를 그대로 사용합니다.');
    process.exitCode = 10; // The caller can skip starting a second server.
  } else {
    try {
      if (!buildId()) execSync('npm run build', { stdio: 'inherit' });
      process.exitCode = buildId() ? 0 : 2;
    } catch {
      console.error('웹 빌드에 실패했습니다. 위의 오류를 확인하세요.');
      process.exitCode = 2;
    }
  }
}
