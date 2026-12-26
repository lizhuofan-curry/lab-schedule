import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Analytics } from "@/components/analytics";

export const viewport: Viewport = { themeColor: "#f6f4ed" };

export const metadata: Metadata = {
  applicationName: "HenuBCI",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "HenuBCI", statusBarStyle: "default" },
  icons: { apple: { url: "/pwa/apple-touch-icon.png", sizes: "180x180", type: "image/png" } },
  title: "HenuBCI",
  description: "BCI实验室成员课表与共同空闲时间查询",
};

const themeScript = `try{var t=localStorage.getItem('bci-schedule-theme');if(['warm','neural','ocean','green','night'].includes(t)){document.documentElement.dataset.theme=t}else{document.documentElement.dataset.theme='warm'}}catch(e){document.documentElement.dataset.theme='warm'}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" data-theme="warm" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}<Analytics /></body>
    </html>
  );
}
