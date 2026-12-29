// update.bat 이 실행합니다: GitHub에서 최신 코드를 받아 웹 서버와 Windows 앱을 한 번에 업데이트합니다.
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

// 아직 GitHub에 올리지 않은 커밋도 버리지 않고 브랜치로 남겨 둡니다.
const local = out('git', ['rev-parse', '--verify', '-q', `refs/heads/${BRANCH}`]);
if (local && Number(out('git', ['rev-list', '--count', `${after}..${local}`])) > 0) {
  const keep = `backup/${local.slice(0, 7)}`;
  if (!run('git', ['branch', '-f', keep, local])) fail('올리지 않은 커밋을 보관하지 못해 업데이트를 멈췄습니다.');
  console.log(`GitHub에 올리지 않은 커밋이 있어 ${keep} 브랜치에 보관해 둡니다.`);
}

if (!run('git', ['checkout', '-q', '-f', '-B', BRANCH, 'FETCH_HEAD'])) fail('코드 교체에 실패했습니다.');
run('git', ['branch', '-q', '--set-upstream-to', `origin/${BRANCH}`]);

if (before && before !== after) {
  console.log('\n새로 바뀐 내용:');
  run('git', ['--no-pager', 'log', '--oneline', '--no-decorate', `${before}..${after}`]);
}

const builtFrom = stamp => existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : null;

// 1. 웹 서버
const WEB_STAMP = '.next/frame-review-commit';
if (builtFrom(WEB_STAMP) === after && existsSync('.next/BUILD_ID') && existsSync('node_modules')) {
  console.log('\n[1/2] 웹 서버: 이미 최신 버전입니다.');
} else {
  stopServer(3000);
  console.log('\n[1/2] 웹 서버: 필요한 파일을 설치합니다...');
  if (!run('npm', ['install', '--no-audit', '--no-fund'])) fail('npm install 에 실패했습니다.');
  console.log('\n[1/2] 웹 서버: 빌드합니다. 1~2분 걸려요...');
  if (!run('npm', ['run', 'build'])) {
    fail('빌드에 실패했습니다. 서버 창이 켜져 있다면 닫고 update.bat 을 다시 실행하세요.');
  }
  writeFileSync(WEB_STAMP, after + '\n');
  console.log('\n[1/2] 웹 서버: 업데이트 완료. share-fixed.bat 등으로 바로 켜도 됩니다.');
}

// 2. Windows 앱. runtime 폴더는 앱을 빌드할 때마다 통째로 바뀌므로 그 안의 기록은 설치된 앱과 항상 일치합니다.
const APP_STAMP = 'dist/FrameReview/runtime/frame-review-commit';
if (!win) {
  console.log('\n[2/2] Windows 앱: Windows가 아니어서 건너뜁니다.');
} else if (builtFrom(APP_STAMP) === after && existsSync('dist/FrameReview/FrameReview.exe')) {
  console.log('\n[2/2] Windows 앱: 이미 최신 버전입니다.');
} else {
  console.log('\n[2/2] Windows 앱: 새로 만듭니다. 몇 분 걸려요...');
  console.log('앱을 켜 두셨다면 준비가 끝난 뒤 앱 창을 닫을 때 교체됩니다.');
  if (!run(process.execPath, ['desktop/build.mjs', '--wait-for-close'])) {
    fail('웹 서버는 최신이지만 Windows 앱 업데이트에 실패했습니다. 위의 오류를 확인하고 update.bat 을 다시 실행하세요.');
  }
  writeFileSync(APP_STAMP, after + '\n');
}

console.log('\n모두 최신 버전입니다. 앱은 기존 바로가기로, 공유는 share-fixed.bat (또는 share-online.bat) 으로 여세요.');
console.log('현재 버전: ' + (out('git', ['log', '-1', '--format=%h  %cd  %s', '--date=format:%Y-%m-%d %H:%M']) || after));
