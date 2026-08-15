import type { NextConfig } from 'next';

const config: NextConfig = {
  // Imagem enxuta para a VPS: o build copia só o que o servidor precisa.
  output: 'standalone',

  // `pg` usa require dinâmico; deixe fora do bundle do servidor.
  serverExternalPackages: ['pg'],

  experimental: {
    // Sem isto o Next tenta pré-renderizar rotas que tocam o banco em build time.
    staleTimes: { dynamic: 30 },
  },
};

export default config;
