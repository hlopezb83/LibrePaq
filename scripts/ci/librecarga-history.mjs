// Adaptaciones exclusivamente para reconstruir el historial local en una base vacía.
// El laboratorio de los dos ERP usa las mismas reglas. No se modifican las migraciones.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const paq = fileURLToPath(new URL("../../", import.meta.url));
export function checkVersions(files) {
  const versions = new Map();
  for (const file of files) {
    const version = path.basename(file).split("_")[0];
    if (versions.has(version)) throw Error("Versión de migración duplicada en LibrePaq: " + versions.get(version) + " y " + file);
    versions.set(version, file);
  }
}

export function prepareMigration(file, body) {
  let pre = "";
  if (file.includes("20261029000001_")) {
    // Las primeras policies presuponen tablas fuera de banda. La migración de diciembre
    // entrega sus CREATE TABLE IF NOT EXISTS canónicos; se anticipan sólo esas definiciones.
    const guards = fs.readFileSync(path.join(paq, "supabase/migrations/20261223000001_ola1_rpc_security_and_schema_baseline.sql"), "utf8");
    pre = ["user_profiles", "organizations", "poliza_pedimentos"].map(table => {
      const match = guards.match(new RegExp("CREATE TABLE IF NOT EXISTS public\\." + table + " \\([\\s\\S]*?\\);"));
      if (!match) throw Error("Falta la definición documentada de " + table);
      return match[0];
    }).join("\n");
  }
  if (file.includes("20261109000001_")) {
    const correction = fs.readFileSync(path.join(paq, "supabase/migrations/20261112000001_fix_fiel_grant_and_rls_cleanup.sql"), "utf8");
    const grant = /GRANT SELECT \([\s\S]*?\) ON TABLE public\.fiel_credentials TO authenticated;/;
    body = body.replace(grant, correction.match(grant)[0]);
  }
  if (file === "supabase/migrations/20261226000001_pr7_review_parity_fixes.sql") {
    // En el historial de Git sólo existe trg_enforce_poliza_balanced. El SQL
    // de paridad de Cloud también conmuta un segundo trigger fuera de banda.
    const guard = `DO $check$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.poliza_movements'::regclass
          AND tgname='trg_enforce_poliza_balanced' AND tgenabled IN ('O','A')
          AND tgfoid='public.enforce_poliza_balanced()'::regprocedure)
        THEN RAISE EXCEPTION 'Falta la validación de partida doble'; END IF;
      END $check$;`;
    pre = guard;
    for (const action of ["DISABLE", "ENABLE"]) {
      const statement = "ALTER TABLE public.poliza_movements " + action + " TRIGGER trg_enforce_poliza_movements_double_entry;";
      if (body.split(statement).length !== 2) throw Error("Revisar el historial de paridad de LibrePaq");
      body = body.replace(statement, () => `DO $parity$ BEGIN
        IF EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.poliza_movements'::regclass
          AND tgname='trg_enforce_poliza_movements_double_entry') THEN ${statement} END IF;
        END $parity$;`);
    }
    body += "\n" + guard;
  }
  // El puente arranca psql como supabase_admin. Las RPC deben nacer con el
  // mismo propietario y privilegios por defecto que en la instalación normal.
  // El libro de pruebas del puente vive fuera de public y lo crea su ejecutor.
  const bridge = file === 'supabase/migrations/20261022000000_init_librepaq.sql' ? `
    DO $local$ BEGIN
      IF current_user='supabase_admin' AND to_regnamespace('puente_test') IS NOT NULL THEN
        GRANT USAGE ON SCHEMA supabase_migrations TO postgres;
        GRANT SELECT,INSERT ON supabase_migrations.schema_migrations TO postgres;
        CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
        CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
      END IF;
    END $local$;
  ` : '';
  return { pre: bridge + 'SET LOCAL ROLE postgres;\n' + pre, body };
}
