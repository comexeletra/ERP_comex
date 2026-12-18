import ExcelJS from "exceljs";

// The "Listagem do Browse" of the Protheus Solicitações de Compra (mata110): merged title in row 1, headers in row 2.
const headers = ["Filial", "Numero da SC", "Item da SC", "Produto", "Descricao", "Unid Medida", "Quantidade", "Centro Custo",
  "DT Emissao", "Necessidade", "Observacao", "Justificat", "Solicitante", "Quant.em Ped", "Num. Cotacao", "Num. Pedido"];

const defaultRows = [
  { sc: "014213", item: "0001", product: "5134001820", quantity: 177, order: "022822" },
  { sc: "014213", item: "0002", product: "5901017704", quantity: 250, order: "022822" },
];

export async function makeProtheusScFile({ rows = defaultRows, columnHeaders = headers, name = "mata110.xlsx" } = {}) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Listagem do Browse");
  worksheet.addRow(["Listagem do Browse"]);
  worksheet.mergeCells(1, 1, 1, columnHeaders.length);
  worksheet.addRow(columnHeaders);
  for (const entry of rows) {
    const values = {
      Filial: entry.filial ?? "010101-ELETRA ENERGY SOLUTIONS - MATRIZ",
      "Numero da SC": entry.sc ?? "014213",
      "Item da SC": entry.item ?? "0001",
      Produto: entry.product ?? "SYNTHETIC-001",
      Descricao: "Produto de teste sintético",
      "Unid Medida": "UN",
      Quantidade: entry.quantity ?? 1,
      "Centro Custo": "1202027",
      "DT Emissao": entry.date === undefined ? new Date(Date.UTC(2026, 1, 5)) : entry.date,
      Necessidade: entry.necessity === undefined ? new Date(Date.UTC(2026, 3, 25)) : entry.necessity,
      Solicitante: entry.requester ?? "rudnick.pinheiro",
      "Quant.em Ped": entry.quantity ?? 1,
      "Num. Cotacao": "XXXXXX",
      "Num. Pedido": entry.order === undefined ? "" : entry.order,
    };
    worksheet.addRow(columnHeaders.map(header => values[header] ?? null));
  }
  return new File([Buffer.from(await workbook.xlsx.writeBuffer())], name);
}

export { headers as protheusScHeaders };
