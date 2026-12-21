import { useEffect, useState } from "react";
export const BF_START = Date.parse("2026-11-25T00:00:00Z");
export const BF_END = Date.parse("2026-11-29T03:00:00Z");
// Queima de Estoque — 21 e 22/12/2026, horário de Brasília (UTC-3).
export const QUEIMA_START = Date.parse("2026-12-21T00:00:00-03:00");
export const QUEIMA_END = Date.parse("2026-12-23T00:00:00-03:00");
export function isStockClearanceActive(now = Date.now()) { return now >= QUEIMA_START && now < QUEIMA_END; }
// Reutiliza o motor da Black Friday, sem modificar as datas históricas.
export function isBlackFridayActive(now = Date.now()) { return (now >= BF_START && now < BF_END) || isStockClearanceActive(now); }
export function useBlackFridayActive() {
 const [active,setActive] = useState(false);
 useEffect(() => { const update=()=>setActive(isBlackFridayActive()); update(); const timer=window.setInterval(update,1000); return ()=>window.clearInterval(timer); },[]);
 return active;
}
export function blackFridayPrice(tipo: string, weight?: string): number | null {
 if(tipo==="sopa" && weight==="400g") return 16;
 if(tipo!=="marmita") return null;
 return weight==="200g"?14:weight==="300g"?17:weight==="400g"?20:null;
}

export const BF_MIN_UNITS = 5;
export function blackFridayUnlocked(active: boolean, units: number) { return active && units >= BF_MIN_UNITS; }
