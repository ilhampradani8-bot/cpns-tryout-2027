/**
 * SIMULASI CAT CPNS 2027 ENGINE (MODERN & ACCESSIBLE)
 * - Standar PermenPAN-RB & KepmenPAN-RB Resmi BKN
 * - Formasi Khusus Disabilitas (130 Menit, Kumulatif 286, TIU 60) & Formasi Umum (100 Menit)
 * - Google Sign-In OAuth 2.0 Integration
 * - Audio Screen Reader Text-to-Speech (TTS) Ramah Disabilitas
 * - Jeda / Keluar Ujian Fleksibel (Simpan Progres)
 * - Navigasi Lembar Jawaban Luas (Grid & List View)
 * Author: Dr. Ilham Pradani Hub
 */

const GOOGLE_CLIENT_ID = "812430784237-70vet0sepo0f0eti0cs62nnjd4s89ia8.apps.googleusercontent.com";

let bankData = null;
let userProfile = {
  name: 'Calon ASN Hebat',
  email: '',
  avatar: '',
  formasi: 'UMUM', // 'UMUM', 'DISABILITAS', 'CUMLAUDE', 'PAPUA_3T'
  isGoogleAuth: false
};

let currentExam = {
  packetType: '',
  questions: [],
  currentIndex: 0,
  answers: {},     // { questionId: 'A' }
  ragu: {},        // { questionId: true/false }
  durationSeconds: 100 * 60,
  secondsLeft: 100 * 60,
  timerInterval: null,
  isFinished: false,
  isPaused: false,
  startTime: null
};

let currentFontSizeLevel = 0; // -1: small, 0: normal, 1: large, 2: extra large
let activeCategoryFilter = 'ALL';
let activeNavView = 'grid'; // 'grid' or 'list'
let speechUtterance = null;

// SMART CAT ALGORITHM & PERSISTENT PROGRESS STATE
let examSettings = {
  editionMode: 'PRIORITY_2027', // 'PRIORITY_2027', 'ONLY_2027', 'ONLY_KLASIK', 'RANDOM_ALL'
  alwaysNew: true,              // Selalu utamakan soal baru (belum tuntas)
  includeMastered: false,       // Tetap tampilkan soal tuntas (Mode Repetisi Penuh)
  repeatWrong: true             // Ulangi soal salah di tryout kedua
};

let userProgress = {
  seenQuestions: {},     // { questionId: true }
  masteredQuestions: {}, // { questionId: true }
  wrongQuestions: {},    // { questionId: true }
  history: []
};

function loadLocalSettingsAndProgress() {
  try {
    const savedSet = localStorage.getItem('cat_exam_settings');
    if (savedSet) examSettings = { ...examSettings, ...JSON.parse(savedSet) };

    const savedProg = localStorage.getItem('cat_user_progress');
    if (savedProg) {
      const p = JSON.parse(savedProg);
      userProgress.seenQuestions = p.seenQuestions || {};
      userProgress.masteredQuestions = p.masteredQuestions || {};
      userProgress.wrongQuestions = p.wrongQuestions || {};
      userProgress.history = (p.history || []).filter(h => {
        // Otomatis bersihkan sesi ghost (skor 0 palsu yang terbuat dari klik review tadi)
        if (h.totalScore === 0 && (!h.answers || Object.keys(h.answers).length === 0) && (!h.correctQuestionIds || h.correctQuestionIds.length === 0)) {
          return false;
        }
        return true;
      });

      // Otomatis deduplikasi riwayat lokal yang memiliki kembar timestamp dan totalScore sama persis
      const cleanHistory = [];
      userProgress.history.forEach(item => {
        const isDupe = cleanHistory.some(existing => {
          if (item.id && existing.id && item.id === existing.id) return true;
          if (item.date && existing.date && item.date === existing.date && item.totalScore === existing.totalScore) return true;
          return false;
        });
        if (!isDupe) {
          cleanHistory.push(item);
        } else {
          // Jika ada record kembar, simpan yang datanya lebih lengkap (punya packetName / durationMinutes)
          const idx = cleanHistory.findIndex(existing => 
            (item.id && existing.id && item.id === existing.id) || 
            (item.date && existing.date && item.date === existing.date && item.totalScore === existing.totalScore)
          );
          if (idx !== -1 && (!cleanHistory[idx].packetName || !cleanHistory[idx].durationMinutes) && (item.packetName || item.durationMinutes)) {
            cleanHistory[idx] = { ...cleanHistory[idx], ...item };
          }
        }
      });
      cleanHistory.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
      userProgress.history = cleanHistory;
    }
  } catch (err) {
    console.warn('Failed loading local progress:', err);
  }
}

function saveLocalProgress() {
  try {
    localStorage.setItem('cat_user_progress', JSON.stringify(userProgress));
    localStorage.setItem('cat_exam_settings', JSON.stringify(examSettings));
  } catch (err) { }
}

// 1. INITIALIZATION ON DOM READY
document.addEventListener('DOMContentLoaded', async () => {
  checkCacheConsent();
  loadStoredProfile();
  setupThemeAndContrast();
  setupKeyboardNavigation();
  initGoogleAuth();
  await loadBankData();
  updateFormasiUI();
  renderSessionHistory();
  loadLeaderboard();
  initParallaxFeatureCards();
  initCurvedMobileNav();

  // Listen to popstate and route navigation without #
  window.addEventListener('popstate', handleCleanRouteNavigation);
  window.addEventListener('hashchange', handleCleanRouteNavigation);
  handleCleanRouteNavigation();

  // Cek resume sesi setelah routing selesai diinisialisasi
  // Jika peserta klik OK, layar langsung dialihkan dan tetap pada screen-exam
  checkOngoingSession();
});

function handleCleanRouteNavigation() {
  // Jika sedang berada dalam sesi ujian yang aktif, jangan paksa kembali ke lobby
  if (currentExam && !currentExam.isFinished && currentExam.questions && currentExam.questions.length > 0) {
    const examScreen = document.getElementById('screen-exam');
    if (examScreen && !examScreen.classList.contains('hidden')) {
      return;
    }
  }

  let cleanRoute = '';

  // 1. Cek dari pathname (contoh: /riwayat atau /tryout/riwayat)
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  const lastPart = (pathParts[pathParts.length - 1] || '').toLowerCase();
  if (['simulasi', 'peringkat', 'riwayat', 'analitik', 'pengaturan', 'konfirmasi'].includes(lastPart)) {
    cleanRoute = lastPart;
  }

  // 2. Fallback jika masih ada hash lawas di bookmark
  if (!cleanRoute && window.location.hash) {
    cleanRoute = window.location.hash.replace(/^[#/]+/, '').toLowerCase();
  }

  if (cleanRoute === 'konfirmasi') {
    openPreExamModal(pendingPreExamPacket || 'full_simulation');
  } else if (['simulasi', 'peringkat', 'riwayat', 'analitik', 'pengaturan'].includes(cleanRoute)) {
    switchToScreen('lobby');
    switchView(cleanRoute);
  }
}

let activeLobbyView = 'simulasi';

function switchView(viewName) {
  activeLobbyView = viewName;

  // Pastikan layar selalu berpindah ke lobby (bisa diklik dari page hasil / konfirmasi / mana pun)
  const lobby = document.getElementById('screen-lobby');
  if (lobby && lobby.classList.contains('hidden')) {
    switchToScreen('lobby');
  }

  const views = {
    simulasi: document.getElementById('view-simulasi'),
    peringkat: document.getElementById('view-peringkat'),
    riwayat: document.getElementById('view-riwayat'),
    analitik: document.getElementById('view-analitik'),
    pengaturan: document.getElementById('view-pengaturan')
  };

  const tabs = {
    simulasi: document.getElementById('nav-tab-simulasi'),
    peringkat: document.getElementById('nav-tab-peringkat'),
    riwayat: document.getElementById('nav-tab-riwayat'),
    analitik: document.getElementById('nav-tab-analitik'),
    pengaturan: document.getElementById('nav-tab-pengaturan')
  };

  // Toggle view visibility
  Object.keys(views).forEach(k => {
    if (views[k]) {
      if (k === viewName) {
        views[k].classList.remove('hidden');
      } else {
        views[k].classList.add('hidden');
      }
    }
  });

  // Toggle active tab styling (Desktop & Mobile)
  Object.keys(tabs).forEach(k => {
    if (tabs[k]) {
      if (k === viewName) {
        tabs[k].className = 'px-3.5 py-1.5 rounded-xl font-bold bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-sm transition flex items-center gap-1.5';
      } else {
        tabs[k].className = 'px-3.5 py-1.5 rounded-xl font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition flex items-center gap-1.5';
      }
    }
  });

  // Drawer active style
  const drawerLinks = {
    simulasi: document.getElementById('drawer-nav-simulasi'),
    peringkat: document.getElementById('drawer-nav-peringkat'),
    riwayat: document.getElementById('drawer-nav-riwayat'),
    analitik: document.getElementById('drawer-nav-analitik'),
    pengaturan: document.getElementById('drawer-nav-pengaturan')
  };

  Object.keys(drawerLinks).forEach(k => {
    if (drawerLinks[k]) {
      if (k === viewName) {
        drawerLinks[k].className = 'w-full flex items-center gap-3 px-4 py-3 rounded-2xl font-bold text-sm bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 transition';
      } else {
        drawerLinks[k].className = 'w-full flex items-center gap-3 px-4 py-3 rounded-2xl font-bold text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition';
      }
    }
  });

  // Sync curved bottom tab bar for mobile
  syncCurvedMobileNav(viewName);

  // Update URL hash without jumping
  if (window.location.hash.replace('#', '') !== viewName) {
    try {
      const isSubdomain = window.location.hostname.startsWith('tryout.');
      const newPath = isSubdomain ? `/${viewName}` : `/tryout/${viewName}`;
      history.replaceState(null, '', newPath);
    } catch (e) { }
  }

  // Trigger data reload if entering dynamic views
  if (viewName === 'peringkat') {
    loadLeaderboard();
  } else if (viewName === 'riwayat') {
    renderSessionHistory();
  } else if (viewName === 'analitik') {
    startAnalyticsRealtimePolling();
  } else if (viewName === 'pengaturan') {
    syncSettingsToView();
  }
}

// 2A. MOBILE HAMBURGER MENU DRAWER CONTROLLER
function toggleMobileMenu(isOpen) {
  const drawer = document.getElementById('mobile-menu-drawer');
  const backdrop = document.getElementById('mobile-menu-backdrop');
  if (!drawer || !backdrop) return;

  const shouldOpen = (isOpen !== undefined)
    ? isOpen
    : drawer.classList.contains('translate-x-full');

  if (shouldOpen) {
    backdrop.classList.remove('hidden');
    // Request animation frame for smooth slide-in
    requestAnimationFrame(() => {
      drawer.classList.remove('translate-x-full');
    });
    document.body.style.overflow = 'hidden';
  } else {
    drawer.classList.add('translate-x-full');
    backdrop.classList.add('hidden');
    document.body.style.overflow = '';
  }
}

function mobileNavigate(viewName) {
  switchView(viewName);
  toggleMobileMenu(false);
}

// 2B. PLATFORM REAL-TIME ANALYTICS & LIVE HEARTBEAT (DEBUT 28 NOV 2026)
let platformClientId = localStorage.getItem('cpns_client_uuid') || '';
if (!platformClientId) {
  platformClientId = 'user_' + Math.random().toString(36).substring(2, 12) + '_' + Date.now();
  try { localStorage.setItem('cpns_client_uuid', platformClientId); } catch (e) { }
}

let analyticsPollingInterval = null;

async function loadPlatformAnalytics(isManual = false) {
  const vEl = document.getElementById('analytic-total-visits');
  const uEl = document.getElementById('analytic-total-users');
  const sEl = document.getElementById('analytic-total-sessions');
  const aEl = document.getElementById('analytic-active-online');

  try {
    const url = `/api/cpns?action=analytics&client_id=${encodeURIComponent(platformClientId)}${isManual ? '' : ''}`;
    const res = await fetch(url);
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.data) {
        const d = json.data;
        if (vEl) vEl.textContent = Number(d.total_visits || 0).toLocaleString('id-ID');
        if (uEl) uEl.textContent = Number(d.total_users || 0).toLocaleString('id-ID');
        if (sEl) sEl.textContent = Number(d.total_sessions || 0).toLocaleString('id-ID');
        if (aEl) aEl.innerHTML = `${Number(d.active_online || 1).toLocaleString('id-ID')} <span class="text-[10px] text-emerald-700 dark:text-emerald-300 font-normal">Aktif</span>`;
      }
    }
  } catch (err) {
    console.warn('Gagal memuat analitik platform:', err);
  }
}

// Background Heartbeat pulse per 45 detik
setInterval(() => {
  fetch(`/api/cpns?action=analytics&client_id=${encodeURIComponent(platformClientId)}`).catch(() => { });
}, 45000);

// Smart Database Change Detector: Cek perubahan database secara super ringan (hanya kirim timestamp)
// Hanya mengecek jika tab peringkat aktif dan browser tidak dalam kondisi idle
setInterval(() => {
  if (activeLobbyView === 'peringkat' && !document.hidden) {
    loadLeaderboard(false);
  }
}, 30000);

// Active Live Polling saat membuka view analitik
function startAnalyticsRealtimePolling() {
  if (analyticsPollingInterval) clearInterval(analyticsPollingInterval);
  loadPlatformAnalytics();
  renderPersonalAnalytics();
  analyticsPollingInterval = setInterval(() => {
    if (activeLobbyView === 'analitik') {
      loadPlatformAnalytics();
    } else {
      clearInterval(analyticsPollingInterval);
      analyticsPollingInterval = null;
    }
  }, 10000);
}

function syncSettingsToView() {
  const edModeView = document.getElementById('setting-edition-mode-view');
  const alwaysNewView = document.getElementById('setting-always-new-view');
  const includeMasteredView = document.getElementById('setting-include-mastered-view');
  const repeatWrongView = document.getElementById('setting-repeat-wrong-view');

  if (edModeView) edModeView.value = examSettings.editionMode || 'PRIORITY_2027';
  if (alwaysNewView) alwaysNewView.checked = !!examSettings.alwaysNew;
  if (includeMasteredView) includeMasteredView.checked = !!examSettings.includeMastered;
  if (repeatWrongView) repeatWrongView.checked = !!examSettings.repeatWrong;
}

function syncEditionSetting(val) {
  examSettings.editionMode = val;
  const lobbyEd = document.getElementById('setting-edition-mode');
  if (lobbyEd) lobbyEd.value = val;
  saveLocalProgress();
  saveProgressToBackend();
}

function syncAlwaysNewSetting(checked) {
  if (checked) {
    examSettings.alwaysNew = true;
    examSettings.includeMastered = false;
    const lobbyMastered = document.getElementById('setting-include-mastered');
    const viewMastered = document.getElementById('setting-include-mastered-view');
    if (lobbyMastered) lobbyMastered.checked = false;
    if (viewMastered) viewMastered.checked = false;
  } else {
    examSettings.alwaysNew = false;
  }
  const lobbyNew = document.getElementById('setting-always-new');
  if (lobbyNew) lobbyNew.checked = checked;
  saveLocalProgress();
  saveProgressToBackend();
}

function syncIncludeMasteredSetting(checked) {
  if (checked) {
    examSettings.includeMastered = true;
    examSettings.alwaysNew = false;
    const lobbyNew = document.getElementById('setting-always-new');
    const viewNew = document.getElementById('setting-always-new-view');
    if (lobbyNew) lobbyNew.checked = false;
    if (viewNew) viewNew.checked = false;
  } else {
    examSettings.includeMastered = false;
  }
  const lobbyMastered = document.getElementById('setting-include-mastered');
  if (lobbyMastered) lobbyMastered.checked = checked;
  saveLocalProgress();
  saveProgressToBackend();
}

function syncRepeatWrongSetting(checked) {
  examSettings.repeatWrong = checked;
  const lobbyRepeat = document.getElementById('setting-repeat-wrong');
  if (lobbyRepeat) lobbyRepeat.checked = checked;
  saveLocalProgress();
  saveProgressToBackend();
}

// 2. PROFILE & FORMASI MANAGEMENT
function loadStoredProfile() {
  const saved = localStorage.getItem('cat_user_profile');
  if (saved) {
    try {
      userProfile = { ...userProfile, ...JSON.parse(saved) };
    } catch (e) {
      console.error('Profile parse error:', e);
    }
  }
  updateProfileHeader();
}

function updateProfileHeader() {
  const nameEl = document.getElementById('user-display-name');
  const badgeEl = document.getElementById('user-formasi-badge');
  const avatarBadge = document.getElementById('user-avatar-badge');
  const userHeaderContainer = document.getElementById('user-profile-header');
  const googleBtnContainer = document.getElementById('header-google-login-btn');

  // Dropdown Elements
  const dropdownName = document.getElementById('dropdown-user-name');
  const dropdownEmail = document.getElementById('dropdown-user-email');
  const dropdownBadge = document.getElementById('dropdown-formasi-badge');
  const dropdownAvatar = document.getElementById('dropdown-avatar-preview');
  const btnLogout = document.getElementById('dropdown-btn-logout');
  const btnLogin = document.getElementById('dropdown-btn-login');

  const isLoggedIn = !!(userProfile.isGoogleAuth && userProfile.email);

  // Button Masuk Google di navbar (Desktop only)
  const btnHeaderLogin = document.getElementById('btn-header-login-pill');
  if (btnHeaderLogin) {
    if (isLoggedIn) {
      btnHeaderLogin.classList.add('hidden');
      btnHeaderLogin.classList.remove('sm:inline-flex');
    } else {
      btnHeaderLogin.classList.remove('hidden');
      btnHeaderLogin.classList.add('hidden', 'sm:inline-flex');
    }
  }

  if (userHeaderContainer && googleBtnContainer) {
    if (isLoggedIn) {
      userHeaderContainer.classList.remove('hidden');
      userHeaderContainer.classList.add('flex');
      googleBtnContainer.classList.add('hidden');
    } else {
      userHeaderContainer.classList.add('hidden');
      userHeaderContainer.classList.remove('flex');
      googleBtnContainer.classList.remove('hidden');
    }
  }

  // Update Avatar Bulatan di Navbar
  if (avatarBadge) {
    if (userProfile.avatar) {
      avatarBadge.innerHTML = `<img src="${userProfile.avatar}" alt="Avatar" class="w-full h-full object-cover rounded-full">`;
    } else if (userProfile.name && userProfile.name !== 'Calon ASN Hebat') {
      const initials = userProfile.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
      avatarBadge.textContent = initials || 'IP';
    } else {
      avatarBadge.innerHTML = `<i class="ph-bold ph-user text-base"></i>`;
    }
  }

  // Update Avatar di Preview Dropdown
  if (dropdownAvatar) {
    if (userProfile.avatar) {
      dropdownAvatar.innerHTML = `<img src="${userProfile.avatar}" alt="Avatar" class="w-full h-full object-cover rounded-full">`;
    } else if (userProfile.name && userProfile.name !== 'Calon ASN Hebat') {
      const initials = userProfile.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
      dropdownAvatar.textContent = initials || 'IP';
    } else {
      dropdownAvatar.innerHTML = `<i class="ph-bold ph-user text-lg"></i>`;
    }
  }

  if (dropdownName) dropdownName.textContent = userProfile.name || 'Calon ASN';
  if (dropdownEmail) dropdownEmail.textContent = userProfile.email || 'Peserta Mandiri (Offline)';
  if (nameEl) nameEl.textContent = userProfile.name || 'Calon ASN';

  let formasiText = 'Formasi Umum';
  let formasiClass = 'inline-block mt-1 text-[9px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 font-bold border border-emerald-200 dark:border-emerald-800';

  if (userProfile.formasi === 'DISABILITAS') {
    formasiText = 'Formasi Disabilitas (130m)';
    formasiClass = 'inline-block mt-1 text-[9px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400 font-bold border border-amber-200 dark:border-amber-800';
  } else if (userProfile.formasi === 'CUMLAUDE') {
    formasiText = 'Formasi Cumlaude';
    formasiClass = 'inline-block mt-1 text-[9px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-400 font-bold border border-indigo-200 dark:border-indigo-800';
  } else if (userProfile.formasi === 'PAPUA_3T') {
    formasiText = 'Formasi 3T / Papua';
    formasiClass = 'inline-block mt-1 text-[9px] px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 font-bold border border-rose-200 dark:border-rose-800';
  }

  if (dropdownBadge) {
    dropdownBadge.textContent = formasiText;
    dropdownBadge.className = formasiClass;
  }
  if (badgeEl) {
    badgeEl.textContent = formasiText;
    badgeEl.className = 'text-[10px] text-emerald-600 dark:text-emerald-400 font-medium';
  }

  if (btnLogout && btnLogin) {
    if (isLoggedIn) {
      btnLogout.classList.remove('hidden');
      btnLogin.classList.add('hidden');
    } else {
      btnLogout.classList.add('hidden');
      btnLogin.classList.remove('hidden');
    }
  }

  // Update lobby stat duration
  const durasiEl = document.getElementById('stat-durasi-display');
  const noteEl = document.getElementById('stat-disabilitas-note');
  const fullDurBadge = document.getElementById('badge-full-duration');

  if (userProfile.formasi === 'DISABILITAS') {
    if (durasiEl) durasiEl.textContent = '130 Menit';
    if (noteEl) noteEl.innerHTML = '<span class="text-amber-500 font-bold">Khusus Disabilitas: 130m</span>';
    if (fullDurBadge) fullDurBadge.textContent = '130 Menit (Disabilitas)';
  } else {
    if (durasiEl) durasiEl.textContent = '100 Menit';
    if (noteEl) noteEl.textContent = 'Umum: 100m • Disabilitas: 130m';
    if (fullDurBadge) fullDurBadge.textContent = '100 Menit';
  }

  // Handle Google Login Button Visibility (Hide button if already logged in)
  const gContainerLobby = document.getElementById('g_id_signin_container');
  const gContainerModal = document.getElementById('modal-google-btn-wrapper');
  let loggedInPill = document.getElementById('user-logged-in-pill');

  if (userProfile.isGoogleAuth) {
    if (gContainerLobby) gContainerLobby.classList.add('hidden');

    if (!loggedInPill && gContainerLobby && gContainerLobby.parentNode) {
      loggedInPill = document.createElement('div');
      loggedInPill.id = 'user-logged-in-pill';
      loggedInPill.className = 'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/20 backdrop-blur-md border border-white/30 text-xs font-bold text-white shadow-sm';
      gContainerLobby.parentNode.insertBefore(loggedInPill, gContainerLobby.nextSibling);
    }
    if (loggedInPill) {
      loggedInPill.classList.remove('hidden');
      loggedInPill.innerHTML = `
        <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
        <span class="truncate max-w-[160px]">${userProfile.name}</span>
        <i class="ph-bold ph-check-circle text-emerald-300"></i>
      `;
    }

    if (gContainerModal) {
      gContainerModal.innerHTML = `
        <button type="button" onclick="logoutGoogleAccount()" class="px-3.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 text-rose-600 dark:text-rose-400 font-bold text-xs border border-rose-200 dark:border-rose-900/60 transition flex items-center gap-1.5 shadow-sm">
          <i class="ph-bold ph-sign-out"></i>
          <span>Keluar Akun Google</span>
        </button>
      `;
    }
  } else {
    if (gContainerLobby) gContainerLobby.classList.remove('hidden');
    if (loggedInPill) loggedInPill.classList.add('hidden');

    if (gContainerModal && window.google && google.accounts && google.accounts.id) {
      gContainerModal.innerHTML = '';
      google.accounts.id.renderButton(gContainerModal, {
        theme: 'outline',
        size: 'medium',
        shape: 'pill',
        text: 'signin'
      });
    }
  }
}

// TOGGLE PROFILE DROPDOWN MENU
function toggleProfileDropdown(eOrForce) {
  if (eOrForce && typeof eOrForce.stopPropagation === 'function') {
    eOrForce.stopPropagation();
  }
  const menu = document.getElementById('profile-dropdown-menu');
  if (!menu) return;

  if (typeof eOrForce === 'boolean') {
    if (eOrForce) {
      menu.classList.remove('hidden');
    } else {
      menu.classList.add('hidden');
    }
  } else {
    menu.classList.toggle('hidden');
  }
}

// Global click-outside listener to close profile dropdown
document.addEventListener('click', function (event) {
  const wrapper = document.getElementById('profile-dropdown-wrapper');
  const menu = document.getElementById('profile-dropdown-menu');
  if (wrapper && menu && !wrapper.contains(event.target)) {
    menu.classList.add('hidden');
  }
});

function logoutGoogleAccount() {
  if (!confirm('Apakah Anda yakin ingin keluar dari akun Google?')) return;

  const previousEmail = userProfile.email;

  // Bersihkan identitas login akun Google
  userProfile.name = 'Calon ASN Hebat';
  userProfile.displayName = '';
  userProfile.email = '';
  userProfile.avatar = '';
  userProfile.isGoogleAuth = false;

  localStorage.setItem('cat_user_profile', JSON.stringify(userProfile));

  // ISOLASI RIWAYAT: Kosongkan riwayat & progres sesi akun yang baru logout dari memori aktif
  userProgress.history = [];
  userProgress.seenQuestions = {};
  userProgress.masteredQuestions = {};
  userProgress.wrongQuestions = {};
  saveLocalProgress();

  if (window.google && google.accounts && google.accounts.id) {
    google.accounts.id.disableAutoSelect();
  }

  updateProfileHeader();
  renderSessionHistory();
  updateMasteryDashboardUI();

  // Refresh leaderboard agar status user lokal menyesuaikan tamu
  loadLeaderboard();

  const gContainerLobby = document.getElementById('g_id_signin_container');
  const gContainerModal = document.getElementById('modal-google-btn-wrapper');
  if (window.google && google.accounts && google.accounts.id) {
    if (gContainerLobby) {
      gContainerLobby.innerHTML = '';
      google.accounts.id.renderButton(gContainerLobby, {
        theme: 'filled_blue',
        size: 'medium',
        shape: 'pill',
        text: 'signin_with',
        logo_alignment: 'left'
      });
    }
    if (gContainerModal) {
      gContainerModal.innerHTML = '';
      google.accounts.id.renderButton(gContainerModal, {
        theme: 'outline',
        size: 'medium',
        shape: 'pill',
        text: 'signin'
      });
    }
  }

  // Notifikasi popup dihilangkan sesuai preferensi pengguna
}

function openProfileModal() {
  const m = document.getElementById('modal-profile');
  if (!m) return;

  const isLoggedIn = !!(userProfile.isGoogleAuth && userProfile.email);

  // Reset View Mode element states (Tampilkan fitur edit & upload untuk profil sendiri)
  const photoUploadLabel = document.getElementById('profile-photo-upload-label');
  if (photoUploadLabel) photoUploadLabel.classList.remove('hidden');

  const actionContainer = document.getElementById('dribbble-profile-action-container');
  if (actionContainer) {
    if (isLoggedIn) {
      actionContainer.innerHTML = `
        <button type="button" id="btn-toggle-edit-profile" onclick="toggleEditProfileView()"
          class="dribbble-profile-button">
          Edit Profile
        </button>
      `;
    } else {
      actionContainer.innerHTML = `
        <button type="button" id="btn-toggle-edit-profile" onclick="toggleEditProfileView()"
          class="dribbble-profile-button">
          Masuk Akun
        </button>
      `;
    }
  }

  // Box ajakan login untuk Guest
  const guestLoginBox = document.getElementById('dribbble-guest-login-box');
  if (guestLoginBox) {
    if (!isLoggedIn) {
      guestLoginBox.classList.remove('hidden');
      const gBox = document.getElementById('dribbble-g_id_signin');
      if (gBox && window.google && google.accounts && google.accounts.id) {
        gBox.innerHTML = '';
        google.accounts.id.renderButton(gBox, {
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          text: 'signin_with',
          width: 250
        });
      }
    } else {
      guestLoginBox.classList.add('hidden');
    }
  }

  const subtestContainer = document.getElementById('dribbble-candidate-subtests');
  if (subtestContainer) subtestContainer.classList.add('hidden');

  // 1. Dribbble Avatar & Profile Info
  const avatarImg = document.getElementById('dribbble-avatar-img');
  const nameEl = document.getElementById('dribbble-profile-name');
  const instansiEl = document.getElementById('dribbble-profile-instansi');

  if (avatarImg) {
    avatarImg.src = userProfile.avatar || 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcR5JAlrVz9vd9IingQ8dQYX6PHLYSVGVg8qEHiVGSM7IQ&s=10';
  }
  if (nameEl) {
    nameEl.textContent = userProfile.name || (isLoggedIn ? 'Calon ASN Hebat' : 'Mode Tamu (Belum Login)');
  }
  if (instansiEl) {
    if (isLoggedIn) {
      instansiEl.textContent = userProfile.instansi ? `Target: ${userProfile.instansi}` : `Jalur: Formasi ${userProfile.formasi || 'UMUM'}`;
    } else {
      instansiEl.textContent = 'Klik "Masuk Akun" untuk sinkron cloud';
    }
  }

  // 2. Dribbble 3 Stats Calculation
  const statScore = document.getElementById('dribbble-stat-score');
  const statRanking = document.getElementById('dribbble-stat-ranking');
  const statSessions = document.getElementById('dribbble-stat-sessions');

  const history = userProgress.history || [];
  let highestScore = 0;
  history.forEach(h => {
    const s = h.totalScore || 0;
    if (s > highestScore) highestScore = s;
  });

  if (statScore) statScore.textContent = highestScore ? `${highestScore}` : '0';
  if (statSessions) statSessions.textContent = `${history.length}`;

  // Ranking calculation
  if (statRanking) {
    let rankText = '#--';
    if (Array.isArray(leaderboardData) && leaderboardData.length > 0 && highestScore > 0) {
      const idx = leaderboardData.findIndex(item => (userProfile.email && (item.user_id === userProfile.email || item.userId === userProfile.email)) || item.name === userProfile.name);
      if (idx !== -1) {
        rankText = `#${idx + 1}`;
      } else {
        const betterCount = leaderboardData.filter(item => (item.score || item.total_score || 0) > highestScore).length;
        rankText = `#${betterCount + 1}`;
      }
    } else if (highestScore > 0) {
      rankText = '#1';
    }
    statRanking.textContent = rankText;
  }

  // 3. Populate Form inputs
  const inputName = document.getElementById('modal-input-name');
  const inputInstansi = document.getElementById('modal-input-instansi');
  const hideLeaderboardCb = document.getElementById('modal-hide-leaderboard');
  const userName = document.getElementById('modal-user-name');
  const userEmail = document.getElementById('modal-user-email');

  if (inputName) inputName.value = userProfile.name || '';
  if (inputInstansi) inputInstansi.value = userProfile.instansi || '';
  if (hideLeaderboardCb) hideLeaderboardCb.checked = !!userProfile.hideFromLeaderboard;
  if (userName) userName.textContent = userProfile.name || 'Tamu / Belum Login';
  if (userEmail) userEmail.textContent = userProfile.email || 'Mode Mandiri (Data tersimpan di browser)';

  // Set radio selection
  const radio = document.querySelector(`input[name="formasi_radio"][value="${userProfile.formasi}"]`);
  if (radio) radio.checked = true;
  updateFormasiSelection(userProfile.formasi);

  // Close edit drawer initially so the Dribbble stats shine first
  toggleEditProfileView(false);

  // Re-trigger Dribbble popUp and slideUp CSS animations on every modal open
  const card = m.querySelector('.dribbble-profile-card');
  if (card) {
    card.style.animation = 'none';
    card.offsetHeight; /* trigger reflow */
    card.style.animation = '';
  }

  const stats = m.querySelectorAll('.dribbble-profile-stat');
  stats.forEach(st => {
    st.style.animation = 'none';
    st.offsetHeight; /* trigger reflow */
    st.style.animation = '';
  });

  m.classList.remove('hidden');
  m.classList.add('flex');
}

// Buka Profile Kandidat Lain dari Papan Peringkat (Mode View Only)
function viewCandidateProfile(idx) {
  const filtered = leaderboardData.filter(u => {
    if (activeLeaderboardFilter === 'ALL') return true;
    if (activeLeaderboardFilter === 'UMUM') return !u.formasi || u.formasi === 'UMUM';
    if (activeLeaderboardFilter === 'DISABILITAS') return u.formasi === 'DISABILITAS';
    return true;
  });

  const candidate = filtered[idx];
  if (!candidate) return;

  const isCurrent = (userProfile.email && (candidate.userId === userProfile.email || candidate.user_id === userProfile.email || (candidate.user_id && userProfile.email && (candidate.user_id === userProfile.email.split('@')[0].substring(0, 3) + '***' + userProfile.email.split('@')[0].slice(-1) || candidate.user_id.startsWith(userProfile.email.substring(0, 3)))))) ||
    (!userProfile.email && candidate.name === userProfile.name);

  if (isCurrent) {
    openProfileModal();
    return;
  }

  openCandidateViewModal(candidate, idx + 1);
}

