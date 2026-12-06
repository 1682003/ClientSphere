import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ClientSphere | Enterprise CRM",
  description: "Enterprise customer relationship and sales management platform"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
