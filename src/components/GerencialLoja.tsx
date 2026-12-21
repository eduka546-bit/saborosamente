import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
const money = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (v: number) => v.toLocaleString("pt-BR");
type Row = {
  mes: string;
  registrados: number;
  itens: number;
  vendas: number;
  complemento: number | null;
  extras: number | null;
  valor: number | null;
};
export function GerencialLoja({ orders = false }: { orders?: boolean }) {
  const now = new Date().getFullYear();
  const [year, setYear] = useState(0);
  const {
    data = [],
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["gerencial-loja"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("gerencial_mensal_loja")
        .select("*")
        .order("mes");
      if (error || !data?.length) throw Error("Histórico indisponível");
      return data as Row[];
    },
  });
  if (isLoading) return <p>Carregando histórico…</p>;
  if (isError)
    return (
      <p role="alert">Não foi possível consultar o histórico gerencial.</p>
    );
  const map = new Map(data.map((r) => [r.mes, r]));
  const rows = Array.from({ length: 12 }, (_, i) => {
    const mes = year
      ? year + "-" + String(i + 1).padStart(2, "0")
      : i
        ? "2026-" + String(i).padStart(2, "0")
        : "2025-12";
    const r = map.get(mes),
      prev = map.get(Number(mes.slice(0, 4)) - 1 + mes.slice(4));
    const receita = (x?: Row) =>
      Number(x?.vendas ?? 0) + Math.max(0, Number(x?.valor ?? 0));
    return {
      mes,
      label: mes.slice(5) + "/" + mes.slice(0, 4),
      r,
      n: Number(r?.registrados ?? 0) + Math.max(0, r?.complemento ?? 0),
      u: Number(r?.itens ?? 0) + Math.max(0, r?.extras ?? 0),
      v: receita(r),
      prev: prev ? receita(prev) : null,
    };
  });
  const n = rows.reduce((s, x) => s + x.n, 0),
    v = rows.reduce((s, x) => s + x.v, 0),
    u = rows.reduce((s, x) => s + x.u, 0);
  const csv = () => {
    const lines = [
      "Mês;Pedidos;Unidades;Receita;Ano anterior;Base",
      ...rows.map((x) =>
        [
          x.label,
          x.n,
          x.u,
          x.v.toFixed(2).replace(".", ","),
          x.prev?.toFixed(2).replace(".", ","),
          x.r?.complemento != null ? "Gerencial reconstruída" : "Entregues",
        ].join(";"),
      ),
    ];
    const a = document.createElement("a");
    a.download = "gerencial-" + (year || "dez25-nov26") + ".csv";
    a.href = URL.createObjectURL(
      new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv" }),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const panel = (
    <section className="my-4 rounded-xl border bg-white p-4 text-sm text-slate-800">
      <div className="flex flex-wrap items-center gap-4">
        <strong className="mr-auto">Histórico gerencial</strong>
        {!orders && (
          <>
            <select
              className="rounded border p-2"
              value={year}
              onChange={(e) => setYear(+e.target.value)}
            >
              <option value={0}>Dez/25 a nov/26</option>
              {Array.from({ length: Math.max(2027, now) - 2023 }, (_, i) => (
                <option key={i}>{2024 + i}</option>
              ))}
            </select>
            <button
              type="button"
              className="rounded border px-3 py-2"
              onClick={csv}
            >
              CSV
            </button>
          </>
        )}
      </div>
      <div className="my-4 flex flex-wrap gap-4 font-bold text-emerald-800">
        <span>{money(v)}</span>
        <span>{num(u)} unidades</span>
        <span>{num(n)} pedidos</span>
        <span>Ticket {n ? money(v / n) : "—"}</span>
        {!year && <span>{num(Math.round(u / 12))} un./mês</span>}
      </div>
      <p className="mb-3 text-xs text-slate-600">
        De dez/25 a nov/26, os totais incluem a reconstrução mensal da loja.
        Abra o mês para ver o complemento. Nos demais meses entram os pedidos
        entregues.
      </p>
      {!orders && (
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={rows}>
            <XAxis dataKey="label" />
            <YAxis />
            <Tooltip formatter={(value: any) => money(Number(value))} />
            <Bar dataKey="prev" name="Ano anterior" fill="#aab8d2" />
            <Bar dataKey="v" name="Receita" fill="#167455" />
          </BarChart>
        </ResponsiveContainer>
      )}
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-right">
          <thead>
            <tr>
              {[
                "Mês",
                "Pedidos",
                "Unidades",
                "Receita",
                "Mesmo mês no ano anterior",
              ].map((t) => (
                <th className="p-2" key={t}>
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ mes, label, n, u, v, prev, r }) => (
              <tr key={mes} className="border-t">
                <td className="p-2 text-left">
                  {r?.complemento != null ? (
                    <details>
                      <summary className="cursor-pointer font-semibold text-emerald-800">
                        {label}
                      </summary>
                      <div className="py-2">
                        Cliente Loja · Pedido complementar
                        <br />
                        Consolidado mensal
                        <br />
                        {num(r.complemento)} pedidos · {num(Number(r.extras))}{" "}
                        un.
                        <br />
                        {money(Number(r.valor))}
                      </div>
                    </details>
                  ) : (
                    label
                  )}
                </td>
                <td className="p-2">{num(n)}</td>
                <td className="p-2">{num(u)}</td>
                <td className="p-2 font-semibold">{money(v)}</td>
                <td className="p-2">{prev == null ? "—" : money(prev)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
  return orders ? (
    <details className="my-3">
      <summary className="cursor-pointer font-semibold text-emerald-800">
        Cliente Loja · Pedido complementar · Dez/25 a nov/26
      </summary>
      {panel}
    </details>
  ) : (
    panel
  );
}
