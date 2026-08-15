# web — histórico de preço FIPE

Aplicação Next.js sobre o Postgres deste repositório. Filtra por tipo de
veículo, marca, modelo e ano-modelo, e desenha o preço mês a mês desde 2001.

O desenho e as decisões estão em [../APLICACAO.md](../APLICACAO.md); o estado do
banco, em [../BANCO.md](../BANCO.md). Aqui fica só o que você precisa para rodar.

## Rodar

O container do Postgres precisa estar de pé (`python ../load.py` na primeira vez).

```bash
cp .env.example .env.local     # e coloque a senha de app_rw
npm install
npm run dev                    # http://localhost:3000
```

`.env.local` já está no `.gitignore`.

## Verificar

```bash
npm run test        # 11 testes da aritmética do gráfico
npm run typecheck
npm run build
```

## Produção (o que roda na VPS)

`output: 'standalone'` — o build monta um servidor autocontido. **Dois detalhes
que quebram em silêncio:**

1. O servidor standalone **não lê `.env.local`**. `DATABASE_URL` tem que vir do
   ambiente do processo (no compose, da chave `environment:`). Sem ela, `pg`
   tenta `localhost:5432` e a página devolve 500 com `ECONNREFUSED`.
2. `.next/static` e `public/` **não** são copiados para dentro de
   `.next/standalone` pelo build. Sem esse passo o HTML sai certo e o CSS
   404 — a página aparece sem estilo nenhum. O [Dockerfile](Dockerfile) já faz
   as duas cópias; fora dele, faça à mão:

```bash
npm run build
cp -r .next/static  .next/standalone/.next/static
cp -r public        .next/standalone/public
DATABASE_URL=postgresql://app_rw:SENHA@localhost:5433/veiculos \
  node .next/standalone/server.js
```

No `docker-compose.yml` da raiz, adicione:

```yaml
  app:
    build: ./web
    environment:
      DATABASE_URL: postgresql://app_rw:${APP_DB_PASSWORD}@db:5432/veiculos
    ports: ["3000:3000"]
    depends_on:
      db: { condition: service_healthy }
```

`db:5432`, não `localhost:5433`: dentro da rede do compose o mapeamento de porta
do host não existe.

## Estrutura

```
src/
├── app/
│   ├── page.tsx           # filtros + gráfico (Server Component)
│   ├── layout.tsx
│   └── globals.css        # paleta validada, temas claro e escuro
├── chart/
│   ├── escala.ts          # aritmética pura — domínio, escalas, paths
│   ├── escala.test.ts     # 11 testes
│   └── GraficoPreco.tsx   # SVG + tabela-gêmea
├── db/
│   ├── index.ts           # Pool + drizzle
│   └── schema/fipe.ts     # espelha ../../sql/ — NUNCA migrado pelo Drizzle
├── queries/
│   ├── filtros.ts         # tipos, marcas, modelos, anos
│   └── historico.ts       # a série do gráfico
└── lib/formato.ts         # moeda, mês/ano, "0 km"
```

## O que está medido

Rodado contra o banco real (Civic CRX, 3 séries × 308 meses):

| | |
|---|---|
| Resposta ponta a ponta | p50 **21 ms**, p95 25 ms |
| Consultas por página | 5, todas por índice — nenhum seq scan em `fipe.precos` |
| Biblioteca de gráfico | **nenhuma** |
| JS do cursor (`public/cursor.js`) | 6,0 kB, estático e cacheado |
| Dados do cursor, inline por página | ~7,6 kB (3 séries × 308 meses) |
| JS do framework (first load) | 103 kB |
| Página do gráfico na rede | 51 kB gzip (232 kB sem compressão) |

**A maior parte do HTML não comprimido é payload RSC** — o App Router serializa a
árvore inteira de novo em `<script>self.__next_f.push(...)` para o router do
cliente. Gzip absorve quase tudo, mas é bom saber de onde vem: o custo cresce com
o tamanho do DOM, e o maior contribuinte é a tabela de 308 linhas.

É por isso que o cursor mora em `public/cursor.js` e não inline no componente:
inline ele seria serializado duas vezes, no HTML e no payload. Tirá-lo de dentro
da árvore economizou 11 kB por página e ainda deixou o arquivo cacheável entre
navegações. O JSON de dados continua inline porque muda a cada veículo.

Se um dia o baseline de 103 kB incomodar, o caminho é trocar de framework
(Astro), não de biblioteca de gráfico — não há biblioteca de gráfico aqui.

## Decisões que não são óbvias no código

**A URL não usa `veiculos.id`.** A chave do modelo é `código|combustível|ordinal`
(ex.: `014004-0|g|0`). `fipe.veiculos.id` é `GENERATED ALWAYS AS IDENTITY` e a
carga mensal roda `DROP SCHEMA fipe CASCADE` — os ids são reatribuídos e
qualquer link salvo passaria a apontar para outro carro. O `ordinal` desempata
os 13 casos em que (código, tipo, marca, combustível) ainda aponta para mais de
uma linha.

**A cor vem do ano-modelo, não da ordem no gráfico.** Filtrar um ano não repinta
os outros: o slot da paleta sai da posição do ano na lista completa do veículo.
Tem teste.

**A linha quebra quando faltam meses.** Um veículo some da tabela e volta; uma
`<path>` contínua inventaria uma reta no vazio. Visível no Fibravan Buggy
(067001-4), que tem um buraco entre 2019 e 2020.

**A tabela não é opcional.** Três das cinco cores da paleta ficam abaixo de 3:1
contra a superfície clara. A regra de alívio exige rótulos diretos visíveis ou
tabela — aqui tem os dois, e a tabela é também o caminho de leitura sem depender
de cor.

**A régua encosta no mês com dado mais próximo.** O leitor mira numa data, não
numa coluna de 2px. E como um veículo pode sumir da tabela por meses, sem isso a
régua apagaria dentro do buraco. A consequência é que o teclado também anda de
mês-com-dado em mês-com-dado: um passo cru de ±1 ficaria preso na borda do
buraco, sempre reencostado no mesmo mês. No Fibravan Buggy uma seta à esquerda
salta de nov/2019 para abr/2018, atravessando o vazio inteiro.

**O tooltip nunca é o único caminho para um valor.** Ele lista todas as séries do
mês, mas os mesmos números estão nos rótulos diretos, no eixo e na tabela. O
teclado mostra exatamente o que o mouse mostra: `Tab` até o gráfico, setas para
andar mês a mês, `PageUp`/`PageDown` de ano em ano, `Home`/`End` para as pontas.

**Os valores são nominais.** A FIPE publica em reais correntes: numa série de 25
anos a inflação sozinha empurra a curva para cima. A página diz isso; corrigir de
verdade pede uma tabela `app.ipca`, que é exatamente o tipo de coisa que
justifica `app` e `fipe` no mesmo database.
