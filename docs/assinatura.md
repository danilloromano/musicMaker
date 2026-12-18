# Assinatura dos instaladores

O build já está pronto para assinar. Enquanto os segredos abaixo não existirem no GitHub, os instaladores continuam
saindo como hoje: o Windows sem assinatura e o Mac com assinatura ad-hoc. Assim que os segredos forem cadastrados, a
próxima Release já sai assinada, sem mexer em código.

Nos PRs nunca há assinatura: ela só acontece no merge na main e nas Releases.

## Windows: certificado OV na nuvem (eSigner da SSL.com)

1. **Compre** um certificado *Code Signing* da SSL.com com **eSigner** (assinatura na nuvem). Para pessoa física, a
   opção é a validação individual (IV/OV). O certificado EV não é necessário: desde 2024 ele não ganha mais confiança
   instantânea no SmartScreen.
2. **Valide a identidade** com a SSL.com (documentos). Leva de alguns dias a algumas semanas.
3. **Ative o eSigner** no painel da SSL.com. Na hora de cadastrar o autenticador, guarde o **segredo TOTP**: é o texto
   do QR code, e não o código de 6 dígitos.
4. **Cadastre os segredos** no repositório, em *Settings › Secrets and variables › Actions* ou pelo terminal:

   ```sh
   gh secret set ES_USERNAME        # usuário (e-mail) da conta SSL.com
   gh secret set ES_PASSWORD        # senha da conta SSL.com
   gh secret set ES_TOTP_SECRET     # segredo TOTP do eSigner (passo 3)
   gh secret set ES_CREDENTIAL_ID   # opcional: só se a conta tiver mais de um certificado
   ```

5. **Depois da primeira Release assinada**, coloque em `build.win.signtoolOptions.publisherName`, no `package.json`, o
   nome **exatamente como aparece no certificado** (*Propriedades › Assinaturas digitais* do `.exe`). A partir daí, a
   atualização automática só aceita instaladores assinados com esse nome.

O SmartScreen ainda pode mostrar o aviso nos primeiros downloads. Ele some conforme o certificado ganha reputação.

**Como funciona:** o `build/sign-win.cjs` é chamado pelo electron-builder para o executável do app, o desinstalador e
o instalador, antes do `latest.yml` ser calculado. O workflow baixa o CodeSignTool oficial
(`SSLcom/CodeSignTool`, versão fixa) e confere com `Get-AuthenticodeSignature` se tudo saiu assinado.

## Mac: Developer ID + notarização (Apple Developer Program)

1. **Inscreva-se** no [Apple Developer Program](https://developer.apple.com/programs/) como pessoa física
   (US$ 99 por ano).
2. **Crie o certificado *Developer ID Application*** em *Certificates, IDs & Profiles*. Num Mac, o Xcode faz isso em
   *Settings › Accounts › Manage Certificates*. Exporte o certificado com a chave privada como `.p12`, com senha.
3. **Crie uma senha de app** em [appleid.apple.com](https://appleid.apple.com), em *Sign-In and Security ›
   App-Specific Passwords*.
4. **Cadastre os segredos:**

   ```sh
   base64 -i DeveloperID.p12 | gh secret set MAC_CSC_LINK   # o .p12 em base64
   gh secret set MAC_CSC_KEY_PASSWORD                       # senha do .p12
   gh secret set APPLE_ID                                   # e-mail da conta Apple
   gh secret set APPLE_APP_SPECIFIC_PASSWORD                # senha de app (passo 3)
   gh secret set APPLE_TEAM_ID                              # Team ID (10 caracteres, em Membership)
   ```

**Como funciona:** com os segredos, o workflow assina com o Developer ID, liga o *hardened runtime* com as permissões
de `build/entitlements.mac.plist` (JIT do JavaScript, módulo nativo de áudio e entrada de áudio) e manda o app para a
Apple notarizar. Depois confere com `spctl` se o Gatekeeper aceita o app sem aviso.

A atualização automática do Mac não depende do certificado: o próprio app baixa o `.zip` da Release, confere e se
troca (`electron/macUpdate.cjs`). Com o Developer ID, a troca continua igual e o app passa a abrir sem nenhum aviso.
