// electron-builder afterPack hook: stamps the Cast icon and version info into Cast.exe
// with a pure-JS PE editor, so Windows builds work on Linux/macOS without Wine.
const path = require('node:path');
const fs = require('node:fs');

exports.default = async function afterPack(ctx) {
  if (ctx.electronPlatformName !== 'win32') return;
  const ResEdit = await import('resedit');
  const { NtExecutable, NtExecutableResource, Resource, Data } = ResEdit.default ?? ResEdit;
  const exe = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`);
  const version = ctx.packager.appInfo.version;
  const executable = NtExecutable.from(fs.readFileSync(exe));
  const resource = NtExecutableResource.from(executable);
  const iconFile = Data.IconFile.from(fs.readFileSync(path.join(ctx.packager.projectDir, 'build', 'icon.ico')));
  const groups = Resource.IconGroupEntry.fromEntries(resource.entries);
  const groupId = groups.length ? groups[0].id : 1;
  const lang = groups.length ? groups[0].lang : 1033;
  Resource.IconGroupEntry.replaceIconsForResource(resource.entries, groupId, lang, iconFile.icons.map((i) => i.data));
  const [vi] = Resource.VersionInfo.fromEntries(resource.entries);
  const v = vi ?? Resource.VersionInfo.createEmpty();
  const [ma, mi, pa] = version.split('.').map(Number);
  v.setFileVersion(ma, mi, pa, 0, 1033);
  v.setProductVersion(ma, mi, pa, 0, 1033);
  v.setStringValues({ lang: 1033, codepage: 1200 }, {
    ProductName: 'Cast', FileDescription: 'Cast by ACEEN', CompanyName: 'ACEEN',
    LegalCopyright: '© 2026 ACEEN', OriginalFilename: 'Cast.exe', InternalName: 'Cast',
    FileVersion: version, ProductVersion: version,
  });
  v.outputToResourceEntries(resource.entries);
  resource.outputResource(executable);
  fs.writeFileSync(exe, Buffer.from(executable.generate()));
  console.log(`  • stamped icon + version ${version} into ${path.basename(exe)}`);
};
