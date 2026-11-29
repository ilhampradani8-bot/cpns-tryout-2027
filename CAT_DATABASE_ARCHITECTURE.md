# 🛡️ DOKUMENTASI ARSITEKTUR DATABASE & LOGIKA SISTEM CAT CPNS 2027

> **DOKUMEN INTEGRITAS SISTEM, LOGIKA EVALUASI & KEAMANAN DATA**  
> *Pembaruan Terakhir*: 29 November 2026  
> *Sistem*: Simulasi Mandiri CAT CPNS 2027 (Standar BKN)  
> *URL Produksi*: https://tryout.ilhampradani.me/  
> *Database Backend*: Cloudflare D1 SQL Serverless (`4287e278-9c81-4854-8c34-0227cd404964`)  
> *Pages Functions*: `/functions/api/cpns.js` & `/functions/_middleware.js`  

---

## 1. Aturan Mutlak Integritas Database (STRICT ZERO-ALTERATION)

1. **Database Bank Soal (`cpns_bank_soal_combined.json`)**:
   - Total keseluruhan butir soal adalah **1.856 butir soal**.
     - TWK: 504 butir
     - TIU: 590 butir (Edisi 2027: 62 butir, Edisi Klasik: 528 butir)
     - TKP: 762 butir
   - **LARANGAN KERAS**: Tidak boleh ada agent AI, skrip, atau proses yang mengubah, menghapus, atau menimpa dataset bank soal ini tanpa persetujuan eksplisit dari pemilik sistem (User).
   - Seluruh perubahan penyeimbangan soal (seperti figural maksimal 4 soal seimbang dengan numerik, silogisme, analitis, verbal) **WAJIB** dilakukan hanya di logika aplikasi peramban (`app.js` -> `selectBalancedTIUQuestions`), bukan mengubah isi file JSON database.

---

## 2. Arsitektur Penyimpanan Cloudflare D1 Database

Tabel utama di Cloudflare D1 (`4287e278-9c81-4854-8c34-0227cd404964`):
- **Tabel**: `cpns_user_progress`
  - `user_id` (TEXT PRIMARY KEY): Email Google pengguna (contoh: `algojodua2@gmail.com`) atau UUID anonim.
  - `seen_questions` (TEXT JSON): Array ID soal yang pernah dilihat/dikerjakan.
  - `mastered_questions` (TEXT JSON): Array ID soal yang sudah dijawab benar.
  - `wrong_questions` (TEXT JSON): Array ID soal yang dijawab salah (untuk mode remedial).
  - `history` (TEXT JSON): Array rekaman setiap sesi ujian yang diselesaikan (tersimpan permanen dengan jawaban lengkap, waktu, dan ID soal).
  - `settings` (TEXT JSON): Konfigurasi preferensi ujian, nama lengkap peserta (`name`, `displayName`), instansi, avatar, dan privasi peringkat.
  - `updated_at` (DATETIME): Timestamp update terakhir.

---

## 3. Struktur Rekaman Sesi Riwayat (Session Record Contract)

Setiap sesi ujian yang disimpan ke database D1 dan `localStorage` memiliki kontrak struktur data lengkap untuk keperluan evaluasi mendalam:

```json
{
  "id": "ses_1795954164899",
  "date": "2026-11-29T12:09:24.899Z",
  "packetType": "twk_only",
  "packetName": "Tryout Khusus TWK",
  "totalQuestions": 15,
  "durationMinutes": "Waktu Bebas",
  "isUntimed": true,
  "totalScore": 45,
  "twkScore": 45,
  "tiuScore": 0,
  "tkpScore": 0,
  "isAllPassed": true,
  "isPractice": true,
  "formasi": "UMUM",
  "wrongQuestionIds": [
    "twk-try-out-1-22", "twk-try-out-2-4", "twk-try-out-2-7"
  ],
  "correctQuestionIds": [
    "twk-try-out-2-30", "twk-try-out-1-11", "twk-try-out-2-1"
  ],
  "questionIds": [
    "twk-try-out-2-30", "twk-try-out-1-11", "twk-try-out-2-1", "..."
  ],
  "answers": {
    "twk-try-out-2-30": "B",
    "twk-try-out-1-22": "B"
  },
  "ragu": {},
  "timeSpent": {
    "twk-try-out-2-30": 45,
    "twk-try-out-1-22": 32
  }
}
```

