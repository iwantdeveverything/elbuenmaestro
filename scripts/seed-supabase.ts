/**
 * Script to test connection to Supabase (local or cloud) and seed initial demo data.
 * Run with: npm run db:seed
 */
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { hashPin } from '../src/modules/security/pinHash.ts';

const DEFAULT_LOCAL_URL = 'http://127.0.0.1:54321';

const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_LOCAL_URL;
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  '';

if (!supabaseKey) {
  console.error('❌ SUPABASE_SERVICE_ROLE_KEY is required to run db:seed.');
  process.exit(1);
}

console.log(`\n👷‍♂️ [El Buen Maestro] Comprobando conexión a Supabase...`);
console.log(`📍 URL: ${supabaseUrl}\n`);

const client = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false },
});

async function main() {
  try {
    const { data: maestros, error: maestrosError } = await client
      .from('maestros')
      .select('id, nombre, especialidad')
      .order('nombre');

    if (maestrosError) {
      console.error(`❌ Error al conectar con la tabla 'maestros':`, maestrosError.message);
      process.exit(1);
    }

    console.log(`✅ Conexión exitosa a PostgreSQL. Maestros encontrados: ${maestros?.length ?? 0}`);

    const { data: buckets, error: bucketsError } = await client.storage.listBuckets();
    if (!bucketsError) {
      const hasBucket = buckets?.some((b) => b.name === 'obras-evidencias');
      if (!hasBucket) {
        await client.storage.createBucket('obras-evidencias', { public: true });
      }
    }

    if (!maestros || maestros.length === 0) {
      const generatedPin1 = process.env.SEED_MAESTRO_1_PIN || crypto.randomInt(100000, 999999).toString();
      const generatedPin2 = process.env.SEED_MAESTRO_2_PIN || crypto.randomInt(100000, 999999).toString();

      console.log(`🌱 Insertando 2 maestros albañiles con hashes scrypt...`);
      const { error: seedMaestrosErr } = await client.from('maestros').insert([
        {
          nombre: 'Maestro Roberto Cauich',
          telefono: '529981112233',
          especialidad: 'Bardas, Estructuras y Obra Gris',
          pin: hashPin(generatedPin1),
          activo: true,
        },
        {
          nombre: 'Maestro Miguel Pech',
          telefono: '529984445566',
          especialidad: 'Pisos, Azulejos y Acabados Finos',
          pin: hashPin(generatedPin2),
          activo: true,
        },
      ]);
      if (seedMaestrosErr) {
        console.error(`❌ Error insertando maestros:`, seedMaestrosErr.message);
      } else {
        console.log(`✅ Maestros insertados con PINs hasheados (scrypt).`);
      }
    } else {
      console.log(`ℹ️ Los maestros ya estaban registrados (${maestros.length}).`);
    }

    const { data: tickets, error: ticketsErr } = await client
      .from('tickets')
      .select('id, codigo, estado, zona');

    if (!ticketsErr) {
      console.log(`✅ Tabla 'tickets' lista. Registros actuales: ${tickets?.length ?? 0}`);
    }
  } catch (err: any) {
    console.error(`❌ Fallo inesperado en el script de seed:`, err?.message || err);
    process.exit(1);
  }
}

main();
