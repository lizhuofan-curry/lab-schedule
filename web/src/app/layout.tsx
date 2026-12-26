import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Analytics } from "@/components/analytics";

export const viewport: Viewport = { themeColor: "#fafafa" };

export const metadata: Metadata = {
  applicationName: "HenuBCI",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "HenuBCI", statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/favicon.ico", type: "image/x-icon", sizes: "16x16 32x32 48x48" },
      { url: "/icon.svg", type: "image/svg+xml", sizes: "any" },
    ],
    apple: { url: "/pwa/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
  },
  title: "HenuBCI",
  description: "BCI实验室成员课表与共同空闲时间查询",
};

const themeScript = `try{
const root=document.documentElement.dataset;
const t=localStorage.getItem('bci-schedule-theme');
root.theme=['warm','ink','night','white'].includes(t)?t:'white';
root.motion=localStorage.getItem('bci-motion')==='off'?'off':'soft';
}catch{}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" data-theme="white" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}<Analytics /></body>
    </html>
  );
}
