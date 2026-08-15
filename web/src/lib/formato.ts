import { ZERO_KM } from '@/db/schema/fipe';

const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
});

/** 1025800 → "R$ 10.258,00". Mesmo resultado de fipe.formata_brl(), sem SQL. */
export function moeda(centavos: number): string {
  return brl.format(centavos / 100);
}

/** Versão curta para eixos: 1025800 → "R$ 10,3 mil". */
export function moedaCurta(centavos: number): string {
  const reais = centavos / 100;
  if (reais >= 1_000_000) return `R$ ${(reais / 1_000_000).toFixed(1).replace('.', ',')} mi`;
  if (reais >= 1_000) return `R$ ${Math.round(reais / 1000)} mil`;
  return brl.format(reais);
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun',
               'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export function mesAno(ano: number, mes: number): string {
  return `${MESES[mes - 1]}/${ano}`;
}

/** 32000 é a sentinela de zero km — nunca mostre "ano 32000" na tela. */
export function rotuloAno(anoModelo: number): string {
  return anoModelo === ZERO_KM ? '0 km' : String(anoModelo);
}

/** "Civic Sedan EX/ EXS Aut. 4p" → "civic-sedan-ex-exs-aut-4p" */
export function slug(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
