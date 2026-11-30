#!/usr/bin/env node
/**
 * Targeted, idempotent sync of MySQL payments for a specific date (YYYY-MM-DD, WIB)
 * into Prisma SQLite (`sisma_new`) without touching existing transactions or student data.
 *
 * Usage:
 *   node scripts/sync-mysql-by-date.mjs --date=2026-11-26 --php-config=/var/www/sisma/config/koneksi.php
 *   node scripts/sync-mysql-by-date.mjs --date=2026-11-26 --php-config=/var/www/sisma/config/koneksi.php --dry-run
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { PrismaClient } from "@prisma/client";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const args = {};
  for (const arg of argv.slice(2)) {
    if (arg.startsWith("--")) {
      const [k, v] = arg.slice(2).split("=");
      args[k] = v ?? true;
    }
  }
  return args;
}

function loadPhpConfig(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`PHP config file not found: ${filePath}`);
  }
  const content = fs.readFileSync(filePath, "utf8");
  const extract = (varName) => {
    const re = new RegExp(`\\$${varName}\\s*=\\s*["']([^"']*)["']\\s*;`);
    const m = content.match(re);
    return m ? m[1] : undefined;
  };
  return {
    host: extract("server") || "127.0.0.1",
    user: extract("username"),
    password: extract("password") ?? "",
    database: extract("database"),
  };
}

function getMysqlConfig(args) {
  if (args["php-config"]) {
    const phpCfg = loadPhpConfig(String(args["php-config"]));
    return {
      host: process.env.MYSQL_HOST || (phpCfg.host === "localhost" ? "127.0.0.1" : phpCfg.host),
      user: process.env.MYSQL_USER || phpCfg.user,
      password: process.env.MYSQL_PASSWORD ?? phpCfg.password,
      database: process.env.MYSQL_DATABASE || phpCfg.database,
    };
  }
  return {
    host: process.env.MYSQL_HOST || "127.0.0.1",
    user: process.env.MYSQL_USER || "sisma",
    password: process.env.MYSQL_PASSWORD || "",
    database: process.env.MYSQL_DATABASE || "sisma",
  };
}

function parseWibMysqlDate(val) {
  if (!val) return new Date();
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val;
  const s = String(val).trim();
  // MySQL DATETIME strings without timezone are in Asia/Jakarta (+07:00)
  const iso = s.includes("T") ? s : `${s.replace(" ", "T")}+07:00`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function backupSqliteDb(targetDate) {
  const dbPath = path.join(ROOT_DIR, "prisma", "dev.db");
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Target SQLite DB not found: ${dbPath}`);
  }
  const backupDir = path.join(ROOT_DIR, "prisma", "backups");
  fs.mkdirSync(backupDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const bakPath = path.join(backupDir, `dev.db.pre_sync_${targetDate}_${ts}.bak`);
  fs.copyFileSync(dbPath, bakPath);
  console.log(`✅ Backup SQLite dibuat: ${bakPath}`);
}

async function main() {
  const args = parseArgs(process.argv);
  const targetDate = String(args.date || "").trim();
  const dryRun = Boolean(args["dry-run"]);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    throw new Error("Wajib sertakan --date=YYYY-MM-DD (contoh: --date=2026-11-26)");
  }

  const cfg = getMysqlConfig(args);
  if (!cfg.user || !cfg.database) {
    throw new Error("Konfigurasi MySQL tidak lengkap.");
  }

  if (!dryRun) {
    backupSqliteDb(targetDate);
  } else {
    console.log("ℹ️  DRY RUN MODE: tidak ada perubahan yang ditulis ke SQLite.");
  }

  const mysqlConn = await mysql.createConnection({
    host: cfg.host,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    dateStrings: true,
    charset: "utf8mb4",
  });
  const prisma = new PrismaClient();

  try {
    const adminUser =
      (await prisma.user.findFirst({ where: { level: "admin" }, orderBy: { id: "asc" } })) ||
      (await prisma.user.findFirst({ orderBy: { id: "asc" } }));
    const defaultUserId = adminUser?.id || 1;

    const [bulanRows] = await mysqlConn.query("SELECT idBulan, urutan FROM bulan");
    const bulanOrderMap = new Map(bulanRows.map((b) => [String(b.idBulan), Number(b.urutan)]));

    const [bulananRows] = await mysqlConn.query(
      `SELECT tb.*, s.nmSiswa
       FROM tagihan_bulanan tb
       LEFT JOIN siswa s ON s.idSiswa = tb.idSiswa
       WHERE tb.statusBayar = '1' AND DATE(tb.tglBayar) = ?
       ORDER BY tb.tglBayar ASC`,
      [targetDate]
    );

    const [bebasRows] = await mysqlConn.query(
      `SELECT tbb.*, tb.idJenisBayar, tb.idSiswa, tb.totalTagihan
       FROM tagihan_bebas_bayar tbb
       INNER JOIN tagihan_bebas tb ON tb.idTagihanBebas = tbb.idTagihanBebas
       WHERE DATE(tbb.tglBayar) = ?
       ORDER BY tbb.tglBayar ASC`,
      [targetDate]
    );

    console.log(`🔎 Ditemukan di MySQL (${targetDate}): ${bulananRows.length} bulanan, ${bebasRows.length} bebas`);

    let syncedBulanan = 0;
    let skippedBulanan = 0;

    for (const r of bulananRows) {
      const urutan = bulanOrderMap.get(String(r.idBulan));
      let target = await prisma.tagihanBulanan.findUnique({
        where: { id: r.idTagihanBulanan },
        include: { pembayaranBulanan: true, siswa: true },
      });

      if (!target && urutan) {
        target = await prisma.tagihanBulanan.findFirst({
          where: {
            idJenisPembayaran: r.idJenisBayar,
            idSiswa: r.idSiswa,
            urutanBulan: urutan,
          },
          include: { pembayaranBulanan: true, siswa: true },
        });
      }

      if (!target) {
        console.warn(`⚠️  TagihanBulanan id=${r.idTagihanBulanan} (siswa=${r.nmSiswa}) tidak ditemukan di SQLite, dilewati.`);
        skippedBulanan += 1;
        continue;
      }

      if (target.statusBayar === "LUNAS" && target.pembayaranBulanan.length > 0) {
        skippedBulanan += 1;
        continue;
      }

      const tglBayar = parseWibMysqlDate(r.tglBayar || r.tglUpdate);
      const jumlahBayar = Number(r.jumlahBayar || target.tarif || 0);
      let noRef = String(r.inv || "").trim() || `SYNC-SPP-${r.idTagihanBulanan}`;
      const existingRef = await prisma.pembayaranBulanan.findUnique({ where: { noRef } });
      if (existingRef) {
        noRef = `SYNC-SPP-${r.idTagihanBulanan}-${Date.now()}`;
      }

      console.log(
        `  + [BULANAN] ${target.siswa.namaSiswa} | ${target.bulan} | Rp ${jumlahBayar.toLocaleString("id-ID")} | ${tglBayar.toISOString()} | ref=${noRef}`
      );

      if (!dryRun) {
        await prisma.$transaction(async (tx) => {
          await tx.tagihanBulanan.update({
            where: { id: target.id },
            data: { statusBayar: "LUNAS" },
          });
          if (target.pembayaranBulanan.length === 0) {
            await tx.pembayaranBulanan.create({
              data: {
                idTagihanBulanan: target.id,
                tglBayar,
                jumlahBayar,
                idUser: defaultUserId,
                noRef,
              },
            });
          }
        });
      }
      syncedBulanan += 1;
    }

    let syncedBebas = 0;
    let skippedBebas = 0;

    for (const b of bebasRows) {
      const noRef = `SYNC-BBS-${b.idTagihanBebasBayar}`;
      const existingRef = await prisma.pembayaranBebas.findUnique({ where: { noRef } });
      const legacyRef = await prisma.pembayaranBebas.findUnique({ where: { noRef: `MIG-BBS-${b.idTagihanBebasBayar}` } });
      if (existingRef || legacyRef) {
        skippedBebas += 1;
        continue;
      }

      const targetBebas = await prisma.tagihanBebas.findUnique({
        where: { id: b.idTagihanBebas },
      });
      if (!targetBebas) {
        skippedBebas += 1;
        continue;
      }

      const tglBayar = parseWibMysqlDate(b.tglBayar);
      const jumlahBayar = Number(b.jumlahBayar || 0);

      if (!dryRun) {
        await prisma.$transaction(async (tx) => {
          await tx.pembayaranBebas.create({
            data: {
              idTagihanBebas: targetBebas.id,
              tglBayar,
              jumlahBayar,
              keterangan: b.ketBayar ? String(b.ketBayar).trim() : null,
              idUser: defaultUserId,
              noRef,
            },
          });
          const agg = await tx.pembayaranBebas.aggregate({
            where: { idTagihanBebas: targetBebas.id },
            _sum: { jumlahBayar: true },
          });
          const terbayar = Number(agg._sum.jumlahBayar || 0);
          await tx.tagihanBebas.update({
            where: { id: targetBebas.id },
            data: {
              terbayar,
              statusBayar: terbayar >= targetBebas.totalTagihan && targetBebas.totalTagihan > 0 ? "LUNAS" : "BELUM_LUNAS",
            },
          });
        });
      }
      syncedBebas += 1;
    }

    console.log(
      `\n🎉 Selesai! Bulanan: +${syncedBulanan} disinkron (${skippedBulanan} sudah ada/dilewati) | Bebas: +${syncedBebas} disinkron (${skippedBebas} dilewati).`
    );
  } finally {
    await mysqlConn.end();
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("❌ Sync gagal:", err);
  process.exit(1);
});