> **Catatan Permanensi Data**: Seluruh data evaluasi (kunci jawaban peserta `answers`, daftar ID soal `questionIds`, rekam waktu per butir `timeSpent`) **tersimpan 100% permanen** di Cloudflare D1 dan tidak hilang saat berpindah sesi atau menutup peramban.

---

## 4. Logika Perbedaan Tampilan: Latihan Mandiri / Drill vs Simulasi Lengkap CAT BKN

Untuk mencegah salah vonis "Belum Memenuhi Passing Grade" pada latihan parsial/subtes:

| Aspek | Simulasi Lengkap CAT (110 Soal) | Latihan Soal Biasa / Mode Drill |
| :--- | :--- | :--- |
| **Status Badge** | `LULUS PASSING GRADE SKD` / `BELUM MEMENUHI` | `<i class="ph-bold ph-book-open"></i> LATIHAN TERARAH SELESAI` |
| **Warna Banner** | Hijau (Lolos) / Merah Kontras (Belum) | Gradien Biru-Indigo Modern & Positif |
| **Pesan / Headline** | Ambang Batas Minimal PermenPAN-RB | `Kerja Bagus, [Nama]!` / `Latihan Selesai` *(Apresiasi capaian belajar)* |
| **Penyebut Skor** | `dari Skor Maksimal 550` | `dari Skor Maksimal [X] (Akurasi [Y]%)` *(contoh: 15 soal TWK = Skor 45/75, Akurasi 60%)* |
| **Kartu Subtes** | Wajib menampilkan 3 kartu (TWK, TIU, TKP) | **Hanya menampilkan subtes yang dikerjakan**. Kartu subtes yang tidak diuji disembunyikan otomatis |
| **Label Kartu Subtes** | `Passing Grade Minimal: 65 / 80 / 166` | Menampilkan **Tingkat Akurasi** & **Rasio Soal Benar/Total** |
| **Histori & Riwayat** | Dihitung lolos/gagal passing grade BKN | Ditandai sebagai `LATIHAN SELESAI` *(tidak merusak filter atau dianggap gagal)* |

---

## 5. Logika Nama Peserta Realtime di Papan Peringkat (Anti-Stale & Anti-Kebocoran)

1. **Privasi Email Mutlak**:
   - API Backend (`functions/api/cpns.js`) menyensor semua email yang mengandung `@` (contoh: `algojodua2@gmail.com` menjadi `alg***2`).
   - Tidak ada email mentah yang diekspos ke publik atau payload JSON leaderboard.
2. **Realtime Nama Peserta**:
   - Jika pengguna mengubah nama peserta di menu **Pengaturan / Profil** (misalnya dari nama default atau nama lama menjadi nama lengkap asli):
     - Logika `saveProfileModal()` langsung memperbarui objek `userProfile.name` dan `userProfile.displayName`.
     - Logika `renderLeaderboard()` langsung memeriksa baris aktif `isCurrent` dan memprioritaskan `userProfile.name` secara **REALTIME** di tabel peringkat dengan badge `[Anda]`.
     - Data segera dikirim ke Cloudflare D1 via `POST /api/cpns?action=sync_progress` ke kolom `settings` sehingga tersimpan permanen di cloud.
   - Mode Anonim: Pengguna dapat mencentang "Sembunyikan Profil di Papan Peringkat" agar tampil sebagai *"Peserta Anonim (Disamarkan)"*.

---

## 6. Fitur Evaluasi Pembahasan Komparatif (Dual-View Badges & Time Tracker)

1. **Dual Comparison Badges**:
   - Pada lembar pembahasan (`renderReviewList`), setiap butir menampilkan dua badge pembanding yang jelas:
     - Badge **`[Pilihan Anda: Opsi X]`**: Berwarna Merah (jika salah) atau Biru (jika benar).
     - Badge **`[Kunci Benar: Opsi Y]`**: Berwarna Hijau Terang.
   - Memudahkan peserta melihat langsung letak kekeliruan dibanding jawaban yang semestinya.
