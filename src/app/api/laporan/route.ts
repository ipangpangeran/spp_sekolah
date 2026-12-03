import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { withApiLogging } from '@/lib/api-logger';
import { buildWibDateRange } from '@/lib/date';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

async function handleGet(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') || 'kelas'; // 'kelas' | 'tunggakan' | 'rekap'
    const idKelas = searchParams.get('idKelas');
    const bulan = searchParams.get('bulan')?.trim() || '';
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');

    if (type === 'kelas') {
      const classId = idKelas ? parseInt(idKelas) : undefined;
      const siswaList = await prisma.siswa.findMany({
        where: {
          statusSiswa: 'AKTIF',
          ...(classId ? { idKelas: classId } : {}),
        },
        include: {
          kelas: true,
          tagihanBulanan: {
            orderBy: { urutanBulan: 'asc' },
            include: { pembayaranBulanan: true },
          },
        },
        orderBy: [{ idKelas: 'asc' }, { namaSiswa: 'asc' }],
      });

      return NextResponse.json({ siswaList });
    }

    if (type === 'tunggakan') {
      const classId = idKelas ? parseInt(idKelas) : undefined;
      const bulananFilter = bulan
        ? { statusBayar: 'BELUM_BAYAR', bulan }
        : { statusBayar: 'BELUM_BAYAR' };

      const siswaTunggakan = await prisma.siswa.findMany({
        where: {
          statusSiswa: 'AKTIF',
          ...(classId ? { idKelas: classId } : {}),
          ...(bulan
            ? { tagihanBulanan: { some: bulananFilter } }
            : {
                OR: [
                  { tagihanBulanan: { some: { statusBayar: 'BELUM_BAYAR' } } },
                  { tagihanBebas: { some: { statusBayar: 'BELUM_LUNAS' } } },
                ],
              }),
        },
        include: {
          kelas: true,
          tagihanBulanan: {
            where: bulananFilter,
            orderBy: { urutanBulan: 'asc' },
          },
          tagihanBebas: {
            where: { statusBayar: 'BELUM_LUNAS' },
            include: { jenisPembayaran: { include: { posBayar: true } } },
          },
        },
        orderBy: [{ idKelas: 'asc' }, { namaSiswa: 'asc' }],
      });

      const report = siswaTunggakan.map((s) => {
        const totalUnpaidSpp = s.tagihanBulanan.reduce((sum, t) => sum + t.tarif, 0);
        const totalUnpaidBebas = bulan
          ? 0
          : s.tagihanBebas.reduce((sum, t) => sum + (t.totalTagihan - t.terbayar), 0);
        return {
          id: s.id,
          nis: s.nis || '-',
          nisn: s.nisn || '-',
          namaSiswa: s.namaSiswa,
          kelas: s.kelas?.namaKelas || '-',
          hpOrtu: s.hpOrtu,
          unpaidMonths: s.tagihanBulanan.map((t) => t.bulan),
          unpaidBebas: bulan
            ? []
            : s.tagihanBebas.map((t) => `${t.jenisPembayaran.posBayar.namaPosBayar} (Sisa: Rp ${(t.totalTagihan - t.terbayar).toLocaleString('id-ID')})`),
          totalTunggakan: totalUnpaidSpp + totalUnpaidBebas,
        };
      });

      return NextResponse.json({ report });
    }

    if (type === 'harian') {
      const sDate = startDate || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
      const eDate = endDate || sDate;
      const range = buildWibDateRange('custom', sDate, eDate);

      const [bulananList, bebasList] = await Promise.all([
        prisma.pembayaranBulanan.findMany({
          where: range ? { tglBayar: range } : undefined,
          include: {
            user: true,
            tagihanBulanan: {
              include: {
                siswa: { include: { kelas: true } },
                jenisPembayaran: { include: { posBayar: true } },
              },
            },
          },
          orderBy: { tglBayar: 'desc' },
        }),
        prisma.pembayaranBebas.findMany({
          where: range ? { tglBayar: range } : undefined,
          include: {
            user: true,
            tagihanBebas: {
              include: {
                siswa: { include: { kelas: true } },
                jenisPembayaran: { include: { posBayar: true } },
              },
            },
          },
          orderBy: { tglBayar: 'desc' },
        }),
      ]);

      const items = [
        ...bulananList.map((b) => ({
          id: `pb-${b.id}`,
          namaSiswa: b.tagihanBulanan.siswa.namaSiswa,
          nis: b.tagihanBulanan.siswa.nis || '-',
          kelas: b.tagihanBulanan.siswa.kelas?.namaKelas || '-',
          tipePembayaran: 'Bulanan',
          jenisPembayaran: `${b.tagihanBulanan.jenisPembayaran?.posBayar?.namaPosBayar || 'SPP'} / ${b.tagihanBulanan.bulan}`,
          tglBayar: b.tglBayar,
          jumlahBayar: b.jumlahBayar,
          status: 'Lunas',
          noRef: b.noRef,
          petugas: b.user?.namaLengkap || 'System',
        })),
        ...bebasList.map((b) => ({
          id: `pbb-${b.id}`,
          namaSiswa: b.tagihanBebas.siswa.namaSiswa,
          nis: b.tagihanBebas.siswa.nis || '-',
          kelas: b.tagihanBebas.siswa.kelas?.namaKelas || '-',
          tipePembayaran: 'Bebas',
          jenisPembayaran: `${b.tagihanBebas.jenisPembayaran?.posBayar?.namaPosBayar || 'Bebas'}${b.keterangan ? ` (${b.keterangan})` : ''}`,
          tglBayar: b.tglBayar,
          jumlahBayar: b.jumlahBayar,
          status: b.tagihanBebas.statusBayar === 'LUNAS' ? 'Lunas' : 'Cicilan',
          noRef: b.noRef,
          petugas: b.user?.namaLengkap || 'System',
        })),
      ].sort((a, b) => new Date(b.tglBayar).getTime() - new Date(a.tglBayar).getTime());

      const totalPemasukan = items.reduce((sum, item) => sum + Number(item.jumlahBayar || 0), 0);

      return NextResponse.json({
        startDate: sDate,
        endDate: eDate,
        items,
        totalTransaksi: items.length,
        totalPemasukan,
      });
    }

    if (type === 'rekap') {
      const dateFilter: any = {};
      if (startDate || endDate) {
        dateFilter.tglBayar = {};
        if (startDate) dateFilter.tglBayar.gte = new Date(startDate);
        if (endDate) dateFilter.tglBayar.lte = new Date(endDate + 'T23:59:59');
      }

      const dateFilterKas: any = {};
      if (startDate || endDate) {
        dateFilterKas.tgl = {};
        if (startDate) dateFilterKas.tgl.gte = new Date(startDate);
        if (endDate) dateFilterKas.tgl.lte = new Date(endDate + 'T23:59:59');
      }

      // Sum SPP Bulanan
      const sppSum = await prisma.pembayaranBulanan.aggregate({
        where: dateFilter,
        _sum: { jumlahBayar: true },
        _count: true,
      });

      // Sum Bebas
      const bebasSum = await prisma.pembayaranBebas.aggregate({
        where: dateFilter,
        _sum: { jumlahBayar: true },
        _count: true,
      });

      // Kas entries
      const kasEntries = await prisma.kas.findMany({
        where: dateFilterKas,
        include: { posBayar: true, user: true },
        orderBy: { tgl: 'desc' },
      });

      const totalKasPemasukan = kasEntries.filter((k) => k.jenis === 'masuk').reduce((s, k) => s + k.pemasukan, 0);
      const totalPengeluaran = kasEntries.filter((k) => k.jenis === 'keluar').reduce((s, k) => s + k.pengeluaran, 0);

      const totalSppPemasukan = sppSum._sum.jumlahBayar || 0;
      const totalBebasPemasukan = bebasSum._sum.jumlahBayar || 0;

      const totalPemasukan = totalSppPemasukan + totalBebasPemasukan + totalKasPemasukan;

      return NextResponse.json({
        kasEntries,
        totalSppPemasukan,
        totalBebasPemasukan,
        totalKasPemasukan,
        totalPemasukan,
        totalPengeluaran,
        saldoNet: totalPemasukan - totalPengeluaran,
      });
    }

    return NextResponse.json({ error: 'Tipe laporan tidak valid' }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export const GET = withApiLogging(handleGet);
