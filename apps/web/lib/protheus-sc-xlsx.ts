import type { Cell, Worksheet } from "exceljs";
import type { Messages } from "./i18n/pt-BR";

// Listagem de SCs do Protheus (mata110, "Listagem do Browse"): uma linha por item da SC.
export type ProtheusScRequest = {
  scNumber: string;
  scDate: string | null;
  necessityDate: string | null;
  filial: string;
  requester: string;
  poNumbers: string[];
  itemCount: number;
};

export type ScImportStatus = "exists" | "needs-requester" | "needs-supplier" | "new";

const maxFileBytes = 10 * 1024 * 1024;
export const maxProtheusScRows = 2000;
const requiredHeaders = ["numero da sc", "dt emissao", "solicitante", "num pedido"] as const;
const requiredLabels = ["Numero da SC", "DT Emissao", "Solicitante", "Num. Pedido"];

function normalizeHeader(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/gu, "")
    .toLocaleLowerCase("pt-BR").replace(/[^a-z0-9]+/gu, " ").trim().replace(/\s+/gu, " ");
}

function cellValue(cell: Cell): unknown {
  const value = cell.value;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    if ("result" in value) return value.result;
    if ("text" in value) return value.text;
    if ("richText" in value && Array.isArray(value.richText)) return value.richText.map(part => part.text).join("");
  }
  return value;
}

