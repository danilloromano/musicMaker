// Teste da atualização automática do Mac (electron/macUpdate.cjs), rodado no Mac do GitHub depois de gerar os
// instaladores: usa o latest-mac.yml e o .zip de verdade, servidos por um servidor local.
//   node build/test-mac-update.cjs
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const mu = require('../electron/macUpdate.cjs');

const REL = path.resolve(__dirname, '..', 'release');
const version = require('../package.json').version;
const step = (s) => console.log(`== ${s}`);

async function main() {
  step('latest-mac.yml');
  const info = mu.parseLatestYml(fs.readFileSync(path.join(REL, 'latest-mac.yml'), 'utf8'));
  assert.strictEqual(info.version, version);
  for (const arch of ['arm64', 'x64']) {
    const f = mu.pickFile(info.files, arch);
    assert(f, `sem o .zip de ${arch}`);
    assert.strictEqual(fs.statSync(path.join(REL, f.url)).size, f.size, `tamanho do .zip de ${arch}`);
    console.log(`${arch}: ${f.url} (${(f.size / 1048576).toFixed(1)} MB)`);
  }
  const file = mu.pickFile(info.files, process.arch);

  const server = http.createServer((req, res) => {
    const p = path.join(REL, path.basename(decodeURIComponent(req.url)));
    if (!fs.existsSync(p)) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Length': fs.statSync(p).size });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/${file.url}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'as-update-'));

  try {
    step('arquivo adulterado é recusado');
    await assert.rejects(
      mu.prepare({ url, file: { ...file, sha512: 'x' + file.sha512.slice(1) }, version, dir: path.join(tmp, 'u'), fetchFn: fetch }),
      /sha512/,
    );
    await assert.rejects(mu.prepare({ url, file, version: '9.9.9', dir: path.join(tmp, 'u'), fetchFn: fetch }), /versão/);

    step('baixa, confere e extrai');
    let pcts = 0;
    const next = await mu.prepare({ url, file, version, dir: path.join(tmp, 'u'), fetchFn: fetch, onProgress: () => pcts++ });
    assert(pcts > 1, 'o progresso não andou');
    console.log(next);

    step('troca o app instalado');
    // "instalado": uma cópia do app com um arquivo marcador, que tem que sumir na troca
    const apps = path.join(tmp, 'Applications');
    fs.mkdirSync(apps);
    const bundle = path.join(apps, 'Alien Studio.app');
    execFileSync('ditto', [path.join(REL, process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Alien Studio.app'), bundle]);
    fs.writeFileSync(path.join(bundle, 'Contents', 'versao-antiga'), '');
    assert.strictEqual(mu.appBundlePath(path.join(bundle, 'Contents', 'MacOS', 'Alien Studio')), bundle);
    assert(mu.canReplace(bundle));
    assert(!mu.canReplace('/Volumes/Alien Studio 1.0/Alien Studio.app'));
    assert(!mu.canReplace('/private/var/folders/x/AppTranslocation/y/d/Alien Studio.app'));

    // o "app aberto": a troca só pode acontecer depois que ele fechar
    const fake = spawn('sleep', ['3']);
    mu.scheduleSwap({ pid: fake.pid, bundle, next, relaunch: false });
    await new Promise((r) => setTimeout(r, 1500));
    assert(fs.existsSync(path.join(bundle, 'Contents', 'versao-antiga')), 'trocou com o app ainda aberto');
    await new Promise((r) => fake.on('exit', r));
    for (let i = 0; i < 50 && fs.existsSync(path.join(bundle, 'Contents', 'versao-antiga')); i++) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 500));
    assert(!fs.existsSync(path.join(bundle, 'Contents', 'versao-antiga')), 'o app não foi trocado');
    assert(!fs.existsSync(`${bundle}.old-update`), 'sobrou a cópia antiga');
    assert(!fs.existsSync(next), 'o app novo ficou na pasta de download');
    execFileSync('codesign', ['--verify', '--deep', '--strict', bundle]);
    const v = execFileSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim();
    assert.strictEqual(v, version);

    step('o app trocado abre');
    const app = spawn(path.join(bundle, 'Contents', 'MacOS', 'Alien Studio'), [], { stdio: 'ignore' });
    let exited = false;
    app.on('exit', () => (exited = true));
    await new Promise((r) => setTimeout(r, 10000));
    assert(!exited, 'o app trocado fechou sozinho');
    app.kill();
    console.log('atualização do Mac ok');
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
