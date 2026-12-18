import type { Messages } from "./i18n/pt-BR";

export type ImporterChoice = { code: string; shortName?: string | null; cnpj?: string | null };

// Mesmo formato que a API exige para criar PO nova (importerAcceptsNewPurchaseOrders).
export function importerAcceptsNewPos(importer: ImporterChoice | undefined): boolean {
  return /^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/u.test(importer?.cnpj ?? "");
}

export function importerOptionLabel(importer: ImporterChoice, m: Messages): string {
  const name = importer.shortName || importer.code;
  return importerAcceptsNewPos(importer) ? m.pcm.importerOption(name, importer.cnpj ?? "") : m.pcm.importerWithoutCnpj(name);
}