function cellText(cell: Cell): string {
  const value = cellValue(cell);
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

function pad(value: number): string { return String(value).padStart(2, "0"); }

// Retorna "" quando vazio, null quando não é data, ou YYYY-MM-DD.
function cellDate(cell: Cell): string | null {
  const value = cellValue(cell);
  if (value === null || value === undefined || value === "") return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const text = String(value).trim();
  if (!text) return "";
  const brazilian = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/u.exec(text);
  const [year, month, day] = brazilian ? [Number(brazilian[3]), Number(brazilian[2]), Number(brazilian[1])]
    : iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [0, 0, 0];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (!year || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

function findHeader(worksheet: Worksheet): { row: number; columns: Map<string, number> } | null {
  const last = Math.min(worksheet.rowCount, 20);
  for (let rowNumber = 1; rowNumber <= last; rowNumber += 1) {
    const columns = new Map<string, number>();
    worksheet.getRow(rowNumber).eachCell({ includeEmpty: false }, (cell, column) => {
      const name = normalizeHeader(cellText(cell));
      if (name && !columns.has(name)) columns.set(name, column);
    });
    if (requiredHeaders.every(name => columns.has(name))) return { row: rowNumber, columns };
  }
  return null;
}

export async function parseProtheusScXlsx(file: File, m: Messages): Promise<ProtheusScRequest[]> {
  const t = m.pcm.import;
  if (!file.name.toLocaleLowerCase("pt-BR").endsWith(".xlsx")) throw new Error(m.totvsSheet.xlsxRequired);
  if (file.size === 0 || file.size > maxFileBytes) throw new Error(m.totvsSheet.fileSize);
  const excelJs = await import("exceljs") as typeof import("exceljs") & {
    default?: { Workbook?: typeof import("exceljs").Workbook };
  };
  const Workbook = excelJs.Workbook ?? excelJs.default?.Workbook;
  if (!Workbook) throw new Error(m.totvsSheet.readerFailed);
  const workbook = new Workbook();
  try {
    await workbook.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new Error(m.totvsSheet.unreadable);
  }
  const found = workbook.worksheets.map(worksheet => ({ worksheet, header: findHeader(worksheet) })).find(item => item.header);
  if (!found?.header) throw new Error(t.headerMissing);
  const { worksheet, header } = found;
  if (worksheet.rowCount - header.row > maxProtheusScRows) throw new Error(t.tooManyRows(maxProtheusScRows));
  const column = (name: typeof requiredHeaders[number]) => header.columns.get(name)!;
  const filialColumn = header.columns.get("filial");
  const necessityColumn = header.columns.get("necessidade");

  const groups = new Map<string, { dates: Set<string>; necessities: Set<string>; filiais: Set<string>; requesters: Set<string>; orders: string[]; itemCount: number }>();
  for (let rowNumber = header.row + 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const scNumber = cellText(row.getCell(column("numero da sc")));
    if (!scNumber) continue;
    const date = cellDate(row.getCell(column("dt emissao")));
    if (date === null) throw new Error(t.invalidDate(rowNumber));
    const necessity = necessityColumn ? cellDate(row.getCell(necessityColumn)) : "";
    if (necessity === null) throw new Error(t.invalidNecessity(rowNumber));
    const group = groups.get(scNumber) ?? { dates: new Set<string>(), necessities: new Set<string>(), filiais: new Set<string>(),
      requesters: new Set<string>(), orders: [], itemCount: 0 };
    if (date) group.dates.add(date);
    if (necessity) group.necessities.add(necessity);
    const filial = filialColumn ? cellText(row.getCell(filialColumn)) : "";
    if (filial) group.filiais.add(filial);
    const requester = cellText(row.getCell(column("solicitante")));
    if (requester) group.requesters.add(requester);
    const order = cellText(row.getCell(column("num pedido")));
    if (order && !group.orders.includes(order)) group.orders.push(order);
    group.itemCount += 1;
    groups.set(scNumber, group);
  }
  if (groups.size === 0) throw new Error(t.noRequests);
  const allFiliais = new Set([...groups.values()].flatMap(group => [...group.filiais]));
  if (allFiliais.size > 1) throw new Error(t.multipleFiliais([...allFiliais].join("; ")));
  return [...groups.entries()].map(([scNumber, group]) => {
    if (group.dates.size > 1) throw new Error(t.multipleDates(scNumber));
    if (group.requesters.size > 1) throw new Error(t.multipleRequesters(scNumber));
    // A necessidade da SC é a menor entre os seus itens.
    return { scNumber, scDate: [...group.dates][0] ?? null, necessityDate: [...group.necessities].sort()[0] ?? null,
      filial: [...group.filiais][0] ?? "", requester: [...group.requesters][0] ?? "",
      poNumbers: group.orders, itemCount: group.itemCount };
  });
}

export const protheusScRequiredColumns = requiredLabels.join(", ");

// Texto do arquivo → solicitante cadastrado (sem diferenciar maiúsculas e espaços nas pontas); "" se não houver.
export function matchRequester(fileRequester: string, registered: string[]): string {
  const wanted = fileRequester.trim().toLocaleLowerCase("pt-BR");
  if (!wanted) return "";
  return registered.find(item => item.trim().toLocaleLowerCase("pt-BR") === wanted) ?? "";
}

export function scImportStatus(request: ProtheusScRequest, existingScNumbers: Set<string>, requester: string, supplier: string): ScImportStatus {
  if (existingScNumbers.has(request.scNumber.trim())) return "exists";
  if (!requester) return "needs-requester";
  if (!supplier) return "needs-supplier";
  return "new";
}

export function purchaseRequestCreateBody(input: { importer: string; request: ProtheusScRequest; requester: string; supplier: string; reason: string;
  commercialPlanReceivedDate?: string | null }) {
  return {
    importer: input.importer,
    scNumber: input.request.scNumber.trim(),
    supplierText: input.supplier,
    scDate: input.request.scDate,
    // A data vem da carga da planilha MRP, quando ela tem a SC (ou a PO dela).
    commercialPlanReceivedDate: input.commercialPlanReceivedDate || null,
    requester: input.requester,
    approvalDate: null,
    // Só vai quando a SC tem necessidade: uma API anterior à M083 recusa o campo.
    ...(input.request.necessityDate ? { necessityDate: input.request.necessityDate } : {}),
    reason: input.reason,
  };
}
