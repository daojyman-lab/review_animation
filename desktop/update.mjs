import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

try {
  if (process.platform !== 'win32') throw Error('Windows에서 실행하세요.');
  const lock = readFileSync('package-lock.json');
  if (!process.argv.includes('--local')) {
    if (git('branch', '--show-current') !== 'main' || git('status', '--porcelain', '--untracked-files=no')) {
      throw Error('main 브랜치에서 수정 중인 파일을 먼저 커밋하세요. 현재 작업은 그대로 유지됩니다.');
    }
    console.log('GitHub main에서 변경 사항을 확인합니다.');
    git('fetch', 'origin', 'main');
    git('merge', '--ff-only', 'FETCH_HEAD');
  }
  if (!existsSync('node_modules/next/dist/bin/next') || !lock.equals(readFileSync('package-lock.json'))) {
    execSync('npm.cmd install --no-audit --no-fund', { stdio: 'inherit' });
  }
  await import('./build.mjs');
  console.log('업데이트가 완료되었습니다. 기존 바로가기로 프레임 리뷰를 실행하세요.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
