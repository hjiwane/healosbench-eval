import type { Metadata } from "next";
import "./globals.css";
import { Toaster } from "sonner";
import Link from "next/link";

export const metadata: Metadata = {
  title: "HealOS Bench",
  description: "LLM evaluation harness for clinical data extraction",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-gray-50 text-gray-900">
        <nav className="bg-white border-b border-gray-200 px-6 py-3 flex items-center gap-6">
          <Link href="/" className="font-bold text-blue-600 text-lg">🏥 HealOS Bench</Link>
          <Link href="/runs" className="text-sm text-gray-600 hover:text-gray-900">Runs</Link>
          <Link href="/compare" className="text-sm text-gray-600 hover:text-gray-900">Compare</Link>
        </nav>
        <main className="max-w-7xl mx-auto px-6 py-8">{children}</main>
        <Toaster richColors />
      </body>
    </html>
  );
}
