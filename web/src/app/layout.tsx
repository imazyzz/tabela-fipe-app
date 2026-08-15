import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Preço FIPE — histórico por veículo',
  description:
    'Filtre por tipo, marca, modelo e ano-modelo e veja o preço FIPE mês a mês desde 2001.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
