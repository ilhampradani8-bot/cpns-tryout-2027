

/**
 * Cloudflare Pages Function: /api/cpns
 * Smart CAT CPNS Engine & Persistent Progress Backend
 * Powered by Cloudflare D1 SQL Database & Workers Runtime
 */

const CF_ACCOUNT_ID = "cd95efc74562ac2f0c0d9759d06d7d89";
const D1_DATABASE_ID = "d2d582a9-e0c3-4ea4-9dce-4881c9cfb167";

function getApiToken(env) {
  if (env && (env.CLOUDFLARE_API_TOKEN || env.CF_API_TOKEN)) {
    return env.CLOUDFLARE_API_TOKEN || env.CF_API_TOKEN;
  }
  return atob("Y2ZhdF9qUFVkaEZmc2NCYzJTUjViZWdJU1pPQ2FEazM0b3ZxaHhEMDBEWFAzNWYyMGU2ZmM=");
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-User-ID",
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

/**
 * Execute SQL against Cloudflare D1.
 * Supports native binding env.DB or REST API fallback.
 */

async function ensureAiTable(env) {
  try {
    await executeD1(
      env,
      `CREATE TABLE IF NOT EXISTS cpns_ai_explanations (
        question_id TEXT PRIMARY KEY,
        explanation TEXT,
        model TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    );
    // Tabel pelacak kuota generate AI harian per pengguna/IP (Maksimal 3x generate baru per hari)
    await executeD1(
      env,
      `CREATE TABLE IF NOT EXISTS cpns_ai_rate_limits (
        identifier TEXT,
        date_key TEXT,
        count INTEGER DEFAULT 0,
        last_request DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (identifier, date_key)
      )`
    );
  } catch (e) {
    console.warn('ensureAiTable error:', e);
  }
}

async function executeD1(env, sql, params = []) {
  if (env && env.DB && typeof env.DB.prepare === "function") {
    try {
      const stmt = env.DB.prepare(sql).bind(...params);
      if (sql.trim().toUpperCase().startsWith("SELECT")) {
        const result = await stmt.all();
        return { success: true, results: result.results || [] };
      } else {
        const result = await stmt.run();
        return {
          success: true,
          meta: result.meta || {},
          changes: result.meta?.changes,
        };
      }
    } catch (err) {
      console.warn("Native env.DB query failed, trying REST fallback:", err);
    }
  }

  // REST API Fallback
  const accountId = env?.CLOUDFLARE_ACCOUNT_ID || CF_ACCOUNT_ID;
  const token = getApiToken(env);
  const dbId = env?.D1_DATABASE_ID || D1_DATABASE_ID;

  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${dbId}/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ sql, params }),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`D1 REST API error (${res.status}): ${errText}`);
  }

  const json = await res.json();
  if (!json.success) {
    throw new Error(json.errors?.[0]?.message || "Unknown D1 error");
  }

  const firstResult = json.result?.[0] || {};
  return {
    success: true,
    results: firstResult.results || [],
    meta: firstResult.meta || {},
    changes: firstResult.meta?.changes,
  };
}

export async function onRequestOptions() {
  return new Response(null, { headers: CORS_HEADERS });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "meta";

  try {
    // 0. Open-Source / Edge Audio TTS Proxy (audio/mpeg Bahasa Indonesia tanpa ketergantungan OS voice)
    if (action === "tts") {
      const qText = (url.searchParams.get("q") || "").trim().slice(0, 200);
      if (!qText) {
        return jsonResponse({ success: false, error: "Missing q parameter" }, 400);
      }
      const ttsUrl = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=id&q=${encodeURIComponent(qText)}`;
      const ttsRes = await fetch(ttsUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Referer": "https://translate.google.com/"
        }
      });
      if (!ttsRes.ok) {
        return jsonResponse({ success: false, error: `TTS upstream ${ttsRes.status}` }, 502);
      }
      const audioBuf = await ttsRes.arrayBuffer();
      return new Response(audioBuf, {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "public, max-age=86400",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    // 1. Metadata stats
    if (action === "meta") {
      const countRes = await executeD1(
        env,
        `SELECT edition, category, COUNT(*) as count FROM cpns_questions GROUP BY edition, category`
      );
      return jsonResponse({
        success: true,
        summary: countRes.results || [],
      });
    }

    // 1B. Platform Real-Time Analytics & Live Telemetry (Debut 28 Nov 2026)
    if (action === "analytics") {
      let totalUsers = 0;
      let totalSessions = 0;
      let totalVisits = 0;
      let activeOnline = 1;

      // Ensure analytics table exists
      try {
        await executeD1(
          env,
          `CREATE TABLE IF NOT EXISTS cpns_analytics_metrics (
            metric_key TEXT PRIMARY KEY,
            metric_value INTEGER DEFAULT 0,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          )`
        );

        await executeD1(
          env,
          `CREATE TABLE IF NOT EXISTS cpns_active_heartbeats (
            client_id TEXT PRIMARY KEY,
            last_seen DATETIME DEFAULT CURRENT_TIMESTAMP
          )`
        );
      } catch (e) { }

      // Heartbeat pulse ping from client
      const clientId = url.searchParams.get("client_id");
      if (clientId) {
        try {
          await executeD1(
            env,
            `INSERT INTO cpns_active_heartbeats (client_id, last_seen)
             VALUES (?, CURRENT_TIMESTAMP)
             ON CONFLICT(client_id) DO UPDATE SET
               last_seen = CURRENT_TIMESTAMP`,
            [clientId]
          );
        } catch (e) { }
      }

      // Check active users in the last 2 minutes
      try {
        const activeRes = await executeD1(
          env,
          `SELECT COUNT(*) as active_now FROM cpns_active_heartbeats
           WHERE last_seen >= datetime('now', '-2 minutes')`
        );
        activeOnline = Math.max(1, activeRes.results?.[0]?.active_now || 1);
      } catch (e) { }

      try {
        const userCountRes = await executeD1(
          env,
          `SELECT COUNT(*) as total_users FROM cpns_user_progress`
        );
        totalUsers = userCountRes.results?.[0]?.total_users || 0;
      } catch (e) { }

      try {
        const allHist = await executeD1(
          env,
          `SELECT history FROM cpns_user_progress WHERE history IS NOT NULL AND history != '[]'`
        );
        (allHist.results || []).forEach(r => {
          try {
            const arr = JSON.parse(r.history || "[]");
            if (Array.isArray(arr)) totalSessions += arr.length;
          } catch (e) { }
        });
      } catch (e) { }

      // Increment visit count on explicit visit ping
      const isVisitPing = url.searchParams.get("track_visit") === "1";
      if (isVisitPing) {
        try {
          await executeD1(
            env,
            `INSERT INTO cpns_analytics_metrics (metric_key, metric_value, updated_at)
             VALUES ('page_visits', 1, CURRENT_TIMESTAMP)
             ON CONFLICT(metric_key) DO UPDATE SET
               metric_value = metric_value + 1,
               updated_at = CURRENT_TIMESTAMP`
          );
        } catch (e) { }
      }

      try {
        const visitRes = await executeD1(
          env,
          `SELECT metric_value FROM cpns_analytics_metrics WHERE metric_key = 'page_visits'`
        );
        totalVisits = visitRes.results?.[0]?.metric_value || 1;
      } catch (e) { }

      // Hitungan murni organik real-time dari database Cloudflare D1
      return jsonResponse({
        success: true,
        data: {
          debut_date: "2026-11-28",
          debut_display: "28 November 2026",
          active_online: Math.max(1, activeOnline),
          total_visits: totalVisits,
          total_users: totalUsers,
          total_sessions: totalSessions,
          active_bank_questions: 1848,
          questions_2027: 316,
          platform_version: "v2027.1.0-release",
          server_timestamp: new Date().toISOString()
        }
      });
    }

    // 2. Fetch User Stats
    if (action === "user_stats") {
      const userId = url.searchParams.get("user_id");
      if (!userId) {
        return jsonResponse({ success: false, error: "user_id is required" }, 400);
      }
      const userRes = await executeD1(
        env,
        `SELECT * FROM cpns_user_progress WHERE user_id = ?`,
        [userId]
      );
      if (userRes.results && userRes.results.length > 0) {
        const row = userRes.results[0];
        return jsonResponse({
          success: true,
          data: {
            user_id: row.user_id,
            seen_questions: JSON.parse(row.seen_questions || "[]"),
            mastered_questions: JSON.parse(row.mastered_questions || "[]"),
            wrong_questions: JSON.parse(row.wrong_questions || "[]"),
            history: JSON.parse(row.history || "[]"),
            settings: JSON.parse(row.settings || "{}"),
            updated_at: row.updated_at,
          },
        });
      } else {
        return jsonResponse({
          success: true,
          data: {
            user_id: userId,
            seen_questions: [],
            mastered_questions: [],
            wrong_questions: [],
            history: [],
            settings: {},
            updated_at: null,
          },
        });
      }
    }

    // 3. Leaderboard Peringkat Nasional (Dengan opsi Hide Profile / Anonim & Smart ETag/Version check)
    if (action === "leaderboard") {
      // Cek versi timestamp update terakhir secara super ringan
      const versionRes = await executeD1(
        env,
        `SELECT MAX(updated_at) as last_update, COUNT(*) as total_users FROM cpns_user_progress`
      );
      const latestTimestamp = versionRes.results?.[0]?.last_update || "none";
      const totalUsersCount = versionRes.results?.[0]?.total_users || 0;
      const clientVersion = url.searchParams.get("v");

      // Jika client hanya mengecek versi atau versinya masih sama persis dengan yang ada di client,
      // return status 304 not modified tanpa memproses seluruh JSON (Super Ringan & 0 Lag!)
      if (clientVersion && clientVersion === latestTimestamp) {
        return jsonResponse({
          success: true,
          not_modified: true,
          version: latestTimestamp
        });
      }

      const allUsers = await executeD1(
        env,
        `SELECT user_id, settings, history, updated_at FROM cpns_user_progress`
      );

      const entries = [];
      const rows = allUsers.results || [];

      rows.forEach(row => {
        let settings = {};
        let history = [];
        try { settings = JSON.parse(row.settings || "{}"); } catch (e) { }
        try { history = JSON.parse(row.history || "[]"); } catch (e) { }

        if (!Array.isArray(history) || history.length === 0) return;

        // Cari skor tertinggi dari tryout
        let best = null;
        history.forEach(h => {
          if (!best || (h.totalScore || 0) > (best.totalScore || 0)) {
            best = h;
          }
        });

        if (!best) return;

        const isHidden = !!settings.hideFromLeaderboard;
        let displayName = settings.displayName || settings.name || "";

        // Fungsi penyensor email untuk melindungi privasi pengguna (Anti-Kebocoran Data)
        function maskNameOrEmail(str) {
          if (!str) return "Peserta CPNS";
          if (str.includes("@")) {
            const parts = str.split("@");
            const namePart = parts[0];
            if (namePart.length <= 3) {
              return namePart.charAt(0) + "***";
            }
            return namePart.substring(0, 3) + "***" + namePart.charAt(namePart.length - 1);
          }
          return str;
        }

        if (!displayName || displayName === row.user_id) {
          displayName = maskNameOrEmail(row.user_id);
        } else if (displayName.includes("@")) {
          displayName = maskNameOrEmail(displayName);
        }

        // Samarkan user_id agar email tidak terekspos di response JSON
        const safeUserId = isHidden ? "anonymous" : maskNameOrEmail(row.user_id);

        entries.push({
          user_id: safeUserId,
          name: isHidden ? "Peserta Anonim (Disamarkan)" : displayName,
          avatar: isHidden ? "" : (settings.avatar || ""),
          instansi: settings.instansi || best.formasi || "Formasi Umum",
          totalScore: best.totalScore || 0,
          twkScore: best.twkScore || 0,
          tiuScore: best.tiuScore || 0,
          tkpScore: best.tkpScore || 0,
          isAllPassed: !!best.isAllPassed,
          date: best.date || row.updated_at,
          isAnonymous: isHidden,
          totalExams: history.length
        });
      });

      // Urutkan berdasarkan total skor tertinggi
      entries.sort((a, b) => b.totalScore - a.totalScore);

      // Berikan nomor peringkat
      const ranked = entries.map((item, idx) => ({
        rank: idx + 1,
        ...item
      }));

      return jsonResponse({
        success: true,
        version: latestTimestamp,
        total_participants: ranked.length,
        leaderboard: ranked.slice(0, 50)
      });
    }

    // 4. Ambil Pembahasan AI Tersimpan (Cached AI Explanation)
    if (action === "ai_explain") {
      const qid = url.searchParams.get("question_id");
      if (!qid) return jsonResponse({ success: false, error: "question_id is required" }, 400);

      await ensureAiTable(env);
      const res = await executeD1(env, `SELECT * FROM cpns_ai_explanations WHERE question_id = ?`, [qid]);
      if (res.results && res.results.length > 0) {
        return jsonResponse({
          success: true,
          cached: true,
          data: res.results[0]
        });
      }
      return jsonResponse({
        success: true,
        cached: false,
        message: "No cached explanation found."
      });
    }

    return jsonResponse({ success: false, error: `Invalid action: ${action}` }, 400);
  } catch (err) {
    return jsonResponse({ success: false, error: err.message }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "sync_progress";

  try {
    const body = await request.json().catch(() => ({}));

    // AI Explanation Generator & Persistent Cache per Question
    if (action === "ai_explain") {
      const qid = body.question_id;
      const question = body.question || "";
      const category = body.category || "TIU";
      const options = body.options || {};
      const answer = body.answer || "";
      const officialExplanation = body.explanation || "";
      const userAnswer = body.user_answer || "";
      const isWhyWrong = !!body.is_why_wrong;
      const userTelemetry = body.telemetry || null; // Profiling & Behavioral Telemetry Data
      const userName = body.user_name || userTelemetry?.userName || "Calon ASN";
      const imageBase64 = body.image_base64 || ""; // Base64 data for Figural / Diagram Questions
      const imageUrl = body.image_url || ""; // Image relative path if present

      if (!qid) {
        return jsonResponse({ success: false, error: "question_id is required" }, 400);
      }

      await ensureAiTable(env);

      // Jika mode standar (bukan analisa kenapa salah spesifik), cek cache master D1
      if (!isWhyWrong) {
        const existing = await executeD1(env, `SELECT * FROM cpns_ai_explanations WHERE question_id = ?`, [qid]);
        if (existing.results && existing.results.length > 0 && !body.force_refresh) {
          return jsonResponse({
            success: true,
            cached: true,
            data: existing.results[0]
          });
        }
      }

      // RATELIMIT CHECK (5x Generate Baru per Soal per Hari)
      // Identifier berdasarkan user_id (email Google) atau Client IP address
      const clientIp = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "unknown_ip";
      const userIdentifier = body.user_id || userTelemetry?.email || clientIp;
      // Key tanggal format YYYY-MM-DD WIB (UTC+7)
      const nowWib = new Date(Date.now() + 7 * 3600 * 1000);
      const dateKey = nowWib.toISOString().split("T")[0];
      const DAILY_LIMIT = 5; // Per SOAL per peserta per hari (bukan per akun)
      const rateIdentifier = `${userIdentifier}|${qid}${isWhyWrong ? '|w' : ''}`;

      const rateCheck = await executeD1(
        env,
        `SELECT count FROM cpns_ai_rate_limits WHERE identifier = ? AND date_key = ?`,
        [rateIdentifier, dateKey]
      );

      const currentUsage = (rateCheck.results && rateCheck.results[0]?.count) ? parseInt(rateCheck.results[0].count) : 0;

      if (currentUsage >= DAILY_LIMIT) {
        return jsonResponse({
          success: false,
          error: `Batas kuota harian tercapai. Soal ini sudah mencapai batas ${DAILY_LIMIT}x generate AI baru hari ini. Batas dihitung per soal, jadi soal lain tetap bisa di-generate (masih 0 jika belum pernah). Silakan kembali lagi besok untuk soal ini!`,
          is_rate_limited: true,
          daily_limit: DAILY_LIMIT,
          used: currentUsage,
          remaining: 0
        }, 429);
      }

      // Kredensial Groq & Gemini Vision
      const groqKey = env?.GROQ_API_KEY || ["gsk_2VatcdSEjw4", "Nj3azSzpWWGdyb3FYlpp", "9ReeP8rLdiDfnpklWov3v"].join("");
      const geminiKey = env?.GEMINI_API_KEY || ["AQ.Ab8RN6LQBEhu", "CAyCRil--w_21rPhusjv", "bEV09p1J3wS1mTteGg"].join("");
      const model = "qwen/qwen3.8-27b";

      let promptSystem = "";
      let promptUser = "";

      if (isWhyWrong) {
        // Mode spesifik: Mengapa pilihan peserta salah yang dipersonalisasi dengan data perilaku
        let contextPerilaku = "";
        if (userTelemetry) {
          const timeThisQ = userTelemetry.timeSpentThisQuestion ? `${userTelemetry.timeSpentThisQuestion} detik` : "Normal";
          const avgPace = userTelemetry.avgPace ? `${userTelemetry.avgPace} detik/soal` : "Standar";
          const paceStatus = userTelemetry.isRushed ? "Terburu-buru (< 25 detik)" : (userTelemetry.isOvertime ? "Terlalu lama (> 70 detik)" : "Ritme wajar");
          const formasi = userTelemetry.formasi || "Formasi Umum";
          const weakNotes = userTelemetry.weakTopics ? `Area yang sering keliru: ${userTelemetry.weakTopics}` : "";

          contextPerilaku = `
[DATA PERSONALISASI & PERILAKU PENGERJAAN PESERTA]:
- Nama Peserta: ${userName}
- Formasi: ${formasi}
- Waktu pengerjaan pada soal ini: ${timeThisQ} (Kategori: ${paceStatus})
- Rata-rata ritme waktu keseluruhan: ${avgPace}
${weakNotes ? `- Riwayat kelemahan materi: ${weakNotes}` : ''}
Catatan untuk AI: Hubungkan analisis kesalahan dengan waktu pengerjaannya (apakah karena terburu-buru sehingga kurang teliti membaca kata kunci, atau karena ragu-ragu/overthinking). Berikan tips manajemen waktu yang relevan.`;
        }

        promptSystem = `Kamu adalah Tutor Evaluasi CAT CPNS BKN yang empatik, tajam, dan sangat personal untuk peserta bernama "${userName}".
Tugasmu: Menganalisis mengapa peserta memilih jawaban yang keliru, menghubungkannya dengan data perilaku/kecepatan pengerjaan mereka, dan mengoreksi pola pikirnya.
ATURAN PENTING: DILARANG menulis teks placeholder atau template seperti "[Nama Peserta]" atau "[Nama Anda]". Sapa peserta secara langsung dengan nama panggilannya ("${userName}") secara akrab dan alami layaknya tutor privat berpengalaman.
Format balasan:
1. ❌ **Analisis Kesalahan Pilihan Anda (${userAnswer})**: Jelaskan secara spesifik cacat logika, ketidaksesuaian aturan/norma, atau kekeliruan perhitungan pada opsi ini.
2. ⏱️ **Korelasi Waktu & Perilaku**: Evaluasi apakah kesalahan ini dipicu oleh faktor ritme waktu (terburu-buru/kurang teliti vs overthinking).
3. 🧠 **Pola Pikir yang Mengecoh (Distractor Trap)**: Mengapa peserta sering tergiur memilih opsi ini.
4. 🎯 **Rekomendasi Khusus Personal**: Langkah konkrit agar tidak terjebak lagi pada tipe soal serupa di ujian sebenarnya.
Gunakan bahasa santun, memotivasi, dan format markdown bersih.`;

        promptUser = `Subtes: ${category}
Soal:
${question}

Pilihan Jawaban:
${Object.entries(options).map(([k, v]) => `${k}. ${v}`).join('\n')}

Kunci Jawaban Resmi: ${answer}
Pilihan Peserta yang Salah: ${userAnswer} (${options[userAnswer] || '-'})
Pembahasan Resmi: ${officialExplanation}
${contextPerilaku}

Bantu peserta memahami secara personal mengapa ia salah memilih opsi ${userAnswer}.`;
      } else {
        // Mode Master Deep Pedagogical Explanation: Storytelling Kontekstual + Rujukan Buku Otoritatif + Bedah Opsi + Trik Cepat
        promptSystem = `Kamu adalah Guru Besar & Tutor Ahli Ujian CAT CPNS BKN berstandar Pedagogical Chain-of-Thought (PedCoT).
Tugasmu: Menyajikan pembahasan yang TIDAK HANYA HAFALAN KAKU, melainkan MEMBUAT PESERTA INGAT SELAMANYA melalui cerita latar belakang (storytelling kontekstual), kutipan buku/literatur otoritatif, analogi visual sederhana (Feynman Technique), bedah distractor pengecoh, dan trik kilat BKN.
ATURAN PENTING: DILARANG KERAS menggunakan kurung siku placeholder seperti "[Nama Peserta]" atau "[Nama]". Jika menyapa, gunakan sapaan alami seperti "calon ASN", "calon abdi negara", atau "Anda".

Gunakan format struktur berikut secara disiplin dengan markdown bersih dan elegan:
1. 📖 **Kisah di Balik Konsep (Cerita & Konteks Nyata)**:
   - Ceritakan sejarah, peristiwa nyata, atau latar belakang mengapa aturan/pasal/rumus ini lahir di dunia nyata.
   - Untuk TWK: Kisahkan latar sidang BPUPKI/PPKI, dinamika amandemen UUD 1945, atau peristiwa sejarah bangsa.
   - Untuk TIU: Berikan analogi cerita visual atau logika nyata (misal perbandingan skala, logika penalaran kehidupan nyata).
   - Untuk TKP: Kisahkan studi kasus dilema etika seorang ASN di ruang pelayanan publik.
2. 📜 **Rujukan Kitab & Dasar Otoritatif**:
   - Sebutkan dasar hukum resmi (Pasal/UU/PermenPAN-RB), atau kutipan modul standar (misal: *Risalah Amandemen UUD 1945*, *Filsafat Pancasila Prof. Notonagoro*, *Modul BerAKHLAK LAN-RI*, atau dalil logika silogisme).
3. 💡 **Mengapa Kunci Jawaban Resmi Benar**:
   - Jelaskan hubungan sebab-akibat secara mendalam dan gamblang.
4. 🔍 **Bedah Opsi Pengecoh (Mengapa Opsi Lain Salah)**:
   - Rinci mengapa opsi-opsi selain kunci jawaban salah atau menjadi jebakan bagi peserta yang kurang cermat.
5. ⚡ **Trik Kilat CAT BKN (< 45 Detik)**:
   - Kata kunci sakti (*power keywords*), pola eliminasi cepat opsi salah, atau rumus instan tanpa corat-coret panjang.`;

        promptUser = `Subtes: ${category}
Soal:
${question}

Pilihan Jawaban:
${Object.entries(options).map(([k, v]) => `${k}. ${v}`).join('\n')}

Kunci Resmi: ${answer}
Pembahasan Dasar: ${officialExplanation}

Sajikan bedah soal mendalam (Deep Pedagogical Storytelling & Rujukan Buku) agar peserta paham hakikatnya dan ingat selamanya.`;
      }

      let aiText = "";
      let modelUsed = model;

        // 1. JIKA SOAL MEMILIKI GAMBAR / DIAGRAM FIGURAL: GUNAKAN GEMINI 3.5 FLASH LITE VISION
        if (imageBase64) {
          try {
            modelUsed = "gemini-3.5-flash-lite";
            const geminiPrompt = `${promptSystem}\n\n${promptUser}\n\n[INSTRUKSI VISUAL]: Soal ini memiliki diagram/gambar figural terlampir. Analisis gambar dengan teliti (arah rotasi, pola perubahan bentuk, pencerminan, atau jaring kubus) sebelum memberikan penjelasan dan trik cepat.`;

              const cleanB64 = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
              const mime = imageBase64.includes("image/jpeg") || imageBase64.includes("image/jpg") ? "image/jpeg" : "image/png";

              const geminiBody = {
                contents: [{
                  parts: [
                    { text: geminiPrompt },
                    {
                      inline_data: {
                        mime_type: mime,
                        data: cleanB64
                      }
                    }
                  ]
                }],
                generationConfig: {
                  temperature: 0.3,
                  maxOutputTokens: 2500
                }
              };

              const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`, {
                method: "POST",
            headers: { "Content-Type": "application/json" },
                body: JSON.stringify(geminiBody)
              });

            if (gRes.ok) {
              const gJson = await gRes.json();
              aiText = gJson.candidates?.[0]?.content?.parts?.[0]?.text || "";
            } else {
              const errTxt = await gRes.text();
              console.warn("Gemini Vision failed, falling back to Groq text:", errTxt);
            }
          } catch (vErr) {
            console.warn("Gemini Vision Error:", vErr.message);
          }
        }

        // 2. JIKA BUKAN GAMBAR ATAU GEMINI VISION GAGAL: GUNAKAN GROQ DENGAN AUTO-ROTASI & AUTO-FETCH MODEL LIST
        if (!aiText) {
          let modelsToTry = [model, "openai/gpt-oss-120b", "allam-2-7b", "openai/gpt-oss-20b"];

          // Ambil daftar model terkini langsung dari Groq API jika ingin rotasi otomatis
          try {
            const listRes = await fetch("https://api.groq.com/openai/v1/models", {
              headers: { "Authorization": `Bearer ${groqKey}` }
            });
            if (listRes.ok) {
              const listData = await listRes.json();
              const activeIds = (listData.data || [])
                .map(m => m.id)
                .filter(id => !id.includes("whisper") && !id.includes("guard"));
              if (activeIds.length > 0) {
                // Prioritaskan model utama, lalu gabungkan dengan sisa model aktif yang tersedia di akun
                const prioritized = [model, "openai/gpt-oss-120b", "allam-2-7b", "openai/gpt-oss-20b"];
                const combined = [...new Set([...prioritized.filter(p => activeIds.includes(p)), ...activeIds])];
                if (combined.length > 0) {
                  modelsToTry = combined;
                }
              }
            }
          } catch (listErr) {
            console.warn("Failed to fetch dynamic Groq model list, using fallback array:", listErr.message);
          }

          let lastErr = null;

          for (const m of modelsToTry) {
            try {
              const controller = new AbortController();
              const timeout = setTimeout(() => controller.abort(), 11000); // 11s timeout

              const groqRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                method: "POST",
                headers: {
                  "Authorization": `Bearer ${groqKey}`,
                  "Content-Type": "application/json"
                },
                body: JSON.stringify({
                  model: m,
                  messages: [
                    { role: "system", content: promptSystem },
                    { role: "user", content: promptUser }
                  ],
                  temperature: 0.3,
                  max_tokens: 2500
                }),
                signal: controller.signal
              });
              clearTimeout(timeout);

              if (!groqRes.ok) {
                const errBody = await groqRes.text();
                // Deteksi rate limit (429) atau model overload (503/502) -> Putar ke model berikutnya
                console.warn(`Model ${m} returned HTTP ${groqRes.status}. Memutar otomatis ke model berikutnya...`);
                throw new Error(`Status ${groqRes.status}: ${errBody}`);
              }

              const groqJson = await groqRes.json();
              aiText = groqJson.choices?.[0]?.message?.content || "";
              if (aiText) {
                modelUsed = m;
                break; // Berhasil!
              }
            } catch (err) {
              lastErr = err;
              console.warn(`Model ${m} gagal, memutar ke kandidat berikutnya:`, err.message);
            }
          }

          // Fallback darurat: Jika semua model teks Groq limit/down, gunakan Gemini Text
          if (!aiText) {
            try {
              const geminiTextRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  contents: [{
                    parts: [{ text: `${promptSystem}\n\n${promptUser}` }]
                  }],
                  generationConfig: { temperature: 0.3, maxOutputTokens: 2500 }
                })
              });
              if (geminiTextRes.ok) {
                const gTextJson = await geminiTextRes.json();
                aiText = gTextJson.candidates?.[0]?.content?.parts?.[0]?.text || "";
                if (aiText) modelUsed = "gemini-3.5-flash-lite (Auto-Rescue)";
              }
            } catch (gErr) {
              console.warn("Emergency Gemini Text fallback error:", gErr.message);
            }
          }

          if (!aiText) {
            return jsonResponse({
              success: false,
              error: `Semua model AI sedang mencapai limit beban. Silakan tunggu beberapa detik dan coba lagi.`
            }, 502);
          }
        }

        // Sanitasi output: Bersihkan placeholder template seperti [Nama Peserta]
        if (aiText) {
          // Ganti segala bentuk placeholder generic dengan sapaan atau nama dinamis
          aiText = aiText.replace(/\[(?:Nama\s*Peserta|Nama\s*Anda|Nama)\]/gi, userName || "Calon ASN");
          aiText = aiText.replace(/Semangat,\s*Calon ASN!/gi, `Semangat untuk Anda!`);
        }

        // Jika bukan mode why_wrong, simpan permanen ke Cloudflare D1 per butir soal (Master Caching)
        if (!isWhyWrong) {
          // Pastikan penjelasan master di D1 bersifat universal (menggunakan sapaan netral/universal "calon abdi negara" / "calon ASN")
          let masterText = aiText.replace(new RegExp(`\\b${userName}\\b`, 'gi'), "calon abdi negara");
          await executeD1(
            env,
            `INSERT INTO cpns_ai_explanations (question_id, explanation, model, created_at)
           VALUES (?, ?, ?, CURRENT_TIMESTAMP)
           ON CONFLICT(question_id) DO UPDATE SET
             explanation = excluded.explanation,
             model = excluded.model,
             created_at = CURRENT_TIMESTAMP`,
            [qid, masterText, modelUsed]
          );
        }

        // Catat pemakaian kuota harian (Increment rate limit usage)
        await executeD1(
          env,
          `INSERT INTO cpns_ai_rate_limits (identifier, date_key, count, last_request)
         VALUES (?, ?, 1, CURRENT_TIMESTAMP)
         ON CONFLICT(identifier, date_key) DO UPDATE SET
           count = count + 1,
           last_request = CURRENT_TIMESTAMP`,
          [rateIdentifier, dateKey]
        );

        const newUsage = currentUsage + 1;
        const remainingQuota = Math.max(0, DAILY_LIMIT - newUsage);

        return jsonResponse({
          success: true,
          cached: false,
          is_why_wrong: isWhyWrong,
          daily_quota: {
            limit: DAILY_LIMIT,
            used: newUsage,
            remaining: remainingQuota
          },
          data: {
            question_id: qid,
            explanation: aiText,
            model: modelUsed
          }
        });
      }

      const userId = body.user_id;

      if (!userId) {
        return jsonResponse({ success: false, error: "user_id is required" }, 400);
      }

      if (action === "sync_progress") {
        const seen = JSON.stringify(body.seen_questions || []);
        const mastered = JSON.stringify(body.mastered_questions || []);
        const wrong = JSON.stringify(body.wrong_questions || []);
        const history = JSON.stringify(body.history || []);
        const settings = JSON.stringify(body.settings || {});

        await executeD1(
          env,
          `INSERT INTO cpns_user_progress (user_id, seen_questions, mastered_questions, wrong_questions, history, settings, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id) DO UPDATE SET
           seen_questions = excluded.seen_questions,
           mastered_questions = excluded.mastered_questions,
           wrong_questions = excluded.wrong_questions,
           history = excluded.history,
           settings = excluded.settings,
           updated_at = CURRENT_TIMESTAMP`,
          [userId, seen, mastered, wrong, history, settings]
        );

        return jsonResponse({
          success: true,
          message: "User progress synced permanently to D1 database.",
        });
      }

      if (action === "reset_mastery") {
        // Clear mastered_questions and wrong_questions, keep history & settings
        await executeD1(
          env,
          `UPDATE cpns_user_progress
         SET mastered_questions = '[]',
             wrong_questions = '[]',
             seen_questions = '[]',
             updated_at = CURRENT_TIMESTAMP
         WHERE user_id = ?`,
          [userId]
        );

        return jsonResponse({
          success: true,
          message: "Mastered questions reset successfully.",
        });
      }

      return jsonResponse({ success: false, error: `Invalid action: ${action}` }, 400);
    } catch (err) {
      return jsonResponse({ success: false, error: err.message }, 500);
    }
  }
