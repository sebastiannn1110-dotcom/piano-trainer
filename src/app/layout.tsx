import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { AppOrientationShell } from "@/components/app-orientation-shell";

export const metadata: Metadata = {
  title: "Piano Trainer",
  description: "Entrenamiento de piano local con conexión MIDI de baja latencia.",
};

const INITIAL_ROTATION_SCRIPT = `(function(){try{document.documentElement.dataset.pianoRotation=localStorage.getItem("piano-trainer.rotation.v1")==="180"?"180":"0"}catch(_){}})()`;

const INITIAL_THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("piano-trainer.theme");if(t!=="light"&&t!=="dark"){t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t}catch(_){}})()`;

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: INITIAL_THEME_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: INITIAL_ROTATION_SCRIPT }} />
      </head>
      <body><AppOrientationShell>{children}</AppOrientationShell></body>
    </html>
  );
}
