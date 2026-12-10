import type { Metadata } from "next";
import "./globals.css";

import { I18nProvider } from "@/lib/i18n";

export const metadata: Metadata = {
  title: "Agent Coop Gateway · 多人多 Agent 项目协作网关",
  description: "每个人带着自己的 AI Agent，通过统一协议、清晰角色与防冲突领地规则协同达成项目总目标",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <I18nProvider>{children}</I18nProvider>
      </body>
    </html>
  );
}
