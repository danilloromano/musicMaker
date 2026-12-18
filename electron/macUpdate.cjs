// Atualização automática no Mac sem certificado da Apple.
// O jeito padrão (electron-updater / Squirrel.Mac) exige o app assinado com Developer ID; com a assinatura ad-hoc
// o Mac recusa a versão nova. Então o próprio app faz a troca:
//   1. lê o latest-mac.yml da última Release (versão, .zip de cada arquitetura, sha512 e tamanho);
//   2. baixa o .zip da arquitetura deste Mac, conferindo tamanho e sha512 (o arquivo tem que ser o publicado);
//   3. extrai com o ditto (mantém os links e as permissões dos frameworks do Electron) e confere a assinatura;
//   4. ao reiniciar ou sair, um script espera o app fechar, troca o Alien Studio.app e (se pediu) abre de novo.
// Arquivo baixado pelo próprio app não recebe a "quarentena" do Mac, então a versão nova abre sem o aviso do
// Gatekeeper. Sem depender do Electron aqui: dá para testar com o Node puro (build/test-mac-update.cjs).
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/** O latest-mac.yml que o electron-builder gera (só os campos usados; formato fixo, sem precisar de um leitor YAML). */
function parseLatestYml(text) {
  const out = { version: null, files: [] };
  let cur = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const top = /^version:\s*['"]?([^'"\s]+)/.exec(raw);
    if (top) out.version = top[1];
    const item = /^\s*-\s+url:\s*['"]?([^'"\s]+)/.exec(raw);
    if (item) {
      cur = { url: item[1], sha512: null, size: 0 };
      out.files.push(cur);
      continue;
    }
    if (!/^\s+\w/.test(raw)) {
      cur = null;
      continue;
    }
    const field = /^\s+(sha512|size):\s*['"]?([^'"\s]+)/.exec(raw);
    if (cur && field) cur[field[1]] = field[1] === 'size' ? Number(field[2]) : field[2];
  }
  return out;
}

/** O .zip deste Mac: AlienStudio-0.7.4-mac-arm64.zip (Apple Silicon) ou ...-mac-x64.zip (Intel). */
function pickFile(files, arch) {
  return files.find((f) => f.url.endsWith(`-mac-${arch}.zip`) && f.sha512 && f.size > 0) ?? null;
}

/** .../Alien Studio.app/Contents/MacOS/Alien Studio -> .../Alien Studio.app */
function appBundlePath(execPath) {
  const p = path.resolve(execPath, '..', '..', '..');
  return p.endsWith('.app') ? p : null;
}

/**
 * Dá para trocar o app no lugar onde ele está? Não dá aberto direto do .dmg (/Volumes, só leitura), pela
 * "translocação" do Mac (app nunca movido para Aplicativos: roda de uma cópia temporária) nem sem permissão de
 * escrita na pasta. Nesses casos fica o aviso com o link de download.
 */
function canReplace(bundle) {
  if (!bundle || bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) return false;
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    fs.accessSync(bundle, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function run(cmd, args) {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 4 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error(`${cmd}: ${String(stderr || err.message).trim()}`)) : resolve(String(stdout).trim()),
    ),
  );
}

/** Baixa conferindo tamanho e sha512 enquanto grava. */
async function download(url, file, dest, fetchFn, onProgress) {
  const res = await fetchFn(url, { headers: { 'User-Agent': 'AlienStudio-Updater' } });
  if (!res.ok || !res.body) throw new Error(`download falhou (HTTP ${res.status})`);
  const hash = crypto.createHash('sha512');
  const out = fs.createWriteStream(dest);
  let got = 0;
  let last = -1;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (got > file.size) throw new Error('o arquivo veio maior que o publicado');
      hash.update(value);
      if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      const pct = Math.floor((got / file.size) * 100);
      if (pct !== last) onProgress?.((last = pct));
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  if (got !== file.size) throw new Error(`download incompleto (${got} de ${file.size} bytes)`);
  if (hash.digest('base64') !== file.sha512) throw new Error('o arquivo baixado não confere com o publicado (sha512)');
}

/**
 * Baixa, confere e extrai a versão nova em dir/<versão>/. Devolve o caminho do .app novo, pronto para a troca.
 * `fetchFn`: net.fetch no app, fetch no teste.
 */
async function prepare({ url, file, version, dir, fetchFn, onProgress }) {
  const work = path.join(dir, version);
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const zip = path.join(work, 'update.zip');
  await download(url, file, zip, fetchFn, onProgress);
  const ext = path.join(work, 'app');
  await run('ditto', ['-x', '-k', zip, ext]);
  fs.rmSync(zip, { force: true });
  const name = fs.readdirSync(ext).find((n) => n.endsWith('.app'));
  if (!name) throw new Error('o .zip não tem o app');
  const next = path.join(ext, name);
  const v = await run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(next, 'Contents', 'Info.plist')]);
  if (v !== version) throw new Error(`o .zip é da versão ${v}, esperava ${version}`);
  // assinatura quebrada = "o app está danificado" ao abrir: melhor não trocar
  await run('codesign', ['--verify', '--deep', '--strict', next]);
  return next;
}

/** Os .zip baixados de versões que já não servem (ou de uma troca que já aconteceu). */
function cleanup(dir, keep) {
  try {
    for (const n of fs.readdirSync(dir)) if (n !== keep) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  } catch {
    // pasta ainda não existe
  }
}

// $1 pid do app, $2 app instalado, $3 app novo, $4 "1" = abrir depois. Se a troca falhar no meio, volta o antigo.
const SWAP = `
while kill -0 "$1" 2>/dev/null; do sleep 0.3; done
OLD="$2.old-update"
rm -rf "$OLD"
if mv "$2" "$OLD"; then
  if mv "$3" "$2"; then rm -rf "$OLD"; else mv "$OLD" "$2"; fi
fi
xattr -dr com.apple.quarantine "$2" 2>/dev/null
if [ "$4" = 1 ]; then open "$2"; fi
`;

/** Deixa a troca agendada para quando este processo fechar (o script roda solto, sobrevive ao app). */
function scheduleSwap({ pid, bundle, next, relaunch }) {
  const child = spawn('/bin/sh', ['-c', SWAP, 'swap', String(pid), bundle, next, relaunch ? '1' : '0'], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  return child;
}

module.exports = { parseLatestYml, pickFile, appBundlePath, canReplace, prepare, cleanup, scheduleSwap, SWAP };
