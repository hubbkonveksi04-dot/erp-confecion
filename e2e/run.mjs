// Uji end-to-end di browser: semua alur dari login sampai dashboard.
//
//   npm run build        (sekali, setelah ada perubahan kode)
//   npm run test:e2e     (semua fase)
//   npm run test:e2e -- 5   (mulai dari fase 5; fase sebelumnya tetap dijalankan untuk menyiapkan data)
//
// Memakai database TERPISAH (erp_test di Postgres docker) yang dikosongkan setiap kali dijalankan,
// jadi data development tidak tersentuh. Butuh Google Chrome (atau E2E_BROWSER=msedge).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = process.env.E2E_PORT ?? "3100";
const BASE = `http://localhost:${PORT}`;
const PHASES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

// Ambil nilai dari .env tanpa dependensi tambahan.
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(root, ".env"), "utf8")
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z0-9_]+)="?(.*?)"?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const testDb =
  process.env.E2E_DATABASE_URL ?? env.DATABASE_URL.replace(/\/([^/?]+)(\?|$)/, (_m, _db, q) => `/erp_test${q}`);
if (testDb === env.DATABASE_URL) throw new Error("E2E_DATABASE_URL tidak boleh sama dengan DATABASE_URL development.");

const testEnv = {
  ...process.env,
  DATABASE_URL: testDb,
  SESSION_SECRET: env.SESSION_SECRET,
  SEED_OWNER_NAME: "Owner",
  SEED_OWNER_EMAIL: "owner@hubb.local",
  SEED_OWNER_PASSWORD: "uji-e2e-password",
  PORT,
};

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
function run(cmd, args, label) {
  console.log(`\n▶ ${label}`);
  // npx.cmd di Windows wajib lewat shell; perintah lain jangan (argumen SQL berisi spasi).
  const r = spawnSync(cmd, args, { cwd: root, env: testEnv, stdio: "inherit", shell: cmd === "npx.cmd" });
  if (r.status !== 0) throw new Error(`Gagal: ${label}`);
}

if (!fs.existsSync(path.join(root, ".next", "BUILD_ID"))) {
  throw new Error("Belum ada build. Jalankan `npm run build` dulu.");
}

// 1. Siapkan database uji yang bersih.
run("docker", ["compose", "exec", "-T", "postgres", "psql", "-U", "erp", "-d", "erp", "-qc", "DROP DATABASE IF EXISTS erp_test WITH (FORCE);"], "Hapus database uji lama");
run("docker", ["compose", "exec", "-T", "postgres", "psql", "-U", "erp", "-d", "erp", "-qc", "CREATE DATABASE erp_test;"], "Buat database uji");
run(npx, ["prisma", "migrate", "deploy"], "Migrasi database uji");
run(npx, ["prisma", "db", "seed"], "Seed database uji");

// 2. Jalankan server produksi terhadap database uji.
console.log(`\n▶ Menjalankan server di ${BASE}`);
const server = spawn(process.execPath, [path.join(root, "node_modules", "next", "dist", "bin", "next"), "start", "-p", PORT], {
  cwd: root,
  env: testEnv,
  stdio: "ignore",
});
const stop = () => server.kill();
process.on("exit", stop);

let ready = false;
for (let i = 0; i < 60 && !ready; i++) {
  try {
    ready = (await fetch(`${BASE}/api/health`)).ok;
  } catch {
    /* belum siap */
  }
  if (!ready) await new Promise((r) => setTimeout(r, 500));
}
if (!ready) {
  stop();
  throw new Error(`Server tidak siap di ${BASE} (port sudah dipakai?).`);
}

// 3. Jalankan uji per fase secara berurutan (tiap fase memakai data dari fase sebelumnya).
const from = Number(process.argv[2] ?? 0);
const summary = [];
for (const phase of PHASES) {
  const show = phase >= from;
  if (show) console.log(`\n===== FASE ${phase} =====`);
  const r = spawnSync(process.execPath, [path.join(root, "e2e", `fase${phase}.mjs`), BASE, testEnv.SEED_OWNER_EMAIL, testEnv.SEED_OWNER_PASSWORD], {
    cwd: path.join(root, "e2e"),
    env: testEnv,
    encoding: "utf8",
  });
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  if (show) process.stdout.write(out);
  const m = out.match(/(\d+)\/(\d+) lolos/);
  summary.push({ fase: phase, hasil: m ? `${m[1]}/${m[2]}` : "error", ok: r.status === 0 });
}
stop();

console.log("\nRingkasan:");
console.table(summary.map(({ fase, hasil, ok }) => ({ fase, hasil, status: ok ? "✅" : "❌" })));
process.exitCode = summary.every((s) => s.ok) ? 0 : 1;
