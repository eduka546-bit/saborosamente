import { describe,it,expect } from "vitest";
import { receitaComArrozEBatata, batatasPorMontagem, batatasPorTamanho, textoBatatasInteiras, notaBatatas, notaCompraBatatas } from "./cozinha-batatas";
const montagem=[{nome:"Arroz branco parboilizado"},{nome:"Batata rústica"},{nome:"Almôndegas"}];
describe("batatas inteiras nos pratos com arroz",()=>{
  it("usa 2/4, 3/4 e 4/4 de cada batata",()=>{
    expect([200,300,400,150].map(batatasPorTamanho)).toEqual([0.5,0.75,1,0]);
  });
  it("calcula 34 batatas para o planejamento real de TD02",()=>{
    const qtd=batatasPorMontagem(montagem,{"200":5,"300":20,"400":16});
    expect(qtd).toBe(33.5);
    expect(textoBatatasInteiras(qtd)).toBe("34 batatas inteiras");
  });
  it("arredonda apenas depois de consolidar as frações",()=>{
    expect(textoBatatasInteiras(batatasPorMontagem(montagem,{"200":2,"300":2,"400":0}))).toBe("3 batatas inteiras");
  });
  it("não altera purê, sopas, batata sem arroz e batata-doce",()=>{
    for(const nome of ["Batata-doce","Batata doce","Purê de batata inglesa"]){
      expect(receitaComArrozEBatata([{nome:"Arroz"},{nome}])).toBe(false);
    }
    expect(batatasPorMontagem([{nome:"Batata rústica"}],{"200":20})).toBe(0);
  });
  it("preserva necessidade por porções em dia misto, sem contar batata do purê",()=>{
    const linha={quantidade:5000,batatasFracionadas:33.5,gramasBatataPorcao:3783.333};
    expect(notaBatatas(linha)).toBe("34 batatas inteiras para os pratos com arroz");
    expect(notaCompraBatatas(linha,0)).toBe("34 batatas inteiras para os pratos com arroz");
    expect(notaCompraBatatas(linha,1000)).toBe("34 batatas inteiras para os pratos com arroz");
    expect(notaCompraBatatas(linha,3000)).toContain("confirmar estoque em unidades");
    expect(notaCompraBatatas({...linha,manual:true},3000)).toContain("conferir ajuste manual");
    expect(notaBatatas({quantidade:1000})).toBe("");
  });
});