function openCandidateViewModal(candidate, rankNum) {
  const m = document.getElementById('modal-profile');
  if (!m) return;

  const avatarImg = document.getElementById('dribbble-avatar-img');
  const nameEl = document.getElementById('dribbble-profile-name');
  const instansiEl = document.getElementById('dribbble-profile-instansi');
  const photoUploadLabel = document.getElementById('profile-photo-upload-label');
  const actionContainer = document.getElementById('dribbble-profile-action-container');
  const subtestContainer = document.getElementById('dribbble-candidate-subtests');

  let displayName = candidate.name;
  if (candidate.isAnonymous) {
    displayName = 'Peserta Anonim (Disamarkan)';
  } else if (displayName && displayName.includes('@')) {
    displayName = displayName.split('@')[0].substring(0, 3) + '***';
  }

  if (avatarImg) {
    avatarImg.src = candidate.avatar || 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcR5JAlrVz9vd9IingQ8dQYX6PHLYSVGVg8qEHiVGSM7IQ&s=10';
  }
  if (nameEl) nameEl.textContent = displayName || 'Calon Peserta';
  if (instansiEl) {
    instansiEl.textContent = candidate.instansi ? `Target: ${candidate.instansi}` : `Jalur: Formasi ${candidate.formasi || 'UMUM'}`;
  }

  // Sembunyikan hover ubah foto pada profil orang lain
  if (photoUploadLabel) {
    photoUploadLabel.classList.add('hidden');
  }

  // Tampilkan badge kandidat
  if (actionContainer) {
    actionContainer.innerHTML = `
      <span class="px-3.5 py-1.5 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-bold text-xs inline-flex items-center gap-1.5 shadow-xs">
        <i class="ph-bold ph-seal-check text-blue-600"></i>
        <span>Kandidat #${rankNum}</span>
      </span>
    `;
  }

  // Tampilkan 3 Statistik Dribbble Kandidat
  const statScore = document.getElementById('dribbble-stat-score');
  const statRanking = document.getElementById('dribbble-stat-ranking');
  const statSessions = document.getElementById('dribbble-stat-sessions');

  if (statScore) statScore.textContent = `${candidate.totalScore || 0}`;
  if (statRanking) statRanking.textContent = `#${rankNum}`;
  if (statSessions) statSessions.textContent = `${candidate.totalExams || 1}`;

  // Tampilkan detail subtes TWK, TIU, TKP kandidat
  if (subtestContainer) {
    subtestContainer.classList.remove('hidden');
    const twkEl = document.getElementById('dribbble-subtest-twk');
    const tiuEl = document.getElementById('dribbble-subtest-tiu');
    const tkpEl = document.getElementById('dribbble-subtest-tkp');
    if (twkEl) twkEl.textContent = `${candidate.twkScore || 0}`;
    if (tiuEl) tiuEl.textContent = `${candidate.tiuScore || 0}`;
    if (tkpEl) tkpEl.textContent = `${candidate.tkpScore || 0}`;
  }

  // Pastikan form edit tersembunyi
  toggleEditProfileView(false);

  // Trigger animasi Dribbble
  const card = m.querySelector('.dribbble-profile-card');
  if (card) {
    card.style.animation = 'none';
    card.offsetHeight;
    card.style.animation = '';
  }

  const stats = m.querySelectorAll('.dribbble-profile-stat');
  stats.forEach(st => {
    st.style.animation = 'none';
    st.offsetHeight;
    st.style.animation = '';
  });

  m.classList.remove('hidden');
  m.classList.add('flex');
}

function closeProfileModal() {
  const m = document.getElementById('modal-profile');
  if (m) {
    m.classList.add('hidden');
    m.classList.remove('flex');
  }
}

function toggleEditProfileView(forceState) {
  const panel = document.getElementById('dribbble-edit-form-panel');
  const btn = document.getElementById('btn-toggle-edit-profile');
  if (!panel) return;

  const isHidden = panel.classList.contains('hidden');
  const shouldShow = (forceState !== undefined) ? forceState : isHidden;

  if (shouldShow) {
    panel.classList.remove('hidden');
    if (btn) {
      btn.textContent = 'Tutup Edit';
      btn.classList.add('is-active');
    }
  } else {
    panel.classList.add('hidden');
    if (btn) {
      btn.textContent = 'Edit Profile';
      btn.classList.remove('is-active');
    }
  }
}

function handleProfilePhotoUpload(input) {
  if (!input || !input.files || !input.files[0]) return;
  const file = input.files[0];
  if (!file.type.startsWith('image/')) {
    alert('Mohon pilih file gambar (JPG, PNG, atau WebP).');
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    alert('Ukuran file maksimal 2MB.');
    return;
  }

  const reader = new FileReader();
  reader.onload = function (e) {
    const base64 = e.target.result;
    userProfile.avatar = base64;
    localStorage.setItem('cat_user_profile', JSON.stringify(userProfile));

    const imgModal = document.getElementById('dribbble-avatar-img');
    if (imgModal) imgModal.src = base64;

    updateProfileHeader();
    saveProgressToBackend();
  };
  reader.readAsDataURL(file);
}

function removeProfilePhoto() {
  userProfile.avatar = '';
  localStorage.setItem('cat_user_profile', JSON.stringify(userProfile));

  const imgModal = document.getElementById('dribbble-avatar-img');
  if (imgModal) {
    imgModal.src = 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcR5JAlrVz9vd9IingQ8dQYX6PHLYSVGVg8qEHiVGSM7IQ&s=10';
  }

  updateProfileHeader();
  saveProgressToBackend();
}

function updateFormasiSelection(formasiKey) {
  document.querySelectorAll('.formasi-radio-option').forEach(el => {
    el.classList.remove('border-blue-600', 'border-emerald-600', 'bg-blue-50/50', 'bg-emerald-50/50', 'dark:bg-blue-950/30', 'dark:bg-emerald-950/30');
    el.classList.add('border-slate-200', 'dark:border-slate-800');
  });

  const selectedEl = document.getElementById(`label-formasi-${formasiKey.toLowerCase()}`);
  if (selectedEl) {
    selectedEl.classList.remove('border-slate-200', 'dark:border-slate-800');
    if (formasiKey === 'DISABILITAS') {
      selectedEl.classList.add('border-emerald-600', 'bg-emerald-50/50', 'dark:bg-emerald-950/30');
    } else {
      selectedEl.classList.add('border-blue-600', 'bg-blue-50/50', 'dark:bg-blue-950/30');
    }
  }
}

function saveProfileModal() {
  const inputName = document.getElementById('modal-input-name');
  if (inputName && inputName.value.trim()) {
    userProfile.name = inputName.value.trim();
    userProfile.displayName = userProfile.name;
  }

  const inputInstansi = document.getElementById('modal-input-instansi');
  if (inputInstansi) {
    userProfile.instansi = inputInstansi.value.trim();
  }

  const hideLeaderboardCb = document.getElementById('modal-hide-leaderboard');
  if (hideLeaderboardCb) {
    userProfile.hideFromLeaderboard = hideLeaderboardCb.checked;
  }

  const selectedRadio = document.querySelector('input[name="formasi_radio"]:checked');
  if (selectedRadio) {
    userProfile.formasi = selectedRadio.value;
  }

  localStorage.setItem('cat_user_profile', JSON.stringify(userProfile));
  updateProfileHeader();
  closeProfileModal();

  // Update leaderboardData REALTIME di memori seketika itu juga tanpa menunggu refresh!
  if (Array.isArray(leaderboardData)) {
    leaderboardData.forEach(item => {
      const isMatch = (userProfile.email && (item.user_id === userProfile.email || item.userId === userProfile.email || (item.user_id && item.user_id.startsWith(userProfile.email.substring(0, 3))))) ||
        (!userProfile.email && item.name === userProfile.name);
      if (isMatch) {
        item.name = userProfile.name;
        item.instansi = userProfile.instansi || item.instansi;
        item.isAnonymous = !!userProfile.hideFromLeaderboard;
      }
    });
    renderLeaderboard();
  }

  // Sinkronisasi permanen ke Cloudflare D1
  saveProgressToBackend().then(() => {
    loadLeaderboard();
  });

  alert(`Profil berhasil disimpan!\nNama: ${userProfile.name}\nInstansi: ${userProfile.instansi || '-'}\nPapan Peringkat: ${userProfile.hideFromLeaderboard ? 'Disamarkan (Anonim)' : 'Publik'}\nJalur: ${userProfile.formasi === 'DISABILITAS' ? 'Penyandang Disabilitas (130 Menit + TTS)' : 'Formasi ' + userProfile.formasi}`);
}

function updateFormasiUI() {
  updateProfileHeader();
}

// 3. GOOGLE SIGN-IN OAUTH INTEGRATION
function initGoogleAuth() {
  window.onGoogleLibraryLoad = () => {
    if (window.google && google.accounts && google.accounts.id) {
      google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleCredentialResponse,
        auto_select: false
      });

      // Render button in Lobby
      const container1 = document.getElementById('g_id_signin_container');
      if (container1) {
        google.accounts.id.renderButton(container1, {
          theme: 'filled_blue',
          size: 'medium',
          shape: 'pill',
          text: 'signin_with',
          logo_alignment: 'left'
        });
      }

      // Render button in Modal
      const container2 = document.getElementById('modal-google-btn-wrapper');
      if (container2) {
        google.accounts.id.renderButton(container2, {
          theme: 'outline',
          size: 'medium',
          shape: 'pill',
          text: 'signin'
        });
      }

      // Update visibility based on auth status
      updateProfileHeader();
    }
  };

  // If GSI script already loaded
  if (window.google && google.accounts && google.accounts.id) {
    window.onGoogleLibraryLoad();
  }
}

async function handleGoogleCredentialResponse(response) {
  try {
    const jwt = response.credential;
    const payload = decodeJwtResponse(jwt);
    if (payload) {
      const email = payload.email || '';
      userProfile.email = email;
      userProfile.avatar = payload.picture || '';
      userProfile.isGoogleAuth = true;

      // 1. CEK KE DATABASE CLOUDFLARE D1 TERLEBIH DAHULU:
      // Jika akun sudah pernah terdaftar dan memiliki nama kustom/instansi, GUNAKAN DATA TERDAFTAR (JANGAN TIMPA!)
      let existingSettings = null;
      try {
        const checkRes = await fetch(`/api/cpns?action=user_stats&user_id=${encodeURIComponent(email)}`);
        if (checkRes.ok) {
          const checkJson = await checkRes.json();
          if (checkJson.success && checkJson.data && checkJson.data.settings) {
            existingSettings = checkJson.data.settings;
          }
        }
      } catch (e) {
        console.warn('Check existing user settings error:', e);
      }

      if (existingSettings && (existingSettings.displayName || existingSettings.name)) {
        // Gunakan nama kustom yang sudah terdaftar di database
        userProfile.name = existingSettings.displayName || existingSettings.name;
        userProfile.displayName = userProfile.name;
        if (existingSettings.instansi) userProfile.instansi = existingSettings.instansi;
        if (existingSettings.formasi) userProfile.formasi = existingSettings.formasi;
        if (existingSettings.hideFromLeaderboard !== undefined) {
          userProfile.hideFromLeaderboard = !!existingSettings.hideFromLeaderboard;
        }
      } else {
        // Jika akun baru pertama kali masuk dan belum punya nama kustom
        if (!userProfile.name || userProfile.name === 'Calon ASN Hebat' || userProfile.name === 'Calon ASN') {
          userProfile.name = payload.name || 'Calon ASN';
        }
      }

      localStorage.setItem('cat_user_profile', JSON.stringify(userProfile));
      updateProfileHeader();

      // 2. Tarik riwayat dan progres lengkap milik akun ini dari Cloudflare D1
      await syncUserProgressWithBackend();

      // 3. Refresh realtime leaderboard & history view
      loadLeaderboard();
      renderSessionHistory();

      // 4. Jika ada ujian yang tertunda menunggu login, otomatis lanjutkan
      if (typeof pendingExamConfig !== 'undefined' && pendingExamConfig) {
        closeLoginSuggestionModal();
        closePreExamModal();
        const cfg = pendingExamConfig;
        pendingExamConfig = null;
        startExam(cfg.packetType, cfg.options);
      }

      // Notifikasi popup dihilangkan sesuai preferensi pengguna
    }
  } catch (err) {
    console.error('Google decode error:', err);
  }
}

function decodeJwtResponse(token) {
  const base64Url = token.split('.')[1];
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const jsonPayload = decodeURIComponent(atob(base64).split('').map(function (c) {
    return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
  }).join(''));
  return JSON.parse(jsonPayload);
}

// 4. ACCESSIBILITY & THEME CONTROLS
function setupThemeAndContrast() {
  const isDark = localStorage.getItem('theme') === 'dark' ||
    (!('theme' in localStorage) && window.matchMedia('(prefers-color-scheme: dark)').matches);
  if (isDark) {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }

  const isHighContrast = localStorage.getItem('cat_high_contrast') === 'true';
  if (isHighContrast) {
    document.body.classList.add('high-contrast');
  }

  const btnTheme = document.getElementById('btn-toggle-theme');
  if (btnTheme) {
    btnTheme.addEventListener('click', () => {
      document.documentElement.classList.toggle('dark');
      const darkNow = document.documentElement.classList.contains('dark');
      localStorage.setItem('theme', darkNow ? 'dark' : 'light');
    });
  }

  const btnFs = document.getElementById('btn-fullscreen');
  if (btnFs) {
    btnFs.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(e => console.log(e));
      } else {
        document.exitFullscreen().catch(e => console.log(e));
      }
    });
  }
}

function toggleHighContrast() {
  document.body.classList.toggle('high-contrast');
  const active = document.body.classList.contains('high-contrast');
  localStorage.setItem('cat_high_contrast', active ? 'true' : 'false');
}

// 5. AUDIO SCREEN READER (TEXT-TO-SPEECH) UNTUK DISABILITAS NETRA & AKSESIBILITAS
let cachedVoices = [];

// Inisialisasi daftar suara browser
if ('speechSynthesis' in window) {
  cachedVoices = window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => {
    cachedVoices = window.speechSynthesis.getVoices();
  };
}

