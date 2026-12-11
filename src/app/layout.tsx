import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { getStoreConfig } from "@/lib/db";
import { getStoreIdFromHeaders } from "@/lib/store-headers";
import StoreTheme from "@/components/StoreTheme";
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { cache } from 'react';

// Private stores hide config from anonymous reads; a signed-in owner can still
// receive their own name and theme through the normal RLS-protected session.
const getLayoutConfig = cache(async (storeId: string) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''
  if (!url.startsWith('http') || !key) return getStoreConfig(storeId)
  const cookieStore = await cookies()
  const client = createServerClient(url, key, { cookies: {
    getAll() { return cookieStore.getAll() },
    setAll() { /* Session refresh is handled by proxy. */ },
  } })
  const { data } = await client.from('store_config').select('store_name,about,accent_color').eq('store_id', storeId).maybeSingle()
  return data
})

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const display = Space_Grotesk({
  variable: "--font-display",
  subsets: ["latin"],
  display: "swap",
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,   // evita zoom acidental (duplo-toque / foco em input no iOS)
  viewportFit: 'cover',
  themeColor: '#0a0a0a',
}

export async function generateMetadata(): Promise<Metadata> {
  try {
    const storeId = await getStoreIdFromHeaders()
    const config = storeId ? await getLayoutConfig(storeId) : null
    const name = config?.store_name ?? "Plataforma White-Label"
    return {
      title: `${name} — Loja de Celulares & Assistência Técnica`,
      description: config?.about ?? "Loja de celulares e assistência técnica.",
    }
  } catch {
    return { title: "Plataforma White-Label" }
  }
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  let accentColor = "#22c55e"
  try {
    const storeId = await getStoreIdFromHeaders()
    if (storeId) {
      const config = await getLayoutConfig(storeId)
      accentColor = config?.accent_color ?? "#22c55e"
    }
  } catch {}

  return (
    <html lang="pt-BR" className={`${inter.variable} ${display.variable} h-full antialiased`} style={{ backgroundColor: '#0a0a0a' }}>
      <body className="min-h-full flex flex-col bg-[#0a0a0a] text-white font-[family-name:var(--font-inter)]">
        <StoreTheme accentColor={accentColor} />
        {children}
      </body>
    </html>
  );
}
