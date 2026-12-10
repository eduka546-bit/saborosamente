import { createFileRoute } from "@tanstack/react-router";
import { CalendarDays, Truck, MapPin } from "lucide-react";
import { regraEntregaCidade, DIAS_SEMANA } from "@/lib/entrega-config";

export const Route = createFileRoute("/entregas")({
  head: () => ({ meta: [{ title: "Informações de entrega | SaborosaMente" }, { name: "description", content: "Consulte as rotas habituais de entrega da SaborosaMente e suas preferências de avisos." }] }),
  component: EntregasPage,
});

function EntregasPage() {
  const cidades = ["São Bento do Sul", "Corupá", "Rio Negrinho", "Campo Alegre", "Piên", "Mafra", "Rio Negro"];
  return <main className="mx-auto max-w-3xl px-4 py-10 space-y-6">
    <header className="rounded-3xl bg-[#064D2F] p-6 md:p-9 text-white space-y-3">
      <Truck className="h-9 w-9" aria-hidden="true"/>
      <h1 className="text-3xl font-bold">Informações de entrega</h1>
      <p className="text-white/90">Consulte os dias habituais de atendimento por cidade.</p>
    </header>
    <section className="grid gap-3 sm:grid-cols-2" aria-label="Rotas de entrega">
      {cidades.map(cidade => {
        const regra = regraEntregaCidade(cidade);
        return <article key={cidade} className="rounded-2xl border bg-card p-4 space-y-2">
          <h2 className="flex items-center gap-2 font-bold text-[#064D2F]"><MapPin className="h-4 w-4" aria-hidden="true"/>{cidade}</h2>
          <p className="flex items-center gap-2 text-sm font-medium"><CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true"/>{regra.diasPermitidos?.map(d => DIAS_SEMANA[d]).join(", ") || "Conforme agenda disponível"}</p>
          <p className="text-sm text-muted-foreground">{regra.descricao || "Consulte a disponibilidade de horários para sua região."}</p>
        </article>;
      })}
    </section>
    <section className="rounded-2xl border bg-card p-5 space-y-3">
      <h2 className="font-bold">Alterações de rota e horários</h2>
      <p className="text-sm text-muted-foreground">Esta é a programação habitual. Feriados, disponibilidade e imprevistos podem alterar os dias e horários. A confirmação individual de cada entrega prevalece sobre esta programação.</p>
      <h2 className="font-bold">Preferências de avisos</h2>
      <p className="text-sm text-muted-foreground">Você pode solicitar ou desativar avisos de entrega na área de preferências do seu perfil. Isso não altera as notificações dos pedidos já realizados.</p>
      <a href="/perfil#avisos-entrega" className="inline-block text-sm font-semibold text-[#064D2F] underline">Gerenciar minhas preferências</a>
    </section>
  </main>;
}