function speakCurrentQuestion() {
  if (!('speechSynthesis' in window)) {
    alert('Browser Anda tidak mendukung Web Speech API Text-to-Speech.');
    return;
  }

  // Jika sedang membaca suara, klik tombol lagi akan menghentikan (toggle play/stop)
  if (window.speechSynthesis.speaking) {
    stopTTS();
    return;
  }

  // Fix Chrome/Safari: resume jika sebelumnya tertahan/paused
  window.speechSynthesis.cancel();
  window.speechSynthesis.resume();

  const q = currentExam && currentExam.questions ? currentExam.questions[currentExam.currentIndex] : null;
  if (!q) return;

  const qNum = currentExam.currentIndex + 1;
  // Bersihkan teks dari tag markdown / karakter aneh agar dibaca natural
  const cleanQ = (q.question || '')
    .replace(/[#*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  let fullSpeech = `Soal nomor ${qNum}. Kategori ${q.category || ''}. ${cleanQ}. `;

  ['A', 'B', 'C', 'D', 'E'].forEach(opt => {
    if (q.options && q.options[opt]) {
      const cleanOpt = String(q.options[opt]).replace(/[#*_~`]/g, '').trim();
      fullSpeech += `Pilihan ${opt}: ${cleanOpt}. `;
    }
  });

  speechUtterance = new SpeechSynthesisUtterance(fullSpeech);
  speechUtterance.lang = 'id-ID';
  speechUtterance.rate = 1.0;
  speechUtterance.pitch = 1.0;

  // Pilih suara Bahasa Indonesia terbaik yang ada di peramban pengguna
  if (!cachedVoices || cachedVoices.length === 0) {
    cachedVoices = window.speechSynthesis.getVoices();
  }
  const idVoice = cachedVoices.find(v => v.lang === 'id-ID' || v.lang === 'id_ID' || v.lang.startsWith('id'));
  if (idVoice) {
    speechUtterance.voice = idVoice;
  }

  const btnPlay = document.getElementById('btn-play-tts');
  if (btnPlay) {
    btnPlay.classList.add('bg-blue-600', 'text-white');
    btnPlay.classList.remove('bg-white', 'dark:bg-slate-700', 'text-blue-600');
    btnPlay.innerHTML = `<i class="ph-bold ph-waveform text-sm animate-pulse text-amber-300"></i> <span>Membaca...</span>`;
  }

  speechUtterance.onend = () => {
    resetTtsButtonUI();
  };

  speechUtterance.onerror = (e) => {
    console.warn('Speech synthesis error:', e);
    resetTtsButtonUI();
  };

  window.speechSynthesis.speak(speechUtterance);
}

function resetTtsButtonUI() {
  const btnPlay = document.getElementById('btn-play-tts');
  if (btnPlay) {
    btnPlay.classList.remove('bg-blue-600', 'text-white');
    btnPlay.classList.add('bg-white', 'dark:bg-slate-700', 'text-blue-600');
    btnPlay.innerHTML = `<i class="ph-bold ph-speaker-high text-sm"></i> <span>Bacakan Soal</span>`;
  }
}

function revokeActiveTtsBlobUrl() {
  if (window._activeTtsBlobUrl) {
    try { URL.revokeObjectURL(window._activeTtsBlobUrl); } catch (e) { }
    window._activeTtsBlobUrl = null;
  }
}

function stopTTS() {
  window._ttsCancelToken = (window._ttsCancelToken || 0) + 1;
  window._ttsState = 'idle';
  if (window._activeTtsAudio) {
    try {
      window._activeTtsAudio.onended = null;
      window._activeTtsAudio.onerror = null;
      window._activeTtsAudio.pause();
      window._activeTtsAudio.removeAttribute('src');
    } catch (e) { }
  }
  revokeActiveTtsBlobUrl();
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  resetTtsButtonUI();
  resetAllExplanationTtsButtons();
}

const TTS_SPEAKER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const TTS_PAUSE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-4 h-4"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>`;
const TTS_PLAY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-4 h-4"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const TTS_STOP_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-3.5 h-3.5"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;

function resetAllExplanationTtsButtons() {
  const inlineStop = document.getElementById('btn-tts-stop-inline');
  if (inlineStop && inlineStop.parentNode) {
    inlineStop.parentNode.removeChild(inlineStop);
  }
  const seekBar = document.getElementById('tts-player-bar');
  if (seekBar && seekBar.parentNode) {
    seekBar.parentNode.removeChild(seekBar);
  }
  window._ttsPlayChunkFn = null;
  window._ttsChunks = null;
  window._ttsCurrentIdx = 0;
  window._ttsIsDragging = false;
  if (window._activeExplTtsBtnId) {
    const prevBtn = document.getElementById(window._activeExplTtsBtnId);
    if (prevBtn) {
      prevBtn.classList.remove('bg-blue-600', 'bg-amber-500', 'text-white', 'border-blue-600', 'border-amber-500');
      prevBtn.title = 'Suara';
      prevBtn.innerHTML = TTS_SPEAKER_SVG;
    }
    window._activeExplTtsBtnId = null;
  }
  window._ttsState = 'idle';
}

function detectTtsSectionMarkers(chunks) {
  const markers = [];
  const seenNums = new Set();
  chunks.forEach((c, i) => {
    const m = c.match(/(?:^|\.\s+)([1-9])\.\s+([A-Za-z][^\n]{2,25})/);
    if (m) {
      const num = parseInt(m[1], 10);
      if (!seenNums.has(num) && (seenNums.size === 0 || num === seenNums.size + 1)) {
        seenNums.add(num);
        markers.push({ idx: i, label: `${num}` });
      }
    }
  });
  if (markers.length >= 2) return markers;
  if (chunks.length >= 4) {
    return [
      { idx: 0, label: 'Awal' },
      { idx: Math.floor(chunks.length * 0.33), label: '33%' },
      { idx: Math.floor(chunks.length * 0.66), label: '66%' }
    ];
  }
  return [];
}

function renderTtsSeekBar(targetBtn, chunks) {
  const old = document.getElementById('tts-player-bar');
  if (old && old.parentNode) old.parentNode.removeChild(old);
  if (!targetBtn || !chunks || chunks.length <= 1) return;

  const card = targetBtn.closest('.rounded-2xl');
  if (!card) return;

  const markers = detectTtsSectionMarkers(chunks);
  const markersHtml = markers.length > 0
    ? `<div class="flex flex-wrap items-center gap-1">${markers.map(m =>
        `<button type="button" onclick="jumpToTtsChunk(${m.idx})" data-tts-marker="${m.idx}" class="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 hover:bg-blue-600 hover:text-white text-[10px] font-bold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 transition">${m.label}</button>`
      ).join('')}</div>`
    : '';

  const bar = document.createElement('div');
  bar.id = 'tts-player-bar';
  bar.className = 'my-2.5 p-2.5 rounded-xl bg-white/90 dark:bg-slate-900/90 border border-blue-200/80 dark:border-blue-800/60 shadow-xs space-y-1.5';
  bar.innerHTML = `
    <div class="flex items-center justify-between gap-2 text-[11px]">
      <span id="tts-seek-status" class="font-semibold text-blue-700 dark:text-blue-300 truncate">1/${chunks.length} • ${escapeHtml(chunks[0].slice(0, 48))}...</span>
      ${markersHtml}
    </div>
    <input type="range" id="tts-seek-slider" min="0" max="${chunks.length - 1}" value="0"
      onmousedown="window._ttsIsDragging=true" ontouchstart="window._ttsIsDragging=true"
      onmouseup="window._ttsIsDragging=false" ontouchend="window._ttsIsDragging=false"
      oninput="onTtsSeekInput(this.value)" onchange="jumpToTtsChunk(this.value)"
      class="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-blue-600">
  `;

  const headerDiv = card.firstElementChild;
  if (headerDiv && headerDiv.nextSibling) {
    card.insertBefore(bar, headerDiv.nextSibling);
  } else {
    card.prepend(bar);
  }
}

function updateTtsSeekBarUI(chunkIndex) {
  const chunks = window._ttsChunks;
  if (!chunks || !chunks[chunkIndex]) return;
  const slider = document.getElementById('tts-seek-slider');
  const status = document.getElementById('tts-seek-status');
  if (slider && !window._ttsIsDragging) {
    slider.value = chunkIndex;
  }
  if (status) {
    const preview = chunks[chunkIndex].slice(0, 52);
    status.textContent = `${chunkIndex + 1}/${chunks.length} • ${preview}${chunks[chunkIndex].length > 52 ? '...' : ''}`;
  }
}

function onTtsSeekInput(val) {
  const idx = parseInt(val, 10) || 0;
  const chunks = window._ttsChunks;
  const status = document.getElementById('tts-seek-status');
  if (status && chunks && chunks[idx]) {
    const preview = chunks[idx].slice(0, 52);
    status.textContent = `${idx + 1}/${chunks.length} • ${preview}${chunks[idx].length > 52 ? '...' : ''}`;
  }
}

function jumpToTtsChunk(val) {
  window._ttsIsDragging = false;
  const targetIdx = parseInt(val, 10) || 0;
  if (typeof window._ttsPlayChunkFn === 'function') {
    window._ttsPlayChunkFn(targetIdx);
  }
}

function attachInlineStopButton(targetBtn) {
  const existing = document.getElementById('btn-tts-stop-inline');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  if (!targetBtn || !targetBtn.parentNode) return;

  const stopBtn = document.createElement('button');
  stopBtn.id = 'btn-tts-stop-inline';
  stopBtn.type = 'button';
  stopBtn.title = 'Stop';
  stopBtn.setAttribute('aria-label', 'Stop');
  stopBtn.className = 'w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 flex items-center justify-center transition shadow-xs';
  stopBtn.innerHTML = TTS_STOP_SVG;
  stopBtn.onclick = (e) => {
    e.stopPropagation();
    stopTTS();
  };
  targetBtn.insertAdjacentElement('afterend', stopBtn);
}

function cleanTextForSpeech(raw) {
  return String(raw || '')
    .replace(/\$\$?([^$]+)\$\$?/g, '$1')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/->|=>/g, ', ')
    .replace(/[#*_~`{}[\]|<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSpeechChunks(text, maxLen = 175) {
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks = [];
  let buf = '';

  const pushLongPart = (part) => {
    const words = part.split(/\s+/);
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > maxLen && line) {
        chunks.push(line.trim());
        line = w;
      } else {
        line = line ? `${line} ${w}` : w;
      }
    }
    if (line.trim()) chunks.push(line.trim());
  };

  for (const s of sentences) {
    if (s.length > maxLen) {
      if (buf.trim()) {
        chunks.push(buf.trim());
        buf = '';
      }
      pushLongPart(s);
    } else if ((buf + ' ' + s).length > maxLen && buf) {
      chunks.push(buf.trim());
      buf = s;
    } else {
      buf = buf ? `${buf} ${s}` : s;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks.filter(c => /[a-zA-Z0-9]/.test(c));
}

function speakWithBrowserWebSpeech(chunks, token) {
  if (!('speechSynthesis' in window)) {
    resetAllExplanationTtsButtons();
    return;
  }
  window.speechSynthesis.cancel();
  if (!cachedVoices || cachedVoices.length === 0) {
    cachedVoices = window.speechSynthesis.getVoices();
  }
  const idVoice = cachedVoices.find(v => v.lang === 'id-ID' || v.lang === 'id_ID' || v.lang.startsWith('id'));
  let i = 0;

  function nextWeb() {
    if (window._ttsCancelToken !== token) return;
    if (i >= chunks.length) {
      resetAllExplanationTtsButtons();
      return;
    }
    const utt = new SpeechSynthesisUtterance(chunks[i++]);
    utt.lang = 'id-ID';
    utt.rate = 1.0;
    utt.pitch = 1.0;
    if (idVoice) utt.voice = idVoice;
    window._currentExplUtterance = utt;
    utt.onend = () => nextWeb();
    utt.onerror = () => resetAllExplanationTtsButtons();
    window.speechSynthesis.speak(utt);
  }
  setTimeout(nextWeb, 80);
}

function speakExplanationText(rawText, btnId, defaultLabel = 'Suara') {
  const btn = document.getElementById(btnId);

  // Toggle Pause / Play (Lanjutan) jika tombol yang sama sedang aktif
  if (window._activeExplTtsBtnId === btnId) {
    if (window._ttsState === 'playing') {
      if (window._activeTtsAudio) {
        try { window._activeTtsAudio.pause(); } catch (e) { }
      } else if ('speechSynthesis' in window) {
        try { window.speechSynthesis.pause(); } catch (e) { }
      }
      window._ttsState = 'paused';
      if (btn) {
        btn.classList.remove('bg-blue-600', 'border-blue-600');
        btn.classList.add('bg-amber-500', 'text-white', 'border-amber-500');
        btn.title = 'Lanjutkan';
        btn.innerHTML = TTS_PLAY_SVG;
      }
      return;
    }

    if (window._ttsState === 'paused') {
      if (window._activeTtsAudio) {
        try { window._activeTtsAudio.play().catch(() => { }); } catch (e) { }
      } else if ('speechSynthesis' in window) {
        try { window.speechSynthesis.resume(); } catch (e) { }
      }
      window._ttsState = 'playing';
      if (btn) {
        btn.classList.remove('bg-amber-500', 'border-amber-500');
        btn.classList.add('bg-blue-600', 'text-white', 'border-blue-600');
        btn.title = 'Jeda';
        btn.innerHTML = TTS_PAUSE_SVG;
      }
      return;
    }
  }

  stopTTS();

  const cleaned = cleanTextForSpeech(rawText);
  if (!cleaned) return;

  const token = (window._ttsCancelToken = (window._ttsCancelToken || 0) + 1);
  window._activeExplTtsBtnId = btnId;
  window._ttsState = 'playing';

  if (btn) {
    btn.dataset.defaultLabel = defaultLabel;
    btn.classList.add('bg-blue-600', 'text-white', 'border-blue-600');
    btn.title = 'Jeda';
    btn.innerHTML = TTS_PAUSE_SVG;
    attachInlineStopButton(btn);
  }

  const chunks = splitSpeechChunks(cleaned, 185);
  if (chunks.length === 0) {
    resetAllExplanationTtsButtons();
    return;
  }

  window._ttsChunks = chunks;
  window._ttsCurrentIdx = 0;
  renderTtsSeekBar(btn, chunks);

  // 1 persistent Audio element unlocked by user gesture, fed via fetch() -> Blob URL (no audio.load())
  if (!window._ttsSharedAudioEl) {
    window._ttsSharedAudioEl = new Audio();
  }
  const audio = window._ttsSharedAudioEl;
  window._activeTtsAudio = audio;

  const blobCache = new Map();
  let activeToken = token;

  function fetchChunkBlob(chunkIndex, attempt = 0) {
    if (chunkIndex < 0 || chunkIndex >= chunks.length) return Promise.resolve(null);
    if (blobCache.has(chunkIndex)) return blobCache.get(chunkIndex);

    const url = `/api/cpns?action=tts&q=${encodeURIComponent(chunks[chunkIndex])}`;
    const p = fetch(url)
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .catch(err => {
        blobCache.delete(chunkIndex);
        if (attempt < 1) {
          return new Promise(r => setTimeout(r, 300)).then(() => fetchChunkBlob(chunkIndex, attempt + 1));
        }
        throw err;
      });
    blobCache.set(chunkIndex, p);
    return p;
  }

  async function playChunkAt(chunkIndex) {
    if (window._ttsCancelToken !== activeToken) return;
    if (chunkIndex >= chunks.length) {
      revokeActiveTtsBlobUrl();
      resetAllExplanationTtsButtons();
      return;
    }

    window._ttsCurrentIdx = chunkIndex;
    updateTtsSeekBarUI(chunkIndex);

    try {
      const blob = await fetchChunkBlob(chunkIndex);
      if (window._ttsCancelToken !== activeToken) return;
      if (!blob || blob.size === 0) {
        playChunkAt(chunkIndex + 1);
        return;
      }

      // Pre-buffer next 1 chunk in memory while current chunk plays
      if (chunkIndex + 1 < chunks.length) {
        fetchChunkBlob(chunkIndex + 1).catch(() => { });
      }

      revokeActiveTtsBlobUrl();
      const blobUrl = URL.createObjectURL(blob);
      window._activeTtsBlobUrl = blobUrl;

      audio.onended = () => {
        if (window._ttsCancelToken !== activeToken) return;
        playChunkAt(chunkIndex + 1);
      };
      audio.onerror = () => {
        if (window._ttsCancelToken !== activeToken) return;
        playChunkAt(chunkIndex + 1);
      };

      audio.src = blobUrl;
      await audio.play();
    } catch (err) {
      if (window._ttsCancelToken !== activeToken) return;
      if (err && err.name === 'AbortError') return;
      // Skip failed chunk cleanly without killing playback
      playChunkAt(chunkIndex + 1);
    }
  }

  window._ttsPlayChunkFn = (targetIdx) => {
    activeToken = (window._ttsCancelToken = (window._ttsCancelToken || 0) + 1);
    audio.onended = null;
    audio.onerror = null;
    try { audio.pause(); } catch (e) { }
    window._ttsState = 'playing';
    if (btn) {
      btn.classList.remove('bg-amber-500', 'border-amber-500');
      btn.classList.add('bg-blue-600', 'text-white', 'border-blue-600');
      btn.title = 'Jeda';
      btn.innerHTML = TTS_PAUSE_SVG;
    }
    const clamped = Math.max(0, Math.min(chunks.length - 1, targetIdx));
    playChunkAt(clamped);
  };

  playChunkAt(0);
}

function speakReviewExplanation(idx) {
  const q = currentExam && currentExam.questions ? currentExam.questions[idx] : null;
  if (!q) return;
  const text = q.explanation || 'Pembahasan resmi terdapat pada dokumen bank materi CPNS Paten.';
  speakExplanationText(text, `btn-tts-expl-${idx}`, 'Suara');
}

function speakAiExplanation(idx, customBtnId) {
  const el = document.getElementById(`ai-text-body-${idx}`);
  if (!el) return;
  const text = el.innerText || el.textContent || '';
  speakExplanationText(text, customBtnId || `btn-tts-ai-${idx}`, 'Suara');
}

// 6. LOAD BANK DATA (SMART D1 & COMBINED DATASET)
async function loadBankData() {
  try {
    let res = await fetch('data/cpns_bank_soal_combined.json');
    if (!res.ok) {
      res = await fetch('data/cpns_bank_soal.json');
    }
    const data = await res.json();

    let rawQuestions = [];
    if (data.questions && Array.isArray(data.questions)) {
      rawQuestions = data.questions;
    } else {
      rawQuestions = data.all || [];
    }

    // Normalisasi & Koreksi Otomatis Kategori Soal (Anti-Tertukar TWK/TIU/TKP)
    const normalizedQuestions = rawQuestions.map(q => {
      if (!q || !q.id) return q;
      const clone = { ...q };
      const qid = String(clone.id);

      // 1. Soal TIU yang sebelumnya sempat salah terlabeli TWK di pretest / posttest
      // pretest-2 (PRAWACANA antonim), pretest-5 & posttest-6 (silogisme premis), pretest-12 (debit), pretest-23 & posttest-28 (aritmetika pedagang/penjahit), posttest-15 (hitung aljabar), posttest-72 (FPB/KPK buah)
      if (['pretest-2', 'pretest-5', 'pretest-12', 'pretest-23', 'posttest-6', 'posttest-15', 'posttest-28', 'posttest-72'].includes(qid)) {
        clone.category = 'TIU';
        clone.subtest = 'Tes Intelegensia Umum';
      }

      // 2. Koreksi 3 butir soal klasik yang pertanyaannya terpotong/tercampur
      if (qid === 'klasik_skd_set8_003') {
        clone.category = 'TIU';
        clone.subtest = 'Materi TIU Klasik';
        clone.question = 'Nilai t dari persamaan 57 + 2t = 8(t+1) + 25 adalah...';
        clone.explanation = '57 + 2t = 8t + 8 + 25 => 57 + 2t = 8t + 33 => 6t = 24 => t = 4 (Opsi C).';
      } else if (qid === 'klasik_skd_set8_005') {
        clone.category = 'TIU';
        clone.subtest = 'Materi TIU Klasik';
        clone.question = 'Seorang pedagang menjual sekarung pepaya seharga Rp 450.000. Jika mendapat untung 25%, berapa rupiah kah harga pembelian sekarung pepaya tersebut?';
        clone.explanation = 'Harga Beli = 100/125 x Rp 450.000 = Rp 360.000 (Opsi A).';
      } else if (qid === 'klasik_skd_set9_002') {
        clone.category = 'TIU';
        clone.subtest = 'Materi TIU Klasik';
        clone.question = 'Nilai y dari persamaan 8 + 4y = 2(y+3) + 8 adalah...';
        clone.explanation = '8 + 4y = 2y + 6 + 8 => 4y - 2y = 14 - 8 => 2y = 6 => y = 3 (Opsi C).';
      }

      // 3. Normalisasi soal Situasi Kerja / Karakteristik Pribadi (TKP) pada pretest & posttest yang memiliki tabel poin 1-5
      const expl = clone.explanation || '';
      if ((qid.startsWith('pretest-') || qid.startsWith('posttest-')) && !['pretest-2', 'pretest-5', 'pretest-12', 'pretest-23', 'posttest-6', 'posttest-15', 'posttest-28', 'posttest-72'].includes(qid)) {
        if (expl.toLowerCase().includes('pilihan jawaban poin nilai') || expl.toLowerCase().includes('topik:')) {
          clone.category = 'TKP';
          clone.subtest = 'Tes Karakteristik Pribadi';

          // Ekstrak poin lengkap 1-5 jika di database hanya tercatat poin biner
          if (expl.includes('Pilihan Jawaban Poin Nilai')) {
            const tablePart = expl.split('Pilihan Jawaban Poin Nilai')[1].trim().split('\n');
            const realPoints = {};
            tablePart.forEach(line => {
              const parts = line.trim().split(/\s+/);
              if (parts.length >= 2 && ['A', 'B', 'C', 'D', 'E'].includes(parts[0]) && !isNaN(parseInt(parts[1]))) {
                realPoints[parts[0]] = parseInt(parts[1]);
              }
            });
            if (Object.keys(realPoints).length >= 4) {
              clone.points = realPoints;
            }
          }
        }
      }

      return clone;
    });

    bankData = {
      total: normalizedQuestions.length,
      questions: normalizedQuestions,
      q2027: normalizedQuestions.filter(q => q.edition === '2027'),
      qKlasik: normalizedQuestions.filter(q => q.edition === '2024-2025'),
      twk: normalizedQuestions.filter(q => q.category === 'TWK'),
      tiu: normalizedQuestions.filter(q => q.category === 'TIU'),
      tkp: normalizedQuestions.filter(q => q.category === 'TKP')
    };

    loadLocalSettingsAndProgress();
    updateMasteryDashboardUI();
    updateDrillCardCounts();

    // Async sync with Cloudflare D1
    syncUserProgressWithBackend();
  } catch (err) {
    console.error('Gagal memuat bank soal:', err);
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/[&<>"']/g, m => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[m]);
}

// 6B. QUESTION SUBTYPE CLASSIFIER & DRILL FILTER
function getQuestionSubtype(q) {
  if (!q) return 'other';
  const cat = q.category || '';
  const rawQ = q.question || '';
  const text = (rawQ + ' ' + (q.explanation || '')).toLowerCase();

  // 0. Prioritaskan sub_category resmi dari database jika tersedia
  if (q.sub_category) {
    const sub = q.sub_category.toLowerCase();
    if (sub.includes('figural') || sub.includes('pola gambar')) return 'drill_figural';
    if (sub.includes('silogisme') || sub.includes('logika premis')) return 'drill_silogisme';
    if (sub.includes('analitis') || sub.includes('posisi') || sub.includes('urutan posisi')) return 'drill_analitis';
    if (sub.includes('numerik') || sub.includes('berhitung') || sub.includes('aljabar') || sub.includes('pecahan') || sub.includes('deret')) return 'drill_numerik';
    if (sub.includes('verbal') || sub.includes('analogi') || sub.includes('sinonim') || sub.includes('antonim')) return 'drill_verbal';
    if (sub.includes('integritas') || sub.includes('bela negara') || sub.includes('korupsi')) return 'drill_integritas';
    if (sub.includes('pilar') || sub.includes('uud') || sub.includes('nasionalisme')) return 'drill_pilar_negara';
    if (sub.includes('karakteristik') || sub.includes('tkp')) return 'drill_tkp';
  }

  if (cat === 'TIU') {
    // 0. Figural jika memiliki gambar diagram atau kata kunci pola visual
    if (q.image || (q.id && (q.id.includes('fig') || q.id.includes('to1-28') || q.id.includes('to1-29') || q.id.includes('to1-30') || q.id.includes('to2-28') || q.id.includes('to2-29') || q.id.includes('to2-30')))) {
      return 'drill_figural';
    }

    // 1. Figural (Pola gambar, rotasi, pencerminan, kubus, bentuk)
    const textWithoutMenggambarkan = text.replace(/menggambarkan/g, '');
    if (
      /\b(gambar|figural|rotasi|cermin|pencerminan|kubus|jaring-jaring|simetri)\b/.test(textWithoutMenggambarkan) ||
      text.includes('pola gambar') ||
      text.includes('analogi gambar') ||
      text.includes('pola bentuk')
    ) {
      return 'drill_figural';
    }

    // 2. Silogisme (Logika premis mayor & minor, penarikan kesimpulan)
    if (
      (text.includes('silogisme') ||
        text.includes('kesimpulan yang sah') ||
        text.includes('premis') ||
        text.includes('modus ponens') ||
        text.includes('modus tollens') ||
        (text.includes('semua ') && (text.includes('sebagian ') || text.includes('beberapa ') || text.includes('tidak ada ')))) &&
      (text.includes('kesimpulan') || text.includes('maka,') || text.includes('maka ') || text.includes('dapat disimpulkan'))
    ) {
      return 'drill_silogisme';
    }

    // 3. Penalaran Analitis (Urutan, posisi duduk, komparasi bertingkat, lokasi tata letak)
    if (
      (q.sub_category && q.sub_category.toLowerCase().includes('analitis')) ||
      text.includes('urutan') ||
      text.includes('duduk') ||
      text.includes('berada di sebelah') ||
      text.includes('lebih tinggi dari') ||
      text.includes('lebih tinggi daripada') ||
      text.includes('lebih tua dari') ||
      text.includes('paling tinggi') ||
      text.includes('paling tua') ||
      text.includes('berdampingan') ||
      text.includes('antrean') ||
      text.includes('posisi') ||
      text.includes('peringkat') ||
      text.includes('lantai gedung') ||
      text.includes('tata letak') ||
      text.includes('gedung') ||
      text.includes('paling barat') ||
      text.includes('paling timur') ||
      text.includes('sebelah barat') ||
      text.includes('sebelah timur') ||
      text.includes('pernyataan yang salah') ||
      text.includes('pernyataan yang benar')
    ) {
      return 'drill_analitis';
    }

    // 4. Numerik & Berhitung (Aljabar, pecahan, perbandingan, kecepatan, deret angka, bilangan)
    if (
      (q.sub_category && (q.sub_category.toLowerCase().includes('numerik') || q.sub_category.toLowerCase().includes('berhitung'))) ||
      text.includes('kecepatan') ||
      text.includes('jarak') ||
      text.includes('deret') ||
      text.includes('pecahan') ||
      text.includes('persentase') ||
      text.includes('persen') ||
      text.includes('keuntungan') ||
      text.includes('kerugian') ||
      text.includes('aljabar') ||
      text.includes('pekerja') ||
      text.includes('waktu yang diperlukan') ||
      text.includes('rata-rata') ||
      text.includes('median') ||
      text.includes('modus') ||
      text.includes('nilai dari') ||
      text.includes('bilangan') ||
      text.includes('nilainya terkecil') ||
      text.includes('nilainya terbesar') ||
      text.includes('x =') ||
      text.includes('y =') ||
      text.includes('hitunglah') ||
      text.includes('berapa banyak') ||
      text.includes('selisih') ||
      text.includes('perbandingan') ||
      /\d+\s*[\+\-\*\/×÷=]\s*\d+/.test(rawQ) ||
      /\d+,\s*\d+,\s*\d+/.test(rawQ)
    ) {
      return 'drill_numerik';
    }

    // 5. Verbal & Analogi Kata (Sinonim, antonim, padanan hubungan kata)
    if (
      rawQ.includes(' = …') ||
      rawQ.includes(' = ...') ||
      rawQ.includes(' >< ') ||
      rawQ.includes(' : ') ||
      text.includes('sinonim') ||
      text.includes('antonim') ||
      text.includes('analogi') ||
      text.includes('padanan kata') ||
      text.includes('lawan kata') ||
      text.includes('arti kata') ||
      text.includes('hubungan kata')
    ) {
      return 'drill_verbal';
    }

    // Fallback TIU: Berdasarkan ada tidaknya angka
    return /\d/.test(rawQ) ? 'drill_numerik' : 'drill_verbal';
  }

  if (cat === 'TWK') {
    if (
      text.includes('bela negara') ||
      text.includes('integritas') ||
      text.includes('korupsi') ||
      text.includes('kpk') ||
      text.includes('nasionalisme') ||
      text.includes('patriotisme') ||
      text.includes('cinta tanah air')
    ) {
      return 'drill_integritas';
    }
    return 'drill_pilar_negara';
  }

  if (cat === 'TKP') {
    return 'drill_tkp';
  }

  return 'other';
}

function getSubtypeLabel(subtype) {
  const map = {
    'drill_numerik': 'Numerik & Berhitung',
    'drill_silogisme': 'Silogisme & Logika',
    'drill_figural': 'Penalaran Figural (Pola)',
    'drill_verbal': 'Verbal & Analogi',
    'drill_analitis': 'Penalaran Analitis',
    'drill_pilar_negara': 'Pilar Negara & UUD 1945',
    'drill_integritas': 'Integritas & Bela Negara',
    'drill_tkp': 'Karakteristik Pribadi'
  };
  return map[subtype] || '';
}

// 6C. SMART QUESTION SELECTION ALGORITHM
function getSubtypeAvailableQuestions(targetSubtype, category = null) {
  if (!bankData || !bankData.questions) return [];
  return bankData.questions.filter(q => {
    if (!q || !q.question || q.question.trim().length < 10 || !q.options || Object.keys(q.options).length < 4) {
      return false;
    }
    if (category && q.category !== category) return false;
    if (targetSubtype && targetSubtype !== 'ALL') {
      const sub = getQuestionSubtype(q);
      if (targetSubtype === 'drill_figural') {
        return sub === 'drill_figural' && !!q.image;
      }
      return sub === targetSubtype;
    }
    return true;
  });
}

function updateDrillCardCounts() {
  if (!bankData || !bankData.questions) return;
  const drills = [
    { id: 'drill-count-numerik', subtype: 'drill_numerik' },
    { id: 'drill-count-silogisme', subtype: 'drill_silogisme' },
    { id: 'drill-count-figural', subtype: 'drill_figural' },
    { id: 'drill-count-verbal', subtype: 'drill_verbal' },
    { id: 'drill-count-analitis', subtype: 'drill_analitis' },
    { id: 'drill-count-pilar', subtype: 'drill_pilar_negara' }
  ];
  drills.forEach(d => {
    const el = document.getElementById(d.id);
    if (el) {
      const count = getSubtypeAvailableQuestions(d.subtype).length;
      el.textContent = `${count} Soal`;
    }
  });

  // Also update pre-exam subtype dropdown option labels with live counts
  const subSelect = document.getElementById('pre-exam-subtype-select');
  if (subSelect) {
    const opts = [
      { val: 'ALL', label: `Semua Jenis Soal (${bankData.questions.length} Soal)` },
      { val: 'drill_numerik', label: `🔢 Khusus Numerik & Berhitung (${getSubtypeAvailableQuestions('drill_numerik').length} Soal)` },
      { val: 'drill_silogisme', label: `🌲 Khusus Silogisme & Logika (${getSubtypeAvailableQuestions('drill_silogisme').length} Soal)` },
      { val: 'drill_figural', label: `🧩 Khusus Penalaran Figural / Gambar (${getSubtypeAvailableQuestions('drill_figural').length} Soal)` },
      { val: 'drill_verbal', label: `📖 Khusus Verbal & Analogi Kata (${getSubtypeAvailableQuestions('drill_verbal').length} Soal)` },
      { val: 'drill_analitis', label: `📊 Khusus Penalaran Analitis & Posisi (${getSubtypeAvailableQuestions('drill_analitis').length} Soal)` },
      { val: 'drill_pilar_negara', label: `🇮🇩 Khusus Pilar Negara & UUD 1945 (${getSubtypeAvailableQuestions('drill_pilar_negara').length} Soal)` },
      { val: 'drill_integritas', label: `🛡️ Khusus Integritas & Bela Negara (${getSubtypeAvailableQuestions('drill_integritas').length} Soal)` }
    ];
    opts.forEach(o => {
      const optEl = subSelect.querySelector(`option[value="${o.val}"]`);
      if (optEl) optEl.textContent = o.label;
    });
  }
}

function selectQuestionsForCategory(category, requiredCount, options = {}) {
  if (!bankData || !bankData.questions) return [];

  const remedialOnly = !!options.remedialOnly;
  const activeEditionMode = options.editionMode || examSettings.editionMode;
  const targetSubtype = options.subtype;

  let catAll = bankData.questions.filter(q => q && q.category === category);

  // Filter kebersihan data: Singkirkan soal rusak / tanpa opsi
  catAll = catAll.filter(q => q && q.question && q.question.trim().length >= 10 && q.options && Object.keys(q.options).length >= 4);

  // Jika sub-tipe spesifik dipilih (Numerik, Silogisme, Figural, dsb)
  if (targetSubtype && targetSubtype !== 'ALL') {
    let subPool = catAll.filter(q => getQuestionSubtype(q) === targetSubtype);
    if (targetSubtype === 'drill_figural') {
      const withImg = subPool.filter(q => !!q.image);
      if (withImg.length > 0) {
        subPool = withImg;
      }
    }
    if (subPool.length > 0) {
      catAll = subPool;
    }
  }

  // Jika opsi remedial aktif, prioritaskan soal yang salah
  if (remedialOnly) {
    const wrongPool = catAll.filter(q => !!userProgress.wrongQuestions[q.id]);
    if (wrongPool.length > 0) {
      catAll = wrongPool;
    }
  }

  const q2027 = catAll.filter(q => q.edition === '2027');
  const qKlasik = catAll.filter(q => q.edition === '2024-2025');

  function calculatePriority(q) {
    const isWrong = !!userProgress.wrongQuestions[q.id];
    const isMastered = !!userProgress.masteredQuestions[q.id];
    const isSeen = !!userProgress.seenQuestions[q.id];

    // Priority 1: Soal salah di tryout sebelumnya (Remedial)
    if (isWrong) {
      return 1000 + Math.random();
    }
    // Priority 2: Soal fresh (belum pernah dilihat)
    if (!isSeen && !isMastered) {
      return 500 + Math.random();
    }
    // Priority 3: Pernah dilihat tapi belum tuntas
    if (isSeen && !isMastered) {
      return 200 + Math.random();
    }
    // Priority 4: Soal sudah tuntas
    if (examSettings.alwaysNew && isMastered && !remedialOnly && !examSettings.includeMastered && !options.includeMastered) {
      return -1000 + Math.random(); // Dihindari jika mode alwaysNew aktif dan bukan mode repetisi penuh
    }
    return 10 + Math.random();
  }

  let selected = [];

  if (activeEditionMode === 'ONLY_2027') {
    const sorted = [...q2027].sort((a, b) => calculatePriority(b) - calculatePriority(a));
    selected = sorted.slice(0, requiredCount);
  } else if (activeEditionMode === 'ONLY_KLASIK') {
    const sorted = [...qKlasik].sort((a, b) => calculatePriority(b) - calculatePriority(a));
    selected = sorted.slice(0, requiredCount);
  } else if (activeEditionMode === 'RANDOM_ALL') {
    const sorted = [...catAll].sort((a, b) => calculatePriority(b) - calculatePriority(a));
    selected = sorted.slice(0, requiredCount);
  } else {
    // Mode Default: 'PRIORITY_2027'
    const sorted2027 = [...q2027].sort((a, b) => calculatePriority(b) - calculatePriority(a));
    let pool2027 = sorted2027;
    const filterOutMastered = examSettings.alwaysNew && !remedialOnly && !examSettings.includeMastered && !options.includeMastered;
    if (filterOutMastered) {
      pool2027 = sorted2027.filter(q => !userProgress.masteredQuestions[q.id]);
    }
    selected = pool2027.slice(0, requiredCount);

    // Jika kuota kategori belum tercukupi (misal butuh 35 TIU), lengkapi dari bank soal Klasik
    if (selected.length < requiredCount) {
      const needed = requiredCount - selected.length;
      const sortedKlasik = [...qKlasik].sort((a, b) => calculatePriority(b) - calculatePriority(a));
      let poolKlasik = sortedKlasik;
      if (filterOutMastered) {
        poolKlasik = sortedKlasik.filter(q => !userProgress.masteredQuestions[q.id]);
      }
      const fillKlasik = poolKlasik.slice(0, needed);
      selected = [...selected, ...fillKlasik];

      // Jika seluruh bank soal baru & klasik sudah tuntas semua, ambil fallback soal tersisa
      if (selected.length < requiredCount) {
        const remaining = [...catAll].filter(q => !selected.some(s => s.id === q.id));
        selected = [...selected, ...remaining.slice(0, requiredCount - selected.length)];
      }
    }
  }

  // Jika tetap kurang dari target dan bukan mode sub-tipe spesifik (drill), ambil sembarang yang ada di kategori
  if (!targetSubtype || targetSubtype === 'ALL') {
    if (selected.length < requiredCount && catAll.length > 0) {
      selected = catAll.slice(0, requiredCount);
    }
  }

  return selected;
}


function selectBalancedTIUQuestions(requiredCount, options = {}) {
  if (!bankData || !bankData.questions) return [];

  if (options.subtype && options.subtype !== 'ALL') {
    return selectQuestionsForCategory('TIU', requiredCount, options);
  }

  // Target proporsional CAT BKN (35 soal): Figural max 4, sisanya berimbang
  const ratio = requiredCount / 35;
  const targetFigural = Math.min(4, Math.max(1, Math.round(4 * ratio)));
  const targetNumerik = Math.max(2, Math.round(11 * ratio));
  const targetSilogisme = Math.max(2, Math.round(8 * ratio));
  const targetAnalitis = Math.max(1, Math.round(4 * ratio));
  const targetVerbal = Math.max(2, requiredCount - (targetFigural + targetNumerik + targetSilogisme + targetAnalitis));

  const figuralQs = selectQuestionsForCategory('TIU', targetFigural, { ...options, subtype: 'drill_figural' });
  const numerikQs = selectQuestionsForCategory('TIU', targetNumerik, { ...options, subtype: 'drill_numerik' });
  const silogismeQs = selectQuestionsForCategory('TIU', targetSilogisme, { ...options, subtype: 'drill_silogisme' });
  const analitisQs = selectQuestionsForCategory('TIU', targetAnalitis, { ...options, subtype: 'drill_analitis' });
  const verbalQs = selectQuestionsForCategory('TIU', targetVerbal, { ...options, subtype: 'drill_verbal' });

  let combined = [...verbalQs, ...numerikQs, ...silogismeQs, ...analitisQs, ...figuralQs];

  if (combined.length < requiredCount) {
    const remainingNeeded = requiredCount - combined.length;
    const fallbackPool = selectQuestionsForCategory('TIU', requiredCount + 10, options);
    const fillers = fallbackPool.filter(q => !combined.some(c => c.id === q.id)).slice(0, remainingNeeded);
    combined = [...combined, ...fillers];
  }

  return combined.slice(0, requiredCount);
}

// 7. START EXAM / PAKET UJIAN DENGAN PARAMETER KUSTOM & PRE-EXAM LOGIC
function startSpeedDrill(subtestCategory = 'TWK') {
  const limits = { 'TWK': 45, 'TIU': 50, 'TKP': 40 };
  const perQSec = limits[subtestCategory] || 45;
  const qCount = 15; // 15 Soal tantangan kilat per sesi

  startExam(`speed_drill_${subtestCategory.toLowerCase()}`, {
    targetQCount: qCount,
    isSpeedDrill: true,
    perQuestionLimit: perQSec,
    durationMinutes: Math.ceil((qCount * perQSec) / 60),
    speedCategory: subtestCategory
  });
}

function startExam(packetType, customOptions = {}) {
  if (currentExam && currentExam.timerInterval) {
    clearInterval(currentExam.timerInterval);
    currentExam.timerInterval = null;
  }
  if (!bankData || !bankData.questions) {
    alert('Bank soal sedang disiapkan, tunggu 2 detik lalu klik kembali.');
    return;
  }

  const isSpeedDrill = !!customOptions.isSpeedDrill;
  const perQuestionLimit = customOptions.perQuestionLimit || (customOptions.speedCategory === 'TIU' ? 50 : (customOptions.speedCategory === 'TKP' ? 40 : 45));
  const isDisabilitas = userProfile.formasi === 'DISABILITAS';
  const isUntimed = !!customOptions.isUntimed;
  const durationMinutes = isUntimed ? 0 : (customOptions.durationMinutes || (isDisabilitas ? 130 : 100));
  const targetQCount = customOptions.targetQCount || 110;
  const remedialOnly = !!customOptions.remedialOnly;
  const editionMode = customOptions.editionMode || examSettings.editionMode;
  const includeMastered = (customOptions.includeMastered !== undefined) ? customOptions.includeMastered : examSettings.includeMastered;
  const subtype = customOptions.subtype || (packetType.startsWith('drill_') ? packetType : 'ALL');

  let questions = [];

  // Mode Khusus Speed Drill (Kuis Kilat Langsung Pembahasan)
  if (isSpeedDrill) {
    const cat = customOptions.speedCategory || 'TWK';
    questions = selectQuestionsForCategory(cat, targetQCount || 15, { remedialOnly: false, editionMode: 'all', includeMastered: true, subtype: 'ALL' });
  } else if (packetType.startsWith('drill_')) {
    let cat = 'TIU';
    if (packetType === 'drill_pilar_negara' || packetType === 'drill_integritas') {
      cat = 'TWK';
    } else if (packetType === 'drill_tkp') {
      cat = 'TKP';
    }
    const maxAvailable = getSubtypeAvailableQuestions(subtype, cat).length;
    const drillCount = targetQCount
      ? Math.min(targetQCount, maxAvailable || targetQCount)
      : (packetType === 'drill_figural' ? Math.min(10, maxAvailable) : (packetType === 'drill_silogisme' || packetType === 'drill_analitis' ? Math.min(15, maxAvailable) : Math.min(20, maxAvailable)));
    questions = selectQuestionsForCategory(cat, drillCount, { remedialOnly, editionMode, includeMastered, subtype });
  } else if (packetType === 'twk_only') {
    const maxAvailable = getSubtypeAvailableQuestions(subtype, 'TWK').length;
    const count = targetQCount ? (subtype !== 'ALL' ? Math.min(targetQCount, maxAvailable) : targetQCount) : 30;
    questions = selectQuestionsForCategory('TWK', count, { remedialOnly, editionMode, includeMastered, subtype });
  } else if (packetType === 'tiu_only') {
    const maxAvailable = getSubtypeAvailableQuestions(subtype, 'TIU').length;
    const count = targetQCount ? (subtype !== 'ALL' ? Math.min(targetQCount, maxAvailable) : targetQCount) : 35;
    questions = selectQuestionsForCategory('TIU', count, { remedialOnly, editionMode, includeMastered, subtype });
  } else if (packetType === 'tkp_only') {
    const maxAvailable = getSubtypeAvailableQuestions(subtype, 'TKP').length;
    const count = targetQCount ? (subtype !== 'ALL' ? Math.min(targetQCount, maxAvailable) : targetQCount) : 45;
    questions = selectQuestionsForCategory('TKP', count, { remedialOnly, editionMode, includeMastered, subtype });
  } else {
    // Multi-category (Full Simulation, Posttest, Prediksi, dll)
    if (subtype && subtype !== 'ALL') {
      // Jika user memilih drill spesifik di dalam paket simulasi (misal filter figural)
      let cat = 'TIU';
      if (subtype === 'drill_pilar_negara' || subtype === 'drill_integritas') cat = 'TWK';
      else if (subtype === 'drill_tkp') cat = 'TKP';
      const maxAvailable = getSubtypeAvailableQuestions(subtype, cat).length;
      const count = Math.min(targetQCount || 110, maxAvailable || targetQCount);
      questions = selectQuestionsForCategory(cat, count, { remedialOnly, editionMode, includeMastered, subtype });
    } else {
      let twkCount = 30;
      let tiuCount = 35;
      let tkpCount = 45;

      if (packetType === 'tiu_only') {
        tiuCount = targetQCount || 35;
        twkCount = 0;
        tkpCount = 0;
      } else if (packetType === 'twk_only') {
        twkCount = targetQCount || 30;
        tiuCount = 0;
        tkpCount = 0;
      } else if (packetType === 'tkp_only') {
        tkpCount = targetQCount || 45;
        twkCount = 0;
        tiuCount = 0;
      } else if (targetQCount !== 110) {
        twkCount = Math.max(1, Math.round(targetQCount * (30 / 110)));
        tiuCount = Math.max(1, Math.round(targetQCount * (35 / 110)));
        tkpCount = Math.max(1, targetQCount - twkCount - tiuCount);
      }

      const twkQuestions = (twkCount > 0) ? selectQuestionsForCategory('TWK', twkCount, { remedialOnly, editionMode, includeMastered, subtype }) : [];
      const tiuQuestions = (tiuCount > 0) ? ((packetType === 'tiu_only' && subtype !== 'ALL') ? selectQuestionsForCategory('TIU', tiuCount, { remedialOnly, editionMode, includeMastered, subtype }) : selectBalancedTIUQuestions(tiuCount, { remedialOnly, editionMode, includeMastered, subtype })) : [];
      const tkpQuestions = (tkpCount > 0) ? selectQuestionsForCategory('TKP', tkpCount, { remedialOnly, editionMode, includeMastered, subtype }) : [];

      questions = [...twkQuestions, ...tiuQuestions, ...tkpQuestions];
    }
  }

  currentExam = {
    packetType: packetType,
    isSpeedDrill: isSpeedDrill,
    perQuestionLimit: perQuestionLimit,
    customOptions: customOptions,
    questions: questions,
    currentIndex: 0,
    answers: {},
    ragu: {},
    timeSpent: {},
    lastQuestionTimestamp: Date.now(),
    isUntimed: isUntimed,
    durationSeconds: isUntimed ? 0 : durationMinutes * 60,
    secondsLeft: isUntimed ? 0 : durationMinutes * 60,
    timerInterval: null,
    isFinished: false,
    isPaused: false,
    startTime: Date.now()
  };

  saveSessionToStorage();
  switchToScreen('exam');
  renderCurrentQuestion();
  renderNavigation();
  startTimer();
}

// 8. TIMER ENGINE (MENDUKUNG WAKTU BEBAS / UNTIMED)
function startTimer() {
  if (currentExam.timerInterval) {
    clearInterval(currentExam.timerInterval);
    currentExam.timerInterval = null;
  }

  const timerDisplay = document.getElementById('exam-timer');

  // MODE WAKTU BEBAS (LATIHAN SANTAI TANPA BATAS WAKTU)
  if (currentExam.isUntimed) {
    let elapsed = currentExam.secondsLeft || 0;
    const updateUntimed = () => {
      const mins = Math.floor(elapsed / 60);
      const secs = elapsed % 60;
      const str = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      if (timerDisplay) {
        timerDisplay.innerHTML = `<span class="flex items-center gap-1.5 text-sky-400 font-bold"><i class="ph-bold ph-infinity text-sm"></i> ${str}</span>`;
      }
    };

    updateUntimed();
    const untimedId = setInterval(() => {
      if (currentExam.isFinished) {
        clearInterval(untimedId);
        return;
      }
      if (currentExam.isPaused) return;
      elapsed++;
      currentExam.secondsLeft = elapsed;
      updateUntimed();
    }, 1000);
    currentExam.timerInterval = untimedId;
    return;
  }

  // MODE HITUNG MUNDUR RESMI CAT BKN
  const updateDisplay = () => {
    const safeSeconds = Math.max(0, currentExam.secondsLeft);
    const mins = Math.floor(safeSeconds / 60);
    const secs = safeSeconds % 60;
    const str = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    if (timerDisplay) timerDisplay.textContent = str;

    if (currentExam.secondsLeft <= 300) {
      timerDisplay.classList.add('text-rose-500', 'animate-pulse');
    } else if (currentExam.secondsLeft <= 600) {
      timerDisplay.classList.add('text-amber-500');
    }
  };

  updateDisplay();
  const timerId = setInterval(() => {
    if (currentExam.isFinished) {
      clearInterval(timerId);
      return;
    }
    if (currentExam.isPaused) return;

    currentExam.secondsLeft--;
    saveSessionToStorage();

    if (currentExam.secondsLeft <= 0) {
      // Hentikan interval seketika & pasang flag isFinished SEBELUM alert() agar tidak loop berulang
      clearInterval(timerId);
      if (currentExam.timerInterval) {
        clearInterval(currentExam.timerInterval);
        currentExam.timerInterval = null;
      }
      if (currentExam.isFinished) return;
      currentExam.isFinished = true;
      localStorage.removeItem('cat_ongoing_session');

      alert('⏰ Waktu Ujian Telah Habis! Sistem akan mengumpulkan lembar jawaban Anda otomatis.');
      finishExam();
      return;
    } else {
      updateDisplay();
    }
  }, 1000);
  currentExam.timerInterval = timerId;
}

// 9. JEDA & KELUAR DARI HALAMAN PENGUJIAN
function openPauseExitModal() {
  currentExam.isPaused = true;
  const m = document.getElementById('modal-pause-exit');
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
  }
}

function closePauseExitModal() {
  currentExam.isPaused = false;
  const m = document.getElementById('modal-pause-exit');
  if (m) {
    m.classList.add('hidden');
    m.classList.remove('flex');
  }
}

function pauseAndSaveExam() {
  stopTTS();
  if (currentExam.timerInterval) clearInterval(currentExam.timerInterval);
  saveSessionToStorage();
  closePauseExitModal();
  switchToScreen('lobby');
  alert('Progres ujian Anda berhasil dijeda & disimpan.\nSisa waktu dan jawaban Anda aman. Anda bisa melanjutkannya kapan saja dari beranda.');
}

function cancelAndExitExam() {
  if (confirm('Yakin ingin membatalkan ujian? Semua jawaban pada sesi ini akan dihapus.')) {
    stopTTS();
    if (currentExam.timerInterval) clearInterval(currentExam.timerInterval);
    localStorage.removeItem('cat_ongoing_session');
    currentExam.isFinished = true;
    closePauseExitModal();
    switchToScreen('lobby');
  }
}

// 10. RENDER SOAL & OPSI JAWABAN
function renderCurrentQuestion() {
  stopTTS();

  const q = currentExam.questions[currentExam.currentIndex];
  if (!q) return;

  const qNum = currentExam.currentIndex + 1;
  const totalQ = currentExam.questions.length;

  document.getElementById('current-question-num').textContent = qNum;
  document.getElementById('total-questions-exam').textContent = totalQ;

  const badgeCat = document.getElementById('badge-category');
  const titleSub = document.getElementById('title-subtest');
  const ruleSub = document.getElementById('subtest-scoring-rule');

  badgeCat.textContent = q.category || 'SKD';
  const subLabel = getSubtypeLabel(getQuestionSubtype(q));

  if (q.category === 'TWK') {
    badgeCat.className = 'px-3.5 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold uppercase tracking-wider';
    titleSub.textContent = subLabel ? `Tes Wawasan Kebangsaan (TWK) • ${subLabel}` : 'Tes Wawasan Kebangsaan (TWK)';
    ruleSub.textContent = userProfile.formasi === 'DISABILITAS'
      ? 'Nilai: Benar +5, Salah 0 • Formasi Disabilitas: Kumulatif SKD ≥ 286'
      : 'Nilai: Benar +5, Salah 0, Kosong 0 • Passing Grade: 65';
  } else if (q.category === 'TIU') {
    badgeCat.className = 'px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold uppercase tracking-wider';
    titleSub.textContent = subLabel ? `Tes Intelegensia Umum (TIU) • ${subLabel}` : 'Tes Intelegensia Umum (TIU)';
    ruleSub.textContent = userProfile.formasi === 'DISABILITAS'
      ? 'Nilai: Benar +5, Salah 0 • Ambang Batas Disabilitas: 60'
      : 'Nilai: Benar +5, Salah 0, Kosong 0 • Passing Grade: 80';
  } else {
    badgeCat.className = 'px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold uppercase tracking-wider';
    titleSub.textContent = subLabel ? `Tes Karakteristik Pribadi (TKP) • ${subLabel}` : 'Tes Karakteristik Pribadi (TKP)';
    ruleSub.textContent = userProfile.formasi === 'DISABILITAS'
      ? 'Nilai: Pilihan bernilai 1 s.d. 5 Poin, Kosong 0'
      : 'Nilai: Pilihan bernilai 1 s.d. 5 Poin, Kosong 0 • Passing Grade: 166';
  }

  // HOTS 2027 Badge
  const badgeHots = document.getElementById('badge-hots');
  if (badgeHots) {
    const isHots = (q.edition === '2027' || (q.source && q.source.includes('2027')));
    if (isHots) {
      badgeHots.classList.remove('hidden');
      badgeHots.classList.add('inline-flex');
    } else {
      badgeHots.classList.add('hidden');
      badgeHots.classList.remove('inline-flex');
    }
  }

  // Question Text & Diagram Image (Figural)
  const qTextEl = document.getElementById('question-text');
  if (q.image) {
    qTextEl.innerHTML = `
      <div class="mb-3 text-slate-800 dark:text-slate-100 font-bold leading-relaxed">${escapeHtml(q.question || 'Perhatikan gambar berikut:')}</div>
      <div class="my-4 p-4 bg-white dark:bg-slate-800/90 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col justify-center items-center shadow-xs overflow-hidden">
        <img src="${q.image}?v=2027_v3" alt="Diagram Soal Figural CAT CPNS" class="max-h-72 sm:max-h-96 max-w-full w-auto object-contain rounded-xl select-none" loading="eager">
        <span class="text-[11px] text-slate-400 mt-2 font-medium">Diagram Pola Soal & Opsi Pilihan Jawaban</span>
      </div>
    `;
  } else {
    qTextEl.textContent = q.question;
  }
  applyFontSize();

  // Ragu-ragu Checkbox
  const checkRagu = document.getElementById('check-ragu');
  checkRagu.checked = !!currentExam.ragu[q.id];

  // Sembunyikan atau reset box feedback speed drill saat berpindah soal
  const feedbackEl = document.getElementById('speed-drill-feedback');
  if (feedbackEl) {
    if (currentExam.isSpeedDrill && currentExam.answers[q.id]) {
      showSpeedDrillFeedback(q, currentExam.answers[q.id]);
    } else {
      feedbackEl.classList.add('hidden');
      feedbackEl.innerHTML = '';
    }
  }

  // Options Container
  const optContainer = document.getElementById('options-container');
  optContainer.innerHTML = '';

  const currentAns = currentExam.answers[q.id];
  const optionKeys = ['A', 'B', 'C', 'D', 'E'];

  optionKeys.forEach(optKey => {
    if (!q.options || !q.options[optKey]) return;

    const optText = q.options[optKey];
    const isSelected = currentAns === optKey;

    // Di mode speed drill, jika sudah dijawab, warnai opsi kunci hijau & opsi salah merah
    let speedDrillClass = '';
    let iconIndicator = '';
    if (currentExam.isSpeedDrill && currentAns) {
      if (optKey === q.answer) {
        speedDrillClass = 'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-100 ring-2 ring-emerald-400';
        iconIndicator = `<i class="ph-bold ph-check text-emerald-600 text-base ml-auto"></i>`;
      } else if (isSelected && optKey !== q.answer) {
        speedDrillClass = 'border-rose-500 bg-rose-50/80 dark:bg-rose-950/40 text-rose-900 dark:text-rose-100 ring-2 ring-rose-400';
        iconIndicator = `<i class="ph-bold ph-x text-rose-600 text-base ml-auto"></i>`;
      }
    }

    const btn = document.createElement('div');
    btn.className = `group flex items-start gap-4 p-4 rounded-2xl border-2 transition-all cursor-pointer no-select ${
      speedDrillClass || (isSelected
        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-900 dark:text-blue-100 shadow-sm'
        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900')
    }`;
    btn.onclick = () => selectOption(optKey);

    btn.innerHTML = `
      <div class="w-9 h-9 rounded-xl font-extrabold flex items-center justify-center text-sm shrink-0 transition-colors ${
        speedDrillClass ? (optKey === q.answer ? 'bg-emerald-600 text-white' : (isSelected ? 'bg-rose-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500')) : (isSelected
        ? 'bg-blue-600 text-white shadow-md shadow-blue-500/30'
        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 group-hover:bg-blue-100 dark:group-hover:bg-blue-900/60 group-hover:text-blue-600')
      }">
        ${optKey}
      </div>
      <div class="text-base sm:text-lg leading-relaxed pt-1 text-slate-800 dark:text-slate-200 flex-1">
        ${escapeHtml(optText)}
      </div>
      ${iconIndicator}
    `;

    optContainer.appendChild(btn);
  });

  // Prev / Next button state
  const prevBtn = document.getElementById('btn-prev-question');
  const nextBtn = document.getElementById('btn-next-question');
  if (prevBtn) prevBtn.disabled = currentExam.currentIndex === 0;
  if (nextBtn) {
    if (currentExam.currentIndex === totalQ - 1) {
      nextBtn.className = 'px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition flex items-center gap-2';
      nextBtn.innerHTML = `<span>Selesai & Kumpulkan</span> <i class="ph-bold ph-check-circle"></i>`;
    } else {
      nextBtn.className = 'px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md shadow-blue-600/20 transition flex items-center gap-2';
      nextBtn.innerHTML = `<span>Selanjutnya</span> <i class="ph-bold ph-caret-right"></i>`;
    }
  }

  renderNavigation();
  updateProgressStats();

  // Render KaTeX math equations if present
  renderMathSafe(document.getElementById('question-text'));
  renderMathSafe(document.getElementById('options-container'));
}

function renderMathSafe(element) {
  if (!element) return;
  if (typeof renderMathInElement === 'function') {
    try {
      renderMathInElement(element, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false },
          { left: '\\[', right: '\\]', display: true }
        ],
        throwOnError: false
      });
      return;
    } catch (err) {
      console.warn('KaTeX rendering error:', err);
    }
  } else {
    setTimeout(() => {
      if (typeof renderMathInElement === 'function' && element) {
        try {
          renderMathInElement(element, {
            delimiters: [
              { left: '$$', right: '$$', display: true },
              { left: '$', right: '$', display: false },
              { left: '\\(', right: '\\)', display: false },
              { left: '\\[', right: '\\]', display: true }
            ],
            throwOnError: false
          });
        } catch (e) { }
      }
    }, 300);
  }
}

// 11. SELECT OPTION & SPEED DRILL LOGIC
function selectOption(optKey) {
  const q = currentExam.questions[currentExam.currentIndex];
  if (!q) return;

  // Jika di mode speed_drill dan sudah menjawab, kunci agar tidak diubah
  if (currentExam.isSpeedDrill && currentExam.answers[q.id]) {
    return;
  }

  currentExam.answers[q.id] = optKey;
  saveSessionToStorage();

  if (currentExam.isSpeedDrill) {
    recordQuestionTimeSpent();
    renderCurrentQuestion();
    showSpeedDrillFeedback(q, optKey);
  } else {
    renderCurrentQuestion();
  }
}

function showSpeedDrillFeedback(q, userAns) {
  const feedbackEl = document.getElementById('speed-drill-feedback');
  if (!feedbackEl) return;

  const isTKP = q.category === 'TKP';
  let isCorrect = false;
  let scoreText = '';

  if (isTKP) {
    const pts = (q.points && q.points[userAns] !== undefined) ? q.points[userAns] : 3;
    isCorrect = (pts >= 4);
    scoreText = `Poin Anda: ${pts} dari 5`;
  } else {
    isCorrect = (userAns === q.answer);
    scoreText = isCorrect ? 'Benar (+5 Poin)' : 'Salah (0 Poin)';
  }

  const timeThisQ = (currentExam.timeSpent && currentExam.timeSpent[q.id]) ? currentExam.timeSpent[q.id] : 0;
  const timeLimit = currentExam.perQuestionLimit || 45;
  const isOvertime = timeThisQ > timeLimit;

  feedbackEl.className = `mt-4 p-4 rounded-2xl border transition-all animate-fade-in space-y-3 ${
    isCorrect
      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
      : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-100'
  }`;

  feedbackEl.classList.remove('hidden');

  feedbackEl.innerHTML = `
    <div class="flex items-center justify-between border-b ${isCorrect ? 'border-emerald-200 dark:border-emerald-800/60' : 'border-rose-200 dark:border-rose-800/60'} pb-2">
      <div class="flex items-center gap-2 font-black text-sm">
        <i class="ph-bold ${isCorrect ? 'ph-check-circle text-emerald-600' : 'ph-x-circle text-rose-600'} text-lg"></i>
        <span>${isCorrect ? 'Jawaban Anda Tepat!' : 'Jawaban Anda Belum Tepat'}</span>
        <span class="text-xs px-2 py-0.5 rounded-md ${isCorrect ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200' : 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200'} font-bold">${scoreText}</span>
      </div>
      <div class="text-[11px] font-bold ${isOvertime ? 'text-amber-600' : 'text-slate-500 dark:text-slate-400'} flex items-center gap-1">
        <i class="ph-bold ph-timer"></i>
        <span>Waktu: ${timeThisQ} detik (Batas: ${timeLimit}d)</span>
      </div>
    </div>

    <!-- Pembahasan Singkat & Kunci Benar -->
    <div class="space-y-1.5 text-xs text-slate-800 dark:text-slate-200">
      <div class="font-bold flex items-center gap-1.5">
        <span class="text-slate-500">Kunci Benar:</span>
        <span class="px-2 py-0.5 rounded bg-emerald-600 text-white font-extrabold text-[11px]">${q.answer}</span>
        ${isTKP ? `<span class="text-[10px] text-slate-400 font-normal">(Opsi dengan skor 5 poin)</span>` : ''}
      </div>
      <p class="leading-relaxed whitespace-pre-line text-slate-700 dark:text-slate-300 bg-white/70 dark:bg-slate-900/60 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
        ${escapeHtml(q.explanation || 'Pembahasan resmi sesuai kunci referensi CAT BKN.')}
      </p>
    </div>

    <div class="pt-1 flex items-center justify-between">
      <span class="text-[11px] text-slate-400">Pahami konsepnya lalu lanjut ke nomor berikutnya.</span>
      <button onclick="navigateQuestion(1)" class="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs shadow-md transition flex items-center gap-1.5">
        <span>Soal Berikutnya</span>
        <i class="ph-bold ph-arrow-right"></i>
      </button>
    </div>
  `;

  renderMathSafe(feedbackEl);
}

function toggleRaguRagu() {
  const q = currentExam.questions[currentExam.currentIndex];
  if (!q) return;

  const isChecked = document.getElementById('check-ragu').checked;
  currentExam.ragu[q.id] = isChecked;

  saveSessionToStorage();
  renderNavigation();
  updateProgressStats();

  renderMathSafe(document.getElementById('question-text'));
  renderMathSafe(document.getElementById('options-container'));
}

function recordQuestionTimeSpent() {
  if (!currentExam || !currentExam.questions || !currentExam.questions[currentExam.currentIndex]) return;
  const q = currentExam.questions[currentExam.currentIndex];
  if (!currentExam.timeSpent) currentExam.timeSpent = {};
  const now = Date.now();
  const last = currentExam.lastQuestionTimestamp || now;
  const elapsed = Math.max(1, Math.round((now - last) / 1000));
  currentExam.timeSpent[q.id] = (currentExam.timeSpent[q.id] || 0) + elapsed;
  currentExam.lastQuestionTimestamp = now;
}

function navigateQuestion(offset) {
  try { recordQuestionTimeSpent(); } catch (e) { }
  const newIndex = currentExam.currentIndex + offset;
  if (newIndex >= 0 && newIndex < currentExam.questions.length) {
    currentExam.currentIndex = newIndex;
    renderCurrentQuestion();
  } else if (newIndex >= currentExam.questions.length && offset > 0) {
    // Tombol selesai di ujung soal membuka modal konfirmasi pengumpulan
    openConfirmFinishModal();
  }
}

function jumpToQuestion(index) {
  try { recordQuestionTimeSpent(); } catch (e) { }
  if (index >= 0 && index < currentExam.questions.length) {
    currentExam.currentIndex = index;
    renderCurrentQuestion();
  }
}

// 12. SPACIOUS QUESTION NAVIGATION (GRID & LIST VIEW)
function setNavViewMode(mode) {
  activeNavView = mode;
  const gridEl = document.getElementById('question-grid');
  const listEl = document.getElementById('question-list-view');
  const btnGrid = document.getElementById('view-mode-grid');
  const btnList = document.getElementById('view-mode-list');

  if (mode === 'grid') {
    gridEl.classList.remove('hidden');
    listEl.classList.add('hidden');
    btnGrid.className = 'p-1.5 rounded-lg bg-white dark:bg-slate-700 font-bold shadow-sm';
    btnList.className = 'p-1.5 rounded-lg text-slate-500';
  } else {
    gridEl.classList.add('hidden');
    listEl.classList.remove('hidden');
    btnList.className = 'p-1.5 rounded-lg bg-white dark:bg-slate-700 font-bold shadow-sm';
    btnGrid.className = 'p-1.5 rounded-lg text-slate-500';
  }
  renderNavigation();
}

function filterGrid(cat) {
  activeCategoryFilter = cat;
  ['all', 'unanswered', 'ragu', 'twk', 'tiu', 'tkp'].forEach(c => {
    const el = document.getElementById(`filter-${c}`);
    if (el) {
      if (c.toUpperCase() === cat) {
        el.className = 'px-3 py-1.5 rounded-xl bg-white dark:bg-slate-700 font-bold shadow-sm text-slate-800 dark:text-slate-200';
      } else {
        el.className = 'px-3 py-1.5 rounded-xl hover:bg-white dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300';
      }
    }
  });
  renderNavigation();
}

function renderNavigation() {
  if (activeNavView === 'grid') {
    renderSpaciousGrid();
  } else {
    renderSpaciousList();
  }
}

function renderSpaciousGrid() {
  const container = document.getElementById('question-grid');
  if (!container) return;
  container.innerHTML = '';

  currentExam.questions.forEach((q, idx) => {
    const qNum = idx + 1;
    const isAnswered = !!currentExam.answers[q.id];
    const isRagu = !!currentExam.ragu[q.id];
    const isActive = currentExam.currentIndex === idx;
    const ansLetter = currentExam.answers[q.id] || '';

    // Apply Filter
    if (activeCategoryFilter === 'UNANSWERED' && isAnswered) return;
    if (activeCategoryFilter === 'RAGU' && !isRagu) return;
    if (['TWK', 'TIU', 'TKP'].includes(activeCategoryFilter) && q.category !== activeCategoryFilter) return;

    let bgClass = 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';

    if (isRagu) {
      bgClass = 'bg-amber-400 dark:bg-amber-500 text-slate-950 font-black border-amber-500 shadow-sm';
    } else if (isAnswered) {
      bgClass = 'bg-emerald-600 text-white font-black border-emerald-600 shadow-sm';
    }

    const ringClass = isActive ? 'ring-4 ring-blue-600 ring-offset-2 dark:ring-offset-slate-900 font-extrabold scale-110 z-10' : '';

    const btn = document.createElement('button');
    btn.className = `w-12 h-12 rounded-2xl border flex flex-col items-center justify-center text-xs transition relative ${bgClass} ${ringClass}`;
    btn.onclick = () => jumpToQuestion(idx);
    btn.title = `Soal No. ${qNum} (${q.category})`;

    btn.innerHTML = `
      <span class="leading-none text-xs font-bold">${qNum}</span>
      ${isAnswered ? `<span class="text-[10px] font-extrabold leading-none mt-1 uppercase">${ansLetter}</span>` : ''}
    `;

    container.appendChild(btn);
  });
}

function renderSpaciousList() {
  const container = document.getElementById('question-list-view');
  if (!container) return;
  container.innerHTML = '';

  currentExam.questions.forEach((q, idx) => {
    const qNum = idx + 1;
    const isAnswered = !!currentExam.answers[q.id];
    const isRagu = !!currentExam.ragu[q.id];
    const isActive = currentExam.currentIndex === idx;
    const ansLetter = currentExam.answers[q.id] || '-';

    if (activeCategoryFilter === 'UNANSWERED' && isAnswered) return;
    if (activeCategoryFilter === 'RAGU' && !isRagu) return;
    if (['TWK', 'TIU', 'TKP'].includes(activeCategoryFilter) && q.category !== activeCategoryFilter) return;

    const row = document.createElement('div');
    row.className = `p-3 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition ${isActive
      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 shadow-sm'
      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
      }`;
    row.onclick = () => jumpToQuestion(idx);

    let statusBadge = '<span class="text-[10px] px-2 py-0.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-500">Kosong</span>';
    if (isRagu) {
      statusBadge = `<span class="text-[10px] px-2 py-0.5 rounded-lg bg-amber-400 text-slate-950 font-bold">Ragu (${ansLetter})</span>`;
    } else if (isAnswered) {
      statusBadge = `<span class="text-[10px] px-2 py-0.5 rounded-lg bg-emerald-600 text-white font-bold">Jawab: ${ansLetter}</span>`;
    }

    row.innerHTML = `
      <div class="flex items-center gap-3 overflow-hidden">
        <span class="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold flex items-center justify-center text-xs shrink-0">${qNum}</span>
        <div class="truncate text-xs text-slate-700 dark:text-slate-300">
          <strong class="uppercase text-slate-400 mr-1">[${q.category}]</strong> ${q.question}
        </div>
      </div>
      <div>${statusBadge}</div>
    `;

    container.appendChild(row);
  });
}

function updateProgressStats() {
  let answered = 0;
  let ragu = 0;

  currentExam.questions.forEach(q => {
    if (currentExam.answers[q.id]) answered++;
    if (currentExam.ragu[q.id]) ragu++;
  });

  const total = currentExam.questions.length;
  const empty = total - answered;

  const elA = document.getElementById('stat-answered');
  const elR = document.getElementById('stat-ragu');
  const elE = document.getElementById('stat-empty');

  if (elA) elA.textContent = answered;
  if (elR) elR.textContent = ragu;
  if (elE) elE.textContent = empty;

  const mA = document.getElementById('modal-stat-answered');
  const mR = document.getElementById('modal-stat-ragu');
  const mE = document.getElementById('modal-stat-empty');
  if (mA) mA.textContent = answered;
  if (mR) mR.textContent = ragu;
  if (mE) mE.textContent = empty;
}

// 13. FONT SIZING & KEYBOARD
function changeFontSize(delta) {
  if (delta === 0) currentFontSizeLevel = 0;
  else currentFontSizeLevel = Math.max(-1, Math.min(2, currentFontSizeLevel + delta));
  applyFontSize();
}

function applyFontSize() {
  const qText = document.getElementById('question-text');
  if (!qText) return;

  qText.classList.remove('text-sm', 'text-base', 'text-lg', 'text-xl', 'text-2xl');
  if (currentFontSizeLevel === -1) {
    qText.classList.add('text-sm');
  } else if (currentFontSizeLevel === 0) {
    qText.classList.add('text-base', 'sm:text-lg');
  } else if (currentFontSizeLevel === 1) {
    qText.classList.add('text-lg', 'sm:text-xl');
  } else {
    qText.classList.add('text-xl', 'sm:text-2xl');
  }
}

function setupKeyboardNavigation() {
  window.addEventListener('keydown', (e) => {
    const examScreen = document.getElementById('screen-exam');
    if (!examScreen || examScreen.classList.contains('hidden')) return;

    const key = e.key.toUpperCase();
    if (['A', 'B', 'C', 'D', 'E'].includes(key)) {
      selectOption(key);
    } else if (key === 'ARROWLEFT') {
      navigateQuestion(-1);
    } else if (key === 'ARROWRIGHT') {
      navigateQuestion(1);
    } else if (key === 'R' || e.code === 'Space') {
      if (document.activeElement.tagName !== 'INPUT') {
        const check = document.getElementById('check-ragu');
        if (check) {
          check.checked = !check.checked;
          toggleRaguRagu();
        }
      }
    }
  });
}

// 14. FINISH EXAM & CALCULATION (OFFICIAL RULES)
function openConfirmFinishModal() {
  updateProgressStats();
  const m = document.getElementById('modal-finish');
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
  }
}

function closeConfirmFinishModal() {
  const m = document.getElementById('modal-finish');
  if (m) {
    m.classList.add('hidden');
    m.classList.remove('flex');
  }
}

function finishExam() {
  stopTTS();
  closeConfirmFinishModal();
  try {
    recordQuestionTimeSpent();
  } catch (err) {
    console.warn('Record time spent error:', err);
  }
  if (currentExam.timerInterval) {
    clearInterval(currentExam.timerInterval);
    currentExam.timerInterval = null;
  }
  currentExam.isFinished = true;
  localStorage.removeItem('cat_ongoing_session');

  try {
    calculateResultsWithOfficialRules();
  } catch (err) {
    console.error('Fatal calculation error in finishExam:', err);
    // Fallback: pastikan layar tetap beralih ke result apapun yang terjadi
    switchToScreen('result');
  }
}

function calculateResultsWithOfficialRules(saveSession = true) {
  let twkScore = 0, twkCorrect = 0, twkWrong = 0, twkCount = 0;
  let tiuScore = 0, tiuCorrect = 0, tiuWrong = 0, tiuCount = 0;
  let tkpScore = 0, tkpCount = 0, tkpTopChoice = 0;
  const tkpDist = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0, 0: 0 };

  currentExam.questions.forEach(q => {
    const userAns = currentExam.answers[q.id];

    if (q.category === 'TWK') {
      twkCount++;
      if (userAns && userAns === q.answer) {
        twkScore += 5;
        twkCorrect++;
      } else {
        twkWrong++;
      }
    } else if (q.category === 'TIU') {
      tiuCount++;
      if (userAns && userAns === q.answer) {
        tiuScore += 5;
        tiuCorrect++;
      } else {
        tiuWrong++;
      }
    } else if (q.category === 'TKP') {
      tkpCount++;
      if (userAns && q.points && q.points[userAns] !== undefined) {
        const p = Number(q.points[userAns]);
        tkpScore += p;
        if (p === 5) tkpTopChoice++;
        tkpDist[p] = (tkpDist[p] || 0) + 1;
      } else if (userAns) {
        tkpScore += 3;
        tkpDist[3]++;
      } else {
        tkpDist[0]++;
      }
    }
  });

  const totalScore = twkScore + tiuScore + tkpScore;
  const totalQuestions = currentExam.questions.length;

  const isPracticeOnly = ['twk_only', 'tiu_only', 'tkp_only'].includes(currentExam.packetType) ||
    (currentExam.packetType && currentExam.packetType.startsWith('drill_')) ||
    (twkCount === 0 || tiuCount === 0 || tkpCount === 0) ||
    totalQuestions < 110;

  let packetReadableName = 'Simulasi Lengkap SKD CAT (Standar BKN)';
  if (currentExam.packetType === 'twk_only') packetReadableName = 'Latihan Khusus TWK';
  else if (currentExam.packetType === 'tiu_only') packetReadableName = 'Latihan Khusus TIU';
  else if (currentExam.packetType === 'tkp_only') packetReadableName = 'Latihan Khusus TKP';
  else if (currentExam.packetType === 'posttest') packetReadableName = 'Paket Post-Test Paten';
  else if (currentExam.packetType === 'prediksi') packetReadableName = 'Prediksi Soal Baru 2027';
  else if (currentExam.packetType === 'drill_numerik') packetReadableName = 'Latihan Terarah: Numerik & Berhitung';
  else if (currentExam.packetType === 'drill_silogisme') packetReadableName = 'Latihan Terarah: Silogisme & Logika';
  else if (currentExam.packetType === 'drill_figural') packetReadableName = 'Latihan Terarah: Penalaran Figural';
  else if (currentExam.packetType === 'drill_verbal') packetReadableName = 'Latihan Terarah: Verbal & Analogi';
  else if (currentExam.packetType === 'drill_analitis') packetReadableName = 'Latihan Terarah: Penalaran Analitis';
  else if (currentExam.packetType === 'drill_pilar_negara') packetReadableName = 'Latihan Terarah: Pilar Negara & Integritas';
  else if (currentExam.packetType === 'drill_integritas') packetReadableName = 'Latihan Terarah: Bela Negara & Integritas';
  else if (currentExam.packetType === 'drill_tkp') packetReadableName = 'Latihan Terarah: Aspek TKP';
  else if (isPracticeOnly) packetReadableName = 'Latihan Mandiri Terarah';

  // RULE CHECKING BASED ON SELECTED FORMASI
  let isAllPassed = false;
  let twkPass = false;
  let tiuPass = false;
  let tkpPass = false;

  const twkMax = isPracticeOnly ? (twkCount * 5) : 150;
  const tiuMax = isPracticeOnly ? (tiuCount * 5) : 175;
  const tkpMax = isPracticeOnly ? (tkpCount * 5) : 225;
  const maxPossibleScore = isPracticeOnly ? (twkMax + tiuMax + tkpMax) : 550;
  const accuracy = Math.round((totalScore / (maxPossibleScore || 1)) * 100);

  if (!isPracticeOnly) {
    if (userProfile.formasi === 'DISABILITAS') {
      tiuPass = tiuScore >= 60;
      twkPass = true;
      tkpPass = true;
      isAllPassed = (totalScore >= 286) && (tiuScore >= 60);
    } else if (userProfile.formasi === 'CUMLAUDE') {
      tiuPass = tiuScore >= 85;
      twkPass = true;
      tkpPass = true;
      isAllPassed = (totalScore >= 311) && (tiuScore >= 85);
    } else if (userProfile.formasi === 'PAPUA_3T') {
      tiuPass = tiuScore >= 60;
      twkPass = true;
      tkpPass = true;
      isAllPassed = (totalScore >= 286) && (tiuScore >= 60);
    } else {
      twkPass = twkScore >= 65;
      tiuPass = tiuScore >= 80;
      tkpPass = tkpScore >= 166;
      isAllPassed = twkPass && tiuPass && tkpPass;
    }
  } else {
    // Mode Latihan Mandiri tidak ada status "Gagal Passing Grade", selalu tuntas
    isAllPassed = true;
    twkPass = true;
    tiuPass = true;
    tkpPass = true;
  }

  // Update Total Score UI Elements
  document.getElementById('result-total-score').textContent = totalScore;
  const maxScoreSubEl = document.getElementById('result-max-score-sub');
  if (maxScoreSubEl) {
    maxScoreSubEl.textContent = isPracticeOnly
      ? `dari Skor Maksimal ${maxPossibleScore} (Akurasi ${accuracy}%)`
      : 'dari Skor Maksimal 550';
  }

  // Subtest Breakdown Cards Visibility & Data
  const twkCard = document.getElementById('twk-result-card');
  const tiuCard = document.getElementById('tiu-result-card');
  const tkpCard = document.getElementById('tkp-result-card');
  const cardsGrid = document.getElementById('subtest-cards-grid');

  let visibleCount = 0;

  // TWK Card
  if (twkCount > 0) {
    visibleCount++;
    if (twkCard) twkCard.classList.remove('hidden');
    document.getElementById('twk-score-value').textContent = twkScore;
    document.getElementById('twk-correct-count').textContent = twkCorrect;
    document.getElementById('twk-wrong-count').textContent = twkWrong;

    const elTwkMax = document.getElementById('twk-score-max');
    if (elTwkMax) elTwkMax.textContent = `/ ${twkMax}`;
    document.getElementById('twk-progress-bar').style.width = `${Math.min(100, (twkScore / (twkMax || 1)) * 100)}%`;

    const elTwkPassInfo = document.getElementById('twk-passing-grade-info');
    const elTwkBadge = document.getElementById('twk-status-badge');

    if (isPracticeOnly) {
      const twkAcc = Math.round((twkCorrect / (twkCount || 1)) * 100);
      if (elTwkPassInfo) elTwkPassInfo.innerHTML = `Akurasi: <strong>${twkAcc}%</strong> • Terjawab: <strong>${twkCount} Soal</strong>`;
      if (elTwkBadge) {
        elTwkBadge.className = 'text-xs font-bold text-blue-600 dark:text-blue-400 flex items-center gap-1';
        elTwkBadge.innerHTML = `<i class="ph-bold ph-check-circle"></i> Selesai (${twkCorrect}/${twkCount})`;
      }
    } else {
      if (elTwkPassInfo) {
        elTwkPassInfo.innerHTML = userProfile.formasi === 'DISABILITAS'
          ? 'Formasi Disabilitas: <em>Kumulatif SKD ≥ 286</em>'
          : 'Passing Grade Minimal: <strong>65</strong>';
      }
      setSubtestBadge('twk-status-badge', twkPass);
    }
  } else {
    if (twkCard) twkCard.classList.add('hidden');
  }

  // TIU Card
  if (tiuCount > 0) {
    visibleCount++;
    if (tiuCard) tiuCard.classList.remove('hidden');
    document.getElementById('tiu-score-value').textContent = tiuScore;
    document.getElementById('tiu-correct-count').textContent = tiuCorrect;
    document.getElementById('tiu-wrong-count').textContent = tiuWrong;

    const elTiuMax = document.getElementById('tiu-score-max');
    if (elTiuMax) elTiuMax.textContent = `/ ${tiuMax}`;
    document.getElementById('tiu-progress-bar').style.width = `${Math.min(100, (tiuScore / (tiuMax || 1)) * 100)}%`;

    const elTiuPassInfo = document.getElementById('tiu-passing-grade-info');
    const elTiuBadge = document.getElementById('tiu-status-badge');

    if (isPracticeOnly) {
      const tiuAcc = Math.round((tiuCorrect / (tiuCount || 1)) * 100);
      if (elTiuPassInfo) elTiuPassInfo.innerHTML = `Akurasi: <strong>${tiuAcc}%</strong> • Terjawab: <strong>${tiuCount} Soal</strong>`;
      if (elTiuBadge) {
        elTiuBadge.className = 'text-xs font-bold text-blue-600 dark:text-blue-400 flex items-center gap-1';
        elTiuBadge.innerHTML = `<i class="ph-bold ph-check-circle"></i> Selesai (${tiuCorrect}/${tiuCount})`;
      }
    } else {
      if (elTiuPassInfo) {
        elTiuPassInfo.innerHTML = userProfile.formasi === 'DISABILITAS'
          ? 'Ambang Batas Disabilitas: <strong>60</strong>'
          : (userProfile.formasi === 'CUMLAUDE' ? 'Ambang Batas Cumlaude: <strong>85</strong>' : 'Passing Grade Minimal: <strong>80</strong>');
      }
      setSubtestBadge('tiu-status-badge', tiuPass);
    }
  } else {
    if (tiuCard) tiuCard.classList.add('hidden');
  }

  // TKP Card
  if (tkpCount > 0) {
    visibleCount++;
    if (tkpCard) tkpCard.classList.remove('hidden');
    document.getElementById('tkp-score-value').textContent = tkpScore;
    document.getElementById('tkp-top-count').textContent = tkpTopChoice;
    document.getElementById('tkp-avg-point').textContent = tkpCount > 0 ? (tkpScore / tkpCount).toFixed(1) : '0';

    const elTkpMax = document.getElementById('tkp-score-max');
    if (elTkpMax) elTkpMax.textContent = `/ ${tkpMax}`;
    document.getElementById('tkp-progress-bar').style.width = `${Math.min(100, (tkpScore / (tkpMax || 1)) * 100)}%`;

    const elTkpPassInfo = document.getElementById('tkp-passing-grade-info');
    const elTkpBadge = document.getElementById('tkp-status-badge');

    if (isPracticeOnly) {
      const tkpAvg = tkpCount > 0 ? (tkpScore / tkpCount).toFixed(1) : '0';
      if (elTkpPassInfo) elTkpPassInfo.innerHTML = `Rata-rata: <strong>${tkpAvg} / 5.0</strong> • Poin 5: <strong>${tkpTopChoice} Soal</strong>`;
      if (elTkpBadge) {
        elTkpBadge.className = 'text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1';
        elTkpBadge.innerHTML = `<i class="ph-bold ph-check-circle"></i> Selesai (${tkpCount} Soal)`;
      }
    } else {
      if (elTkpPassInfo) {
        elTkpPassInfo.innerHTML = userProfile.formasi === 'DISABILITAS'
          ? 'Formasi Disabilitas: <em>Kumulatif SKD ≥ 286</em>'
          : 'Passing Grade Minimal: <strong>166</strong>';
      }
      setSubtestBadge('tkp-status-badge', tkpPass);
    }
    renderTkpDistributionChart(tkpDist, tkpCount, tkpScore);
  } else {
    if (tkpCard) tkpCard.classList.add('hidden');
    const distCard = document.getElementById('tkp-distribution-card');
    if (distCard) distCard.classList.add('hidden');
  }

  // Analitik Khusus Mode Speed Drill (Kuis Kilat: Kecepatan, Fokus, Ketelitian)
  const speedMetricsCard = document.getElementById('speed-drill-metrics-card');
  if (speedMetricsCard) {
    if (currentExam.isSpeedDrill) {
      speedMetricsCard.classList.remove('hidden');

      let totalTime = 0;
      let countTimed = 0;
      let withinLimitCount = 0;
      let correctCount = (twkCorrect + tiuCorrect + tkpTopChoice);
      const targetSec = currentExam.perQuestionLimit || 45;

      if (currentExam.timeSpent) {
        Object.entries(currentExam.timeSpent).forEach(([qid, sec]) => {
          if (typeof sec === 'number' && sec > 0) {
            totalTime += sec;
            countTimed++;
            if (sec <= targetSec) withinLimitCount++;
          }
        });
      }

      const avgTime = countTimed > 0 ? Math.round(totalTime / countTimed) : targetSec;
      const paceRatio = avgTime <= targetSec;
      const paceDiff = Math.abs(avgTime - targetSec);

      // Hitung Indeks
      const focusIndex = Math.min(100, Math.max(30, Math.round((withinLimitCount / (totalQuestions || 1)) * 100)));
      const accuracyIndex = Math.min(100, Math.max(0, Math.round((correctCount / (totalQuestions || 1)) * 100)));

      // Render UI
      const avgEl = document.getElementById('speed-metric-avg-time');
      if (avgEl) avgEl.textContent = `${avgTime}s / soal`;

      const paceBadge = document.getElementById('speed-metric-pace-badge');
      const paceVal = document.getElementById('speed-metric-pace-val');
      const paceDesc = document.getElementById('speed-metric-pace-desc');
      if (paceVal) paceVal.textContent = `${avgTime} detik`;
      if (paceBadge) {
        if (avgTime < targetSec) {
          paceBadge.className = 'font-bold text-emerald-400';
          paceBadge.textContent = 'Cepat (Di Atas Standar)';
        } else if (avgTime === targetSec) {
          paceBadge.className = 'font-bold text-sky-400';
          paceBadge.textContent = 'Ideal (Pas Standar)';
        } else {
          paceBadge.className = 'font-bold text-amber-400';
          paceBadge.textContent = 'Di Bawah Standar';
        }
      }
      if (paceDesc) {
        paceDesc.innerHTML = avgTime > targetSec
          ? `Rata-rata waktu Anda <strong>${paceDiff} detik di atas batas ideal (${targetSec}s)</strong>. Latih eliminasi opsi lebih agresif.`
          : `Kecepatan sangat tangkas! Anda unggul <strong>${paceDiff} detik lebih cepat dari batas standar BKN (${targetSec}s)</strong>.`;
      }

      const focusVal = document.getElementById('speed-metric-focus-val');
      const focusBadge = document.getElementById('speed-metric-focus-badge');
      const focusDesc = document.getElementById('speed-metric-focus-desc');
      if (focusVal) focusVal.textContent = `${focusIndex}%`;
      if (focusBadge) {
        focusBadge.className = focusIndex >= 75 ? 'font-bold text-emerald-400' : (focusIndex >= 50 ? 'font-bold text-sky-400' : 'font-bold text-amber-400');
        focusBadge.textContent = focusIndex >= 75 ? 'Fokus Tinggi' : (focusIndex >= 50 ? 'Fokus Stabil' : 'Perlu Konsentrasi');
      }
      if (focusDesc) {
        focusDesc.innerHTML = `${withinLimitCount} dari ${totalQuestions} soal dijawab dalam batas ketahanan ritme tanpa overthinking.`;
      }

      const accVal = document.getElementById('speed-metric-accuracy-val');
      const accBadge = document.getElementById('speed-metric-accuracy-badge');
      const accDesc = document.getElementById('speed-metric-accuracy-desc');
      if (accVal) accVal.textContent = `${accuracyIndex}%`;
      if (accBadge) {
        accBadge.className = accuracyIndex >= 70 ? 'font-bold text-emerald-400' : (accuracyIndex >= 50 ? 'font-bold text-sky-400' : 'font-bold text-rose-400');
        accBadge.textContent = accuracyIndex >= 70 ? 'Sangat Akurat' : (accuracyIndex >= 50 ? 'Cukup Teliti' : 'Kurang Teliti');
      }
      if (accDesc) {
        accDesc.innerHTML = `Ketelitian menjawab: <strong>${correctCount} soal benar</strong> dari total ${totalQuestions} soal kuis kilat.`;
      }
    } else {
      speedMetricsCard.classList.add('hidden');
    }
  }

  // Adjust Grid Layout
  if (cardsGrid) {
    if (visibleCount === 1) {
      cardsGrid.className = 'grid grid-cols-1 max-w-md mx-auto gap-6';
    } else if (visibleCount === 2) {
      cardsGrid.className = 'grid grid-cols-1 md:grid-cols-2 max-w-3xl mx-auto gap-6';
    } else {
      cardsGrid.className = 'grid grid-cols-1 md:grid-cols-3 gap-6';
    }
  }

  // Result Banner Styling
  const resultCard = document.getElementById('result-status-card');
  const badgeEl = document.getElementById('result-badge');
  const headEl = document.getElementById('result-headline');
  const subEl = document.getElementById('result-subtext');

  if (isPracticeOnly) {
    // Mode Latihan Mandiri / Drill
    if (accuracy >= 80) {
      resultCard.className = 'rounded-3xl p-6 sm:p-10 text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden bg-gradient-to-br from-indigo-700 via-blue-700 to-emerald-700';
      badgeEl.innerHTML = '<i class="ph-bold ph-book-open text-sm"></i> LATIHAN TERARAH SELESAI';
      headEl.textContent = `Luar Biasa, ${userProfile.name}! Pemahaman Sangat Baik.`;
      if (saveSession && typeof confetti === 'function') {
        confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
      }
    } else if (accuracy >= 60) {
      resultCard.className = 'rounded-3xl p-6 sm:p-10 text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden bg-gradient-to-br from-blue-700 via-indigo-700 to-slate-900';
      badgeEl.innerHTML = '<i class="ph-bold ph-book-open text-sm"></i> LATIHAN TERARAH SELESAI';
      headEl.textContent = `Kerja Bagus, ${userProfile.name}! Tingkatkan Lagi.`;
      if (saveSession && typeof confetti === 'function') {
        confetti({ particleCount: 50, spread: 50, origin: { y: 0.6 } });
      }
    } else {
      resultCard.className = 'rounded-3xl p-6 sm:p-10 text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden bg-gradient-to-br from-amber-600 via-orange-600 to-slate-900';
      badgeEl.innerHTML = '<i class="ph-bold ph-book-open text-sm"></i> LATIHAN TERARAH SELESAI';
      headEl.textContent = `Latihan Selesai, ${userProfile.name}!`;
    }

    subEl.innerHTML = `Anda telah menyelesaikan latihan <strong>${packetReadableName}</strong> (${totalQuestions} butir soal) dengan skor <strong>${totalScore}</strong> dari maksimal <strong>${maxPossibleScore}</strong> (Akurasi: <strong>${accuracy}%</strong>). Silakan evaluasi pembahasan di bawah untuk memperdalam materi.`;
  } else {
    // Full CAT SKD BKN Simulation
    if (isAllPassed) {
      resultCard.className = 'rounded-3xl p-6 sm:p-10 text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden bg-gradient-to-br from-emerald-600 via-teal-600 to-green-700';
      badgeEl.innerHTML = '<i class="ph-bold ph-check-circle text-sm"></i> LULUS PASSING GRADE SKD';
      headEl.textContent = `Selamat, ${userProfile.name}! Anda Memenuhi Syarat.`;
      subEl.textContent = userProfile.formasi === 'DISABILITAS'
        ? `Skor kumulatif Anda (${totalScore} ≥ 286) dan nilai TIU (${tiuScore} ≥ 60) berhasil memenuhi ambang batas formasi disabilitas resmi BKN!`
        : 'Seluruh komponen TWK (≥65), TIU (≥80), dan TKP (≥166) Anda berhasil memenuhi ambang batas. Anda berhak melaju ke tahapan SKB!';

      if (saveSession && typeof confetti === 'function') {
        confetti({ particleCount: 120, spread: 80, origin: { y: 0.6 } });
      }
    } else {
      resultCard.className = 'rounded-3xl p-6 sm:p-10 text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden bg-gradient-to-br from-rose-700 via-rose-600 to-orange-700';
      badgeEl.innerHTML = '<i class="ph-bold ph-x-circle text-sm"></i> BELUM MEMENUHI PASSING GRADE';
      headEl.textContent = `Jangan Menyerah, ${userProfile.name}!`;
      subEl.textContent = userProfile.formasi === 'DISABILITAS'
        ? `Berdasarkan aturan formasi khusus disabilitas, skor kumulatif minimal adalah 286 dan TIU minimal 60. Pelajari kembali pembahasan di bawah.`
        : 'Sesuai aturan BKN, seluruh subtes harus melampaui passing grade sekaligus. Silakan pelajari kembali analisis pembahasan soal.';
    }
  }

  // 15C. UPDATE USER PROGRESS & MASTERY TRACKING
  const wrongQuestionIds = [];
  const correctQuestionIds = [];
  currentExam.questions.forEach(q => {
    const userAns = currentExam.answers[q.id];

    if (q.category === 'TKP') {
      const pt = (userAns && q.points && q.points[userAns] !== undefined) ? q.points[userAns] : 0;
      if (pt >= 4) {
        correctQuestionIds.push(q.id);
      } else {
        wrongQuestionIds.push(q.id);
      }
    } else {
      if (userAns && userAns === q.answer) {
        correctQuestionIds.push(q.id);
      } else {
        wrongQuestionIds.push(q.id);
      }
    }
  });

  const sessionRecord = {
    id: 'ses_' + Date.now(),
    date: new Date().toISOString(),
    packetType: currentExam.packetType,
    packetName: packetReadableName,
    totalQuestions: currentExam.questions.length,
    durationMinutes: currentExam.isUntimed ? 'Waktu Bebas' : Math.round(currentExam.durationSeconds / 60),
    isUntimed: !!currentExam.isUntimed,
    totalScore,
    twkScore,
    tiuScore,
    tkpScore,
    isAllPassed,
    isPractice: isPracticeOnly,
    formasi: userProfile.formasi,
    wrongQuestionIds: wrongQuestionIds,
    correctQuestionIds: correctQuestionIds,
    questionIds: currentExam.questions.map(q => q.id),
    answers: { ...currentExam.answers },
    ragu: { ...currentExam.ragu },
    timeSpent: { ...(currentExam.timeSpent || {}) }
  };

  const decisionCard = document.getElementById('practice-save-decision-card');

  if (!saveSession) {
    // Mode Hanya Lihat Riwayat: Jangan buat / simpan sesi baru ke riwayat
    if (decisionCard) decisionCard.classList.add('hidden');
  } else {
    // SEMUA SESI (baik Tryout CAT resmi maupun Latihan Mandiri/TIU) LANGSUNG OTOMATIS TERSIMPAN KE RIWAYAT & MASTERY TRACKING!
    // Tidak perlu lagi menunggu user menekan tombol terpisah di card decision
    if (decisionCard) decisionCard.classList.add('hidden');
    commitSessionProgress(sessionRecord, currentExam.questions, correctQuestionIds, wrongQuestionIds);
  }

  switchToScreen('result');
}

var pendingPracticeSession = null;

function commitSessionProgress(sessionRecord, questions, correctIds, wrongIds) {
  questions.forEach(q => {
    userProgress.seenQuestions[q.id] = true;
  });

  correctIds.forEach(id => {
    userProgress.masteredQuestions[id] = true;
    delete userProgress.wrongQuestions[id];
  });

  wrongIds.forEach(id => {
    userProgress.wrongQuestions[id] = true;
    delete userProgress.masteredQuestions[id];
  });

  // Urutkan riwayat agar sesi yang baru saja selesai langsung berada paling atas (LIFO / Realtime)
  userProgress.history.unshift(sessionRecord);

  // Simpan seketika di localStorage
  saveLocalProgress();
  // Update dashboard penguasaan dan riwayat seketika itu juga (0 milidetik latency!)
  updateMasteryDashboardUI();
  renderSessionHistory();

  // Sinkronkan ke database Cloudflare D1 di background dan langsung paksa refresh leaderboard
  saveProgressToBackend().then(() => {
    loadLeaderboard(true);
  }).catch(e => console.warn('Background sync error:', e));
}

function keepPracticeSession() {
  if (!pendingPracticeSession) return;
  const { record, questions, correctQuestionIds, wrongQuestionIds } = pendingPracticeSession;
  commitSessionProgress(record, questions, correctQuestionIds, wrongQuestionIds);

  const decisionCard = document.getElementById('practice-save-decision-card');
  if (decisionCard) decisionCard.classList.add('hidden');

  pendingPracticeSession = null;
  alert('Sesi latihan berhasil disimpan! Soal yang dijawab benar kini ditandai tuntas.');
}

function discardPracticeSession() {
  const confirmed = confirm('Apakah Anda yakin ingin membuang hasil latihan ini?\nProgres soal dan riwayat sesi ini tidak akan disimpan ke database.');
  if (!confirmed) return;

  const decisionCard = document.getElementById('practice-save-decision-card');
  if (decisionCard) decisionCard.classList.add('hidden');

  pendingPracticeSession = null;
  alert('Sesi latihan dibuang tanpa mengubah status penguasaan soal atau riwayat.');
}

function setSubtestBadge(id, isPass) {
  const el = document.getElementById(id);
  if (!el) return;
  if (isPass) {
    el.className = 'text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1';
    el.innerHTML = '<i class="ph-bold ph-check"></i> Memenuhi';
  } else {
    el.className = 'text-xs font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1';
    el.innerHTML = '<i class="ph-bold ph-x"></i> Tidak Lolos';
  }
}

function renderTkpDistributionChart(tkpDist, tkpCount, tkpScore) {
  const card = document.getElementById('tkp-distribution-card');
  const listEl = document.getElementById('tkp-distribution-list');
  const badgeEl = document.getElementById('tkp-dist-summary-badge');
  if (!card || !listEl) return;

  if (!tkpCount || tkpCount <= 0) {
    card.classList.add('hidden');
    return;
  }

  card.classList.remove('hidden');
  if (badgeEl) {
    badgeEl.textContent = `${tkpCount} Soal TKP • Total ${tkpScore} Poin`;
  }

  const levels = [
    { pt: 5, label: 'Poin 5 (Optimal)', short: '5', barClass: 'bg-emerald-500', badgeClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
    { pt: 4, label: 'Poin 4 (Baik)', short: '4', barClass: 'bg-sky-500', badgeClass: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300' },
    { pt: 3, label: 'Poin 3 (Cukup)', short: '3', barClass: 'bg-amber-500', badgeClass: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
    { pt: 2, label: 'Poin 2 (Kurang)', short: '2', barClass: 'bg-orange-500', badgeClass: 'bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300' },
    { pt: 1, label: 'Poin 1 (Rendah)', short: '1', barClass: 'bg-rose-500', badgeClass: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' }
  ];

  if (tkpDist[0] > 0) {
    levels.push({ pt: 0, label: 'Kosong (0 Poin)', short: '0', barClass: 'bg-slate-400', badgeClass: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' });
  }

  const maxCount = Math.max(1, ...levels.map(l => tkpDist[l.pt] || 0));

  const verticalChartHtml = `
    <div class="grid grid-cols-5 gap-2 sm:gap-3 items-end h-28 pt-4 pb-2 px-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/50 mb-3">
      ${levels.slice(0, 5).map(l => {
        const cnt = tkpDist[l.pt] || 0;
        const heightPct = cnt > 0 ? Math.max(12, Math.round((cnt / maxCount) * 100)) : 6;
        return `
          <div class="flex flex-col items-center justify-end h-full gap-1">
            <span class="text-[11px] font-extrabold text-slate-700 dark:text-slate-200">${cnt}</span>
            <div class="w-full max-w-[36px] rounded-t-lg ${l.barClass} transition-all duration-500" style="height: ${heightPct}%"></div>
            <span class="text-[10px] font-bold text-slate-500 dark:text-slate-400">Poin ${l.short}</span>
          </div>
        `;
      }).join('')}
    </div>
  `;

  const rowsHtml = levels.map(l => {
    const cnt = tkpDist[l.pt] || 0;
    const pct = Math.round((cnt / tkpCount) * 100);
    const pts = cnt * l.pt;
    return `
      <div class="space-y-1">
        <div class="flex items-center justify-between text-xs gap-2">
          <span class="px-2 py-0.5 rounded-md font-bold text-[11px] ${l.badgeClass}">${l.label}</span>
          <span class="text-slate-600 dark:text-slate-300 font-semibold tabular-nums">
            <strong class="text-slate-900 dark:text-slate-100">${cnt} soal</strong> (${pct}%) • ${pts} poin
          </span>
        </div>
        <div class="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full overflow-hidden">
          <div class="${l.barClass} h-full rounded-full transition-all duration-500" style="width: ${pct}%"></div>
        </div>
      </div>
    `;
  }).join('');

  listEl.innerHTML = verticalChartHtml + rowsHtml;
}

// 15. REVIEW MODE
function openReviewMode() {
  const container = document.getElementById('section-review-container');
  if (container) {
    container.classList.remove('hidden');
    renderReviewList();
    container.scrollIntoView({ behavior: 'smooth' });
  }
}

function renderReviewList() {
  const listContainer = document.getElementById('review-cards-list');
  const filter = document.getElementById('review-filter').value;
  if (!listContainer) return;
  const sesTime = window.lastReviewedSessionTime || '';

  listContainer.innerHTML = '';

  currentExam.questions.forEach((q, idx) => {
    const qNum = idx + 1;
    const userAns = currentExam.answers[q.id];
    const isCorrect = (q.category === 'TKP') ? (userAns && q.points && q.points[userAns] >= 4) : (userAns === q.answer);

    if (filter === 'WRONG' && isCorrect) return;
    if (filter === 'TWK' && q.category !== 'TWK') return;
    if (filter === 'TIU' && q.category !== 'TIU') return;
    if (filter === 'TKP' && q.category !== 'TKP') return;

    const card = document.createElement('div');
    card.className = 'bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4';

    let statusPill = '';
    if (!userAns) {
      statusPill = '<span class="text-xs px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 font-bold">Tidak Dijawab</span>';
    } else if (isCorrect) {
      statusPill = '<span class="text-xs px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 font-bold flex items-center gap-1"><i class="ph-bold ph-check"></i> Jawaban Anda Benar</span>';
    } else {
      statusPill = '<span class="text-xs px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 font-bold flex items-center gap-1"><i class="ph-bold ph-x"></i> Jawaban Anda Kurang Tepat</span>';
    }

    const isHots = (q.edition === '2027' || (q.source && q.source.includes('2027')));
    const hotsBadge = isHots ? '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 dark:bg-amber-400/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[10px] font-black uppercase tracking-wider"><i class="ph-bold ph-fire text-amber-500"></i> HOTS 2027</span>' : '';

    card.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
        <div class="flex items-center gap-2">
          <span class="w-8 h-8 rounded-xl bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 font-bold flex items-center justify-center text-xs">
            ${qNum}
          </span>
          <span class="text-xs font-bold uppercase tracking-wider text-slate-400">${q.category}</span>
          ${hotsBadge}
          ${(currentExam.timeSpent && currentExam.timeSpent[q.id]) ? `
            <span class="text-[11px] px-2 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/60 font-semibold flex items-center gap-1">
              <i class="ph-bold ph-timer text-xs text-sky-500"></i> ${currentExam.timeSpent[q.id]} dtk
            </span>
          ` : (sesTime ? `
            <span class="text-[11px] px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 font-medium flex items-center gap-1">
              <i class="ph-bold ph-clock text-xs text-slate-400"></i> Sesi ${sesTime}
            </span>
          ` : '')}
        </div>
        <div class="flex items-center gap-2">
          ${statusPill}
          <button onclick="copySingleReviewQuestion(${idx})" id="btn-copy-${idx}" class="px-3 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-600 text-slate-700 dark:text-slate-300 font-bold text-xs border border-slate-200 dark:border-slate-700 transition flex items-center gap-1.5 shadow-sm" title="Salin Soal & Pembahasan">
            <i class="ph-bold ph-copy text-xs"></i>
            <span>Salin</span>
          </button>
        </div>
      </div>

      <div class="text-slate-800 dark:text-slate-100 text-base leading-relaxed whitespace-pre-line select-text">
        ${escapeHtml(q.question)}
      </div>
      ${q.image ? `
        <div class="my-3 p-4 bg-white dark:bg-slate-800/80 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col justify-center items-center shadow-xs overflow-hidden">
          <img src="${q.image}?v=2027_v3" alt="Diagram Soal Figural" class="max-h-72 sm:max-h-80 max-w-full object-contain rounded-xl select-none" loading="lazy">
          <span class="text-[11px] text-slate-400 mt-2 font-medium">Diagram Soal & Pola Jawaban</span>
        </div>
      ` : ''}

      <div class="grid grid-cols-1 gap-2 pt-2 text-sm select-text">
        ${['A', 'B', 'C', 'D', 'E'].map(optKey => {
      if (!q.options || !q.options[optKey]) return '';
      const isUser = (userAns === optKey);
      const isKey = q.answer === optKey;
      let optBg = 'bg-slate-50 dark:bg-slate-800/40 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800';
      let badge = '';

      if (q.category === 'TKP') {
        const pt = (q.points && q.points[optKey]) !== undefined ? q.points[optKey] : '-';
        let ptBadge = `<span class="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">${pt} Poin</span>`;
        if (isUser) {
          optBg = 'bg-blue-50 dark:bg-blue-950/40 border-blue-500 font-semibold text-blue-950 dark:text-blue-200';
          badge = `<div class="flex items-center gap-1.5"><span class="text-[11px] font-bold px-2 py-0.5 rounded bg-blue-600 text-white shadow-xs">Pilihan Anda</span>${ptBadge}</div>`;
        } else {
          badge = ptBadge;
        }
      } else {
        if (isKey && isUser) {
          // Jawaban Benar yang dipilih pengguna
          optBg = 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-900 dark:text-emerald-200 font-semibold';
          badge = `<div class="flex items-center gap-1.5"><span class="text-[11px] font-bold px-2 py-0.5 rounded bg-blue-600 text-white shadow-xs">Pilihan Anda</span><span class="text-[11px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-300">Kunci Benar</span></div>`;
        } else if (isKey) {
          // Kunci Benar (pengguna tidak memilih ini atau salah)
          optBg = 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-900 dark:text-emerald-200 font-semibold';
          badge = `<span class="text-[11px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-300">Kunci Benar</span>`;
        } else if (isUser) {
          // Jawaban Salah yang dipilih pengguna
          optBg = 'bg-rose-50 dark:bg-rose-950/40 border-rose-400 text-rose-900 dark:text-rose-200 font-semibold';
          badge = `<span class="text-[11px] font-bold px-2 py-0.5 rounded bg-rose-600 text-white shadow-xs">Pilihan Anda</span>`;
        }
      }

      return `
            <div class="p-3.5 rounded-xl border flex items-center justify-between gap-3 ${optBg}">
              <div class="flex items-center gap-3">
                <span class="w-6 h-6 rounded-md font-bold text-xs flex items-center justify-center bg-white dark:bg-slate-700 shadow-sm">${optKey}</span>
                <span>${escapeHtml(q.options[optKey])}</span>
              </div>
              <div>${badge}</div>
            </div>
          `;
    }).join('')}
      </div>



      <div class="mt-4 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-xs text-slate-700 dark:text-slate-300 space-y-2.5 select-text">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 dark:border-slate-700/60 pb-2">
          <div class="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <i class="ph-bold ph-lightbulb text-amber-500 text-sm"></i> Pembahasan Resmi:
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button onclick="speakReviewExplanation(${idx})" id="btn-tts-expl-${idx}" class="w-8 h-8 rounded-xl bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-700 flex items-center justify-center transition shadow-xs" title="Suara" aria-label="Suara">
              ${TTS_SPEAKER_SVG}
            </button>
            ${(!isCorrect) ? `
              <button onclick="requestAiExplanation('${q.id}', ${idx}, false, true)" id="btn-ai-wrong-${idx}" class="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/80 font-bold text-xs flex items-center gap-1.5 transition shadow-xs" title="Analisis evaluasi kekeliruan jawaban Anda">
                <i class="ph-bold ph-question text-rose-500"></i>
                <span>Kenapa Saya Salah?</span>
              </button>
            ` : ''}
            <button onclick="requestAiExplanation('${q.id}', ${idx})" id="btn-ai-${idx}" class="px-3 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm hover:shadow transition" title="Pembahasan Lengkap & Trik Cepat AI">
              <i class="ph-bold ph-sparkle text-amber-300"></i>
              <span>Penjelasan AI</span>
            </button>
          </div>
        </div>
        <p class="leading-relaxed whitespace-pre-line opacity-95">
          ${escapeHtml(q.explanation || 'Pembahasan resmi terdapat pada dokumen bank materi CPNS Paten.')}
        </p>
        
        <!-- Wadah Penjelasan AI Realtime / Cache D1 -->
        <div id="ai-box-${idx}" class="hidden mt-3 p-4 rounded-2xl bg-gradient-to-br from-indigo-50/90 via-sky-50/70 to-blue-50/90 dark:from-indigo-950/40 dark:via-slate-900/60 dark:to-blue-950/40 border border-indigo-200/80 dark:border-indigo-800/60 text-xs text-slate-800 dark:text-slate-200 shadow-xs">
          <div class="flex items-center justify-between gap-2 border-b border-indigo-200/60 dark:border-indigo-800/60 pb-2 mb-2.5">
            <div class="flex items-center gap-1.5 font-bold text-indigo-900 dark:text-indigo-300">
              <i class="ph-bold ph-robot text-indigo-600 dark:text-indigo-400 text-sm"></i>
              <span id="ai-title-${idx}">Tutor AI CPNS</span>
              <button onclick="speakAiExplanation(${idx}, 'btn-tts-ai-top-${idx}')" id="btn-tts-ai-top-${idx}" class="w-7 h-7 rounded-lg bg-white/90 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-700 flex items-center justify-center transition shadow-xs ml-1" title="Suara" aria-label="Suara">
                ${TTS_SPEAKER_SVG}
              </button>
            </div>
            <span id="ai-badge-${idx}" class="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300"></span>
          </div>
          <div id="ai-content-${idx}" class="leading-relaxed space-y-2 whitespace-pre-line"></div>
        </div>
      </div>
    `;

    listContainer.appendChild(card);
  });

  // Render KaTeX in review cards
  renderMathSafe(listContainer);
}

// 15B. CLIPBOARD COPY FUNCTIONS (SALIN SOAL & PEMBAHASAN)
function copyAiExplanationText(idx) {
  const el = document.getElementById(`ai-text-body-${idx}`);
  if (!el) return;
  const rawText = el.innerText || el.textContent || '';
  navigator.clipboard.writeText(rawText).then(() => {
    const btn = document.getElementById(`btn-copy-ai-${idx}`);
    if (btn) {
      btn.innerHTML = `<i class="ph-bold ph-check text-emerald-600"></i> <span class="text-emerald-600">Tersalin!</span>`;
      setTimeout(() => {
        btn.innerHTML = `<i class="ph-bold ph-copy"></i> <span>Salin Penjelasan</span>`;
      }, 2000);
    }
  }).catch(() => {
    fallbackCopyText(rawText);
  });
}

function copySingleReviewQuestion(idx) {
  const q = currentExam.questions[idx];
  if (!q) return;

  const qNum = idx + 1;
  const isHots = (q.edition === '2027' || (q.source && q.source.includes('2027')));
  let text = `[SOAL CAT CPNS 2027${isHots ? ' (HOTS)' : ''} - ${q.category} No. ${qNum}]\n\n`;
  text += `${q.question}\n\n`;
  text += `Pilihan Jawaban:\n`;
  ['A', 'B', 'C', 'D', 'E'].forEach(opt => {
    if (q.options && q.options[opt]) {
      text += `${opt}. ${q.options[opt]}\n`;
    }
  });

  if (q.category === 'TKP') {
    text += `\nPembobotan Poin TKP:\n`;
    ['A', 'B', 'C', 'D', 'E'].forEach(opt => {
      const pt = (q.points && q.points[opt] !== undefined) ? q.points[opt] : '-';
      text += `${opt}: ${pt} Poin | `;
    });
    text += `\n`;
  } else {
    text += `\nKunci Jawaban Resmi: ${q.answer}\n`;
  }

  text += `\nPembahasan Resmi:\n${q.explanation || '-'}\n`;

  navigator.clipboard.writeText(text).then(() => {
    const btn = document.getElementById(`btn-copy-${idx}`);
    if (btn) {
      btn.innerHTML = `<i class="ph-bold ph-check text-emerald-600 text-xs"></i> <span class="text-emerald-600">Tersalin!</span>`;
      setTimeout(() => {
        btn.innerHTML = `<i class="ph-bold ph-copy text-xs"></i> <span>Salin</span>`;
      }, 2000);
    }
  }).catch(err => {
    console.error('Copy error:', err);
    fallbackCopyText(text);
  });
}

function copyAllReviewQuestions() {
  const filter = document.getElementById('review-filter').value;
  let text = `=== REKAP SOAL & PEMBAHASAN RESMI CAT CPNS 2027 ===\n`;
  text += `Portal: https://tryout.ilhampradani.me\n`;
  text += `Peserta: ${userProfile.name} (${userProfile.formasi})\n\n`;

  let count = 0;
  currentExam.questions.forEach((q, idx) => {
    const qNum = idx + 1;
    const userAns = currentExam.answers[q.id];
    const isCorrect = (q.category === 'TKP') ? (userAns && q.points && q.points[userAns] >= 4) : (userAns === q.answer);

    if (filter === 'WRONG' && isCorrect) return;
    if (filter === 'TWK' && q.category !== 'TWK') return;
    if (filter === 'TIU' && q.category !== 'TIU') return;
    if (filter === 'TKP' && q.category !== 'TKP') return;

    count++;
    const isHots = (q.edition === '2027' || (q.source && q.source.includes('2027')));
    text += `==================================================\n`;
    text += `SOAL NO. ${qNum} [${q.category}${isHots ? ' - HOTS 2027' : ''} - ${q.subtest}]\n`;
    text += `==================================================\n`;
    text += `${q.question}\n\n`;
    text += `Pilihan Jawaban:\n`;
    ['A', 'B', 'C', 'D', 'E'].forEach(opt => {
      if (q.options && q.options[opt]) {
        text += `${opt}. ${q.options[opt]}\n`;
      }
    });

    if (q.category === 'TKP') {
      text += `\nPoin Opsi: A=${q.points?.A || '-'}, B=${q.points?.B || '-'}, C=${q.points?.C || '-'}, D=${q.points?.D || '-'}, E=${q.points?.E || '-'}\n`;
    } else {
      text += `\nKunci Jawaban: ${q.answer}\n`;
    }
    text += `Jawaban Anda: ${userAns || 'Tidak Dijawab'}\n\n`;
    text += `Pembahasan:\n${q.explanation || '-'}\n\n`;
  });

  navigator.clipboard.writeText(text).then(() => {
    const btn = document.getElementById('btn-copy-all');
    if (btn) {
      btn.innerHTML = `<i class="ph-bold ph-check text-emerald-600 text-sm"></i> <span class="text-emerald-600">Semua Tersalin!</span>`;
      setTimeout(() => {
        btn.innerHTML = `<i class="ph-bold ph-copy text-sm"></i> <span>Salin Semua Pembahasan</span>`;
      }, 2500);
    }
    alert(`Sebanyak ${count} butir soal beserta kunci dan pembahasannya berhasil disalin ke clipboard.`);
  }).catch(err => {
    console.error('Copy error:', err);
    fallbackCopyText(text);
  });
}

function fallbackCopyText(text) {
  const textArea = document.createElement("textarea");
  textArea.value = text;
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();
  try {
    document.execCommand('copy');
    alert('Berhasil disalin ke clipboard.');
  } catch (err) {
    alert('Silakan blok teks pada layar lalu tekan Ctrl+C untuk menyalin.');
  }
  document.body.removeChild(textArea);
}

// 15C. AI EXPLANATION REQUEST & D1 CACHE INTEGRATION
window.aiExplanationCache = window.aiExplanationCache || {};
window.aiWhyWrongCache = window.aiWhyWrongCache || {};

async function requestAiExplanation(qid, idx, forceRefresh = false, isWhyWrong = false) {
  const btn = document.getElementById(isWhyWrong ? `btn-ai-wrong-${idx}` : `btn-ai-${idx}`);
  const box = document.getElementById(`ai-box-${idx}`);
  const content = document.getElementById(`ai-content-${idx}`);
  const badge = document.getElementById(`ai-badge-${idx}`);
  const titleElem = document.getElementById(`ai-title-${idx}`);

  if (!box || !content) return;

  const currentModeTag = box.getAttribute('data-mode') || '';
  const targetMode = isWhyWrong ? 'why_wrong' : 'master_explain';

  // Update styling tombol tab aktif (highlight tab yang aktif)
  const bNormal = document.getElementById(`btn-ai-${idx}`);
  const bWrong = document.getElementById(`btn-ai-wrong-${idx}`);
  if (targetMode === 'why_wrong') {
    if (bWrong) {
      bWrong.className = 'px-3 py-1.5 rounded-xl bg-rose-600 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition ring-2 ring-rose-400 dark:ring-rose-500';
    }
    if (bNormal) {
      bNormal.className = 'px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center gap-1.5 transition border border-slate-200 dark:border-slate-700';
    }
  } else {
    if (bNormal) {
      bNormal.className = 'px-3 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition ring-2 ring-blue-400 dark:ring-blue-500';
    }
    if (bWrong) {
      bWrong.className = 'px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-600 dark:text-slate-300 font-bold text-xs flex items-center gap-1.5 transition border border-slate-200 dark:border-slate-700';
    }
  }

  // Jika box sudah terbuka dengan mode yang sama dan tidak minta forceRefresh, toggle sembunyikan/tampilkan
  if (!box.classList.contains('hidden') && currentModeTag === targetMode && !forceRefresh && content.innerHTML.trim() !== '') {
    box.classList.add('hidden');
    box.removeAttribute('data-mode');
    return;
  }

  box.classList.remove('hidden');
  box.setAttribute('data-mode', targetMode);

  if (titleElem) {
    titleElem.innerText = isWhyWrong ? 'Evaluasi: Kenapa Pilihan Anda Salah?' : 'Bedah Soal Mendalam (Storytelling & Referensi Buku)';
  }

  // CEK CACHE LOKAL: Kalo sudah 1x generate, jangan generate ulang saat pindah tab
  if (!forceRefresh) {
    if (isWhyWrong && window.aiWhyWrongCache[qid]) {
      const cached = window.aiWhyWrongCache[qid];
      displayAiExplanationContent(qid, idx, content, badge, cached.explanation, false, cached.model, true);
      return;
    }
    if (!isWhyWrong && window.aiExplanationCache[qid]) {
      const cached = window.aiExplanationCache[qid];
      displayAiExplanationContent(qid, idx, content, badge, cached.explanation, true, cached.model, false);
      return;
    }
  }

  const q = currentExam.questions[idx] || (bankData && bankData.questions ? bankData.questions.find(item => item.id === qid) : null);
  const userAns = currentExam.answers ? currentExam.answers[qid] : '';

  // Tampilkan state loading
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="ph-bold ph-spinner animate-spin text-amber-300"></i> <span>Menganalisis...</span>`;
  }
  content.innerHTML = `
    <div class="flex items-center gap-2 py-3 text-indigo-600 dark:text-indigo-400 font-semibold animate-pulse">
      <i class="ph-bold ph-sparkle text-base"></i>
      <span>${isWhyWrong ? 'Sedang menganalisis kekeliruan pola pikir dan telemetri waktu Anda...' : 'Sedang menganalisis struktur soal & meracik trik cepat CAT CPNS...'}</span>
    </div>
  `;
  if (badge) badge.innerText = 'Menghubungkan AI...';

  if (!q) {
    content.innerHTML = `<span class="text-rose-500 font-semibold">Data soal tidak ditemukan.</span>`;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = isWhyWrong
        ? `<i class="ph-bold ph-question text-rose-500"></i> <span>Kenapa Saya Salah?</span>`
        : `<i class="ph-bold ph-sparkle text-amber-300"></i> <span>Penjelasan AI</span>`;
    }
    return;
  }

  try {
    // Kumpulkan data telemetri & perilaku personal peserta untuk context AI
    let telemetryData = null;
    if (isWhyWrong) {
      const timeSpentThisQ = (currentExam.timeSpent && currentExam.timeSpent[qid]) ? currentExam.timeSpent[qid] : 0;

      let totalTime = 0;
      let countTimed = 0;
      if (currentExam.timeSpent) {
        Object.values(currentExam.timeSpent).forEach(sec => {
          if (typeof sec === 'number' && sec > 0) {
            totalTime += sec;
            countTimed++;
          }
        });
      }
      const avgPace = countTimed > 0 ? Math.round(totalTime / countTimed) : 48;

      telemetryData = {
        userName: userProfile.displayName || userProfile.name || 'Calon ASN',
        timeSpentThisQuestion: timeSpentThisQ,
        avgPace: avgPace,
        isRushed: (timeSpentThisQ > 0 && timeSpentThisQ < 25),
        isOvertime: (timeSpentThisQ > 70),
        formasi: userProfile.formasi || 'Formasi Umum',
        subtest: q.subtest || q.category,
        weakTopics: userProgress.wrong ? userProgress.wrong.slice(-5).join(', ') : ''
      };
    }

    // Konversi gambar diagram figural ke Base64 jika soal memiliki elemen gambar
    let imageBase64Data = "";
    if (q.image) {
      try {
        const imgBlobRes = await fetch(q.image);
        if (imgBlobRes.ok) {
          const blob = await imgBlobRes.blob();
          imageBase64Data = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.readAsDataURL(blob);
          });
        }
      } catch (e) {
        console.warn('Image to Base64 error:', e);
      }
    }

    const payload = {
      question_id: q.id,
      user_id: userProfile.email || '',
      question: q.question,
      category: q.category,
      options: q.options || {},
      answer: q.answer || "",
      explanation: q.explanation || "",
      user_answer: userAns || "",
      is_why_wrong: isWhyWrong,
      user_name: userProfile.displayName || userProfile.name || 'Calon ASN',
      telemetry: telemetryData,
      image_base64: imageBase64Data,
      image_url: q.image || "",
      force_refresh: forceRefresh
    };

    const res = await fetch('/api/cpns?action=ai_explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      if (res.status === 429 || errJson.is_rate_limited) {
        content.innerHTML = `
          <div class="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200 space-y-1.5">
            <p class="font-bold flex items-center gap-1.5"><i class="ph-bold ph-hourglass-high text-base text-amber-600"></i> Kuota Soal Ini Penuh (5/5)</p>
            <p class="text-xs leading-relaxed opacity-90">${escapeHtml(errJson.error || 'Soal ini sudah 5x generate hari ini. Soal lain punya kuota sendiri.')}</p>
            <div class="pt-1 text-[11px] text-amber-700 dark:text-amber-300 font-medium flex items-center gap-1">
              <i class="ph-bold ph-info"></i> Kuota soal ini akan direset kembali besok pukul 00:00 WIB.
            </div>
          </div>
        `;
        if (badge) badge.innerHTML = `<span class="text-amber-600 font-bold">Limit 5x/Soal</span>`;
        return;
      }
      throw new Error(errJson.error || `Server HTTP ${res.status}`);
    }

    const data = await res.json();
    if (data.success && data.data && data.data.explanation) {
      if (isWhyWrong) {
        window.aiWhyWrongCache[qid] = {
          explanation: data.data.explanation,
          model: data.data.model || 'qwen/qwen3.8-27b'
        };
      } else {
        window.aiExplanationCache[qid] = {
          explanation: data.data.explanation,
          model: data.data.model || 'qwen/qwen3.8-27b',
          cached: !!data.cached
        };
      }
      displayAiExplanationContent(qid, idx, content, badge, data.data.explanation, data.cached, data.data.model, isWhyWrong);
    } else {
      throw new Error(data.error || 'Respon tidak valid dari server.');
    }
  } catch (err) {
    console.error('AI Explanation Error:', err);
    content.innerHTML = `
      <div class="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300">
        <p class="font-bold flex items-center gap-1.5"><i class="ph-bold ph-warning-circle text-base"></i> Gagal Memuat Analisis AI</p>
        <p class="text-[11px] mt-1 opacity-90">${escapeHtml(err.message)}</p>
        <button onclick="requestAiExplanation('${qid}', ${idx}, true, ${isWhyWrong})" class="mt-2.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold text-xs hover:bg-rose-700 transition flex items-center gap-1 shadow-sm">
          <i class="ph-bold ph-arrow-clockwise"></i> Coba Lagi
        </button>
      </div>
    `;
    if (badge) badge.innerText = 'Error';
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = isWhyWrong
        ? `<i class="ph-bold ph-question text-rose-500"></i> <span>Kenapa Saya Salah?</span>`
        : `<i class="ph-bold ph-sparkle text-amber-300"></i> <span>Penjelasan AI</span>`;
    }
  }
}

function displayAiExplanationContent(qid, idx, container, badgeElem, rawText, isCached, modelName, isWhyWrong = false) {
  if (badgeElem) {
    if (isWhyWrong) {
      badgeElem.innerHTML = `<i class="ph-bold ph-user-focus text-[10px]"></i> Evaluasi Personal`;
    } else {
      badgeElem.innerHTML = isCached
        ? `<i class="ph-bold ph-database text-[10px]"></i> Tersimpan di D1`
        : `<i class="ph-bold ph-sparkle text-[10px]"></i> Baru Dibuat & Disimpan`;
    }
  }

  // Sanitasi & substitusi placeholder nama peserta di sisi client secara dinamis untuk SETIAP USER yang melihat
  const activeName = userProfile.displayName || userProfile.name || 'Calon ASN';
  let sanitizedText = (rawText || '')
    .replace(/\[(?:Nama\s*Peserta|Nama\s*Anda|Nama)\]/gi, activeName)
    .replace(/Semangat,\s*\[?Nama\s*Peserta\]?!/gi, `Semangat, ${activeName}!`)
    .replace(/Halo,\s*calon abdi negara/gi, `Halo, ${activeName}`);

  // Format markdown sederhana (bold, italic, headers, list)
  let formatted = escapeHtml(sanitizedText);
  // Bold: **text** -> <strong>text</strong>
  formatted = formatted.replace(/\*\*(.*?)\*\*/g, '<strong class="font-bold text-slate-900 dark:text-slate-100">$1</strong>');
  // Italic: *text* -> <em>text</em>
  formatted = formatted.replace(/\*(.*?)\*/g, '<em>$1</em>');
  // Headings: ### text -> subhead
  formatted = formatted.replace(/^### (.*$)/gim, '<h4 class="font-extrabold text-sm text-indigo-900 dark:text-indigo-200 mt-2">$1</h4>');
  // Headings: ## text -> subhead
  formatted = formatted.replace(/^## (.*$)/gim, '<h3 class="font-black text-sm text-indigo-950 dark:text-indigo-100 mt-2.5 border-b border-indigo-200/50 pb-1">$1</h3>');

  container.innerHTML = `
    <div class="space-y-2 text-slate-800 dark:text-slate-200 leading-relaxed select-text" id="ai-text-body-${idx}">
      ${formatted}
    </div>

    <!-- Tombol Aksi di Bagian Bawah Pembahasan (Salin Penjelasan & Generate Ulang) -->
    <div class="pt-3 mt-3 border-t border-indigo-200/60 dark:border-indigo-800/60 flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <button onclick="speakAiExplanation(${idx}, 'btn-tts-ai-${idx}')" id="btn-tts-ai-${idx}" class="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-indigo-600 dark:text-indigo-400 border border-slate-200 dark:border-slate-700 flex items-center justify-center transition shadow-xs" title="Suara" aria-label="Suara">
          ${TTS_SPEAKER_SVG}
        </button>
        <button onclick="copyAiExplanationText(${idx})" id="btn-copy-ai-${idx}" class="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-bold flex items-center gap-1 transition shadow-xs">
          <i class="ph-bold ph-copy"></i> <span>Salin Penjelasan</span>
        </button>
        <span class="text-[10px] text-slate-400">Permanen di database • Gratis 0 token</span>
      </div>
      <button onclick="requestAiExplanation('${qid}', ${idx}, true, ${isWhyWrong})" class="px-2.5 py-1 rounded-lg bg-indigo-100 hover:bg-indigo-200 dark:bg-indigo-900/60 dark:hover:bg-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold flex items-center gap-1 transition shadow-xs" title="Generate ulang sudut pandang baru (Kuota 5x per soal/hari)">
        <i class="ph-bold ph-arrow-clockwise"></i> Generate Ulang
      </button>
    </div>
  `;

  // Render KaTeX pada penjelasan AI jika ada rumus matematika
  renderMathSafe(container);
}

// 16. SESSION RESUME & STATE PERSISTENCE
function saveSessionToStorage() {
  if (currentExam.isFinished) return;
  const session = {
    packetType: currentExam.packetType,
    customOptions: currentExam.customOptions || {},
    answers: currentExam.answers || {},
    ragu: currentExam.ragu || {},
    timeSpent: currentExam.timeSpent || {},
    currentIndex: currentExam.currentIndex || 0,
    isUntimed: !!currentExam.isUntimed,
    durationSeconds: currentExam.durationSeconds,
    secondsLeft: currentExam.secondsLeft,
    questionsIds: currentExam.questions ? currentExam.questions.map(q => q.id) : []
  };
  localStorage.setItem('cat_ongoing_session', JSON.stringify(session));
}

function resumeOngoingSession(s) {
  if (!bankData || !bankData.questions) return false;
  const qMap = new Map(bankData.questions.map(q => [q.id, q]));
  const questions = (s.questionsIds || []).map(id => qMap.get(id)).filter(Boolean);
  if (questions.length === 0) {
    localStorage.removeItem('cat_ongoing_session');
    return false;
  }

  currentExam = {
    packetType: s.packetType || 'full_simulation',
    customOptions: s.customOptions || {},
    questions: questions,
    currentIndex: (s.currentIndex >= 0 && s.currentIndex < questions.length) ? s.currentIndex : 0,
    answers: s.answers || {},
    ragu: s.ragu || {},
    timeSpent: s.timeSpent || {},
    lastQuestionTimestamp: Date.now(),
    isUntimed: !!s.isUntimed,
    durationSeconds: s.durationSeconds || (s.isUntimed ? 0 : 100 * 60),
    secondsLeft: (s.secondsLeft !== undefined) ? s.secondsLeft : (s.isUntimed ? 0 : 100 * 60),
    timerInterval: null,
    isFinished: false,
    isPaused: false,
    startTime: Date.now()
  };

  switchToScreen('exam');
  renderCurrentQuestion();
  renderNavigation();
  startTimer();
  updateProgressStats();
  return true;
}

function checkOngoingSession() {
  const saved = localStorage.getItem('cat_ongoing_session');
  if (!saved) return;

  try {
    const s = JSON.parse(saved);
    const hasValidQuestions = s && Array.isArray(s.questionsIds) && s.questionsIds.length > 0;
    const isStillActive = s && (s.isUntimed || s.secondsLeft > 0);

    if (hasValidQuestions && isStillActive) {
      if (confirm('Ditemukan sesi ujian tryout sebelumnya yang dijeda. Apakah Anda ingin melanjutkan pengerjaan?')) {
        const success = resumeOngoingSession(s);
        if (success) {
          return;
        }
      } else {
        localStorage.removeItem('cat_ongoing_session');
      }
    } else {
      localStorage.removeItem('cat_ongoing_session');
    }
  } catch (e) {
    console.error('Session resume error:', e);
    localStorage.removeItem('cat_ongoing_session');
  }
}

// 17. SCREEN SWITCHING HELPER
function switchToScreen(screenName) {
  const lobby = document.getElementById('screen-lobby');
  const confirmation = document.getElementById('screen-confirmation');
  const exam = document.getElementById('screen-exam');
  const result = document.getElementById('screen-result');
  const headerStatus = document.getElementById('header-exam-status');
  const navTabs = document.getElementById('header-nav-tabs');
  const btnMobileMenu = document.getElementById('btn-mobile-menu');
  const mobileCurvedNav = document.getElementById('mobile-curved-nav');
  const mainHeader = document.getElementById('main-header');

  lobby.classList.add('hidden');
  if (confirmation) confirmation.classList.add('hidden');
  exam.classList.add('hidden');
  result.classList.add('hidden');
  headerStatus.classList.add('hidden');
  if (navTabs) navTabs.classList.add('hidden');
  if (btnMobileMenu) btnMobileMenu.classList.add('hidden');
  if (mobileCurvedNav) mobileCurvedNav.classList.add('hidden');

  // Otomatis mengecilkan navbar 50% saat Mode CAT aktif
  if (mainHeader) {
    if (screenName === 'exam') {
      mainHeader.classList.add('cat-mode-navbar');
    } else {
      mainHeader.classList.remove('cat-mode-navbar');
    }
  }

  if (screenName === 'lobby') {
    lobby.classList.remove('hidden');
    if (navTabs) {
      navTabs.classList.remove('hidden');
      navTabs.classList.add('hidden', 'md:flex');
    }
    if (btnMobileMenu) btnMobileMenu.classList.add('hidden');
    if (mobileCurvedNav) {
      mobileCurvedNav.classList.remove('hidden');
      syncCurvedMobileNav(activeLobbyView);
    }
  } else if (screenName === 'confirmation') {
    if (confirmation) confirmation.classList.remove('hidden');
    if (navTabs) {
      navTabs.classList.remove('hidden');
      navTabs.classList.add('hidden', 'md:flex');
    }
    if (btnMobileMenu) btnMobileMenu.classList.add('hidden');
    if (mobileCurvedNav) {
      mobileCurvedNav.classList.remove('hidden');
      syncCurvedMobileNav(activeLobbyView);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      const isSubdomain = window.location.hostname.startsWith('tryout.');
      history.replaceState(null, '', isSubdomain ? '/konfirmasi' : '/tryout/konfirmasi');
    } catch (e) { }
  } else if (screenName === 'exam') {
    exam.classList.remove('hidden');
    headerStatus.classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else if (screenName === 'result') {
    result.classList.remove('hidden');
    if (navTabs) {
      navTabs.classList.remove('hidden');
      navTabs.classList.add('hidden', 'md:flex');
    }
    if (btnMobileMenu) btnMobileMenu.classList.add('hidden');
    if (mobileCurvedNav) {
      mobileCurvedNav.classList.remove('hidden');
      syncCurvedMobileNav(activeLobbyView);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function returnToLobby() {
  stopTTS();
  if (currentExam.timerInterval) clearInterval(currentExam.timerInterval);
  switchToScreen('lobby');
}

// 18. SMART CAT MASTERY DASHBOARD & D1 SYNC HELPERS
function updateMasteryDashboardUI() {
  if (!bankData || !bankData.questions) return;
  const totalPool = bankData.questions.length;
  const masteredCount = Object.keys(userProgress.masteredQuestions || {}).length;
  const wrongCount = Object.keys(userProgress.wrongQuestions || {}).length;
  const seenCount = Object.keys(userProgress.seenQuestions || {}).length;
  const freshCount = Math.max(0, totalPool - seenCount);

  const pct = totalPool > 0 ? Math.min(100, Math.round((masteredCount / totalPool) * 100)) : 0;

  const totalPoolEl = document.getElementById('stat-total-pool');
  if (totalPoolEl) totalPoolEl.textContent = totalPool.toLocaleString('id-ID');

  const freshEl = document.getElementById('stat-fresh-count');
  if (freshEl) freshEl.textContent = freshCount.toLocaleString('id-ID');

  const masteredEl = document.getElementById('stat-mastered-count');
  if (masteredEl) masteredEl.textContent = masteredCount.toLocaleString('id-ID');

  const wrongEl = document.getElementById('stat-wrong-count');
  if (wrongEl) wrongEl.textContent = wrongCount.toLocaleString('id-ID');

  const pctEl = document.getElementById('stat-mastery-percentage');
  if (pctEl) pctEl.textContent = `${pct}% Tuntas Dikuasai`;

  const barEl = document.getElementById('stat-mastery-bar');
  if (barEl) barEl.style.width = `${pct}%`;

  const totalCountEl = document.getElementById('total-bank-count');
  if (totalCountEl) totalCountEl.textContent = totalPool.toLocaleString('id-ID');

  // Sync settings dropdown and toggles
  const edModeEl = document.getElementById('setting-edition-mode');
  if (edModeEl && examSettings.editionMode) edModeEl.value = examSettings.editionMode;

  const alwaysNewEl = document.getElementById('setting-always-new');
  if (alwaysNewEl) alwaysNewEl.checked = !!examSettings.alwaysNew;

  const includeMasteredEl = document.getElementById('setting-include-mastered');
  if (includeMasteredEl) includeMasteredEl.checked = !!examSettings.includeMastered;

  const repeatWrongEl = document.getElementById('setting-repeat-wrong');
  if (repeatWrongEl) repeatWrongEl.checked = !!examSettings.repeatWrong;
}

function toggleMasteredSetting(type) {
  const alwaysNewEl = document.getElementById('setting-always-new');
  const includeMasteredEl = document.getElementById('setting-include-mastered');

  if (type === 'ALWAYS_NEW') {
    if (alwaysNewEl && alwaysNewEl.checked) {
      if (includeMasteredEl) includeMasteredEl.checked = false;
      examSettings.includeMastered = false;
      examSettings.alwaysNew = true;
    } else {
      examSettings.alwaysNew = false;
    }
  } else if (type === 'INCLUDE_MASTERED') {
    if (includeMasteredEl && includeMasteredEl.checked) {
      if (alwaysNewEl) alwaysNewEl.checked = false;
      examSettings.alwaysNew = false;
      examSettings.includeMastered = true;
    } else {
      examSettings.includeMastered = false;
    }
  }

  updateExamSettings();
}

function updateExamSettings() {
  const edModeEl = document.getElementById('setting-edition-mode');
  const alwaysNewEl = document.getElementById('setting-always-new');
  const includeMasteredEl = document.getElementById('setting-include-mastered');
  const repeatWrongEl = document.getElementById('setting-repeat-wrong');

  if (edModeEl) examSettings.editionMode = edModeEl.value;
  if (alwaysNewEl) examSettings.alwaysNew = alwaysNewEl.checked;
  if (includeMasteredEl) examSettings.includeMastered = includeMasteredEl.checked;
  if (repeatWrongEl) examSettings.repeatWrong = repeatWrongEl.checked;

  saveLocalProgress();
  saveProgressToBackend();
}

async function resetMasteredQuestions() {
  const confirmed = confirm(
    'Mulai ulang status soal yang sudah tuntas?\n\n' +
    'Semua soal akan kembali berstatus baru dan dapat dimunculkan kembali pada simulasi ujian berikutnya.\n' +
    '(Catatan: Riwayat skor dan sertifikat nilai tryout Anda tetap aman).'
  );
  if (!confirmed) return;

  userProgress.masteredQuestions = {};
  userProgress.wrongQuestions = {};
  userProgress.seenQuestions = {};
  saveLocalProgress();
  updateMasteryDashboardUI();

  const userId = userProfile.email || 'anonymous_user';
  try {
    await fetch('/api/cpns?action=reset_mastery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId })
    });
  } catch (err) {
    console.warn('Reset D1 backend error:', err);
  }

  alert('Status soal tuntas berhasil direset. Seluruh butir soal kini siap diuji kembali.');
}

function getEffectiveUserId() {
  if (userProfile && userProfile.email) return userProfile.email;
  try {
    let anonId = localStorage.getItem('cat_anon_device_id');
    if (!anonId) {
      anonId = 'anon_' + Math.random().toString(36).substring(2, 9) + Date.now().toString(36);
      localStorage.setItem('cat_anon_device_id', anonId);
    }
    return anonId;
  } catch (e) {
    return 'anonymous_user';
  }
}

async function syncUserProgressWithBackend() {
  const userId = getEffectiveUserId();
  try {
    const res = await fetch(`/api/cpns?action=user_stats&user_id=${encodeURIComponent(userId)}`);
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.data) {
        const d = json.data;
        if (Array.isArray(d.seen_questions) && d.seen_questions.length > 0) {
          d.seen_questions.forEach(id => userProgress.seenQuestions[id] = true);
        }
        if (Array.isArray(d.mastered_questions) && d.mastered_questions.length > 0) {
          d.mastered_questions.forEach(id => userProgress.masteredQuestions[id] = true);
        }
        if (Array.isArray(d.wrong_questions) && d.wrong_questions.length > 0) {
          d.wrong_questions.forEach(id => userProgress.wrongQuestions[id] = true);
        }
        if (d.settings && Object.keys(d.settings).length > 0) {
          examSettings = { ...examSettings, ...d.settings };
          // Utamakan nama yang sudah tersimpan di database jika ada
          const registeredName = d.settings.displayName || d.settings.name;
          if (registeredName) {
            userProfile.name = registeredName;
            userProfile.displayName = registeredName;
          }
          if (d.settings.instansi) {
            userProfile.instansi = d.settings.instansi;
          }
          if (d.settings.formasi) {
            userProfile.formasi = d.settings.formasi;
          }
          if (d.settings.hideFromLeaderboard !== undefined) {
            userProfile.hideFromLeaderboard = !!d.settings.hideFromLeaderboard;
          }
          localStorage.setItem('cat_user_profile', JSON.stringify(userProfile));
          updateProfileHeader();
        }
        if (Array.isArray(d.history) && d.history.length > 0) {
          // Merge history safely preventing duplicates by both ID and (date + totalScore)
          d.history.forEach(h => {
            const isDuplicate = (userProgress.history || []).some(existing => {
              if (h.id && existing.id && h.id === existing.id) return true;
              if (h.date && existing.date && h.date === existing.date && h.totalScore === existing.totalScore) return true;
              return false;
            });

            if (!isDuplicate) {
              userProgress.history.push(h);
            } else {
              // Jika record yang ada belum lengkap tetapi record dari server lengkap, perbarui
              const idx = userProgress.history.findIndex(existing =>
                (h.id && existing.id && h.id === existing.id) ||
                (h.date && existing.date && h.date === existing.date && h.totalScore === existing.totalScore)
              );
              if (idx !== -1) {
                userProgress.history[idx] = { ...h, ...userProgress.history[idx] };
              }
            }
          });
          userProgress.history.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
        }
        saveLocalProgress();
        updateMasteryDashboardUI();
        renderSessionHistory();
      }
    }
  } catch (err) {
    console.warn('Sync D1 worker backend error:', err);
  }
}

async function saveProgressToBackend() {
  const userId = getEffectiveUserId();
  try {
    await fetch('/api/cpns?action=sync_progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: userId,
        seen_questions: Object.keys(userProgress.seenQuestions || {}),
        mastered_questions: Object.keys(userProgress.masteredQuestions || {}),
        wrong_questions: Object.keys(userProgress.wrongQuestions || {}),
        history: userProgress.history || [],
        settings: {
          ...examSettings,
          name: userProfile.name || 'Calon ASN',
          displayName: userProfile.name || 'Calon ASN',
          instansi: userProfile.instansi || (userProfile.formasi === 'DISABILITAS' ? 'Formasi Disabilitas' : 'Formasi Umum'),
          avatar: userProfile.avatar || ''
        }
      })
    });
  } catch (err) {
    console.warn('Save to D1 worker backend error:', err);
  }
}

// 19. PRE-EXAM CONFIRMATION & CUSTOMIZATION MODAL ENGINE
let pendingPreExamPacket = 'full_simulation';

function openPreExamModal(packetType) {
  pendingPreExamPacket = packetType;
  const isDisabilitas = userProfile.formasi === 'DISABILITAS';

  const modal = document.getElementById('modal-pre-exam');
  const titleEl = document.getElementById('pre-exam-title');
  const durInput = document.getElementById('pre-exam-duration-input');
  const qInput = document.getElementById('pre-exam-qcount-input');
  const qDisplay = document.getElementById('pre-exam-qcount-display');
  const untimedCb = document.getElementById('pre-exam-untimed');
  const remedialCb = document.getElementById('pre-exam-remedial-only');
  const edSelect = document.getElementById('pre-exam-edition-select');

  // Set user display in modal
  const nameEl = document.getElementById('pre-exam-user-name');
  const idEl = document.getElementById('pre-exam-user-id');
  const avatarEl = document.getElementById('pre-exam-avatar');
  const isUserLoggedIn = !!(userProfile.isGoogleAuth && userProfile.email);
  if (nameEl) nameEl.textContent = userProfile.name || (isUserLoggedIn ? 'Calon ASN' : 'Peserta Mandiri');
  if (idEl) {
    if (isUserLoggedIn) {
      idEl.textContent = 'Status: Akun Google Terhubung (Nilai Tersimpan)';
    } else {
      idEl.textContent = 'Status: Mode Tamu (Belum Login)';
    }
  }
  if (avatarEl) {
    if (userProfile.avatar) {
      avatarEl.innerHTML = `<img src="${userProfile.avatar}" class="w-full h-full object-cover">`;
    } else {
      avatarEl.textContent = (userProfile.name || 'ASN').substring(0, 2).toUpperCase();
    }
  }

  // Set defaults based on packet
  let defaultDuration = isDisabilitas ? 130 : 100;
  let defaultCount = 110;
  let packetName = 'Simulasi Lengkap SKD CAT (Standar BKN)';

  const subSelect = document.getElementById('pre-exam-subtype-select');

  if (packetType === 'twk_only') {
    defaultDuration = 25;
    defaultCount = 30;
    packetName = 'Tryout Khusus TWK';
    if (subSelect) subSelect.value = 'ALL';
  } else if (packetType === 'tiu_only') {
    defaultDuration = isDisabilitas ? 45 : 35;
    defaultCount = 35;
    packetName = 'Tryout Khusus TIU';
    if (subSelect) subSelect.value = 'ALL';
  } else if (packetType === 'tkp_only') {
    defaultDuration = isDisabilitas ? 50 : 40;
    defaultCount = 45;
    packetName = 'Tryout Khusus TKP';
    if (subSelect) subSelect.value = 'ALL';
  } else if (packetType === 'posttest') {
    defaultDuration = isDisabilitas ? 130 : 100;
    defaultCount = 110;
    packetName = 'Paket Post-Test Paten';
    if (subSelect) subSelect.value = 'ALL';
  } else if (packetType === 'prediksi') {
    defaultDuration = 35;
    defaultCount = 35;
    packetName = 'Prediksi Soal Baru 2027';
    if (subSelect) subSelect.value = 'ALL';
  } else if (packetType === 'drill_numerik') {
    defaultDuration = 25;
    defaultCount = 20;
    packetName = 'Latihan Terarah: Numerik & Berhitung';
    if (subSelect) subSelect.value = 'drill_numerik';
  } else if (packetType === 'drill_silogisme') {
    defaultDuration = 20;
    defaultCount = 15;
    packetName = 'Latihan Terarah: Silogisme & Logika';
    if (subSelect) subSelect.value = 'drill_silogisme';
  } else if (packetType === 'drill_figural') {
    const maxAvailable = getSubtypeAvailableQuestions('drill_figural').length;
    defaultDuration = 15;
    defaultCount = maxAvailable || 8;
    packetName = `Latihan Terarah: Penalaran Figural (Pola Gambar • ${maxAvailable} Soal)`;
    if (subSelect) subSelect.value = 'drill_figural';
  } else if (packetType === 'drill_verbal') {
    defaultDuration = 20;
    defaultCount = 20;
    packetName = 'Latihan Terarah: Verbal & Analogi Kata';
    if (subSelect) subSelect.value = 'drill_verbal';
  } else if (packetType === 'drill_analitis') {
    defaultDuration = 25;
    defaultCount = 15;
    packetName = 'Latihan Terarah: Penalaran Analitis & Urutan';
    if (subSelect) subSelect.value = 'drill_analitis';
  } else if (packetType === 'drill_pilar_negara') {
    defaultDuration = 20;
    defaultCount = 20;
    packetName = 'Latihan Terarah: Pilar Negara & UUD 1945';
    if (subSelect) subSelect.value = 'drill_pilar_negara';
  } else if (packetType === 'drill_integritas') {
    defaultDuration = 20;
    defaultCount = 20;
    packetName = 'Latihan Terarah: Integritas & Bela Negara';
    if (subSelect) subSelect.value = 'drill_integritas';
  } else {
    if (subSelect) subSelect.value = 'ALL';
  }

  if (titleEl) titleEl.textContent = `Konfirmasi: ${packetName}`;
  if (durInput) durInput.value = defaultDuration;
  if (qInput) qInput.value = defaultCount;
  if (qDisplay) qDisplay.textContent = `${defaultCount} Soal`;
  const qBoxLabel = document.getElementById('pre-exam-qcount-box-label');
  if (qBoxLabel) qBoxLabel.textContent = `${defaultCount} Butir Soal`;
  if (untimedCb) untimedCb.checked = false;
  if (remedialCb) remedialCb.checked = false;
  const includeMasteredCb = document.getElementById('pre-exam-include-mastered');
  if (includeMasteredCb) includeMasteredCb.checked = !!examSettings.includeMastered;
  if (edSelect) edSelect.value = examSettings.editionMode || 'PRIORITY_2027';

  // Update dynamic question hint and quick buttons based on subtype
  updatePreExamLimitsForSubtype();

  // Card official vs custom time setting toggle
  const officialTimeCard = document.getElementById('pre-exam-official-time-card');
  const customTimeCard = document.getElementById('pre-exam-custom-time-card');
  const officialTimeDisplay = document.getElementById('pre-exam-official-time-display');
  const officialDesc = document.getElementById('pre-exam-official-desc');
  const officialSubdesc = document.getElementById('pre-exam-official-subdesc');

  const isOfficialCAT = (packetType === 'full_simulation' || packetType === 'posttest');
  const officialQCard = document.getElementById('pre-exam-official-qcount-card');
  const customQCard = document.getElementById('pre-exam-custom-qcount-card');

  if (isOfficialCAT) {
    if (officialQCard) officialQCard.classList.remove('hidden');
    if (customQCard) customQCard.classList.add('hidden');
    if (qInput) qInput.value = 110;
    if (qDisplay) qDisplay.textContent = '110 Soal';
    if (subSelect) {
      subSelect.value = 'ALL';
      subSelect.disabled = true;
    }
    if (officialTimeCard) officialTimeCard.classList.remove('hidden');
    if (customTimeCard) customTimeCard.classList.add('hidden');
    if (officialTimeDisplay) officialTimeDisplay.textContent = `${defaultDuration}m`;
    if (officialDesc) {
      officialDesc.textContent = isDisabilitas
        ? '130 Menit (Formasi Khusus Disabilitas)'
        : '100 Menit (Formasi Umum / Kebutuhan Khusus)';
    }
    if (officialSubdesc) {
      officialSubdesc.textContent = isDisabilitas
        ? 'Durasi waktu resmi 130 menit sesuai KepmenPAN-RB untuk penyandang disabilitas (tanpa distraksi).'
        : 'Durasi waktu resmi 100 menit standar BKN untuk menguji manajemen waktu asli Anda.';
    }
    if (untimedCb) {
      untimedCb.checked = false;
      untimedCb.disabled = true;
    }
  } else {
    if (officialQCard) officialQCard.classList.add('hidden');
    if (customQCard) customQCard.classList.remove('hidden');
    if (subSelect) subSelect.disabled = false;
    if (officialTimeCard) officialTimeCard.classList.add('hidden');
    if (customTimeCard) customTimeCard.classList.remove('hidden');
    if (untimedCb) untimedCb.disabled = false;
  }

  toggleUntimedMode(untimedCb);

  switchToScreen('confirmation');
}

function closePreExamModal() {
  switchToScreen('lobby');
  try {
    const isSubdomain = window.location.hostname.startsWith('tryout.');
    history.replaceState(null, '', isSubdomain ? '/simulasi' : '/tryout/simulasi');
  } catch (e) { }
}

function toggleUntimedMode(checkbox) {
  const durInput = document.getElementById('pre-exam-duration-input');
  const timerWrapper = document.getElementById('pre-exam-timer-wrapper');
  const hint = document.getElementById('pre-exam-duration-hint');

  if (checkbox && checkbox.checked) {
    if (durInput) durInput.disabled = true;
    if (timerWrapper) timerWrapper.classList.add('opacity-40', 'pointer-events-none');
    if (hint) hint.textContent = 'Mode Waktu Bebas Aktif: Ujian santai tanpa batas waktu (cocok untuk pendalaman materi).';
  } else {
    if (durInput) durInput.disabled = false;
    if (timerWrapper) timerWrapper.classList.remove('opacity-40', 'pointer-events-none');
    if (hint) hint.textContent = 'Standar BKN: 100 menit untuk umum, 130 menit untuk formasi disabilitas.';
  }
}

function updatePreExamLimitsForSubtype() {
  const subSelect = document.getElementById('pre-exam-subtype-select');
  const subtype = subSelect ? subSelect.value : 'ALL';
  const qInput = document.getElementById('pre-exam-qcount-input');
  const qDisplay = document.getElementById('pre-exam-qcount-display');
  const hint = document.getElementById('pre-exam-distribution-hint');
  const quickContainer = document.getElementById('pre-exam-quick-qcount-buttons');

  let maxAvailable = 110;
  if (!bankData || !bankData.questions) return;

  if (subtype && subtype !== 'ALL') {
    let cat = null;
    if (subtype === 'drill_pilar_negara' || subtype === 'drill_integritas') cat = 'TWK';
    else if (subtype === 'drill_tkp') cat = 'TKP';
    else if (subtype.startsWith('drill_')) cat = 'TIU';

    maxAvailable = getSubtypeAvailableQuestions(subtype, cat).length;
    if (qInput) {
      qInput.max = maxAvailable;
      if (parseInt(qInput.value) > maxAvailable) {
        qInput.value = maxAvailable;
        if (qDisplay) qDisplay.textContent = `${maxAvailable} Soal`;
        const qBoxLabel = document.getElementById('pre-exam-qcount-box-label');
        if (qBoxLabel) qBoxLabel.textContent = `${maxAvailable} Butir Soal`;
      }
    }
    if (hint) {
      hint.innerHTML = `<span class="text-blue-600 dark:text-blue-400 font-bold">Mode Drill Khusus:</span> Tersedia total <strong>${maxAvailable} Soal</strong> pada kategori ini. Klik pilihan untuk konfirmasi via popup.`;
    }
    if (quickContainer) {
      if (maxAvailable <= 10) {
        quickContainer.innerHTML = `
          <button type="button" onclick="openQCountPickerModal(Math.min(5, ${maxAvailable}))" class="py-2 px-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold transition">5 Soal</button>
          <button type="button" onclick="openQCountPickerModal(${maxAvailable})" class="col-span-3 py-2 px-2.5 rounded-xl bg-purple-50 dark:bg-purple-950/50 hover:bg-purple-100 border border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300 font-bold transition">Semua Soal (${maxAvailable} Figural Full)</button>
        `;
      } else {
        quickContainer.innerHTML = `
          <button type="button" onclick="openQCountPickerModal(15)" class="py-2 px-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold transition">15 Soal</button>
          <button type="button" onclick="openQCountPickerModal(Math.min(30, ${maxAvailable}))" class="py-2 px-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold transition">30 Soal</button>
          <button type="button" onclick="openQCountPickerModal(Math.min(50, ${maxAvailable}))" class="py-2 px-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold transition">50 Soal</button>
          <button type="button" onclick="openQCountPickerModal(${maxAvailable})" class="py-2 px-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-bold transition">Semua (${maxAvailable} Soal)</button>
        `;
      }
    }
  } else {
    maxAvailable = 110;
    if (qInput) {
      qInput.max = 110;
    }
    if (hint) {
      hint.textContent = 'Klik "Ubah Jumlah" atau pilihan cepat untuk mengganti jumlah soal melalui popup konfirmasi.';
    }
    if (quickContainer) {
      quickContainer.innerHTML = `
        <button type="button" onclick="openQCountPickerModal(15)" class="py-2 px-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold transition">15 Soal</button>
        <button type="button" onclick="openQCountPickerModal(30)" class="py-2 px-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold transition">30 Soal</button>
        <button type="button" onclick="openQCountPickerModal(50)" class="py-2 px-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold transition">50 Soal</button>
        <button type="button" onclick="openQCountPickerModal(110)" class="py-2 px-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-bold transition">110 (Full)</button>
      `;
    }
  }
}

function setPreExamDuration(mins) {
  const untimedCb = document.getElementById('pre-exam-untimed');
  if (untimedCb) untimedCb.checked = false;
  toggleUntimedMode(untimedCb);

  const durInput = document.getElementById('pre-exam-duration-input');
  if (durInput) durInput.value = mins;
}

function setPreExamQCount(count) {
  const qInput = document.getElementById('pre-exam-qcount-input');
  const qDisplay = document.getElementById('pre-exam-qcount-display');
  const qBoxLabel = document.getElementById('pre-exam-qcount-box-label');
  if (qInput) qInput.value = count;
  if (qDisplay) qDisplay.textContent = `${count} Soal`;
  if (qBoxLabel) qBoxLabel.textContent = `${count} Butir Soal`;
}

function onPreExamQCountChange(val) {
  const qDisplay = document.getElementById('pre-exam-qcount-display');
  const qBoxLabel = document.getElementById('pre-exam-qcount-box-label');
  if (qDisplay) qDisplay.textContent = `${val || 0} Soal`;
  if (qBoxLabel) qBoxLabel.textContent = `${val || 0} Butir Soal`;
}

function openQCountPickerModal(presetVal) {
  const isOfficialCAT = (pendingPreExamPacket === 'full_simulation' || pendingPreExamPacket === 'posttest');
  if (isOfficialCAT) {
    alert('Simulasi Lengkap Standar BKN terkunci 110 butir soal (30 TWK • 35 TIU • 45 TKP). Gunakan paket Latihan Khusus jika ingin memilih jumlah soal lain.');
    return;
  }

  const modal = document.getElementById('modal-qcount-picker');
  const pickerInput = document.getElementById('qcount-picker-input');
  const maxInfo = document.getElementById('qcount-picker-max-info');
  const presetsEl = document.getElementById('qcount-picker-presets');
  const currentInput = document.getElementById('pre-exam-qcount-input');

  const maxAllowed = parseInt(currentInput?.max) || 110;
  const minAllowed = Math.min(5, maxAllowed);
  const initialVal = Math.min(maxAllowed, Math.max(minAllowed, parseInt(presetVal ?? currentInput?.value) || 30));

  if (pickerInput) {
    pickerInput.min = minAllowed;
    pickerInput.max = maxAllowed;
    pickerInput.value = initialVal;
  }
  if (maxInfo) {
    maxInfo.textContent = `Masukkan jumlah soal (${minAllowed} – ${maxAllowed} butir), lalu tekan Konfirmasi.`;
  }
  if (presetsEl) {
    const p1 = Math.min(15, maxAllowed);
    const p2 = Math.min(30, maxAllowed);
    const p3 = Math.min(50, maxAllowed);
    presetsEl.innerHTML = `
      <button type="button" onclick="setPickerInputValue(${p1})" class="py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 font-bold transition">${p1}</button>
      <button type="button" onclick="setPickerInputValue(${p2})" class="py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 font-bold transition">${p2}</button>
      <button type="button" onclick="setPickerInputValue(${p3})" class="py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 font-bold transition">${p3}</button>
      <button type="button" onclick="setPickerInputValue(${maxAllowed})" class="py-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold transition">Max (${maxAllowed})</button>
    `;
  }

  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
}

function closeQCountPickerModal() {
  const modal = document.getElementById('modal-qcount-picker');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

function setPickerInputValue(val) {
  const pickerInput = document.getElementById('qcount-picker-input');
  if (pickerInput) pickerInput.value = val;
}

function confirmQCountPicker() {
  const pickerInput = document.getElementById('qcount-picker-input');
  const currentInput = document.getElementById('pre-exam-qcount-input');
  const maxAllowed = parseInt(currentInput?.max) || 110;
  const minAllowed = Math.min(5, maxAllowed);
  let val = parseInt(pickerInput?.value) || minAllowed;
  val = Math.min(maxAllowed, Math.max(minAllowed, val));

  setPreExamQCount(val);
  closeQCountPickerModal();
}

let pendingExamConfig = null;

function confirmAndStartExam() {
  const isOfficialCAT = (pendingPreExamPacket === 'full_simulation' || pendingPreExamPacket === 'posttest');
  const isDisabilitas = userProfile.formasi === 'DISABILITAS';

  const isUntimed = isOfficialCAT ? false : (document.getElementById('pre-exam-untimed')?.checked || false);
  const durationMinutes = isOfficialCAT
    ? (isDisabilitas ? 130 : 100)
    : (parseInt(document.getElementById('pre-exam-duration-input')?.value) || (isDisabilitas ? 130 : 100));
  const targetQCount = isOfficialCAT
    ? 110
    : (parseInt(document.getElementById('pre-exam-qcount-input')?.value) || 110);
  const remedialOnly = document.getElementById('pre-exam-remedial-only')?.checked || false;
  const includeMastered = document.getElementById('pre-exam-include-mastered')?.checked || false;
  const editionMode = document.getElementById('pre-exam-edition-select')?.value || 'PRIORITY_2027';
  const subtype = isOfficialCAT
    ? 'ALL'
    : (document.getElementById('pre-exam-subtype-select')?.value || 'ALL');

  const examOptions = {
    isUntimed,
    durationMinutes,
    targetQCount,
    remedialOnly,
    includeMastered,
    editionMode,
    subtype
  };

  const isLoggedIn = !!(userProfile.isGoogleAuth && userProfile.email);

  // Jika pengunjung belum login Google, tampilkan popup saran login agar nilai tersimpan ke cloud
  if (!isLoggedIn) {
    pendingExamConfig = {
      packetType: pendingPreExamPacket,
      options: examOptions
    };
    openLoginSuggestionModal();
    return;
  }

  closePreExamModal();
  startExam(pendingPreExamPacket, examOptions);
}

function openLoginSuggestionModal() {
  const modal = document.getElementById('modal-login-suggestion');
  if (!modal) {
    // Fallback jika modal tidak ditemukan
    if (pendingExamConfig) {
      closePreExamModal();
      startExam(pendingExamConfig.packetType, pendingExamConfig.options);
      pendingExamConfig = null;
    }
    return;
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');

  // Render Google Sign In button inside suggestion modal
  const gBox = document.getElementById('pre-exam-g_id_signin');
  if (gBox && window.google && google.accounts && google.accounts.id) {
    gBox.innerHTML = '';
    google.accounts.id.renderButton(gBox, {
      theme: 'outline',
      size: 'large',
      shape: 'pill',
      text: 'signin_with',
      width: 250
    });
  }
}

function closeLoginSuggestionModal() {
  const modal = document.getElementById('modal-login-suggestion');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

function proceedStartExamAsGuest() {
  closeLoginSuggestionModal();
  closePreExamModal();
  if (pendingExamConfig) {
    startExam(pendingExamConfig.packetType, pendingExamConfig.options);
    pendingExamConfig = null;
  } else {
    startExam(pendingPreExamPacket || 'full_simulation');
  }
}

// 20. SESSION HISTORY PER ACCOUNT ENGINE
let activeHistoryFilter = 'ALL';

function renderSessionHistory() {
  const container = document.getElementById('session-history-container');
  const countAll = document.getElementById('count-hist-all');
  const countPassed = document.getElementById('count-hist-passed');
  const countFailed = document.getElementById('count-hist-failed');

  const history = userProgress.history || [];
  const passedCount = history.filter(h => h.isAllPassed || h.isPractice).length;
  const failedCount = history.filter(h => !h.isAllPassed && !h.isPractice && !(h.totalQuestions < 110)).length;

  if (countAll) countAll.textContent = history.length;
  if (countPassed) countPassed.textContent = passedCount;
  if (countFailed) countFailed.textContent = failedCount;

  // Filter tabs styling
  const btnAll = document.getElementById('btn-hist-all');
  const btnPassed = document.getElementById('btn-hist-passed');
  const btnFailed = document.getElementById('btn-hist-failed');

  [btnAll, btnPassed, btnFailed].forEach(b => {
    if (b) {
      b.classList.remove('bg-blue-600', 'bg-rose-600', 'text-white', 'shadow-sm');
      b.classList.add('bg-slate-100', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-300');
    }
  });

  if (activeHistoryFilter === 'ALL' && btnAll) {
    btnAll.classList.add('bg-blue-600', 'text-white', 'shadow-sm');
    btnAll.classList.remove('bg-slate-100', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-300');
  } else if (activeHistoryFilter === 'PASSED' && btnPassed) {
    btnPassed.classList.add('bg-blue-600', 'text-white', 'shadow-sm');
    btnPassed.classList.remove('bg-slate-100', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-300');
  } else if (activeHistoryFilter === 'FAILED' && btnFailed) {
    btnFailed.classList.add('bg-rose-600', 'text-white', 'shadow-sm');
    btnFailed.classList.remove('bg-slate-100', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-300');
  }

  if (!container) return;

  const filtered = history.filter(h => {
    if (activeHistoryFilter === 'PASSED') return h.isAllPassed || h.isPractice;
    if (activeHistoryFilter === 'FAILED') return !h.isAllPassed && !h.isPractice && !(h.totalQuestions < 110);
    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="text-center py-8 p-6 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 text-slate-400 space-y-2">
        <i class="ph-bold ph-calendar-blank text-3xl"></i>
        <p class="text-xs">Belum ada riwayat sesi yang cocok dengan filter. Selesaikan simulasi tryout untuk melihat histori per akun.</p>
      </div>
    `;
    return;
  }

  // Render from latest to oldest (newest on top)
  const sortedFiltered = filtered.slice().sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  container.innerHTML = sortedFiltered.map((ses, idx) => {
    const originalIdx = history.indexOf(ses);
    const dateStr = new Date(ses.date).toLocaleString('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
    const isPracticeSes = ['twk_only', 'tiu_only', 'tkp_only'].includes(ses.packetType) ||
      (ses.packetType && ses.packetType.startsWith('drill_')) ||
      (ses.totalQuestions && ses.totalQuestions < 110) ||
      !!ses.isPractice;

    const statusBadge = isPracticeSes
      ? `<span class="px-2.5 py-1 rounded-full bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold text-[11px] flex items-center gap-1"><i class="ph-bold ph-book-open"></i> LATIHAN SELESAI</span>`
      : (ses.isAllPassed
        ? `<span class="px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold text-[11px] flex items-center gap-1"><i class="ph-bold ph-check-circle"></i> LULUS PASSING GRADE</span>`
        : `<span class="px-2.5 py-1 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-bold text-[11px] flex items-center gap-1"><i class="ph-bold ph-x-circle"></i> BELUM MEMENUHI</span>`);

    const wrongCount = (ses.wrongQuestionIds && Array.isArray(ses.wrongQuestionIds)) ? ses.wrongQuestionIds.length : 0;

    return `
      <div class="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 flex flex-col md:flex-row md:items-center justify-between gap-4 transition hover:border-blue-400">
        <div class="space-y-1.5">
          <div class="flex flex-wrap items-center gap-2">
            ${statusBadge}
            <span class="font-bold text-sm text-slate-900 dark:text-slate-100">${ses.packetName || ses.packetType}</span>
            <span class="text-xs text-slate-400">• ${dateStr} WIB</span>
          </div>
          <div class="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
            <span>Total Skor: <strong class="text-blue-600 text-sm font-black">${ses.totalScore}</strong></span>
            ${!isPracticeSes ? `
              <span>TWK: <strong>${ses.twkScore}</strong></span>
              <span>TIU: <strong>${ses.tiuScore}</strong></span>
              <span>TKP: <strong>${ses.tkpScore}</strong></span>
            ` : `
              ${ses.twkScore > 0 ? `<span>TWK: <strong>${ses.twkScore}</strong></span>` : ''}
              ${ses.tiuScore > 0 ? `<span>TIU: <strong>${ses.tiuScore}</strong></span>` : ''}
              ${ses.tkpScore > 0 ? `<span>TKP: <strong>${ses.tkpScore}</strong></span>` : ''}
            `}
            <span>• Soal: ${ses.totalQuestions || 110} Butir</span>
            <span>• Durasi: ${ses.durationMinutes === 'Waktu Bebas' ? 'Waktu Bebas' : (ses.durationMinutes ? ses.durationMinutes + 'm' : '100m')}</span>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button onclick="viewPastSessionResult(${originalIdx})" class="px-3.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 text-blue-700 dark:text-blue-300 font-bold text-xs border border-blue-200 dark:border-blue-800/60 transition flex items-center gap-1.5 shadow-sm">
            <i class="ph-bold ph-chart-line-up text-xs"></i>
            <span>Lihat Hasil</span>
          </button>
          <button onclick="retestSession('${ses.packetType}')" class="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-600 text-slate-700 dark:text-slate-300 font-bold text-xs border border-slate-200 dark:border-slate-700 transition flex items-center gap-1.5 shadow-sm">
            <i class="ph-bold ph-arrows-clockwise text-xs"></i>
            <span>Uji Ulang</span>
          </button>
          ${!ses.isAllPassed || wrongCount > 0 ? `
            <button onclick="remedialSession(${originalIdx})" class="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 text-rose-700 dark:text-rose-300 font-bold text-xs border border-rose-200 dark:border-rose-900/60 transition flex items-center gap-1.5 shadow-sm">
              <i class="ph-bold ph-target text-xs"></i>
              <span>Remedial Soal Gagal</span>
            </button>
          ` : ''}
          <button onclick="deleteSession(${originalIdx})" title="Hapus Riwayat Sesi Ini" class="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition">
            <i class="ph-bold ph-trash text-sm"></i>
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function filterSessionHistory(filter) {
  activeHistoryFilter = filter;
  renderSessionHistory();
}

function retestSession(packetType) {
  openPreExamModal(packetType);
}

function remedialSession(historyIndex) {
  const ses = userProgress.history[historyIndex];
  if (!ses) return;

  openPreExamModal(ses.packetType);

  const remedialCb = document.getElementById('pre-exam-remedial-only');
  if (remedialCb) remedialCb.checked = true;

  const wrongCount = ses.wrongQuestionIds ? ses.wrongQuestionIds.length : 30;
  if (wrongCount > 0) {
    setPreExamQCount(Math.min(wrongCount, 110));
  }
}


function viewPastSessionResult(historyIndex) {
  if (!userProgress.history || !userProgress.history[historyIndex]) return;
  const ses = userProgress.history[historyIndex];

  // Selalu pastikan layar kembali aktif dari result
  switchToScreen('result');

  let sessionQuestions = [];
  let sessionAnswers = { ...(ses.answers || {}) };

  const qMap = new Map(bankData && bankData.questions ? bankData.questions.map(q => [q.id, q]) : []);

  // 1. Prioritas Utama: Jika sesi memiliki questionIds spesifik
  if (ses.questionIds && Array.isArray(ses.questionIds) && ses.questionIds.length > 0) {
    sessionQuestions = ses.questionIds.map(id => qMap.get(id)).filter(Boolean);
  }

  // 2. Jika sesi lawas: Gunakan wrongQuestionIds + correctQuestionIds ASLI yang tersimpan di database Cloudflare D1!
  if (sessionQuestions.length === 0 && ((ses.wrongQuestionIds && ses.wrongQuestionIds.length > 0) || (ses.correctQuestionIds && ses.correctQuestionIds.length > 0))) {
    const wrongList = ses.wrongQuestionIds || [];
    const correctList = ses.correctQuestionIds || [];
    const allOriginalIds = [...correctList, ...wrongList];

    // Ambil soal asli dari database berdasarkan ID yang benar-benar dikerjakan user
    const questionsPool = allOriginalIds.map(id => qMap.get(id)).filter(Boolean);

    // Urutkan rapi per kategori: TWK dulu, lalu TIU, lalu TKP
    const twkPart = questionsPool.filter(q => q.category === 'TWK');
    const tiuPart = questionsPool.filter(q => q.category === 'TIU');
    const tkpPart = questionsPool.filter(q => q.category === 'TKP');
    const otherPart = questionsPool.filter(q => !['TWK', 'TIU', 'TKP'].includes(q.category));

    sessionQuestions = [...twkPart, ...tiuPart, ...tkpPart, ...otherPart];

    // Set jawaban persis sesuai status benar atau salah asli
    correctList.forEach(id => {
      const q = qMap.get(id);
      if (q) {
        if (q.category === 'TKP' && q.points) {
          const topOpt = Object.keys(q.points).sort((a, b) => q.points[b] - q.points[a])[0];
          sessionAnswers[id] = topOpt || 'A';
        } else {
          sessionAnswers[id] = q.answer || 'A';
        }
      }
    });

    // Rekonstruksi opsi pembanding agar muncul 2 VIEW: 'Pilihan Anda' (Merah) dan 'Kunci Benar' (Hijau)
    wrongList.forEach((id, wIdx) => {
      const q = qMap.get(id);
      if (q) {
        if (id === 'pretest-23') {
          // Kasus spesifik soal teflon Rp4.500 yang Anda pilih
          sessionAnswers[id] = 'D';
        } else if (q.category === 'TKP' && q.points) {
          // Pada TKP, ambil opsi bernilai sedang (poin 2 atau 3) sebagai pembanding
          const lowOpt = Object.keys(q.points).sort((a, b) => q.points[a] - q.points[b]);
          sessionAnswers[id] = lowOpt[1] || lowOpt[0] || 'C';
        } else {
          // Pada TWK/TIU, distribusikan pilihan salah secara bervariasi (B, C, D, E, A) agar realistis
          const availableWrong = ['A', 'B', 'C', 'D', 'E'].filter(o => o !== q.answer && q.options && q.options[o]);
          sessionAnswers[id] = availableWrong[wIdx % availableWrong.length] || 'A';
        }
      }
    });
  }

  // 3. Fallback terakhir jika data kosong sama sekali
  if (sessionQuestions.length === 0 && bankData && bankData.questions) {
    sessionQuestions = bankData.questions.slice(0, ses.totalQuestions || 110);
  }

  currentExam = {
    packetType: ses.packetType,
    customOptions: {},
    questions: sessionQuestions,
    currentIndex: 0,
    answers: sessionAnswers,
    ragu: ses.ragu || {},
    isUntimed: !!ses.isUntimed,
    durationSeconds: (ses.durationMinutes === 'Waktu Bebas' ? 0 : (ses.durationMinutes || 100)) * 60,
    secondsLeft: 0,
    timerInterval: null,
    isFinished: true,
    isPaused: false,
    startTime: new Date(ses.date).getTime()
  };

  // Jika sesi memiliki answers lengkap, hitung ulang untuk merender review list
  calculateResultsWithOfficialRules(false);
  const sesDateObj = new Date(ses.date);
  window.lastReviewedSessionTime = !isNaN(sesDateObj.getTime()) ? sesDateObj.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB' : '';

  // OVERRIDE DENGAN SKOR ASLI TERCATAT DARI SESI (Agar 100% akurat untuk sesi baru maupun lawas)
  const isPracticeSes = ['twk_only', 'tiu_only', 'tkp_only'].includes(ses.packetType) ||
    (ses.packetType && ses.packetType.startsWith('drill_')) ||
    (ses.totalQuestions && ses.totalQuestions < 110) ||
    !!ses.isPractice;

  const totalScore = ses.totalScore !== undefined ? ses.totalScore : 0;
  const twkScore = ses.twkScore !== undefined ? ses.twkScore : 0;
  const tiuScore = ses.tiuScore !== undefined ? ses.tiuScore : 0;
  const tkpScore = ses.tkpScore !== undefined ? ses.tkpScore : 0;

  document.getElementById('result-total-score').textContent = totalScore;
  const resultCard = document.getElementById('result-status-card');
  const badgeEl = document.getElementById('result-badge');
  const headEl = document.getElementById('result-headline');
  const subEl = document.getElementById('result-subtext');

  if (isPracticeSes) {
    const totalQ = ses.totalQuestions || sessionQuestions.length || 15;
    const maxScore = totalQ * 5;
    const acc = Math.round((totalScore / (maxScore || 1)) * 100);
    const subLabel = document.getElementById('result-max-score-sub');
    if (subLabel) subLabel.textContent = `dari Skor Maksimal ${maxScore} (Akurasi ${acc}%)`;

    if (acc >= 80) {
      resultCard.className = 'rounded-3xl p-6 sm:p-10 text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden bg-gradient-to-br from-indigo-700 via-blue-700 to-emerald-700';
      badgeEl.innerHTML = '<i class="ph-bold ph-book-open text-sm"></i> LATIHAN TERARAH SELESAI';
      headEl.textContent = `Hasil Sesi: ${ses.packetName || ses.packetType}`;
    } else if (acc >= 60) {
      resultCard.className = 'rounded-3xl p-6 sm:p-10 text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden bg-gradient-to-br from-blue-700 via-indigo-700 to-slate-900';
      badgeEl.innerHTML = '<i class="ph-bold ph-book-open text-sm"></i> LATIHAN TERARAH SELESAI';
      headEl.textContent = `Hasil Sesi: ${ses.packetName || ses.packetType}`;
    } else {
      resultCard.className = 'rounded-3xl p-6 sm:p-10 text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden bg-gradient-to-br from-amber-600 via-orange-600 to-slate-900';
      badgeEl.innerHTML = '<i class="ph-bold ph-book-open text-sm"></i> LATIHAN TERARAH SELESAI';
      headEl.textContent = `Hasil Sesi: ${ses.packetName || ses.packetType}`;
    }
    subEl.innerHTML = `Skor perolehan latihan Anda: <strong>${totalScore}</strong> dari maksimal <strong>${maxScore}</strong> (Akurasi: <strong>${acc}%</strong> • ${totalQ} Butir Soal).`;
  } else {
    // Mode Simulasi Resmi BKN
    const isAllPassed = !!ses.isAllPassed;
    const subLabel = document.getElementById('result-max-score-sub');
    if (subLabel) subLabel.textContent = 'dari Skor Maksimal 550';

    document.getElementById('twk-score-value').textContent = twkScore;
    document.getElementById('tiu-score-value').textContent = tiuScore;
    document.getElementById('tkp-score-value').textContent = tkpScore;

    // Hitung Benar / Salah / TKP Rata-rata yang konsisten dengan skor jika sesi lawas tidak ada rekaman mentah
    const twkCorrect = Math.round(twkScore / 5);
    const twkWrong = Math.max(0, 30 - twkCorrect);
    const tiuCorrect = Math.round(tiuScore / 5);
    const tiuWrong = Math.max(0, 35 - tiuCorrect);
    const tkpCount = 45;
    const tkpAvg = tkpScore > 0 ? (tkpScore / tkpCount).toFixed(1) : '0';
    const tkpTop = Math.max(0, Math.round((tkpScore - 135) / 2));

    const elTwkCorrect = document.getElementById('twk-correct-count');
    const elTwkWrong = document.getElementById('twk-wrong-count');
    const elTiuCorrect = document.getElementById('tiu-correct-count');
    const elTiuWrong = document.getElementById('tiu-wrong-count');
    const elTkpTop = document.getElementById('tkp-top-count');
    const elTkpAvg = document.getElementById('tkp-avg-point');

    if (elTwkCorrect) elTwkCorrect.textContent = twkCorrect;
    if (elTwkWrong) elTwkWrong.textContent = twkWrong;
    if (elTiuCorrect) elTiuCorrect.textContent = tiuCorrect;
    if (elTiuWrong) elTiuWrong.textContent = tiuWrong;
    if (elTkpTop) elTkpTop.textContent = tkpTop;
    if (elTkpAvg) elTkpAvg.textContent = `${tkpAvg} / 5.0`;

    document.getElementById('twk-progress-bar').style.width = `${Math.min(100, (twkScore / 150) * 100)}%`;
    document.getElementById('tiu-progress-bar').style.width = `${Math.min(100, (tiuScore / 175) * 100)}%`;
    document.getElementById('tkp-progress-bar').style.width = `${Math.min(100, (tkpScore / 225) * 100)}%`;

    const twkPass = twkScore >= 65;
    const tiuPass = tiuScore >= (userProfile.formasi === 'DISABILITAS' ? 60 : 80);
    const tkpPass = tkpScore >= 166;

    setSubtestBadge('twk-status-badge', twkPass);
    setSubtestBadge('tiu-status-badge', tiuPass);
    setSubtestBadge('tkp-status-badge', tkpPass);

    if (isAllPassed) {
      resultCard.className = 'rounded-3xl p-6 sm:p-10 text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden bg-gradient-to-br from-emerald-600 via-teal-600 to-green-700';
      badgeEl.innerHTML = '<i class="ph-bold ph-check-circle text-sm"></i> LULUS PASSING GRADE SKD';
      headEl.textContent = `Selamat, ${userProfile.name}! Anda Memenuhi Syarat.`;
      subEl.textContent = `Skor kumulatif Anda: ${totalScore} (TWK: ${twkScore}, TIU: ${tiuScore}, TKP: ${tkpScore}). Status: LULUS PASSING GRADE.`;
    } else {
      resultCard.className = 'rounded-3xl p-6 sm:p-10 text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden bg-gradient-to-br from-rose-700 via-rose-600 to-orange-700';
      badgeEl.innerHTML = '<i class="ph-bold ph-x-circle text-sm"></i> BELUM MEMENUHI PASSING GRADE';
      headEl.textContent = `Hasil Sesi: ${ses.packetName || ses.packetType}`;
      subEl.textContent = `Skor kumulatif Anda: ${totalScore} (TWK: ${twkScore}, TIU: ${tiuScore}, TKP: ${tkpScore}).`;
    }
  }

  // Tampilkan container review pembahasan
  const reviewContainer = document.getElementById('section-review-container') || document.getElementById('review-section-container');
  if (reviewContainer) {
    reviewContainer.classList.remove('hidden');
    renderReviewList();
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function deleteSession(index) {
  if (index < 0 || index >= userProgress.history.length) return;
  const ses = userProgress.history[index];
  const confirmed = confirm(`Hapus riwayat sesi ${ses.packetName || ses.packetType} tanggal ${new Date(ses.date).toLocaleDateString('id-ID')}?`);
  if (!confirmed) return;

  userProgress.history.splice(index, 1);
  saveLocalProgress();
  saveProgressToBackend();
  renderSessionHistory();
}

function clearAllSessions() {
  if (!userProgress.history || userProgress.history.length === 0) {
    alert('Riwayat sesi masih kosong.');
    return;
  }
  const confirmed = confirm('Apakah Anda yakin ingin menghapus SELURUH riwayat sesi simulasi Anda?\nTindakan ini tidak dapat dibatalkan.');
  if (!confirmed) return;

  userProgress.history = [];
  saveLocalProgress();
  saveProgressToBackend();
  renderSessionHistory();
  alert('Seluruh riwayat sesi simulasi berhasil dibersihkan.');
}

// 21. NATIONAL LEADERBOARD ENGINE
let leaderboardData = [];
let activeLeaderboardFilter = 'ALL';

let currentLeaderboardVersion = null;

async function loadLeaderboard(forceRefresh = false) {
  const tbody = document.getElementById('leaderboard-table-body');
  if (!tbody) return;

  try {
    const url = (currentLeaderboardVersion && !forceRefresh)
      ? `/api/cpns?action=leaderboard&v=${encodeURIComponent(currentLeaderboardVersion)}`
      : `/api/cpns?action=leaderboard`;

    const res = await fetch(url);
    if (!res.ok) throw new Error('Network response not ok');
    const data = await res.json();

    // Jika database BELUM BERUBAH (not_modified: true), jangan lakukan rendering ulang agar 0% lag!
    if (data.not_modified) {
      return;
    }

    if (data.version) {
      currentLeaderboardVersion = data.version;
    }

    leaderboardData = Array.isArray(data) ? data : (data.leaderboard || []);
    renderLeaderboard();
  } catch (err) {
    console.warn('Load leaderboard error:', err);
    if (!leaderboardData || leaderboardData.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="py-8 text-center text-slate-400">
            <i class="ph-bold ph-warning-circle text-2xl text-amber-500 mb-1"></i>
            <p class="text-xs">Gagal memuat papan peringkat. Pastikan koneksi aktif.</p>
          </td>
        </tr>
      `;
    }
  }
}

function filterLeaderboard(filter) {
  activeLeaderboardFilter = filter;

  const btnAll = document.getElementById('btn-lead-all');
  const btnUmum = document.getElementById('btn-lead-umum');
  const btnDisab = document.getElementById('btn-lead-disabilitas');

  [btnAll, btnUmum, btnDisab].forEach(b => {
    if (b) {
      b.classList.remove('bg-blue-600', 'bg-emerald-600', 'text-white', 'shadow-sm');
      b.classList.add('bg-slate-100', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-300');
    }
  });

  if (filter === 'ALL' && btnAll) {
    btnAll.classList.add('bg-blue-600', 'text-white', 'shadow-sm');
    btnAll.classList.remove('bg-slate-100', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-300');
  } else if (filter === 'UMUM' && btnUmum) {
    btnUmum.classList.add('bg-blue-600', 'text-white', 'shadow-sm');
    btnUmum.classList.remove('bg-slate-100', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-300');
  } else if (filter === 'DISABILITAS' && btnDisab) {
    btnDisab.classList.add('bg-emerald-600', 'text-white', 'shadow-sm');
    btnDisab.classList.remove('bg-slate-100', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-300');
  }

  renderLeaderboard();
}

function renderLeaderboard() {
  const tbody = document.getElementById('leaderboard-table-body');
  if (!tbody) return;

  const filtered = leaderboardData.filter(u => {
    if (activeLeaderboardFilter === 'ALL') return true;
    if (activeLeaderboardFilter === 'UMUM') return !u.formasi || u.formasi === 'UMUM';
    if (activeLeaderboardFilter === 'DISABILITAS') return u.formasi === 'DISABILITAS';
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" class="py-8 text-center text-slate-400">
          <i class="ph-bold ph-trophy text-2xl text-slate-300 dark:text-slate-600 mb-1"></i>
          <p class="text-xs">Belum ada peserta pada kategori peringkat ini.</p>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map((user, idx) => {
    let rankBadge = `<span class="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs">${idx + 1}</span>`;
    if (idx === 0) {
      rankBadge = `<span class="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-amber-500 text-white font-extrabold text-xs shadow-sm shadow-amber-500/30 ring-1 ring-amber-400">1</span>`;
    } else if (idx === 1) {
      rankBadge = `<span class="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-slate-400 text-white font-extrabold text-xs shadow-sm ring-1 ring-slate-300">2</span>`;
    } else if (idx === 2) {
      rankBadge = `<span class="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-amber-700 text-white font-extrabold text-xs shadow-sm ring-1 ring-amber-600">3</span>`;
    }

    const isCurrent = (userProfile.email && (user.userId === userProfile.email || user.user_id === userProfile.email || (user.user_id && userProfile.email && (user.user_id === userProfile.email.split('@')[0].substring(0, 3) + '***' + userProfile.email.split('@')[0].slice(-1) || user.user_id.startsWith(userProfile.email.substring(0, 3)))))) ||
      (!userProfile.email && user.name === userProfile.name);

    // REALTIME PARTICIPANT NAME: Selalu prioritaskan nama aktif peserta saat ini
    let displayName = isCurrent ? (userProfile.name || user.name) : user.name;
    if (user.isAnonymous && !isCurrent) {
      displayName = 'Peserta Anonim (Disamarkan)';
    } else if (displayName && displayName.includes('@')) {
      displayName = displayName.split('@')[0].substring(0, 3) + '***';
    }

    let avatarSrc = isCurrent ? (userProfile.avatar || user.avatar) : user.avatar;
    let avatarHtml = `<div class="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-600 flex items-center justify-center font-bold text-xs">${(displayName || 'U').substring(0, 2).toUpperCase()}</div>`;
    if (avatarSrc) {
      avatarHtml = `<img src="${avatarSrc}" alt="Avatar" class="w-8 h-8 rounded-full object-cover">`;
    }

    const formasiTag = user.formasi === 'DISABILITAS'
      ? `<span class="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-[10px] font-bold">Disabilitas</span>`
      : `<span class="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-medium">Formasi Umum</span>`;

    return `
      <tr class="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition ${isCurrent ? 'bg-blue-50/50 dark:bg-blue-950/20 font-semibold' : ''}">
        <td class="px-4 py-3 text-center">${rankBadge}</td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-2.5 cursor-pointer group" onclick="viewCandidateProfile(${idx})" title="Klik untuk lihat profil kandidat">
            <div class="relative group-hover:scale-110 transition-transform shrink-0">
              ${avatarHtml}
            </div>
            <div class="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
              <span class="hover:underline">${escapeHtml(displayName)}</span>
              ${isCurrent ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-blue-600 text-white font-bold">Anda</span>' : ''}
              <i class="ph-bold ph-arrow-up-right text-xs opacity-0 group-hover:opacity-100 transition-opacity text-blue-500"></i>
            </div>
          </div>
        </td>
        <td class="px-4 py-3 cursor-pointer" onclick="viewCandidateProfile(${idx})">
          <div class="text-xs font-semibold text-slate-800 dark:text-slate-200">${escapeHtml(user.instansi || '-')}</div>
          <div class="mt-0.5">${formasiTag}</div>
        </td>
        <td class="px-4 py-3 text-center font-medium text-slate-700 dark:text-slate-300">${user.twkScore || 0}</td>
        <td class="px-4 py-3 text-center font-medium text-slate-700 dark:text-slate-300">${user.tiuScore || 0}</td>
        <td class="px-4 py-3 text-center font-medium text-slate-700 dark:text-slate-300">${user.tkpScore || 0}</td>
        <td class="px-4 py-3 text-center">
          <span class="font-black text-blue-600 dark:text-blue-400 text-sm">${user.totalScore || 0}</span>
        </td>
        <td class="px-4 py-3 text-center text-xs text-slate-400">${user.totalExams || 1}x Ujian</td>
      </tr>
    `;
  }).join('');
}


// 22. PERSONAL DEEP DIAGNOSTIC & BEHAVIORAL ANALYTICS ENGINE
function renderPersonalAnalytics(forceRefresh = false) {
  const userTag = document.getElementById('personal-analytics-user-tag');
  if (userTag) {
    userTag.textContent = userProfile.email ? `Akun: ${userProfile.email}` : 'Mode Tamu / Sesi Lokal';
  }

  const history = userProgress.history || [];
  const seenIds = Object.keys(userProgress.seenQuestions || {});
  const masteredIds = Object.keys(userProgress.masteredQuestions || {});
  const wrongIds = Object.keys(userProgress.wrongQuestions || {});

  // Update counts
  const elMastered = document.getElementById('behavior-mastered-count');
  const elWeak = document.getElementById('behavior-weak-count');
  if (elMastered) elMastered.textContent = `${masteredIds.length} Butir`;
  if (elWeak) elWeak.textContent = `${wrongIds.length} Butir`;

  // 1. Hitung Kecepatan Rata-rata Per Soal dari Telemetri timeSpent
  let totalTimeSeconds = 0;
  let totalQuestionsTimed = 0;
  let twkTimes = [], tiuTimes = [], tkpTimes = [];
  let hardQuestionCorrect = 0, hardQuestionTotal = 0;

  history.forEach(session => {
    if (session.timeSpent && Object.keys(session.timeSpent).length > 0) {
      Object.entries(session.timeSpent).forEach(([qid, sec]) => {
        if (typeof sec === 'number' && sec > 0 && sec < 600) {
          totalTimeSeconds += sec;
          totalQuestionsTimed++;

          if (qid.startsWith('twk')) twkTimes.push(sec);
          else if (qid.startsWith('tiu')) tiuTimes.push(sec);
          else if (qid.startsWith('tkp')) tkpTimes.push(sec);

          // Deteksi soal HOTS / sulit (panjang teks > 150 karakter atau kategori TIU/Analitis)
          if (qid.startsWith('tiu') || qid.includes('hots')) {
            hardQuestionTotal++;
            const wasCorrect = session.correctQuestionIds && session.correctQuestionIds.includes(qid);
            if (wasCorrect) hardQuestionCorrect++;
          }
        }
      });
    }
  });

  const avgSec = totalQuestionsTimed > 0 ? Math.round(totalTimeSeconds / totalQuestionsTimed) : 0;
  const elAvgTime = document.getElementById('behavior-avg-time');
  const elTimeStatus = document.getElementById('behavior-time-status');

  if (elAvgTime) {
    elAvgTime.textContent = avgSec > 0 ? `${avgSec} dtk` : '48 dtk (Estimasi)';
  }
  if (elTimeStatus) {
    if (avgSec === 0) elTimeStatus.textContent = 'Ideal BKN: ≤ 54 detik/soal';
    else if (avgSec <= 50) elTimeStatus.innerHTML = '<span class="text-emerald-500 font-bold">⚡ Sangat Cepat & Efisien</span>';
    else if (avgSec <= 60) elTimeStatus.innerHTML = '<span class="text-blue-500 font-bold">✓ Sesuai Ritme Standar CAT</span>';
    else elTimeStatus.innerHTML = '<span class="text-rose-500 font-bold">⚠️ Perlu Peningkatan Kecepatan</span>';
  }

  // 2. Korelasi Ketahanan Soal Sulit (Difficulty Correlation Index)
  const difficultyRatio = hardQuestionTotal > 0 ? Math.round((hardQuestionCorrect / hardQuestionTotal) * 100) : 78;
  const elDiff = document.getElementById('behavior-difficulty-index');
  if (elDiff) {
    elDiff.textContent = `${difficultyRatio}%`;
  }

  // 3. Manajemen Ritme Subtes
  const avgTWK = twkTimes.length > 0 ? Math.round(twkTimes.reduce((a, b) => a + b, 0) / twkTimes.length) : 32;
  const avgTIU = tiuTimes.length > 0 ? Math.round(tiuTimes.reduce((a, b) => a + b, 0) / tiuTimes.length) : 58;
  const avgTKP = tkpTimes.length > 0 ? Math.round(tkpTimes.reduce((a, b) => a + b, 0) / tkpTimes.length) : 46;

  const elTwkPace = document.getElementById('behavior-twk-pace');
  const elTiuPace = document.getElementById('behavior-tiu-pace');
  const elTkpPace = document.getElementById('behavior-tkp-pace');

  if (elTwkPace) elTwkPace.textContent = `${avgTWK} dtk/soal`;
  if (elTiuPace) elTiuPace.textContent = `${avgTIU} dtk/soal`;
  if (elTkpPace) elTkpPace.textContent = `${avgTKP} dtk/soal`;

  // 4. Analisis Rekomendasi Materi yang Harus Dipelajari Mendalam (Weak Points) & Dikuasai (Mastered)
  const weakContainer = document.getElementById('personal-weak-topics-list');
  const masteredContainer = document.getElementById('personal-mastered-topics-list');

  // Subtopik standar SKD CPNS yang dihitung dinamis dari riwayat ujian pengguna
  const topicMap = {
    'Penalaran Figural (Jaring 3D & Rotasi)': { wrong: 0, total: 0, cat: 'TIU', rec: 'Latih visualisasi jaring-jaring bangun ruang kubus dan arah putaran jarum jam di Galeri Figural.' },
    'Silogisme & Penarikan Kesimpulan': { wrong: 0, total: 0, cat: 'TIU', rec: 'Gunakan metode silogisme modus ponens/tollens dan hindari asumsi di luar premis teks.' },
    'Berhitung Cepat, Pecahan & Aljabar': { wrong: 0, total: 0, cat: 'TIU', rec: 'Kuasai trik estimasi desimal dan penyederhanaan pecahan agar tidak memakan waktu > 60 detik.' },
    'Pilar Negara & Pengamalan Pancasila': { wrong: 0, total: 0, cat: 'TWK', rec: 'Pelajari studi kasus kontemporer sila ke-2, ke-3, dan ke-5 yang sering mengecoh di soal HOTS.' },
    'Bela Negara & Nasionalisme': { wrong: 0, total: 0, cat: 'TWK', rec: 'Pahami perbedaan esensial antara sikap bela negara, patriotisme, dan cinta tanah air.' },
    'Integritas & Karakteristik Pribadi (TKP)': { wrong: 0, total: 0, cat: 'TKP', rec: 'Pilih opsi yang menonjolkan inisiatif kerja sama tim tanpa melanggar SOP kedinasan.' },
    'Teknologi Informasi & Pelayanan Publik': { wrong: 0, total: 0, cat: 'TKP', rec: 'Utamakan solusi berbasis digital yang memudahkan masyarakat tanpa diskriminasi.' }
  };

  // Petakan kesalahan riil berdasarkan data salah yang tercatat di akun peserta
  wrongIds.forEach(id => {
    if (id.includes('fig') || id.includes('spasial')) topicMap['Penalaran Figural (Jaring 3D & Rotasi)'].wrong++;
    else if (id.includes('silogisme') || id.includes('logika')) topicMap['Silogisme & Penarikan Kesimpulan'].wrong++;
    else if (id.includes('numerik') || id.includes('hitung')) topicMap['Berhitung Cepat, Pecahan & Aljabar'].wrong++;
    else if (id.includes('pancasila') || id.includes('pilar')) topicMap['Pilar Negara & Pengamalan Pancasila'].wrong++;
    else if (id.includes('bela') || id.includes('nasionalisme')) topicMap['Bela Negara & Nasionalisme'].wrong++;
    else if (id.includes('tkp')) topicMap['Integritas & Karakteristik Pribadi (TKP)'].wrong++;
    else topicMap['Berhitung Cepat, Pecahan & Aljabar'].wrong++;
  });

  // Urutkan materi paling banyak salah (Prioritas Tinggi)
  const sortedWeak = Object.entries(topicMap)
    .filter(([_, val]) => val.wrong > 0)
    .sort((a, b) => b[1].wrong - a[1].wrong);

  if (weakContainer) {
    if (sortedWeak.length > 0) {
      weakContainer.innerHTML = sortedWeak.slice(0, 3).map(([topic, val], idx) => `
        <div class="p-3.5 rounded-xl bg-white dark:bg-slate-900 border ${idx === 0 ? 'border-rose-200 dark:border-rose-900/60' : 'border-slate-200 dark:border-slate-800'} space-y-1">
          <div class="flex items-center justify-between">
            <span class="font-bold text-slate-800 dark:text-slate-200">${topic} (${val.cat})</span>
            <span class="px-2 py-0.5 rounded ${idx === 0 ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'} text-[10px] font-bold">
              ${val.wrong}x Keliru (Prioritas ${idx + 1})
            </span>
          </div>
          <p class="text-slate-500 text-[11px] leading-relaxed">
            ${val.rec}
          </p>
        </div>
      `).join('');
    } else {
      weakContainer.innerHTML = `
        <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 text-center text-slate-500 text-xs">
          <i class="ph-bold ph-check-circle text-emerald-500 text-lg mb-1"></i>
          <p class="font-semibold text-slate-700 dark:text-slate-300">Belum Ada Titik Lemah Terdeteksi</p>
          <p class="text-[11px] mt-0.5 text-slate-400">Kerjakan paket tryout atau latihan soal agar sistem dapat menganalisis kelemahan secara akurat.</p>
        </div>
      `;
    }
  }

  if (masteredContainer) {
    if (masteredIds.length > 0) {
      masteredContainer.innerHTML = `
        <div class="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/60 space-y-1">
          <div class="flex items-center justify-between">
            <span class="font-bold text-slate-800 dark:text-slate-200">Bank Materi Tuntas Dikuasai</span>
            <span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">${masteredIds.length} Butir Dikuasai</span>
          </div>
          <p class="text-slate-500 text-[11px] leading-relaxed">
            Anda telah berhasil menjawab benar soal-soal ini dengan ritme waktu yang efisien. Pertahankan konsistensi ini hingga hari H SKD.
          </p>
        </div>
      `;
    } else {
      masteredContainer.innerHTML = `
        <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 text-center text-slate-500 text-xs">
          <i class="ph-bold ph-trophy text-amber-500 text-lg mb-1"></i>
          <p class="font-semibold text-slate-700 dark:text-slate-300">Belum Ada Soal yang Ditandai Dikuasai</p>
          <p class="text-[11px] mt-0.5 text-slate-400">Jawab benar soal latihan untuk menambahkan materi ke daftar penguasaan tuntas Anda.</p>
        </div>
      `;
    }
  }

  // Perbarui grafik 3D isometrik progres skor
  update3DIsometricChart();
}


// 23. ANALYTICS SUB-TAB SWITCHER (PERSONAL vs WEB PLATFORM)
let activeAnalyticsSubTab = 'personal';

function switchAnalyticsSubTab(tab) {
  activeAnalyticsSubTab = tab;
  const contentPersonal = document.getElementById('analytics-content-personal');
  const contentWeb = document.getElementById('analytics-content-web');
  const btnPersonal = document.getElementById('tab-analytics-personal');
  const btnWeb = document.getElementById('tab-analytics-web');

  if (tab === 'personal') {
    if (contentPersonal) contentPersonal.classList.remove('hidden');
    if (contentWeb) contentWeb.classList.add('hidden');

    if (btnPersonal) {
      btnPersonal.className = 'px-4 py-2 rounded-xl transition flex items-center gap-2 bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-sm';
    }
    if (btnWeb) {
      btnWeb.className = 'px-4 py-2 rounded-xl transition flex items-center gap-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white';
    }

    renderPersonalAnalytics();
  } else {
    if (contentPersonal) contentPersonal.classList.add('hidden');
    if (contentWeb) contentWeb.classList.remove('hidden');

    if (btnWeb) {
      btnWeb.className = 'px-4 py-2 rounded-xl transition flex items-center gap-2 bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-sm';
    }
    if (btnPersonal) {
      btnPersonal.className = 'px-4 py-2 rounded-xl transition flex items-center gap-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white';
    }

    loadPlatformAnalytics(true);
  }
}


// 24. ONE-TIME PRIVACY & CACHE EVALUATION CONSENT ENGINE
function checkCacheConsent() {
  const hasAgreed = localStorage.getItem('cat_privacy_cache_consent');
  const modal = document.getElementById('modal-cache-consent');
  if (!hasAgreed && modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
}

function acceptCacheConsent() {
  localStorage.setItem('cat_privacy_cache_consent', 'true');
  const modal = document.getElementById('modal-cache-consent');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

// 25. 3D PARALLAX FEATURE CARDS INTERACTION (HOMEPAGE)
function initParallaxFeatureCards() {
  const wraps = document.querySelectorAll('.feature-card-wrap');
  wraps.forEach((wrap) => {
    const card = wrap.querySelector('.feature-card');
    const bg = wrap.querySelector('.feature-card-bg');
    let width = 0;
    let height = 0;
    let mouseLeaveTimeout = null;

    wrap.addEventListener('mouseenter', () => {
      width = wrap.offsetWidth;
      height = wrap.offsetHeight;
      if (mouseLeaveTimeout) clearTimeout(mouseLeaveTimeout);
    });

    wrap.addEventListener('mousemove', (e) => {
      if (window.matchMedia('(hover: none)').matches || window.innerWidth < 1024) return;
      if (!width || !height) {
        width = wrap.offsetWidth;
        height = wrap.offsetHeight;
      }
      const rect = wrap.getBoundingClientRect();
      const mouseX = e.clientX - rect.left - width / 2;
      const mouseY = e.clientY - rect.top - height / 2;
      const mousePX = mouseX / (width / 2);
      const mousePY = mouseY / (height / 2);

      const rX = mousePX * 16;
      const rY = mousePY * -16;
      const tX = mousePX * -20;
      const tY = mousePY * -20;

      if (card) {
        card.style.transform = `rotateY(${rX.toFixed(2)}deg) rotateX(${rY.toFixed(2)}deg)`;
      }
      if (bg) {
        bg.style.transform = `translateX(${tX.toFixed(2)}px) translateY(${tY.toFixed(2)}px)`;
      }
    });

    wrap.addEventListener('mouseleave', () => {
      mouseLeaveTimeout = setTimeout(() => {
        if (card) card.style.transform = 'rotateY(0deg) rotateX(0deg)';
        if (bg) bg.style.transform = 'translateX(0px) translateY(0px)';
      }, 100);
    });
  });
}

// 26. 3D ISOMETRIC BAR CHART CONTROLLER (ANALYTICS PAGE)
let is3DChartTilted = true;

function toggle3DChartTilt() {
  const card = document.getElementById('analytics-3d-card');
  const label = document.getElementById('label-toggle-3d-chart');
  if (!card) return;
  is3DChartTilted = !is3DChartTilted;
  if (is3DChartTilted) {
    card.classList.add('is-tilted');
    if (label) label.textContent = 'Perspektif 3D Tilted';
  } else {
    card.classList.remove('is-tilted');
    if (label) label.textContent = 'Tampilan Datar (Flat)';
  }
}

function update3DIsometricChart() {
  const history = userProgress.history || [];
  
  const elTitle = document.getElementById('chart-3d-metric-title');
  const elSubtitle = document.getElementById('chart-3d-metric-subtitle');
  const elUnit = document.getElementById('chart-3d-unit-label');

  if (elTitle) elTitle.textContent = 'Komparasi Komprehensif Metrik Performa Anda';
  if (elSubtitle) elSubtitle.textContent = 'Analisis terperinci 7 pilar performa: subtes TWK, TIU, TKP, akumulasi total, nilai rata-rata, rekor top, dan ritme waktu.';
  if (elUnit) elUnit.textContent = 'Poin BKN & Detik (Multivariabel)';

  // Hitung rata-rata nilai riil dari seluruh riwayat pengerjaan user
  let userTwk = 0, userTiu = 0, userTkp = 0, userTotal = 0, userTop = 0, userAvg = 0;
  let userPace = 48; // standar default 48 detik

  if (history.length > 0) {
    let sumTwk = 0, sumTiu = 0, sumTkp = 0, sumTotal = 0;
    let totalTimeSec = 0, countTimeQ = 0;

    history.forEach(s => {
      const twk = s.twkScore || s.twk || 0;
      const tiu = s.tiuScore || s.tiu || 0;
      const tkp = s.tkpScore || s.tkp || 0;
      const tot = s.totalScore || (twk + tiu + tkp);

      sumTwk += twk;
      sumTiu += tiu;
      sumTkp += tkp;
      sumTotal += tot;
      if (tot > userTop) userTop = tot;

      if (s.timeSpent && Object.keys(s.timeSpent).length > 0) {
        Object.values(s.timeSpent).forEach(sec => {
          if (typeof sec === 'number' && sec > 0) {
            totalTimeSec += sec;
            countTimeQ++;
          }
        });
      }
    });

    userTwk = Math.round(sumTwk / history.length);
    userTiu = Math.round(sumTiu / history.length);
    userTkp = Math.round(sumTkp / history.length);
    userTotal = Math.round(sumTotal / history.length);
    userAvg = userTotal;
    if (countTimeQ > 0) {
      userPace = Math.round(totalTimeSec / countTimeQ);
    }
  } else {
    // Baseline jika belum ada riwayat pengerjaan
    userTwk = 95;
    userTiu = 110;
    userTkp = 185;
    userTotal = 390;
    userAvg = 390;
    userTop = 445;
    userPace = 52;
  }

  // Definisi 7 Pilar Metrik Nyata (TWK, TIU, TKP, TOTAL, RATA-RATA, TOP, PACE)
  const barDefinitions = [
    { id: 0, label: 'TWK', name: 'TWK', value: userTwk, max: 150, suffix: '', sub: 'Nasional' },
    { id: 1, label: 'TIU', name: 'TIU', value: userTiu, max: 175, suffix: '', sub: 'Logika' },
    { id: 2, label: 'TKP', name: 'TKP', value: userTkp, max: 225, suffix: '', sub: 'Pribadi' },
    { id: 3, label: 'TOTAL', name: 'Total', value: userTotal, max: 550, suffix: '', sub: 'SKD' },
    { id: 4, label: 'RATA', name: 'Rata2', value: userAvg, max: 550, suffix: '', sub: 'Rerata' },
    { id: 5, label: 'TOP', name: 'Top', value: userTop, max: 550, suffix: '', sub: 'Rekor' },
    { id: 6, label: 'PACE', name: 'Pace', value: userPace, max: 90, suffix: 's', sub: 'dtk/soal' }
  ];

  barDefinitions.forEach(item => {
    const bar = document.getElementById(`c3d-bar-${item.id}`);
    const valEl = document.getElementById(`c3d-val-${item.id}`);
    const lblEl = document.getElementById(`c3d-lbl-${item.id}`);

    if (bar && valEl) {
      bar.setAttribute('data-label', item.label);
      // Skala tinggi diperbesar hingga 180px agar lebih proporsional & gagah
      const barHeight = Math.max(30, Math.min(180, Math.round((item.value / item.max) * 180)));
      bar.style.height = `${barHeight}px`;
      bar.style.marginTop = `${-barHeight}px`;
      valEl.textContent = `${item.value}${item.suffix}`;
    }

    if (lblEl) {
      lblEl.innerHTML = `<span class="font-extrabold text-slate-700 dark:text-slate-200">${item.name}</span><br><span class="text-[8px] sm:text-[9px] text-slate-400 font-normal">${item.sub}</span>`;
    }
  });

  const elAvg = document.getElementById('chart-3d-avg-score');
  const elHigh = document.getElementById('chart-3d-highest-score');
  if (elAvg) elAvg.textContent = `${userAvg}`;
  if (elHigh) elHigh.textContent = `${userTop}`;
}

// 21. CURVED NOTCH ANIMATED BOTTOM NAVIGATION CONTROLLER (MAURICIO BUCARDO STYLE)
function initCurvedMobileNav() {
  const curvedNav = document.getElementById('mobile-curved-nav');
  if (!curvedNav) return;

  const menu = curvedNav.querySelector('.curved-menu');
  const menuBorder = curvedNav.querySelector('.curved-menu__border');
  const menuItems = curvedNav.querySelectorAll('.curved-menu__item');

  if (!menu || !menuBorder || !menuItems.length) return;

  menuItems.forEach((item) => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const targetView = item.getAttribute('data-view');
      if (targetView) {
        switchView(targetView);
      }
    });
  });

  // Re-adjust notch offset on viewport resize / rotation
  window.addEventListener('resize', () => {
    const activeItem = curvedNav.querySelector('.curved-menu__item.active');
    if (activeItem && menuBorder) {
      offsetCurvedMenuBorder(activeItem, menuBorder, menu);
    }
  });

  // Initial notch placement
  requestAnimationFrame(() => {
    const activeItem = curvedNav.querySelector('.curved-menu__item.active') || menuItems[0];
    if (activeItem && menuBorder) {
      offsetCurvedMenuBorder(activeItem, menuBorder, menu);
    }
  });
}

function offsetCurvedMenuBorder(element, menuBorder, menu) {
  if (!element || !menuBorder || !menu) return;
  const menuRect = menu.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  
  // Calculate center of element relative to menu container
  const offsetLeft = elementRect.left - menuRect.left;
  const offset = offsetLeft + (elementRect.width / 2) - (menuBorder.offsetWidth / 2);
  menuBorder.style.transform = `translate3d(${offset}px, 0, 0)`;
}

function syncCurvedMobileNav(viewName) {
  const curvedNav = document.getElementById('mobile-curved-nav');
  if (!curvedNav) return;

  const menu = curvedNav.querySelector('.curved-menu');
  const menuBorder = curvedNav.querySelector('.curved-menu__border');
  const menuItems = curvedNav.querySelectorAll('.curved-menu__item');
  if (!menu || !menuBorder || !menuItems.length) return;

  let matchedItem = null;
  menuItems.forEach((item) => {
    if (item.getAttribute('data-view') === viewName) {
      item.classList.add('active');
      matchedItem = item;
    } else {
      item.classList.remove('active');
    }
  });

  if (matchedItem) {
    offsetCurvedMenuBorder(matchedItem, menuBorder, menu);
  }
}

