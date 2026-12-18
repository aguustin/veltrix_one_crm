-- La conversión siempre produce una persona o una empresa (lo valida el contrato), pero la purga
-- definitiva de ese registro deja el lead convertido sin vínculo: la restricción ya no aplica.
ALTER TABLE "lead" DROP CONSTRAINT "lead_converted_has_result";
