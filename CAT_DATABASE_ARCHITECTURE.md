# 🛡️ DOKUMENTASI ARSITEKTUR SISTEM & DATABASE CAT CPNS 2027 (STANDALONE ARCHITECTURE)

> **DOKUMEN INTEGRITAS SISTEM, ARSITEKTUR REPOSITORI, LOGIKA EVALUASI & KEAMANAN DATA**  
> *Pembaruan Terakhir*: 29 November 2026  
> *Sistem*: Simulasi Mandiri CAT CPNS 2027 (Standar BKN)  
> *Domain Resmi Produksi*: [https://tryout.ilhampradani.me/](https://tryout.ilhampradani.me/)  
> *Repositori GitHub Mandiri*: `https://github.com/ilhampradani8-bot/cpns-tryout-2027`  
> *Cloudflare Pages Project*: `cpns-tryout` (Canonical: `cpns-tryout-3cl.pages.dev`)  
> *Database Backend*: Cloudflare D1 SQL Serverless (`4287e278-9c81-4854-8c34-0227cd404964`)  
> *Edge Functions Backend*: `/functions/api/cpns.js`  

---

## 1. Arsitektur Pemisahan Sistem (Decoupled Micro-Site Architecture)

Sistem Simulasi CAT CPNS 2027 dirancang **100% terisolasi dan mandiri** dari situs portofolio utama `ilhampradani.me` demi mencegah konflik dependensi, isolasi kegagalan (*fault isolation*), serta performa loading optimal.

### Diagram Arsitektur & Alur Lalu Lintas:
```
[Pengunjung / Siswa]
       │
       ├───► https://tryout.ilhampradani.me/ (Domain Utama Tryout)
       │         │
       │         ▼
       │     [Cloudflare Pages: cpns-tryout]
       │         ├── Repo: ilhampradani8-bot/cpns-tryout-2027
       │         ├── Static Assets: index.html, /js, /css, /pdf (46 PDF Sumber)
       │         ├── Routes: /sumber, /peringkat, /riwayat, /pengaturan
       │         └── Edge Functions: /api/cpns
       │                 │
       │                 ▼
       │     [Cloudflare D1 SQL: ilhampradani-db]
       │     (ID: 4287e278-9c81-4854-8c34-0227cd404964)
       │
       └───► https://ilhampradani.me/tryout (Legacy Subpath di Web Utama)
                 │
                 ▼
             [Cloudflare Pages Middleware: _middleware.js]
                 │ (HTTP 301 Permanent Redirect)
                 └───────────► https://tryout.ilhampradani.me/
```

### Rincian Repositori & Boundary:
1. **Repositori Tryout (`cpns-tryout-2027`)**:
   - Path Lokal: `/root/cpns-tryout 2027/ui`
   - Remote Git: `https://github.com/ilhampradani8-bot/cpns-tryout-2027.git` (Branch: `main`)
   - Berisi seluruh UI ujian, engine simulasi, 46 file PDF referensi sumber, dan backend API `/api/cpns`.
2. **Repositori Portofolio Utama (`the-portfolio-website-repo`)**:
   - Path Lokal: `/root/ilhampradani-web`
   - Remote Git: `https://github.com/ilhampradani8-bot/the-portfolio-website-repo.git` (Branch: `main`)
   - **0% File Tryout**: Bersih dari file tryout dan PDF dokumen latihan.
   - File `functions/_middleware.js` hanya bertugas meneruskan traffic dari `/tryout` ke subdomain `tryout.ilhampradani.me` dengan status HTTP 301.

---

## 2. Aturan Mutlak Integritas Database Soal (STRICT ZERO-ALTERATION)

1. **Database Bank Soal (`cpns_bank_soal_combined.json`)**:
   - Total butir soal terverifikasi adalah **1.856 butir soal**:
     - **TWK**: 504 butir
     - **TIU**: 590 butir (Edisi 2027: 62 butir, Edisi Klasik: 528 butir)
     - **TKP**: 762 butir
   - **LARANGAN KERAS**: Tidak boleh ada agen AI atau skrip otomatis yang mengubah format, menghapus butir, atau menimpa dataset bank soal ini.
   - Seluruh logika penyeimbangan soal (seperti figural dibatasi 3-4 butir proporsional dengan numerik, silogisme, analitis, verbal) **WAJIB** dikontrol di logika runtime browser (`app.js` -> `selectBalancedTIUQuestions`), bukan mengubah isi file JSON database.

---

## 3. Arsitektur Database Cloudflare D1

Sistem data pengguna dan peringkat dikelola oleh Cloudflare D1 SQL Serverless:
- **Database Utama**: `ilhampradani-db` (UUID: `4287e278-9c81-4854-8c34-0227cd404964`)
- **Tabel Persistensi Pengguna**: `cpns_user_progress`
  - `user_id` (TEXT PRIMARY KEY): ID unik atau Email Google pengguna (contoh: `algojodua2@gmail.com`) / UUID anonim.
  - `seen_questions` (TEXT JSON): Array ID butir soal yang sudah pernah dikerjakan.
  - `mastered_questions` (TEXT JSON): Array ID butir soal yang berhasil dijawab benar.
  - `wrong_questions` (TEXT JSON): Array ID butir soal yang dijawab salah (untuk mode remedial terarah).
  - `history` (TEXT JSON): Array rekaman histori sesi ujian yang telah diselesaikan (dilengkapi snapshot jawaban, rincian skor per kategori, durasi, dan ID soal).
  - `settings` (TEXT JSON): Konfigurasi preferensi ujian, nama tampilan peserta (`name`, `displayName`), target instansi, foto avatar, dan status privasi peringkat.
  - `updated_at` (DATETIME): Waktu pembaruan data terakhir.

- **Tabel Telemetri & Analitik**:
  - `cpns_analytics_metrics`: Menyimpan metrik agregat kunjungan, total sesi terselesaikan, dan total pengguna terdaftar.
  - `cpns_active_heartbeats`: Melacak aktivitas pengguna online secara realtime (interval 2 menit).

---

## 4. Siklus Hidup Pengerjaan & Mekanisme Penyimpanan Otomatis (Auto-Save Lifecycle)

Untuk menjamin tidak ada jawaban pengguna yang hilang saat browser tertutup, reload, atau baterai habis:

1. **Penyimpanan Realtime Tiap Klik Jawaban**:
   - Setiap kali peserta memilih opsi A, B, C, D, atau E:
     - Objek state in-memory `currentExam.answers[qId]` langsung diperbarui.
     - Snapshot lengkap sesi aktif langsung disimpan seketika ke `localStorage` dengan kunci `cpns_active_exam_session`.
2. **Auto-Recovery Sesi**:
   - Saat halaman dibuka kembali, sistem memeriksa keberadaan `cpns_active_exam_session`. Jika ditemukan sesi aktif yang belum selesai, dialog pemulihan muncul dan mengembalikan ujian ke butir terakhir beserta sisa waktu dan seluruh jawaban yang sudah terisi.
3. **Penyelesaian Ujian & Sinkronisasi Permanen**:
   - Saat tombol **"Selesai Ujian"** diklik atau waktu hitung mundur habis (00:00:00):
     - Fungsi `finishExam()` dan `calculateResultsWithOfficialRules(true)` mengevaluasi skor resmi (Passing Grade PermenPAN-RB: TWK 65, TIU 80, TKP 166).
     - Objek riwayat sesi ditambahkan langsung ke `userProgress.history`.
     - Fungsi `saveProgressToBackend()` langsung mengeksekusi `POST /api/cpns?action=sync_progress` untuk menyimpan seluruh riwayat sesi ke Cloudflare D1.

---

## 5. Logika Papan Peringkat Nasional & Privasi Peserta

1. **Endpoint Leaderboard**: `GET /api/cpns?action=leaderboard`
   - Mengekstrak skor terbaik (*best score*) dari setiap peserta di tabel `cpns_user_progress`.
   - Mengurutkan peserta berdasarkan total skor tertinggi (`totalScore DESC`).
2. **Perlindungan Privasi (Anti-Kebocoran Data)**:
   - Email asli pengguna otomatis disensor oleh backend (contoh: `algojodua2@gmail.com` -> `alg***2`).
   - Fitur **Mode Anonim**: Peserta dapat mencentang opsi privasi pada menu profil, sehingga namanya ditampilkan sebagai *"Peserta Anonim (Disamarkan)"*.
3. **Navigasi Peringkat**:
   - Dapat diakses langsung dari bilah navigasi atas (ikon trofi 🏆), drawer mobile, atau URL langsung: `https://tryout.ilhampradani.me/peringkat`.

---

## 6. Berkas Sumber PDF & Portal Dokumen

1. **Lokasi Berkas Fisik**:
   - 46 dokumen PDF materi dan soal resmi CPNS disimpan di direktori `/pdf/` pada repositori `cpns-tryout-2027`.
2. **Akses Portal Sumber**:
   - Disediakan portal khusus pembaca dokumen di `https://tryout.ilhampradani.me/sumber`.
   - Tautan "Pustaka PDF" sengaja ditiadakan dari navbar utama demi menjaga fokus antarmuka pada simulasi CAT BKN, namun route `/sumber` tetap dapat dibuka langsung kapan saja.

---

## 7. Riset Framework Open Source: Bedah Soal Naratif, Cerita Kontekstual & RAG Berbasis Buku

Menjawab kendala psikologis peserta: *"Penjelasan AI biasa terasa kering, kaku, dan sekadar menyajikan fakta cepat tanpa konteks cerita yang menempel di ingatan (mudah lupa)"*.

Berikut adalah hasil riset framework open-source, arsitektur kognitif, dan metodologi prompt engineering yang dirancang untuk merombak pembahasan ujian menjadi **cerita mendalam, kontekstual, berakar pada literatur resmi, dan mudah dipahami**:

### A. Framework Open-Source Relevan (Open Science & Open Source AI)

1. **Pedagogical Chain-of-Thought (PedCoT / P-CoT)**:
   - *Paradigma*: Bukan sekadar penalaran step-by-step teknis, melainkan menyematkan teori pendidikan kognitif (taksonomi Bloom & scaffolding Vygotsky).
   - *Cara Kerja*: AI mengurai soal melalui 4 lapis:
     1. **Latar Belakang Cerita/Konteks Sejarah (Narrative Epistemology)**: Mengapa aturan, pasal, atau rumus ini pertama kali lahir di dunia nyata.
     2. **Kutipan Literatur / Dasar Yuridis Resmi**: Menyebutkan buku referensi, UU, atau riset akademis yang mendasarinya (misal: Notonagoro untuk Pancasila, Riset Perilaku BKN untuk TKP).
     3. **Analogi Kehidupan Sehari-hari (Feynman Narrative Technique)**: Menerjemahkan konsep rumit ke bahasa awam yang emosional dan visual.
     4. **Trik Cepat Lapangan CAT**: Cara instan mengeksekusi jawaban saat berkejaran dengan timer 54 detik BKN.

2. **DSPy (Stanford NLP)**:
   - Framework open-source untuk memprogram dan mengoptimalkan prompt LLM secara terstruktur (bukan tebak-tebakan teks).
   - Memungkinkan pembuatan modul `PedagogicalNarrativeExplainer` yang menjamin output AI selalu memuat kutipan referensi dan alur cerita terstruktur tanpa halusinasi.

3. **LlamaIndex / LightRAG (Curriculum Graph RAG)**:
   - Framework RAG open source berbasis Knowledge Graph.
   - Mengaitkan butir soal dengan 46 PDF ebook bank materi CPNS yang sudah ada di repositori `/pdf/`, sehingga kutipan buku dan bab halaman asli dapat ditarik langsung ke dalam kartu pembahasan AI.

### B. Perbandingan Gaya Penjelasan: Standar vs Pendekatan Naratif

| Dimensi | Penjelasan AI Standar (Kering) | Penjelasan AI Naratif (PedCoT + Storytelling) |
| :--- | :--- | :--- |
| **Gaya Bahasa** | "Jawaban B benar karena pasal 27 ayat 3 mengatur bela negara." | **Menyajikan Cerita Latar**: Menjelaskan pergulatan sidang BPUPKI/Amandemen mengapa pasal tersebut dirumuskan, serta kisah nyata penerapannya. |
| **Daya Ingat (Retention)** | Rendah (hafalan cepat hilang). | **Tinggi (Episodic Memory)**: Otak manusia berevolusi mengingat cerita dan emosi, bukan baris teks kaku. |
| **Rujukan Buku** | Minim rujukan atau hanya menyebut "sesuai kunci". | **Menyebutkan Kitab Sumber**: *Risalah Sidang BPUPKI, Buku Pendidikan Moral Pancasila Prof. Notonagoro, atau Modul Resmi LAN-RI*. |
| **Efek Belajar** | Peserta hanya tahu mana yang benar. | Peserta paham filosofi dasarnya, sehingga jika soal dibolak-balik variasinya di ujian asli, tetap bisa menjawab. |

---

*Dokumen ini merupakan referensi resmi arsitektur sistem CAT CPNS 2027. Dilarang menggabungkan kembali repositori atau merusak pemisahan domain tanpa instruksi eksplisit dari pemilik sistem.*
