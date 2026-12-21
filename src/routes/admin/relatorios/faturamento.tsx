import { GerencialLoja } from "@/components/GerencialLoja";
import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/admin/relatorios/faturamento")({
  component: AdminRelatoriosFaturamentoPage,
  ssr: false,
});

function AdminRelatoriosFaturamentoPage() {
return <main className="p-4 md:p-6 max-w-[1600px] mx-auto"><h1 className="text-2xl font-bold text-[#5850ec]">Faturamento e Evolução</h1><GerencialLoja /></main>
}
