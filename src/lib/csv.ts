import type { ImportType } from './types';

export interface CsvColumnMapping {
  csvHeader: string;
  jsonKey: string;
}

export const INGREDIENTS_CSV_COLUMNS: CsvColumnMapping[] = [
  { csvHeader: 'Name', jsonKey: 'name' },
  { csvHeader: 'Category', jsonKey: 'category' },
  { csvHeader: 'Base unit', jsonKey: 'base_unit' },
  { csvHeader: 'Yield %', jsonKey: 'yield_pct' },
  { csvHeader: 'Supplier', jsonKey: 'supplier' },
  { csvHeader: 'Pack name', jsonKey: 'pack_name' },
  { csvHeader: 'Pack size (in base units)', jsonKey: 'pack_size' },
];

export const INGREDIENTS_REQUIRED_KEYS = ['name', 'category', 'base_unit'] as const;

export const INGREDIENTS_SAMPLE_ROWS: string[][] = [
  ['Beef', 'Meat', 'g', '80', 'Butcher Ltd', '1 kg pack', '1000'],
  ['Onion', 'Vegetables', 'pcs', '100', 'Market', '', ''],
  ['Cooking oil', 'Oils', 'ml', '100', 'Wholesale Co', '20 L jerrycan', '20000'],
  ['Milk', 'Dairy & Eggs', 'ml', '100', 'Dairy Co', '1 L pack', '1000'],
];

export const DISHES_RECIPES_CSV_COLUMNS: CsvColumnMapping[] = [
  { csvHeader: 'Category', jsonKey: 'category' },
  { csvHeader: 'Dish', jsonKey: 'dish' },
  { csvHeader: 'Portion', jsonKey: 'portion' },
  { csvHeader: 'POS code', jsonKey: 'pos_code' },
  { csvHeader: 'Price', jsonKey: 'price' },
  { csvHeader: 'Allergens', jsonKey: 'allergens' },
  { csvHeader: 'Ingredient', jsonKey: 'ingredient' },
  { csvHeader: 'Quantity', jsonKey: 'quantity' },
  { csvHeader: 'Unit', jsonKey: 'unit' },
  { csvHeader: 'Notes', jsonKey: 'notes' },
];

export const DISHES_REQUIRED_KEYS = ['dish'] as const;

export const DISHES_RECIPES_SAMPLE_ROWS: string[][] = [
  ['Mains', 'Beef Wet Fry', 'Half kg', 'BWF', '650', 'Gluten; Dairy', 'Beef', '500', 'g', 'cubed'],
  ['', 'Beef Wet Fry', '', '', '', '', 'Onion', '1', 'pcs', 'sliced'],
  ['', 'Beef Wet Fry', '', '', '', '', 'Cooking oil', '30', 'ml', ''],
  ['Drinks', 'White Coffee', '250 ml cup', 'WC', '150', 'Dairy', 'Milk', '250', 'ml', ''],
];

const HEADER_ALIASES_BY_TYPE: Record<ImportType, Record<string, string>> = {
  ingredients: {
    name: 'name',
    category: 'category',
    'base unit': 'base_unit',
    base_unit: 'base_unit',
    'yield %': 'yield_pct',
    yield_pct: 'yield_pct',
    supplier: 'supplier',
    'pack name': 'pack_name',
    pack_name: 'pack_name',
    'pack size (in base units)': 'pack_size',
    pack_size: 'pack_size',
  },
  dishes_recipes: {
    category: 'category',
    dish: 'dish',
    portion: 'portion',
    'pos code': 'pos_code',
    pos_code: 'pos_code',
    price: 'price',
    allergens: 'allergens',
    ingredient: 'ingredient',
    quantity: 'quantity',
    unit: 'unit',
    notes: 'notes',
  },
};

export interface ParsedCsvResult {
  delimiter: ',' | ';';
  matchedColumns: CsvColumnMapping[];
  ignoredHeaders: string[];
  missingRequiredHeaders: string[];
  rows: Record<string, string>[];
  fileLineNumbers: number[];
}

/**
 * Detect whether the header line uses `,` or `;` as the column separator.
 * Inspects only the first logical row (respecting quotes) so semicolons in
 * later data cells (e.g. "Gluten; Dairy") never affect delimiter detection.
 */
function detectHeaderDelimiter(text: string): ',' | ';' {
  let start = 0;
  while (start < text.length) {
    // Skip any leading whitespace-only lines
    let lineEnd = start;
    let hasNonSpace = false;
    while (lineEnd < text.length && text[lineEnd] !== '\r' && text[lineEnd] !== '\n') {
      if (text[lineEnd] !== ' ' && text[lineEnd] !== '\t') {
        hasNonSpace = true;
      }
      lineEnd += 1;
    }
    if (hasNonSpace) break;
    start = lineEnd;
    if (text[start] === '\r' && text[start + 1] === '\n') start += 2;
    else if (text[start] === '\r' || text[start] === '\n') start += 1;
  }

  let inQuotes = false;
  let commaCount = 0;
  let semiCount = 0;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      commaCount += 1;
    } else if (ch === ';') {
      semiCount += 1;
    } else if (ch === '\r' || ch === '\n') {
      break;
    }
  }

  return semiCount > commaCount ? ';' : ',';
}

