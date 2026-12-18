import ExcelJS from "exceljs";

// The "Status PO's" sheet of the MRP workbook (FUP POS - MRP): title in row 1, headers in row 2. It also has the
// look-alike headers "SC TOTVS" and "TARGET RECEBIMENTO PLANO", which the reader must not mistake for SC and the plan date.
export const mrpPlanHeaders = ["MONTH", "JUSTIFICATION", "SEGMENT", "PO", "IP", "STATUS", "EXPECTED DATE", "PRODUCT CATEGORY",
  "SUPPLIER", "RECEBIMENTO\nPLANO", "GERAÇÃO\nMRP", " SC TOTVS", "PO TOTVS", "FORMALIZAÇÃO HQ", "EMBARQUE\nHQ",
  "TARGET\nRECEBIMENTO PLANO", "SC"];

const day = (year, month, date) => new Date(Date.UTC(year, month - 1, date));
export const defaultMrpRows = [
  { po: "14619", sc: "11413", received: day(2025, 7, 5), ip: "068A/2025" },
  { po: "14619", sc: "11413", received: day(2025, 7, 5), ip: "037C/2025" },
  { po: "16116", sc: "11977", received: day(2025, 8, 5), ip: "045D/2025" },
];

export async function makeMrpPlanFile({ rows = defaultMrpRows, headers = mrpPlanHeaders, sheetName = "Status PO's",
  name = "FUP POS - MRP.xlsx" } = {}) {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Base Comex").addRow(["CHAVE", "PO Number"]);
  const sheet = workbook.addWorksheet(sheetName);
  sheet.addRow(["FUP POS EM ABERTO"]);
  sheet.addRow(headers);
  for (const entry of rows) {
    const values = new Map([["PO", entry.po ?? ""], ["IP", entry.ip ?? "068A/2025"], ["SUPPLIER", "HEXING"],
      ["RECEBIMENTO\nPLANO", entry.received === undefined ? null : entry.received],
      [" SC TOTVS", day(2025, 7, 29)], ["TARGET\nRECEBIMENTO PLANO", day(2025, 8, 5)], ["SC", entry.sc ?? ""]]);
    sheet.addRow(headers.map(header => values.get(header) ?? null));
  }
  return new File([Buffer.from(await workbook.xlsx.writeBuffer())], name);
}
