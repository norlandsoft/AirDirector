import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const APP_DISPLAY_NAME = 'AirDirector';
const TARGET_APP_NAME = `${APP_DISPLAY_NAME}.app`;
const TARGET_EXEC_REL = `${TARGET_APP_NAME}/Contents/MacOS/Electron`;
const LSREGISTER_BIN =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

if (process.platform !== 'darwin') {
  process.exit(0);
}

const require = createRequire(import.meta.url);
let electronPkgPath;
try {
  electronPkgPath = require.resolve('electron/package.json');
} catch {
  process.exit(0);
}

const electronDir = path.dirname(electronPkgPath);
const distDir = path.join(electronDir, 'dist');
const sourceApp = path.join(distDir, 'Electron.app');
const targetApp = path.join(distDir, TARGET_APP_NAME);
const pathTxtFile = path.join(electronDir, 'path.txt');

const currentPathTxt = fs.existsSync(pathTxtFile)
  ? fs.readFileSync(pathTxtFile, 'utf8')
  : '';

// Fast path: already branded and bundle exists
if (
  fs.existsSync(path.join(targetApp, 'Contents/MacOS/Electron')) &&
  currentPathTxt === TARGET_EXEC_REL &&
  fs.existsSync(path.join(targetApp, 'Contents/Resources/zh_CN.lproj/InfoPlist.strings'))
) {
  process.exit(0);
}

if (!fs.existsSync(targetApp)) {
  if (!fs.existsSync(sourceApp)) {
    process.exit(0);
  }
  try {
    // APFS copy-on-write clone: zero extra disk space and safe even if Electron.app is running
    execFileSync('cp', ['-cR', sourceApp, targetApp], { stdio: 'ignore' });
  } catch {
    execFileSync('cp', ['-R', sourceApp, targetApp], { stdio: 'ignore' });
  }
}

const plistPath = path.join(targetApp, 'Contents/Info.plist');
if (fs.existsSync(plistPath)) {
  for (const key of ['CFBundleDisplayName', 'CFBundleName']) {
    execFileSync('plutil', ['-replace', key, '-string', APP_DISPLAY_NAME, plistPath], {
      stdio: 'ignore',
    });
  }
}

const stringsContent = `CFBundleDisplayName = "${APP_DISPLAY_NAME}";\nCFBundleName = "${APP_DISPLAY_NAME}";\n`;
const resourcesDir = path.join(targetApp, 'Contents/Resources');
for (const lproj of ['en.lproj', 'zh_CN.lproj', 'zh-Hans.lproj']) {
  const lprojDir = path.join(resourcesDir, lproj);
  if (lproj === 'en.lproj' || lproj === 'zh_CN.lproj' || fs.existsSync(lprojDir)) {
    fs.mkdirSync(lprojDir, { recursive: true });
    fs.writeFileSync(path.join(lprojDir, 'InfoPlist.strings'), stringsContent, 'utf8');
  }
}

if (currentPathTxt !== TARGET_EXEC_REL) {
  fs.writeFileSync(pathTxtFile, TARGET_EXEC_REL, 'utf8');
}

const now = new Date();
try {
  fs.utimesSync(targetApp, now, now);
} catch {
  // best effort
}

if (fs.existsSync(LSREGISTER_BIN)) {
  try {
    execFileSync(LSREGISTER_BIN, ['-f', targetApp], { stdio: 'ignore' });
  } catch {
    // best effort
  }
}
