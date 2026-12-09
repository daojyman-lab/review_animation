// update.bat 이 실행합니다: GitHub에서 최신 코드를 받아 설치·빌드까지 한 번에.
// data/ (DB와 업로드 파일)와 node_modules 는 .gitignore 대상이라 건드리지 않습니다.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { stopServer } from './stop-server.mjs';
import { platform } from 'node:os';

const REPO = process.env.FR_REPO || 'https://github.com/daojyman-lab/review_animation.git';
const BRANCH = 'main';
const win = platform() === 'win32';

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: win && cmd === 'npm', ...opts });
  return r.status === 0;
}
function out(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
function fail(msg) {
  console.error('\n[!] ' + msg);
  process.exit(1);
}

if (out('git', ['--version']) === null) {
  console.log('Git이 설치되어 있지 않습니다.');
  console.log('열리는 페이지에서 "Click here to download"로 받아 기본 설정 그대로 설치한 뒤,');
  console.log('이 창을 닫고 update.bat 을 다시 실행하세요.');
  if (win) spawnSync('cmd', ['/c', 'start', '', 'https://git-scm.com/download/win']);
  process.exit(1);
}

const firstTime = !existsSync('.git');
if (firstTime) {
  console.log('처음 한 번만: 이 폴더를 GitHub 저장소와 연결합니다...');
  if (!run('git', ['init', '-q'])) fail('git init 에 실패했습니다.');
}
if (out('git', ['remote', 'get-url', 'origin']) === null) {
  run('git', ['remote', 'add', 'origin', REPO]);
}

console.log('GitHub에서 최신 코드를 확인합니다...');
console.log('(처음이면 GitHub 로그인 창이 뜹니다. 저장소에 접근 가능한 계정으로 로그인하세요.)');
if (!run('git', ['fetch', 'origin', BRANCH])) {
  fail('코드를 받지 못했습니다. 인터넷 연결과 GitHub 로그인을 확인하세요.\n' +
       '    로그인 창이 안 떴다면 Git을 최신 버전으로 다시 설치해 보세요.');
}

const before = firstTime ? null : out('git', ['rev-parse', 'HEAD']);
const after = out('git', ['rev-parse', 'FETCH_HEAD']);

if (!firstTime) {
  // 혹시 코드 파일을 직접 고친 게 있으면 지우지 않고 보관해 둡니다 (git stash list 로 확인 가능).
  const dirty = out('git', ['status', '--porcelain', '--untracked-files=no']);
  if (dirty) {
    console.log('직접 수정한 코드 파일이 있어 따로 보관해 둡니다 (git stash).');
    run('git', ['stash', 'push', '-q', '-m', 'update.bat 자동 보관']);
  }
}

if (!run('git', ['checkout', '-q', '-f', '-B', BRANCH, 'FETCH_HEAD'])) fail('코드 교체에 실패했습니다.');
run('git', ['branch', '-q', '--set-upstream-to', `origin/${BRANCH}`]);

const STAMP = '.next/frame-review-commit';
const built = existsSync(STAMP) ? readFileSync(STAMP, 'utf8').trim() : null;
if (built === after && existsSync('.next/BUILD_ID')) {
  console.log('\n이미 최신 버전입니다. 그대로 쓰시면 됩니다.');
  console.log('현재 버전: ' + out('git', ['log', '-1', '--format=%h  %cd  %s', '--date=format:%Y-%m-%d %H:%M']));
  process.exit(0);
}
if (before && before !== after) {
  console.log('\n새로 바뀐 내용:');
  run('git', ['--no-pager', 'log', '--oneline', '--no-decorate', `${before}..${after}`]);
}

stopServer(3000);
console.log('\n필요한 파일을 설치합니다...');
if (!run('npm', ['install', '--no-audit', '--no-fund'])) fail('npm install 에 실패했습니다.');
console.log('\n배포용으로 빌드합니다. 1~2분 걸려요...');
if (!run('npm', ['run', 'build'])) {
  fail('빌드에 실패했습니다. 서버 창이 켜져 있다면 닫고 update.bat 을 다시 실행하세요.');
}
writeFileSync(STAMP, after + '\n');
console.log('\n업데이트 완료! share-fixed.bat (또는 share-online.bat) 을 실행하세요.');
console.log('현재 버전: ' + (out('git', ['log', '-1', '--format=%h  %cd  %s', '--date=format:%Y-%m-%d %H:%M']) || after));
