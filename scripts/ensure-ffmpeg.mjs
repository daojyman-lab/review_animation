// 빌드 전에 실행: 리뷰용 사본을 만드는 ffmpeg를 준비합니다. 실패해도 앱은 원본 영상으로 동작합니다.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const folder = path.resolve('node_modules/ffmpeg-static');
const binary = path.join(folder, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
// npm may skip install scripts depending on its version and settings.
if (!existsSync(binary) && existsSync(path.join(folder, 'install.js'))) {
  console.log('영상 변환 도구(ffmpeg)를 받습니다...');
  spawnSync(process.execPath, ['install.js'], { cwd: folder, stdio: 'inherit', timeout: 5 * 60_000 });
}
if (!existsSync(binary)) {
  console.warn('ffmpeg를 준비하지 못했습니다. data 폴더에 ffmpeg.exe를 넣으면 리뷰용 사본을 만들 수 있습니다.');
}
