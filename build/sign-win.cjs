// Assinatura dos executáveis do Windows (app, desinstalador e instalador) com o certificado OV na nuvem do
// eSigner (SSL.com), pelo CodeSignTool. O electron-builder chama isto para cada arquivo, antes de calcular o
// latest.yml (então a atualização automática confere o instalador já assinado).
//
// Sem as credenciais (build local, PR, ou antes de comprar o certificado) não assina e o build segue igual.
// Variáveis (segredos do GitHub, ver docs/assinatura.md):
//   ES_USERNAME, ES_PASSWORD, ES_TOTP_SECRET, ES_CREDENTIAL_ID (opcional se só houver um certificado)
//   CODESIGNTOOL_DIR: pasta do CodeSignTool (o workflow baixa e preenche)
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

exports.default = async function sign(config) {
  const file = config.path;
  const { ES_USERNAME, ES_PASSWORD, ES_TOTP_SECRET, ES_CREDENTIAL_ID, CODESIGNTOOL_DIR } = process.env;
  if (!ES_USERNAME || !ES_PASSWORD || !ES_TOTP_SECRET || !CODESIGNTOOL_DIR) {
    console.log(`  • sem credenciais do eSigner: ${path.basename(file)} fica sem assinatura`);
    return;
  }
  const bat = path.join(CODESIGNTOOL_DIR, 'CodeSignTool.bat');
  if (!fs.existsSync(bat)) throw new Error(`CodeSignTool não encontrado em ${CODESIGNTOOL_DIR}`);
  const args = [
    'sign',
    `-username=${ES_USERNAME}`,
    `-password=${ES_PASSWORD}`,
    `-totp_secret=${ES_TOTP_SECRET}`,
    `-input_file_path=${file}`,
    // assina o próprio arquivo (sem isso o CodeSignTool grava a cópia assinada em outra pasta)
    '-override=true',
  ];
  if (ES_CREDENTIAL_ID) args.splice(3, 0, `-credential_id=${ES_CREDENTIAL_ID}`);
  console.log(`  • assinando ${path.basename(file)} com o eSigner`);
  // o .bat precisa rodar na pasta dele (acha o java e os .jar por caminho relativo)
  const out = execFileSync('cmd.exe', ['/c', bat, ...args], { cwd: CODESIGNTOOL_DIR, encoding: 'utf8' });
  // o CodeSignTool às vezes sai com código 0 mesmo falhando: confere a mensagem
  if (/error|invalid|failed/i.test(out) && !/signed successfully|code signed/i.test(out)) {
    throw new Error(`eSigner não assinou ${path.basename(file)}:\n${out.replace(ES_PASSWORD, '***').replace(ES_TOTP_SECRET, '***')}`);
  }
};