2. **Pelacak Waktu Pengerjaan per Soal (`timeSpent`)**:
   - Menghitung durasi detik yang dihabiskan peserta pada tiap butir soal secara presisi.
   - Ditampilkan dengan badge `[⏱️ X dtk]` pada review sesi aktif, atau `[🕒 Sesi HH:MM WIB]` pada peninjauan riwayat masa lampau.

---

## 7. Clean URL Routing (Tanpa `#`) via Cloudflare Pages Middleware

- Routing modern tanpa hash fragment dikelola oleh `functions/_middleware.js`:
  - Path: `/simulasi`, `/peringkat`, `/riwayat`, `/analitik`, `/pengaturan`, `/konfirmasi`, `/hasil`
  - Seluruh path tersebut dialihkan ke `/tryout/index.html` dengan status internal 200 tanpa reload halaman, sementara API `/api/*` langsung diteruskan ke Cloudflare Pages Functions.

---

## 8. Log Audit & Remediasi Integritas Soal (Sesi 29 November 2026)

Telah dilakukan audit komparatif mendalam dan perbaikan menyeluruh terhadap 1.856 butir soal dengan hasil sebagai berikut:
1. **Perbaikan Tabrakan Kunci & Pembahasan OCR TIU 2027**:
   - `tiu-try-out-1-1`: Kosakata `REKOGNISI = ….`. Kunci dipulihkan ke **E** (Penghargaan) dan pembahasan rumus pita Indah dikembalikan ke nomor aslinya (`tiu-try-out-1-18`).
   - `tiu-try-out-1-2`: Kosakata `PROMINEN >< ….`. Pertanyaan, opsi A-E, dan kunci **A** (Biasa) dipulihkan 100%.
   - `tiu-try-out-1-4`: Analogi `SUTERA : KAIN`. Pembahasan dipulihkan ke pasangan konveks:lensa dengan kunci **E**.
   - `tiu-try-out-1-5`: Silogisme kategorik tipe 1. Kunci dan poin dipulihkan ke **C** (Sebagian laki-laki yang suka olahraga gemar membaca koran).
   - `tiu-try-out-1-7`: Posisi gedung. Kunci dipulihkan ke **D** (Gedung D).
   - `tiu-try-out-1-27`: Aritmetika penjahit bersama. Kunci dipulihkan ke **C** (5 hari).
   - `tiu-try-out-2-1`: Kosakata `PENGESAHAN = ….`. Kunci dipulihkan ke **B** (Legitimasi).
   - `tiu-try-out-2-2`: Kosakata `GAMANG >< ….`. Opsi analogi kata diganti dengan opsi antonim asli (Takut, Ngeri, Yakin, Khawatir, Kecewa) dengan kunci **C** (Yakin).
2. **Pemulihan Opsi E yang Hilang (11 Butir Soal Standar 5 Opsi)**:
   - Seluruh 11 butir soal yang opsi E-nya terpotong batas halaman PDF (`twk-try-out-1-21`, `tkp-try-out-1-2`, `tkp-try-out-1-28`, `tkp-try-out-2-35`, `tkp-try-out-3-10`, `tkp-try-out-3-19`, `tkp-try-out-3-30`, `pretest-5`, `pretest-8`, `pretest-26`, `posttest-38`) telah dilengkapi teks opsi E resminya dari dokumen sumber.
   - Poin opsi E untuk butir-butir TKP dipetakan akurat 100%.
3. **Pembersihan Notasi Matematika KaTeX**:
   - `tiu-try-out-2-12` & `tiu-try-out-2-25`: Karakter kontrol `\x0c` dan angka sampah octal Unicode dibersihkan dan diformat dengan KaTeX LaTeX standar `\frac` dan `\le`.
4. **Status Akhir Integritas**:
   - Soal tanpa opsi A-E: **0 butir** (100% lengkap 5 opsi).
   - Kunci jawaban tidak valid: **0 butir** (100% valid dan sinkron dengan opsi).

---

*Dokumen ini adalah kontrak resmi arsitektur aplikasi CAT CPNS 2027. Setiap AI Agent wajib membaca dan mematuhi dokumen ini untuk menjaga integritas data dan kestabilan sistem.*
