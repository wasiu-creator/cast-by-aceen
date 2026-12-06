// Builds the desktop app for one platform:  node scripts/build-desktop.cjs <win|linux|mac>
//
// Environment:
//   CAST_LINK=0       leave the Link feature out: no share code, no file-transfer library
//                     (electron/defaults.json must have been written with the same setting)
//   CAST_VERSION=x.y.z  version to stamp into this build instead of package.json's
//
// Windows builds work on Linux/macOS without a working Wine: electron-builder normally runs the
// NSIS stub under Wine to produce the uninstaller; it already has a pure-JS extractor
// (UninstallerReader) that it uses on macOS, so we route non-Windows hosts through that path.
// The exe icon/version are stamped by build/after-pack.cjs.
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const macosVersion = require('app-builder-lib/out/util/macosVersion');
if (process.platform !== 'win32') macosVersion.isMacOsCatalina = () => true;
const { build, Platform, Arch } = require('electron-builder');

const ROOT = path.join(__dirname, '..');
const target = process.argv[2] || 'win';
const link = process.env.CAST_LINK !== '0';
const defaults = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'defaults.json'), 'utf8'));
if ((defaults.link !== false) !== link) throw new Error('electron/defaults.json does not match CAST_LINK; run scripts/write-defaults.mjs with the same setting');

const base = yaml.load(fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8'));
const config = {};
if (!link) {
  // The file-transfer library and everything only it uses.
  const only = ['ssh2', 'asn1', 'safer-buffer', 'bcrypt-pbkdf', 'tweetnacl', 'cpu-features', 'buildcheck', 'nan'];
  config.files = [...base.files, '!electron/share.cjs', `!node_modules/{${only.join(',')}}{,/**}`];
}
if (process.env.CAST_VERSION) config.extraMetadata = { version: process.env.CAST_VERSION };

const targets = {
  win: () => Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  linux: () => Platform.LINUX.createTarget(['AppImage'], Arch.x64),
  mac: () => Platform.MAC.createTarget(['dmg']),
}[target];
if (!targets) throw new Error(`unknown target ${target}`);

console.log(`Building ${target} ${process.env.CAST_VERSION || require(path.join(ROOT, 'package.json')).version}${link ? '' : ' without Link'}`);
build({ targets: targets(), config, publish: 'never' })
  .then((files) => { console.log('Built:\n  ' + files.join('\n  ')); })
  .catch((e) => { console.error(e); process.exit(1); });
