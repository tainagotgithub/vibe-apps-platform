import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vibe Apps",
  description: "Catálogo, status e logs das apps self-service no GKE",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <div className="wrap">{children}</div>
      </body>
    </html>
  );
}
