import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './storefront.css';

export const metadata: Metadata = {
  title: 'Form & Field | Everyday Goods',
  description: 'Shop considered essentials for the desk and the everyday.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
