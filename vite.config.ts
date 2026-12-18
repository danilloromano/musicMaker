import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './', // o Electron carrega dist/index.html via file://
  plugins: [react()],
  // na pasta do OneDrive todo arquivo é um "reparse point": o resolvedor do Rolldown não consegue seguir o caminho
  // real deles e deixa de achar os pacotes em node_modules ("failed to resolve import react"). Sem seguir links
  // simbólicos ele acha normalmente (o projeto não usa pacotes linkados).
  resolve: { preserveSymlinks: true },
  server: { port: 5173, strictPort: true },
  // pacotes de amostras (bateria, piano, baixo, cordas, órgão de tubos: src/audio/drums e src/audio/samples)
  // são chunks à parte, carregados sob demanda; o maior tem ~9 MB
  build: { chunkSizeWarningLimit: 10000 },
  // o AudioWorklet do master (limitador e medidores) importa módulos: precisa ser empacotado como ES
  worker: { format: 'es' },
});
