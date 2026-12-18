// Antes de empacotar cada arquitetura do Mac, troca o binário nativo do audify (motor de áudio pelo CoreAudio)
// pelo da arquitetura certa. O `npm ci` só baixa o binário da máquina do build e o electron-builder não recompila
// (npmRebuild: false); sem isto, um dos dois apps (Apple Silicon ou Intel) sairia com o binário do outro e o
// motor de áudio não abriria. Os binários prontos vêm das releases do próprio audify (prebuild-install).
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// enum Arch do electron-builder
const ARCH = { 1: 'x64', 3: 'arm64' };
// cputype do cabeçalho Mach-O
const CPU = { x64: 0x1000007, arm64: 0x100000c };

exports.default = async function beforePack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const arch = ARCH[context.arch];
  if (!arch) throw new Error(`arquitetura do Mac não prevista: ${context.arch}`);
  const pkg = path.dirname(require.resolve('audify/package.json'));
  const out = path.join(pkg, 'build', 'Release');
  fs.rmSync(out, { recursive: true, force: true });
  console.log(`  • audify: binário do Mac ${arch}`);
  execFileSync(process.execPath, [require.resolve('prebuild-install/bin.js'), '-r', 'napi', '--platform', 'darwin', '--arch', arch], {
    cwd: pkg,
    stdio: 'inherit',
  });
  const bin = fs.readFileSync(path.join(out, 'audify.node'));
  if (bin.readUInt32LE(0) !== 0xfeedfacf || bin.readUInt32LE(4) !== CPU[arch]) {
    throw new Error(`o audify.node baixado não é do Mac ${arch}`);
  }
};
