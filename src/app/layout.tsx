import type { Metadata } from "next";
import "driver.js/dist/driver.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Spaceship | Logistics Intelligence",
  description: "Investigate shipment performance and plan demand with traceable logistics analytics.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
