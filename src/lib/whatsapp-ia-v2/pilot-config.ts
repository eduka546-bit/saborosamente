export type PilotConfig = { number: string | null; mode: "off" | "shadow" };
export function parsePilotConfig(value: unknown): PilotConfig | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Partial<PilotConfig>;
  if (input.mode === "off") return {number:null, mode:"off"};
  if (input.mode !== "shadow" || typeof input.number !== "string" ||
      !/^55[1-9]\d{9,10}$/.test(input.number)) return null;
  return {number:input.number,mode:"shadow"};
}
export function maskPilotNumber(number: string | null): string | null {
  return number && /^55\d{10,11}$/.test(number) ? "••••" + number.slice(-4) : null;
}
