import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Muse Content OS",
  description: "Dashboard pengelolaan konten Muse Content OS",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id">
      <body className="antialiased bg-neutral-50 text-neutral-900">
        {children}
      </body>
    </html>
  );
}
