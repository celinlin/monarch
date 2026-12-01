export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <main className="min-h-dvh grid lg:grid-cols-[1.1fr_1fr]">
      <section className="hidden lg:flex flex-col justify-between p-14 bg-[#0b1020] text-[#ebe8e1]">
        <div className="flex items-center gap-2.5">
          <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden><path d="M8 23V10l8 7 8-7v13" fill="none" stroke="#e8794a" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="tracking-[0.22em] text-[13px] font-semibold">MONARCH</span>
        </div>
        <div className="max-w-md">
          <p className="display text-[44px] leading-[1.08]">Comprendre avant de décider.</p>
          <p className="mt-5 text-[15px] leading-relaxed text-[#aab0bf]">
            Données publiées, calculs vérifiables, documents sourcés à la page près. Chaque chiffre affiché peut être retracé jusqu’à son origine.
          </p>
        </div>
        <p className="text-[12px] text-[#6f7890]">Outil d’analyse personnel — ne constitue pas un conseil en investissement.</p>
      </section>
      <section className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <h1 className="display text-[32px]">{title}</h1>
          <p className="text-ink-2 mt-1.5 mb-8 text-[15px]">{subtitle}</p>
          {children}
        </div>
      </section>
    </main>
  );
}
