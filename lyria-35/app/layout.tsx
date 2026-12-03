import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Lyria 3.5",
  description: "Generate a song with Lyria 3.5 on Comfy Router.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
