import ExcelJS from "exceljs";

const headers = ["Item", "Produto", "Descricao", "UM", "Quantidade", "Valor Unitario", "Valor Total",
  "CC", "PC / AE", "CNPJ/CPF", "Codigo", "Razao Social", "Nro.SC"];

const defaultRows = [
  { item: "0001", productCode: 123, quantity: 2, unitPrice: 0.01, total: 10.12345678, costCenter: "1202027" },
  { item: "0002", productCode: "GADGET-RF.R120", quantity: 3, unitPrice: 0, total: 1.00000001, costCenter: "1202027" },
  { item: "0003", productCode: "HXAP1000R31044-CEMIG", quantity: 4, unitPrice: 99.99, total: 0, costCenter: "1202027" },
];

export async function makeTotvsPoFile({ rows = defaultRows, columnHeaders = headers } = {}) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Pedido de Compras");
  worksheet.addRow(columnHeaders);
  for (const entry of rows) {
    if (entry.blank) {
      worksheet.addRow([]);
      continue;
    }
    const values = {
      Item: entry.item ?? "0001",
      Produto: entry.productCode ?? "SYNTHETIC-001",
      Descricao: entry.description ?? "Produto de teste sintético",
      UM: entry.unit ?? "UN",
      Quantidade: entry.quantity ?? 1,
      "Valor Unitario": entry.unitPrice ?? 0,
      "Valor Total": entry.total ?? 0,
      CC: entry.costCenter ?? "1202027",
      "PC / AE": entry.poNumber ?? "030201",
      "CNPJ/CPF": entry.cnpj ?? "12.345.678/0001-90",
      Codigo: entry.supplierCode ?? "EX000135",
      "Razao Social": entry.supplierName ?? "FORNECEDOR SINTÉTICO",
      "Nro.SC": entry.scNumber ?? "020028",
    };
    const row = worksheet.addRow(columnHeaders.map(header => values[header] ?? ""));
    if (typeof values.Produto === "number") row.getCell(columnHeaders.indexOf("Produto") + 1).numFmt = "0000000000";
  }
  return new File([Buffer.from(await workbook.xlsx.writeBuffer())], "PO-synthetic.xlsx");
}

export { headers as totvsPoHeaders };

// The "Listagem do Browse" export of the Protheus: a merged title in row 1, the headers in row 2 and no importer CNPJ.
const browseHeaders = ["Filial", "Numero", "Data Emissao", "Fornecedor", "Tipo", "Item", "Produto", "Descricao", "Unidade",
  "Segunda UM", "Quantidade", "Prc Unitario", "Vlr.Total", "Centro Custo", "Atividade", "Projeto", "Dt. Entrega",
  "Observacoes", "Numero da SC", "Qtd.Entregue", "Desc Fornec", "Incoterm"];

const browseRows = [
  { item: "0001", productCode: "5134001820", quantity: 177, total: 20739.09 },
  { item: "0002", productCode: "5901017704", quantity: 250, total: 60925 },
];

export async function makeTotvsPoBrowseFile({ rows = browseRows, columnHeaders = browseHeaders } = {}) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Listagem do Browse");
  worksheet.addRow(["Listagem do Browse"]);
  worksheet.mergeCells(1, 1, 1, columnHeaders.length);
  worksheet.addRow(columnHeaders);
  for (const entry of rows) {
    const values = {
      Filial: "010101-ELETRA ENERGY SOLUTIONS - MATRIZ",
      Numero: entry.poNumber ?? "022822",
      "Data Emissao": entry.issueDate === undefined ? new Date(Date.UTC(2026, 1, 10)) : entry.issueDate,
      Fornecedor: entry.supplierCode ?? "EX000219",
      Tipo: 1,
      Item: entry.item ?? "0001",
      Produto: entry.productCode ?? "SYNTHETIC-001",
      Descricao: entry.description ?? "Produto de teste sintético",
      Unidade: entry.unit ?? "UN",
      Quantidade: entry.quantity ?? 1,
      "Prc Unitario": entry.unitPrice ?? 0,
      "Vlr.Total": entry.total ?? 0,
      "Centro Custo": entry.costCenter ?? "1202027",
      "Dt. Entrega": new Date(Date.UTC(2026, 3, 25)),
      "Numero da SC": entry.scNumber ?? "014213",
      "Desc Fornec": entry.supplierName ?? "NANJING HEXING GRID TECHNOLOGIES CO., LTD",
    };
    worksheet.addRow(columnHeaders.map(header => values[header] ?? null));
  }
  return new File([Buffer.from(await workbook.xlsx.writeBuffer())], "PO-browse-synthetic.xlsx");
}

export { browseHeaders as totvsPoBrowseHeaders };