function mapCsvHeaderToJsonKey(rawHeader: string, importType: ImportType): string | null {
  const cleaned = rawHeader.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return null;
  const lookup = cleaned.toLowerCase().replace(/\s+/g, ' ');
  return HEADER_ALIASES_BY_TYPE[importType][lookup] ?? null;
}

/**
 * Parse a CSV string in the browser:
 * - Strips UTF-8 BOM
 * - Detects `,` or `;` from the header line only
 * - Supports quoted fields with commas, semicolons, escaped quotes (""), and embedded newlines
 * - Skips completely empty lines while tracking each data row's 1-based physical file line number
 * - Maps headers case-insensitively to fixed JSON keys, detects missing required headers, and ignores extra columns
 */
export function parseCsvForImport(rawText: string, importType: ImportType): ParsedCsvResult {
  const text = rawText.replace(/^\uFEFF/, '');
  const delimiter = detectHeaderDelimiter(text);

  const physicalRows: Array<{ cells: string[]; fileLine: number }> = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let currentFileLine = 1;
  let rowStartLine = 1;

  const finishRow = () => {
    currentRow.push(currentField);
    physicalRows.push({ cells: currentRow, fileLine: rowStartLine });
    currentRow = [];
    currentField = '';
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else if (ch === '\r' && next === '\n') {
        currentField += '\n';
        currentFileLine += 1;
        i += 1;
      } else if (ch === '\n' || ch === '\r') {
        currentField += '\n';
        currentFileLine += 1;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      finishRow();
      currentFileLine += 1;
      rowStartLine = currentFileLine;
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      finishRow();
      currentFileLine += 1;
      rowStartLine = currentFileLine;
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    finishRow();
  }

  const nonEmptyRows = physicalRows.filter((entry) =>
    entry.cells.some((cell) => cell.trim() !== ''),
  );

  if (nonEmptyRows.length === 0) {
    return {
      delimiter,
      matchedColumns: [],
      ignoredHeaders: [],
      missingRequiredHeaders: [],
      rows: [],
      fileLineNumbers: [],
    };
  }

  const headerRow = nonEmptyRows[0].cells;
  const templateCols =
    importType === 'ingredients' ? INGREDIENTS_CSV_COLUMNS : DISHES_RECIPES_CSV_COLUMNS;
  const labelByKey = new Map(templateCols.map((c) => [c.jsonKey, c.csvHeader]));

  const indexByKey = new Map<string, number>();
  const matchedColumns: CsvColumnMapping[] = [];
  const ignoredHeaders: string[] = [];

  for (let c = 0; c < headerRow.length; c += 1) {
    const rawCol = headerRow[c].replace(/^\uFEFF/, '').trim();
    if (!rawCol) continue;
    const jsonKey = mapCsvHeaderToJsonKey(rawCol, importType);
    if (jsonKey) {
      if (!indexByKey.has(jsonKey)) {
        indexByKey.set(jsonKey, c);
        matchedColumns.push({
          csvHeader: labelByKey.get(jsonKey) ?? rawCol,
          jsonKey,
        });
      }
    } else {
      ignoredHeaders.push(rawCol);
    }
  }

  const requiredKeys: readonly string[] =
    importType === 'ingredients' ? INGREDIENTS_REQUIRED_KEYS : DISHES_REQUIRED_KEYS;
  const missingRequiredHeaders = requiredKeys
    .filter((key) => !indexByKey.has(key))
    .map((key) => labelByKey.get(key) ?? key);

  if (missingRequiredHeaders.length > 0) {
    return {
      delimiter,
      matchedColumns,
      ignoredHeaders,
      missingRequiredHeaders,
      rows: [],
      fileLineNumbers: [],
    };
  }

  const rows: Record<string, string>[] = [];
  const fileLineNumbers: number[] = [];

  for (let r = 1; r < nonEmptyRows.length; r += 1) {
    const entry = nonEmptyRows[r];
    const obj: Record<string, string> = {};
    for (const col of templateCols) {
      const colIdx = indexByKey.get(col.jsonKey);
      obj[col.jsonKey] = colIdx !== undefined ? (entry.cells[colIdx] ?? '').trim() : '';
    }
    rows.push(obj);
    fileLineNumbers.push(entry.fileLine);
  }

  return {
    delimiter,
    matchedColumns,
    ignoredHeaders,
    missingRequiredHeaders: [],
    rows,
    fileLineNumbers,
  };
}

export function buildCsvDownload(headers: string[], rows: string[][]): string {
  const escapeCell = (value: string) => {
    if (/[",\n\r]/.test(value)) {
      return `"${value.replace(/"/g, '""')}"`;
    }
    return value;
  };
  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function resolveImportColumnLabel(
  columnKeyOrHeader: string,
  importType: ImportType,
): { jsonKey: string; label: string } {
  const cols =
    importType === 'ingredients' ? INGREDIENTS_CSV_COLUMNS : DISHES_RECIPES_CSV_COLUMNS;
  const raw = (columnKeyOrHeader ?? '').trim();
  const normalized = raw.toLowerCase().replace(/\s+/g, ' ');
  const mappedKey = HEADER_ALIASES_BY_TYPE[importType][normalized] ?? raw;
  const match = cols.find((c) => c.jsonKey === mappedKey);
  return {
    jsonKey: match ? match.jsonKey : mappedKey,
    label: match ? match.csvHeader : raw || '—',
  };
}
