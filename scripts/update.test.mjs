import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const scripts = import.meta.dirname;

test('update.bat updates both the web server and the Windows app', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'fr-update-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = path.join(root, 'origin');
  const pc = path.join(root, 'pc');
  const log = path.join(root, 'log');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

  // Stub builds record their runs and create the files a real build creates.
  mkdirSync(path.join(origin, 'scripts'), { recursive: true });
  mkdirSync(path.join(origin, 'desktop'));
  for (const name of ['update.mjs', 'stop-server.mjs']) cpSync(path.join(scripts, name), path.join(origin, 'scripts', name));
  writeFileSync(path.join(origin, '.gitignore'), 'node_modules\n.next\ndist\ndata\npackage-lock.json\n');
  writeFileSync(path.join(origin, 'package.json'), JSON.stringify({ type: 'module', scripts: { build: 'node web.mjs' } }));
  writeFileSync(path.join(origin, 'web.mjs'), `import fs from 'node:fs';
    fs.appendFileSync(process.env.FR_LOG, 'web ');
    fs.mkdirSync('.next', { recursive: true }); fs.mkdirSync('node_modules', { recursive: true });
    fs.writeFileSync('.next/BUILD_ID', 'x');`);
  writeFileSync(path.join(origin, 'desktop/build.mjs'), `import fs from 'node:fs';
    if (!process.argv.includes('--wait-for-close')) throw Error('must wait for the open app');
    if (process.env.FR_FAIL) throw Error('app build failed');
    fs.appendFileSync(process.env.FR_LOG, 'app ');
    fs.rmSync('dist/FrameReview/runtime', { recursive: true, force: true });
    fs.mkdirSync('dist/FrameReview/runtime', { recursive: true });
    fs.writeFileSync('dist/FrameReview/FrameReview.exe', '');`);
  git(root, 'init', '-q', '-b', 'main', origin);
  const publish = () => { git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'release'); };
  publish();
  git(root, 'clone', '-q', origin, pc);
  mkdirSync(path.join(pc, 'data'));
  writeFileSync(path.join(pc, 'data/db'), 'keep');

  // The app step is Windows only. Elsewhere, pretend to be Windows and let sh stand in for cmd.exe, which runs npm.
  const windows = path.join(root, 'windows.mjs');
  writeFileSync(windows, `Object.defineProperty(process, 'platform', { value: 'win32' });`);
  const update = (env = {}) => {
    writeFileSync(log, '');
    const real = process.platform === 'win32';
    const args = real ? [] : ['--import', windows];
    const result = spawnSync(process.execPath, [...args, 'scripts/update.mjs'], {
      cwd: pc, encoding: 'utf8',
      env: { ...process.env, ...(real ? {} : { comspec: '/bin/sh' }), FR_LOG: log, ...env },
    });
    return { code: result.status, ran: readFileSync(log, 'utf8').trim(), text: result.stdout + result.stderr };
  };
  const expect = (result, code, ran) => assert.deepEqual([result.code, result.ran], [code, ran], result.text);

  expect(update(), 0, 'web app');
  expect(update(), 0, '');

  // The web is current but the app is not, as after the first run of the old updater.
  rmSync(path.join(pc, 'dist'), { recursive: true });
  expect(update(), 0, 'app');

  // A failed app build is reported and retried without rebuilding the web.
  writeFileSync(path.join(origin, 'new.txt'), '1');
  publish();
  expect(update({ FR_FAIL: '1' }), 1, 'web');
  expect(update(), 0, 'app');

  // Unpushed commits survive on a backup branch.
  writeFileSync(path.join(pc, 'mine.txt'), 'mine');
  git(pc, 'add', 'mine.txt');
  git(pc, 'commit', '-qm', 'mine');
  const mine = git(pc, 'rev-parse', 'HEAD');
  expect(update(), 0, '');
  assert.equal(git(pc, 'rev-parse', `backup/${mine.slice(0, 7)}`), mine);
  assert.equal(git(pc, 'rev-parse', 'HEAD'), git(origin, 'rev-parse', 'HEAD'));
  assert.equal(readFileSync(path.join(pc, 'data/db'), 'utf8'), 'keep');
  assert.ok(!existsSync(path.join(pc, 'mine.txt')));
});
