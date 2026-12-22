import { describe, expect, it } from "vitest";
import { BF_START, BF_END, QUEIMA_START, QUEIMA_END, isBlackFridayActive, isStockClearanceActive, blackFridayPrice, blackFridayUnlocked } from "./black-friday";

describe("Queima de Estoque 21 a 23 de dezembro", () => {
  it("ativa somente na janela local, com encerramento automático", () => {
    expect(isBlackFridayActive(QUEIMA_START - 1)).toBe(false);
    expect(isStockClearanceActive(QUEIMA_START)).toBe(true);
    expect(isBlackFridayActive(Date.parse("2026-12-22T23:59:59-03:00"))).toBe(true);
    expect(isBlackFridayActive(Date.parse("2026-12-23T12:00:00-03:00"))).toBe(true);
    expect(isBlackFridayActive(Date.parse("2026-12-23T23:59:59-03:00"))).toBe(true);
    expect(QUEIMA_END).toBe(Date.parse("2026-12-24T00:00:00-03:00"));
    expect(isBlackFridayActive(QUEIMA_END)).toBe(false);
    expect(isStockClearanceActive(QUEIMA_END + 1)).toBe(false);
  });
  it("preserva a janela histórica da Black Friday", () => {
    expect(isBlackFridayActive(BF_START)).toBe(true);
    expect(isBlackFridayActive(BF_END)).toBe(false);
  });
  it("aplica preços somente a partir de cinco unidades elegíveis", () => {
    expect(blackFridayUnlocked(true, 4)).toBe(false);
    expect(blackFridayUnlocked(true, 5)).toBe(true);
    expect(blackFridayUnlocked(false, 20)).toBe(false);
    expect(["200g", "300g", "400g"].map(w => blackFridayPrice("marmita", w))).toEqual([14, 17, 20]);
    expect(blackFridayPrice("sopa", "400g")).toBe(16);
    expect(blackFridayPrice("complemento", "150g")).toBeNull();
    expect(blackFridayPrice("custom", "400g")).toBeNull();
  });
});
