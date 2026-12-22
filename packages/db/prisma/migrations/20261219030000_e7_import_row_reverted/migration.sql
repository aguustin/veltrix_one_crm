-- E7 · Filas cuyo registro se eliminó al deshacer la importación (D21).
ALTER TYPE "import_row_status" ADD VALUE 'reverted';
