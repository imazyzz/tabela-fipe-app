import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema/*.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL! },

  // OBRIGATÓRIO. Sem isto o drizzle-kit compara o banco inteiro com os arquivos
  // TS, não encontra fipe.precos declarada como "gerenciada por ele" e gera uma
  // migration que a derruba. O schema `fipe` pertence ao SQL em ../sql/.
  schemaFilter: ['app'],
});
