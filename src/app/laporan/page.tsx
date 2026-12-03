'use client';

import React, { useState, useEffect } from 'react';
import {
  FileSpreadsheet,
  Printer,
  Filter,
  Calendar,
} from 'lucide-react';
import * as XLSX from 'xlsx';

export default function LaporanKeuanganPage() {
  const todayWib = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  const [activeTab, setActiveTab] = useState<'kelas' | 'tunggakan' | 'rekap' | 'harian'>('kelas');
  const [kelasList, setKelasList] = useState<any[]>([]);
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [startDate, setStartDate] = useState(todayWib);
  const [endDate, setEndDate] = useState(todayWib);

  const MONTHS = [
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  ];

  const [reportData, setReportData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/master/kelas')
      .then((res) => res.json())
      .then((data) => {
        setKelasList(data.kelasList || []);
        setSelectedClass('');
      })
      .catch((e) => console.error(e));
  }, []);

  const loadReport = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        type: activeTab,
        idKelas: selectedClass,
      });
      if (activeTab === 'tunggakan' && selectedMonth) {
        params.set('bulan', selectedMonth);
      }
      if (activeTab === 'harian') {
        params.set('startDate', startDate);
        params.set('endDate', endDate || startDate);
      }
      const res = await fetch(`/api/laporan?${params.toString()}`);
      const data = await res.json();
      setReportData(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, [activeTab, selectedClass, selectedMonth]);

  const handleExportExcel = () => {
    let exportRows: any[] = [];

    if (activeTab === 'tunggakan' && reportData?.report) {
      exportRows = reportData.report.map((r: any) => ({
        NIS: r.nis || '-',
        NISN: r.nisn || '-',
        'Nama Siswa': r.namaSiswa,
        Kelas: r.kelas,
        'Bulan Tunggakan SPP': r.unpaidMonths?.join(', ') || '-',
        'Sisa Fee Bebas': r.unpaidBebas?.join(', ') || '-',
        'Total Tunggakan (Rp)': r.totalTunggakan,
        'HP Ortu / WA': r.hpOrtu || '-',
      }));
    } else if (activeTab === 'kelas' && reportData?.siswaList) {
      exportRows = reportData.siswaList.map((s: any) => {
        const monthsPaid = s.tagihanBulanan?.filter((t: any) => t.statusBayar === 'LUNAS').map((t: any) => t.bulan).join(', ');
        return {
          NIS: s.nis || '-',
          NISN: s.nisn || '-',
          'Nama Siswa': s.namaSiswa,
          Kelas: s.kelas?.namaKelas || '-',
          'Bulan Lunas': monthsPaid || 'Belum ada',
        };
      });
    } else if (activeTab === 'harian' && reportData?.items) {
      exportRows = reportData.items.map((it: any, idx: number) => ({
        No: idx + 1,
        'Nama Siswa': it.namaSiswa,
        NIS: it.nis,
        Kelas: it.kelas,
        'Tipe Pembayaran': it.tipePembayaran,
        'Jenis Pembayaran': it.jenisPembayaran,
        'Tgl Bayar': new Date(it.tglBayar).toLocaleString('id-ID', {
          timeZone: 'Asia/Jakarta',
          dateStyle: 'medium',
          timeStyle: 'short',
        }),
        'Jumlah (Rp)': it.jumlahBayar,
        Status: it.status,
      }));
    } else if (activeTab === 'rekap' && reportData?.kasEntries) {
      exportRows = reportData.kasEntries.map((k: any) => ({
        Tanggal: new Date(k.tgl).toLocaleDateString('id-ID'),
        Uraian: k.uraian,
        Jenis: k.jenis === 'masuk' ? 'Pemasukan' : 'Pengeluaran',
        Pemasukan: k.pemasukan,
        Pengeluaran: k.pengeluaran,
      }));
    }

    let classLabel = 'Semua_Kelas';
    if (selectedClass) {
      const kObj = kelasList.find((k) => k.id === parseInt(selectedClass));
      if (kObj) {
        classLabel = kObj.namaKelas.replace(/[^a-zA-Z0-9]/g, '_').replace(/_+/g, '_');
      }
    }

    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, `Laporan_${activeTab}`);
    XLSX.writeFile(workbook, `Laporan_Keuangan_${classLabel}_${activeTab}.xlsx`);
  };

  const formatRp = (n: number) =>
    new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n || 0);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header Bar */}
      <div className="bg-card p-5 rounded-2xl border border-line shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-brand" />
            <h1 className="text-xl font-bold text-slate-800 m-0">
              Laporan Keuangan &amp; Rekapitulasi SPP
            </h1>
          </div>
          <p className="text-xs text-slate-500 m-0 mt-0.5">
            Export laporan rekap per kelas, laporan tunggakan siswa, dan rekap penerimaan kas.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleExportExcel}
            className="bg-sage hover:bg-sage-hover text-white text-xs font-bold px-4 py-2 rounded-xl shadow-sm flex items-center gap-1.5 transition-all"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Download Excel (.xlsx)</span>
          </button>
          <button
            onClick={() => window.print()}
            className="bg-subtle hover:bg-[#e2e8f2] border border-line text-slate-700 text-xs font-semibold px-4 py-2 rounded-xl flex items-center gap-1.5 transition-all"
          >
            <Printer className="w-4 h-4 text-brand" />
            <span>Cetak PDF</span>
          </button>
        </div>
      </div>

      {/* Report Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line pb-2.5">
        <button
          onClick={() => setActiveTab('kelas')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'kelas'
              ? 'bg-brand text-white shadow-sm'
              : 'bg-card text-slate-600 border border-line hover:bg-subtle'
          }`}
        >
          Laporan SPP Per Kelas
        </button>
        <button
          onClick={() => setActiveTab('tunggakan')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'tunggakan'
              ? 'bg-brand text-white shadow-sm'
              : 'bg-card text-slate-600 border border-line hover:bg-subtle'
          }`}
        >
          Laporan Tunggakan Siswa
        </button>
        <button
          onClick={() => setActiveTab('rekap')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'rekap'
              ? 'bg-brand text-white shadow-sm'
              : 'bg-card text-slate-600 border border-line hover:bg-subtle'
          }`}
        >
          Rekap Kas &amp; Total Pemasukan
        </button>
        <button
          onClick={() => setActiveTab('harian')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'harian'
              ? 'bg-brand text-white shadow-sm'
              : 'bg-card text-slate-600 border border-line hover:bg-subtle'
          }`}
        >
          Lap. Keuangan Perhari
        </button>
      </div>

      {/* Filter Select */}
      {(activeTab === 'kelas' || activeTab === 'tunggakan') && (
        <div className="bg-card p-4 rounded-xl border border-line shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-wrap items-center gap-4 no-print">
          <div className="flex items-center gap-2.5">
            <Filter className="w-4 h-4 text-slate-400" />
            <span className="text-xs font-semibold text-slate-600">Pilih Kelas:</span>
            <select
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="py-1.5 px-3 bg-subtle border border-line rounded-xl text-xs text-slate-800 focus:outline-none focus:border-brand"
            >
              <option value="">Semua Kelas Rombel</option>
              {kelasList.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.namaKelas}
                </option>
              ))}
            </select>
          </div>

          {activeTab === 'tunggakan' && (
            <div className="flex items-center gap-2.5">
              <Calendar className="w-4 h-4 text-slate-400" />
              <span className="text-xs font-semibold text-slate-600">Pilih Bulan:</span>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="py-1.5 px-3 bg-subtle border border-line rounded-xl text-xs text-slate-800 focus:outline-none focus:border-brand"
              >
                <option value="">Semua Bulan</option>
                {MONTHS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Filter Tanggal untuk Lap. Keuangan Perhari */}
      {activeTab === 'harian' && (
        <div className="bg-card p-4 rounded-xl border border-line shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-wrap items-center gap-3 no-print">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            <Calendar className="w-4 h-4 text-brand" />
            <span>Pilih Tanggal:</span>
          </div>
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              const val = e.target.value;
              setStartDate(val);
              if (!endDate || endDate < val) setEndDate(val);
            }}
            className="py-1.5 px-3 bg-subtle border border-line rounded-xl text-xs text-slate-800 focus:outline-none focus:bg-card focus:border-brand"
          />
          <span className="text-xs text-slate-400">s/d</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="py-1.5 px-3 bg-subtle border border-line rounded-xl text-xs text-slate-800 focus:outline-none focus:bg-card focus:border-brand"
          />
          <button
            type="button"
            onClick={loadReport}
            className="bg-brand hover:bg-brand-hover text-white text-xs font-bold px-4 py-1.5 rounded-xl transition-all"
          >
            Proses
          </button>
        </div>
      )}

      {/* Printable Area with Kop Surat */}
      <div className="bg-card p-6 rounded-2xl border border-line shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4 printable-area">
        <div className="hidden print:block text-center border-b-2 border-slate-800 pb-4 mb-4">
          <h2 className="text-lg font-bold uppercase m-0">SMA SWASTA PERSIAPAN STABAT</h2>
          <p className="text-xs m-0">Jl. HIB Tembeleng, Kec. Stabat, Kab. Langkat | NPSN: 10201322</p>
          <p className="text-xs font-bold m-0 mt-1 uppercase">LAPORAN KEUANGAN SEKOLAH</p>
        </div>

        {loading && (
          <div className="p-8 text-center text-xs text-slate-500">Memuat data laporan...</div>
        )}

        {/* TAB 1: Matriks Per Kelas */}
        {!loading && activeTab === 'kelas' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-subtle text-slate-600 font-bold border-b border-line">
                <tr>
                  <th className="p-2.5">NIS</th>
                  <th className="p-2.5">NISN</th>
                  <th className="p-2.5">Nama Siswa</th>
                  <th className="p-2.5">Kelas</th>
                  <th className="p-2.5 text-center">Jul</th>
                  <th className="p-2.5 text-center">Agu</th>
                  <th className="p-2.5 text-center">Sep</th>
                  <th className="p-2.5 text-center">Okt</th>
                  <th className="p-2.5 text-center">Nov</th>
                  <th className="p-2.5 text-center">Des</th>
                  <th className="p-2.5 text-center">Jan</th>
                  <th className="p-2.5 text-center">Feb</th>
                  <th className="p-2.5 text-center">Mar</th>
                  <th className="p-2.5 text-center">Apr</th>
                  <th className="p-2.5 text-center">Mei</th>
                  <th className="p-2.5 text-center">Jun</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {reportData?.siswaList?.map((s: any) => {
                  const bMap: any = {};
                  s.tagihanBulanan?.forEach((t: any) => {
                    bMap[t.bulan] = t.statusBayar === 'LUNAS';
                  });

                  const bulanList = ['Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni'];

                  return (
                    <tr key={s.id} className="hover:bg-subtle/70">
                      <td className="p-2.5 font-mono text-slate-700">{s.nis || '-'}</td>
                      <td className="p-2.5 font-mono text-slate-500">{s.nisn || '-'}</td>
                      <td className="p-2.5 font-bold text-slate-800">{s.namaSiswa}</td>
                      <td className="p-2.5 font-medium text-slate-500">{s.kelas?.namaKelas || '-'}</td>
                      {bulanList.map((b) => (
                        <td key={b} className="p-2.5 text-center">
                          {bMap[b] ? (
                            <span className="inline-block w-4 h-4 rounded-full bg-sage text-white font-bold text-[10px] leading-4">
                              ✓
                            </span>
                          ) : (
                            <span className="text-slate-300">•</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 2: Tunggakan */}
        {!loading && activeTab === 'tunggakan' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-subtle text-slate-600 font-bold border-b border-line">
                <tr>
                  <th className="p-3">NIS</th>
                  <th className="p-3">NISN</th>
                  <th className="p-3">Nama Siswa</th>
                  <th className="p-3">Kelas</th>
                  <th className="p-3">Bulan SPP Menunggak</th>
                  <th className="p-3">Total Tunggakan (Rp)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {reportData?.report?.map((r: any) => (
                  <tr key={r.id} className="hover:bg-subtle/70">
                    <td className="p-3 font-mono font-bold text-brand">{r.nis || '-'}</td>
                    <td className="p-3 font-mono text-slate-500">{r.nisn || '-'}</td>
                    <td className="p-3 font-bold text-slate-800">{r.namaSiswa}</td>
                    <td className="p-3 font-medium text-slate-600">{r.kelas}</td>
                    <td className="p-3 font-medium text-brick-text">
                      {r.unpaidMonths?.join(', ') || 'Lunas SPP'}
                    </td>
                    <td className="p-3 font-mono font-bold text-brick">{formatRp(r.totalTunggakan)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 3: Rekap Kas & Total Pemasukan */}
        {!loading && activeTab === 'rekap' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-5 bg-brand-soft/65 rounded-2xl border border-brand-border">
                <span className="text-xs text-brand-text font-semibold block">Total Pemasukan SPP Bulanan</span>
                <span className="text-xl font-bold font-mono text-slate-800 mt-1 block">
                  {formatRp(reportData?.totalSppPemasukan || 0)}
                </span>
              </div>
              <div className="p-5 bg-sage-soft/75 rounded-2xl border border-sage-border">
                <span className="text-xs text-sage-text font-semibold block">Total Kas &amp; Penerimaan Lain</span>
                <span className="text-xl font-bold font-mono text-slate-800 mt-1 block">
                  {formatRp(reportData?.totalKasPemasukan || 0)}
                </span>
              </div>
              <div className="p-5 bg-surface-container text-on-surface rounded-lg border border-line-strong">
                <span className="text-xs text-primary font-semibold block">Total Akumulasi Pemasukan Keuangan</span>
                <span className="text-2xl font-bold font-mono text-brand-text mt-0.5 block">
                  {formatRp(reportData?.totalPemasukan || 0)}
                </span>
              </div>
            </div>

            {reportData?.kasEntries?.length > 0 && (
              <div className="overflow-x-auto">
                <h3 className="text-sm font-bold text-slate-800 mb-2">Rincian Catatan Buku Kas</h3>
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-subtle text-slate-600 font-bold border-b border-line">
                    <tr>
                      <th className="p-3">Tanggal</th>
                      <th className="p-3">Uraian / Keterangan</th>
                      <th className="p-3">Jenis</th>
                      <th className="p-3">Jumlah (Rp)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/70">
                    {reportData.kasEntries.map((k: any) => (
                      <tr key={k.id} className="hover:bg-subtle/70">
                        <td className="p-3 font-mono text-slate-500">{new Date(k.tgl).toLocaleDateString('id-ID')}</td>
                        <td className="p-3 font-semibold text-slate-800">{k.uraian}</td>
                        <td className="p-3 font-bold uppercase text-slate-600">{k.jenis}</td>
                        <td className="p-3 font-mono font-bold text-sage">
                          {formatRp(k.jenis === 'masuk' ? k.pemasukan : k.pengeluaran)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: Lap. Keuangan Perhari (Detail Transaksi berdasarkan Tanggal) */}
        {!loading && activeTab === 'harian' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-800 m-0">
                  Laporan Pemasukan Perhari
                </h2>
                <p className="text-xs text-slate-500 m-0 mt-0.5">
                  Periode: <span className="font-semibold text-slate-700">{reportData?.startDate || startDate}</span>
                  {(reportData?.endDate || endDate) !== (reportData?.startDate || startDate) && (
                    <> s/d <span className="font-semibold text-slate-700">{reportData?.endDate || endDate}</span></>
                  )}{' '}
                  • Total Transaksi: <span className="font-semibold text-slate-700">{reportData?.totalTransaksi || 0}</span>
                </p>
              </div>
              <div className="text-right">
                <span className="text-[11px] text-slate-500 block">Jumlah Pemasukan</span>
                <span className="text-base font-bold font-mono text-sage">
                  {formatRp(reportData?.totalPemasukan || 0)}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-subtle text-slate-600 font-bold border-b border-line">
                  <tr>
                    <th className="p-3 w-10">#</th>
                    <th className="p-3">Nama Siswa</th>
                    <th className="p-3">Tipe Pembayaran</th>
                    <th className="p-3">Jenis Pembayaran</th>
                    <th className="p-3">Tgl Bayar (WIB)</th>
                    <th className="p-3">Kelas</th>
                    <th className="p-3 text-right">Jumlah / Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/70">
                  {reportData?.items?.length > 0 ? (
                    reportData.items.map((it: any, idx: number) => (
                      <tr key={it.id} className="hover:bg-subtle/70">
                        <td className="p-3 font-mono text-slate-400">{idx + 1}</td>
                        <td className="p-3">
                          <span className="font-bold text-slate-800 block">{it.namaSiswa}</span>
                          <span className="text-[11px] text-slate-500 font-mono">NIS: {it.nis}</span>
                        </td>
                        <td className="p-3 font-medium text-slate-600">{it.tipePembayaran}</td>
                        <td className="p-3 font-semibold text-slate-700">{it.jenisPembayaran}</td>
                        <td className="p-3 font-mono text-slate-500">
                          {new Date(it.tglBayar).toLocaleString('id-ID', {
                            timeZone: 'Asia/Jakarta',
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </td>
                        <td className="p-3 font-semibold text-slate-700">{it.kelas}</td>
                        <td className="p-3 text-right font-mono font-bold text-sage">
                          {formatRp(it.jumlahBayar)} / <span className="text-slate-600 font-semibold">{it.status}</span>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-500">
                        Tidak ada transaksi pembayaran pada tanggal yang dipilih.
                      </td>
                    </tr>
                  )}
                </tbody>
                {reportData?.items?.length > 0 && (
                  <tfoot className="bg-subtle/70 border-t-2 border-line font-bold">
                    <tr>
                      <td colSpan={6} className="p-3 text-center text-slate-700">
                        Jumlah Pemasukan Periode Ini
                      </td>
                      <td className="p-3 text-right font-mono text-sm text-sage">
                        {formatRp(reportData?.totalPemasukan || 0)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
