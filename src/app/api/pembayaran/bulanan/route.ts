import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getWibDateStr, resolveWibPaymentDate } from '@/lib/date';
import { getSessionFromCookies } from '@/lib/session';
import { withApiLogging } from '@/lib/api-logger';

async function handlePost(request: Request) {
  try {
    const body = await request.json();
    const { ids, idUser, tglBayar } = body; // array of tagihanBulanan ids or single id + optional backdate YYYY-MM-DD

    const tagihanIds: number[] = Array.isArray(ids) ? ids : [body.idTagihanBulanan];

    if (!tagihanIds.length || !tagihanIds[0]) {
      return NextResponse.json({ error: 'Tagihan bulanan tidak valid' }, { status: 400 });
    }

    const paymentDate = resolveWibPaymentDate(tglBayar);

    // Find active operator from session or fallback
    let userId = idUser;
    if (!userId) {
      const session = getSessionFromCookies();
      if (session?.id) {
        userId = session.id;
      } else {
        const defaultUser = await prisma.user.findFirst({ where: { level: 'bendahara' } });
        userId = defaultUser?.id || 1;
      }
    }

    const processedPayments = [];

    for (const tagihanId of tagihanIds) {
      const tagihan = await prisma.tagihanBulanan.findUnique({
        where: { id: tagihanId },
        include: {
          siswa: { include: { kelas: true } },
          jenisPembayaran: { include: { posBayar: true } },
        },
      });

      if (!tagihan) continue;

      if (tagihan.statusBayar === 'LUNAS') {
        continue;
      }

      // Generate Ref Number (GMT+7 date, safe student identifier without null)
      const dateStr = getWibDateStr(paymentDate);
      const randomSuffix = Math.floor(1000 + Math.random() * 9000);
      const studentCode = tagihan.siswa.nis || tagihan.siswa.nisn || `ID${tagihan.siswa.id}`;
      const noRef = `SYR-${dateStr}${randomSuffix}-${studentCode}`;

      // Atomic transaction: update TagihanBulanan + create PembayaranBulanan + create Kas
      const pembayaran = await prisma.$transaction(async (tx) => {
        await tx.tagihanBulanan.update({
          where: { id: tagihanId },
          data: { statusBayar: 'LUNAS' },
        });

        const pb = await tx.pembayaranBulanan.create({
          data: {
            idTagihanBulanan: tagihanId,
            tglBayar: paymentDate,
            jumlahBayar: tagihan.tarif,
            idUser: userId,
            noRef,
          },
        });

        await tx.kas.create({
          data: {
            tgl: paymentDate,
            uraian: `Pembayaran ${tagihan.jenisPembayaran.posBayar.namaPosBayar} Bulan ${tagihan.bulan} a.n ${tagihan.siswa.namaSiswa} (${studentCode})`,
            pemasukan: tagihan.tarif,
            pengeluaran: 0,
            jenis: 'masuk',
            idUser: userId,
            idPosBayar: tagihan.jenisPembayaran.idPosBayar,
          },
        });

        return pb;
      });

      processedPayments.push({
        pembayaran,
        noRef,
        bulan: tagihan.bulan,
        tarif: tagihan.tarif,
        siswa: tagihan.siswa,
        posBayar: tagihan.jenisPembayaran.posBayar.namaPosBayar,
      });
    }

    return NextResponse.json({ success: true, processedPayments });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export const POST = withApiLogging(handlePost, 'PAY_BULANAN');
