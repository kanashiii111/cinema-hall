import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "СинемаХолл",
  description: "Веб-портал сети кинотеатров «СинемаХолл»",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "if(localStorage.theme==='dark')document.documentElement.classList.add('dark')",
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
