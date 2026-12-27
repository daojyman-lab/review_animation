import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';

if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 및 x64 Node.js가 필요합니다.');
const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const site = 'tools/desktop/site';
const release = 'tools/desktop/release';
const output = path.join(release, 'FrameReview');
function isRunning() {
  const running = execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq FrameReview.exe', '/NH']).toString();
  return /FrameReview\.exe/i.test(running);
}
function checkClosed() {
  if (isRunning()) throw Error('프레임 리뷰 창을 모두 닫은 후 다시 실행하세요.');
}
const waitForClose = process.argv.includes('--wait-for-close');
if (!waitForClose) checkClosed();
const run = (exe, args) => execFileSync(exe, args, { stdio: 'inherit', env: {
  ...process.env, FR_DESKTOP_ROOT: root, NEXT_PUBLIC_FR_DESKTOP: '1', NEXT_TELEMETRY_DISABLED: '1',
  SYNC_DISABLED: '1', DATA_DIR: path.resolve('tools/desktop/build-data'),
} });

// Build from an allowlist, never from a running web server's .next or the user's data directory.
rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });
for (const name of ['app', 'components', 'lib', 'instrumentation.ts', 'package.json', 'tsconfig.json', 'next.config.ts']) {
  cpSync(name, path.join(site, name), { recursive: true });
}
mkdirSync(path.join(site, 'app/api/desktop'));
cpSync('desktop/instance.ts', path.join(site, 'app/api/desktop/route.ts'));
run(process.execPath, ['scripts/ensure-ffmpeg.mjs']);
run(process.execPath, ['node_modules/next/dist/bin/next', 'build', site]);
const standalone = path.join(site, '.next/standalone');
const server = path.join(standalone, site);
if (!existsSync(path.join(server, 'server.js'))) throw Error('서버 빌드 위치를 확인하세요.');
// Prepare the entire update separately. A failed download or compile leaves the app intact.
const runtime = path.join(output, 'runtime');
rmSync(release, { recursive: true, force: true });
mkdirSync(runtime, { recursive: true });
for (const name of ['server.js', 'package.json', '.next']) {
  cpSync(path.join(server, name), path.join(runtime, name), { recursive: true });
}
cpSync(path.join(standalone, 'node_modules'), path.join(runtime, 'node_modules'), { recursive: true, dereference: true });
cpSync(path.join(site, '.next/static'), path.join(runtime, '.next/static'), { recursive: true });
cpSync('desktop/host.mjs', path.join(runtime, 'host.mjs'));
cpSync(process.execPath, path.join(runtime, 'node.exe'));
// The converter is started as a separate program, so Next's file tracing does not see it.
for (const name of ['ffmpeg.exe', 'ffmpeg.exe.LICENSE', 'ffmpeg.exe.README', 'LICENSE', 'package.json']) {
  const file = path.join('node_modules/ffmpeg-static', name);
  if (existsSync(file)) cpSync(file, path.join(runtime, file));
}
for (const file of readdirSync(path.join(runtime, 'node_modules'), { recursive: true })) {
  if (path.basename(file) !== 'package.json') continue;
  const folder = path.dirname(file);
  const original = path.join('node_modules', folder);
  if (!existsSync(original)) continue;
  for (const license of readdirSync(original).filter(name => /^(license|notice)(\.|$)/i.test(name))) {
    cpSync(path.join(original, license), path.join(runtime, 'node_modules', folder, license));
  }
}

// Store a PNG rendition of the web app's icon as a 256px Windows icon.
const png = await sharp('app/icon.svg', { density: 576 }).resize(256, 256).png().toBuffer();
const icon = Buffer.alloc(22);
icon.writeUInt16LE(1, 2);
icon.writeUInt16LE(1, 4);
icon.writeUInt16LE(1, 10);
icon.writeUInt16LE(32, 12);
icon.writeUInt32LE(png.length, 14);
icon.writeUInt32LE(icon.length, 18);
writeFileSync('tools/desktop/app.ico', Buffer.concat([icon, png]));
run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', 'desktop/package.ps1', process.version]);

if (waitForClose && isRunning()) {
  // Only the staged release was built. Never install another build over a newer update.
  const marker = path.join(release, 'waiting-' + process.pid);
  writeFileSync(marker, '');
  console.log('설치 준비 완료. 프레임 리뷰 창을 닫으면 업데이트합니다.');
  while (isRunning()) {
    await delay(2000);
    if (!existsSync(marker)) throw Error('다른 빌드가 시작되어 이전 업데이트 대기를 종료합니다.');
  }
}
checkClosed();
const previous = 'tools/desktop/previous';
rmSync(previous, { recursive: true, force: true });
mkdirSync(previous, { recursive: true });
mkdirSync('dist/FrameReview', { recursive: true });
// Replace only generated files. Leave shortcuts, user files and the data folder alone.
const installed = [];
const saved = [];
try {
  for (const file of [...readdirSync(output).map(name => path.join('FrameReview', name)), 'FrameReview-Windows-x64.zip']) {
    const dest = path.join('dist', file);
    const backup = path.join(previous, path.basename(file));
    if (existsSync(dest)) {
      renameSync(dest, backup);
      saved.push([backup, dest]);
    }
    const src = path.join(release, file);
    renameSync(src, dest);
    installed.push([dest, src]);
  }
} catch (error) {
  for (const [dest, src] of installed.reverse()) renameSync(dest, src);
  for (const [backup, dest] of saved) renameSync(backup, dest);
  throw error;
}
console.log('Ready: dist/FrameReview/FrameReview.exe');
console.log('Ready: dist/FrameReview-Windows-x64.zip');
