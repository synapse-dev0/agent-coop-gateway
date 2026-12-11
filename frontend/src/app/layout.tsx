import type { Metadata } from "next";
import "./globals.css";

import { I18nProvider } from "@/lib/i18n";

export const metadata: Metadata = {
  title: "Agent Coop · 团队与 AI 助手协同工作台",
  description: "和队友带着各自常用的 AI 助手协同完成同一个项目，分工清晰不冲突，每一步都可核对确认",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="min-h-screen bg-[#fafafa] text-zinc-950 antialiased selection:bg-zinc-900 selection:text-white">
        <I18nProvider>{children}</I18nProvider>
      </body>
    </html>
  );
}
