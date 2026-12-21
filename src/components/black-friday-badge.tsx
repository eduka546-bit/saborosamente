import { useCart } from "@/lib/cart";
import { useBlackFridayActive, blackFridayPrice } from "@/lib/black-friday";
export function BlackFridayBadge({tipo,weight,enabled}:{tipo:string;weight?:string;enabled?:boolean}) {
 const active=useBlackFridayActive();
 const {bfEligibleCount}=useCart();
 if(!active || !(enabled ?? (tipo==="combo" || bfEligibleCount>=5)) || !(tipo==="combo" || blackFridayPrice(tipo,tipo==="sopa"?"400g":weight || "200g")!==null)) return null;
 return <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-[#eabf59] px-1.5 py-0.5 align-middle text-[8px] font-extrabold leading-none tracking-tight text-[#45131a] sm:text-[9px]" style={{backgroundColor:"#eabf59",color:"#45131a"}}>Queima de Estoque</span>;
}
