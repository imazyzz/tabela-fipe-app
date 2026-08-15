import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as fipe from './schema/fipe';

// O único ponto do código que sabe onde o banco está. Local aponta para
// localhost:5433; dentro do compose, para db:5432. Nada mais muda entre os dois.
//
// O pool vive no módulo: em dev o Next recarrega módulos a cada edição, então
// guardamos no globalThis para não vazar um pool por recompilação.
const globalParaPool = globalThis as unknown as { _fipePool?: Pool };

const pool =
  globalParaPool._fipePool ??
  new Pool({
    connectionString: process.env.DATABASE_URL,
    // max_connections do servidor é 100. 10 por processo é folgado e deixa
    // espaço para psql, migrations e um segundo container.
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

if (process.env.NODE_ENV !== 'production') globalParaPool._fipePool = pool;

export const db = drizzle(pool, { schema: fipe });
