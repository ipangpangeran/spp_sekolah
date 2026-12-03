import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getWibDateStr, resolveWibPaymentDate } from '@/lib/date';
import { getSessionFromCookies } from '@/lib/session';
import { withApiLogging } from '@/lib/api-logger';

async function handlePost(request: Request) {
  try {
    const body = await request.json();
    const { idTagihanBebas, jumlahBayar, keterangan, idUser, tglBayar } = body;

    const amount = parseFloat(jumlahBayar);
    if (!idTagihanBebas || isNaN(amount) || amount <= 0) {
      return NextResponse.json({ error: 'Jumlah pembayaran tidak valid' }, { status: 400 });
    }

    const paymentDate = resolveWibPaymentDate(tglBayar);

    const tagihan = await prisma.tagihanBebas.findUnique({
      where: { id: idTagihanBebas },
      include: {
        siswa: { include: { kelas: true } },
        jenisPembayaran: { include: { posBayar: true } },
      },
    });

    if (!tagihan) {
      return NextResponse.json({ error: 'Tagihan tidak ditemukan' }, { status: 404 });
    }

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

    const newTerbayar = tagihan.terbayar + amount;
    const isLunas = newTerbayar >= tagihan.totalTagihan;

    const dateStr = getWibDateStr(paymentDate);
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const studentCode = tagihan.siswa.nis || tagihan.siswa.nisn || `ID${tagihan.siswa.id}`;
    const noRef = `GBB-${dateStr}${randomSuffix}-${studentCode}`;

    const pembayaran = await prisma.$transaction(async (tx) => {
      await tx.tagihanBebas.update({
        where: { id: idTagihanBebas },
        data: {
          terbayar: newTerbayar,
          statusBayar: isLunas ? 'LUNAS' : 'BELUM_LUNAS',
        },
      });

      const pb = await tx.pembayaranBebas.create({
        data: {
          idTagihanBebas,
          tglBayar: paymentDate,
          jumlahBayar: amount,
          keterangan: keterangan || `Pembayaran ${tagihan.jenisPembayaran.posBayar.namaPosBayar}`,
          idUser: userId,
          noRef,
        },
      });

      await tx.kas.create({
        data: {
          tgl: paymentDate,
          uraian: `Pembayaran ${tagihan.jenisPembayaran.posBayar.namaPosBayar} a.n ${tagihan.siswa.namaSiswa} (${studentCode}) - ${keterangan || 'Cicilan'}`,
          pemasukan: amount,
          pengeluaran: 0,
          jenis: 'masuk',
          idUser: userId,
          idPosBayar: tagihan.jenisPembayaran.idPosBayar,
        },
      });

      return pb;
    });

    return NextResponse.json({
      success: true,
      pembayaran,
      noRef,
      terbayar: newTerbayar,
      remaining: Math.max(0, tagihan.totalTagihan - newTerbayar),
      isLunas,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export const POST = withApiLogging(handlePost, 'PAY_BEBAS');
