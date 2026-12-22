import { IMPORT_MAX_COLUMNS, IMPORT_MAX_ROWS, type ImportCell } from '@crm/contracts';
import ExcelJS from 'exceljs';
import { DANGEROUS } from './sheet';

/** El archivo no se puede importar; `code` se muestra al usuario. */
export class UnreadableFile extends Error {
  constructor(
    readonly code:
      'unreadable' | 'empty_file' | 'too_many_rows' | 'too_many_columns' | 'infected' | 'missing',
  ) {
    super(code);
  }
}

interface SheetRow {
  /** Fila en el archivo. */
  number: number;
  cells: ImportCell[];
}
export interface SheetData {
  sheets: { name: string; rows: number }[];
  headers: string[];
  rows: SheetRow[];
}

/** Tope del contenido descomprimido de un XLSX: evita que un archivo chico agote la memoria. */
const MAX_INFLATED = 400 * 1024 * 1024;
const MAX_CELL = 5000;

const clean = (v: string): string | null => {
  // Apóstrofo que agrega la exportación para que la planilla no lo tome como fórmula.
  const text = (v.startsWith("'") && DANGEROUS.test(v.slice(1)) ? v.slice(1) : v)
    .replaceAll('\0', '')
    .trim();
  return text === '' ? null : text.slice(0, MAX_CELL);
};

/** Lee una hoja; la primera fila con datos es el encabezado. */
export async function readSheet(body: Buffer, filename: string, index: number): Promise<SheetData> {
  const grids = /\.csv$/i.test(filename)
    ? [{ name: 'CSV', rows: readCsv(decode(body)) }]
    : await readWorkbook(body);
  const grid = grids[index];
  if (!grid) throw new UnreadableFile('unreadable');
  const sheets = grids.map((g) => ({ name: g.name, rows: Math.max(0, g.rows.length - 1) }));
  const [head, ...rows] = grid.rows;
  if (!head || rows.length === 0) {
    // Otra hoja puede tener los datos: se informa cuáles hay.
    if (sheets.some((s) => s.rows > 0)) return { sheets, headers: [], rows: [] };
    throw new UnreadableFile('empty_file');
  }
  if (rows.length > IMPORT_MAX_ROWS) throw new UnreadableFile('too_many_rows');
  const width = head.cells.findLastIndex((c) => c !== null) + 1;
  if (width > IMPORT_MAX_COLUMNS) throw new UnreadableFile('too_many_columns');
  const seen = new Map<string, number>();
  const headers = head.cells.slice(0, width).map((c, i) => {
    const name = (c === null ? `#${i + 1}` : String(c)).slice(0, 180);
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  });
  return {
    sheets,
    headers,
    rows: rows.map((r) => ({
      number: r.number,
      cells: headers.map((_, i) => r.cells[i] ?? null),
    })),
  };
}

// ── CSV ────────────────────────────────────────────────────────
/** UTF-8 o, si no lo es, la codificación de Excel en Windows. */
function decode(body: Buffer): string {
  if (body[0] === 0xff && body[1] === 0xfe) return new TextDecoder('utf-16le').decode(body);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return new TextDecoder('windows-1252').decode(body);
  }
}

/** El separador más frecuente fuera de comillas en la primera línea. */
function delimiterOf(text: string): string {
  const counts = new Map([',', ';', '\t', '|'].map((d) => [d, 0]));
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, (counts.get(ch) as number) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ',';
}

/** RFC 4180, con cualquier fin de línea. Omite las filas vacías sin alterar la numeración. */
function readCsv(text: string): SheetRow[] {
  const delimiter = delimiterOf(text);
  const rows: SheetRow[] = [];
  let cells: ImportCell[] = [];
  let value = '';
  let quoted = false;
  let number = 1;
  const endCell = () => {
    cells.push(clean(value));
    value = '';
  };
  const endRow = () => {
    endCell();
    if (cells.some((c) => c !== null)) {
      rows.push({ number, cells });
      if (rows.length > IMPORT_MAX_ROWS + 1) throw new UnreadableFile('too_many_rows');
    }
    cells = [];
    number += 1;
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (text[i + 1] === '"') {
        value += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && value.trim() === '') {
      quoted = true;
      value = '';
    } else if (ch === delimiter) endCell();
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      endRow();
    } else value += ch;
  }
  if (value !== '' || cells.length > 0) endRow();
  return rows;
}

// ── XLSX ───────────────────────────────────────────────────────
/** Suma de tamaños descomprimidos según el directorio central del ZIP. */
function inflatedSize(body: Buffer): number {
  const end = body.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 20 > body.length) throw new UnreadableFile('unreadable');
  const entries = body.readUInt16LE(end + 10);
  let at = body.readUInt32LE(end + 16);
  let total = 0;
  for (let i = 0; i < entries; i += 1) {
    if (at + 46 > body.length || body.readUInt32LE(at) !== 0x02014b50) {
      throw new UnreadableFile('unreadable');
    }
    total += body.readUInt32LE(at + 24);
    at += 46 + body.readUInt16LE(at + 28) + body.readUInt16LE(at + 30) + body.readUInt16LE(at + 32);
  }
  return total;
}

async function readWorkbook(body: Buffer): Promise<{ name: string; rows: SheetRow[] }[]> {
  if (inflatedSize(body) > MAX_INFLATED) throw new UnreadableFile('too_many_rows');
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(body as unknown as ArrayBuffer);
  } catch {
    throw new UnreadableFile('unreadable');
  }
  return workbook.worksheets.map((sheet) => {
    const rows: SheetRow[] = [];
    sheet.eachRow((row, number) => {
      const cells: ImportCell[] = [];
      const width = Math.min(row.cellCount, IMPORT_MAX_COLUMNS + 1);
      for (let i = 1; i <= width; i += 1) cells.push(cellValue(row.getCell(i).value));
      if (cells.some((c) => c !== null)) rows.push({ number, cells });
    });
    return { name: sheet.name.slice(0, 100), rows };
  });
}

function cellValue(value: ExcelJS.CellValue): ImportCell {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return clean(value);
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // Excel no guarda zona horaria: exceljs la representa en UTC.
    const iso = value.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 16);
  }
  if ('richText' in value) return clean(value.richText.map((r) => r.text).join(''));
  if ('hyperlink' in value) {
    const text = value.text as string | { richText: { text: string }[] };
    return clean(typeof text === 'string' ? text : text.richText.map((r) => r.text).join(''));
  }
  if ('result' in value) return cellValue(value.result as ExcelJS.CellValue);
  return null;
}
