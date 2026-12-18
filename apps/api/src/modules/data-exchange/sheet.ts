import ExcelJS from 'exceljs';
import type { CellValue } from './export-columns';

/**
 * Evita que una planilla interprete un texto de un CSV como fórmula (inyección CSV, OWASP). La
 * importación quita ese apóstrofo, así que exportar e importar no altera los datos.
 */
export const DANGEROUS = /^[=+\-@\t\r]/;
const safeText = (v: string): string => (DANGEROUS.test(v) ? `'${v}` : v);

function csvCell(v: CellValue): string {
  if (v === null) return '';
  const text = typeof v === 'number' ? String(v) : safeText(v);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Archivo de exportación: CSV (UTF-8 con BOM, RFC 4180) o XLSX con números como números. */
export async function writeSheet(
  format: 'csv' | 'xlsx',
  headers: string[],
  rows: CellValue[][],
  sheetName: string,
): Promise<Buffer> {
  if (format === 'csv') {
    const lines = [headers, ...rows].map((r) => r.map(csvCell).join(','));
    return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
  }
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName.slice(0, 31));
  sheet.addRow(headers).font = { bold: true };
  // ExcelJS guarda los textos como texto, nunca como fórmula: no hace falta alterarlos.
  for (const r of rows) sheet.addRow(r);
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  headers.forEach((h, i) => {
    sheet.getColumn(i + 1).width = Math.min(Math.max(h.length + 2, 12), 40);
  });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
