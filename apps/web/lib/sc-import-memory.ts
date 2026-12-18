// Escolhas feitas na importação de SCs do Protheus, lembradas neste navegador (sem banco): a Filial do arquivo → importadora
// e o login do solicitante → solicitante cadastrado.
export type ChoiceStorage = Pick<Storage, "getItem" | "setItem">;
export type ChoiceKind = "importer" | "requester";

const prefix = "tms.sc-import";
const storageKey = (kind: ChoiceKind, key: string) => `${prefix}.${kind}.${key.trim().toLocaleLowerCase("pt-BR")}`;

// Devolve o valor lembrado só se ele ainda está entre os oferecidos; "" caso contrário.
export function rememberedChoice(storage: ChoiceStorage | null, kind: ChoiceKind, key: string, allowed: string[]): string {
  if (!storage || !key.trim()) return "";
  try {
    const value = storage.getItem(storageKey(kind, key));
    return value && allowed.includes(value) ? value : "";
  } catch {
    return "";
  }
}

export function rememberChoice(storage: ChoiceStorage | null, kind: ChoiceKind, key: string, value: string): void {
  if (!storage || !key.trim() || !value) return;
  try {
    storage.setItem(storageKey(kind, key), value);
  } catch {
    // Navegador sem armazenamento: a escolha só não é lembrada.
  }
}
