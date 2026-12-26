/**
 * Milon Sales Tracker - Electron Main Process
 * Professional desktop application with advanced features
 */

const { app, BrowserWindow, Menu, shell, ipcMain, dialog, Notification, globalShortcut, session } = require('electron');
const path = require('path');
const fs = require('fs');
const contract = require('./contract.cjs');

// Explicit acceptance is a separate, disposable loopback profile, never a
// production URL override. Invalid isolation aborts before local paths are used.
const nativeAcceptance = process.env.XM_V4_DESKTOP_ACCEPTANCE === undefined ? null :
  require('./v4desktop-isolation.cjs').configure(app, process.env);

const nativeAutomation = process.env.XM_V5_DESKTOP_AUTOMATION === undefined ? null :
  require('./v5desktop-native.cjs').configure(nativeAcceptance, app, process.env);

// The installed desktop package is the only local version source. This does
// not identify the hosted web release or establish that updates are available.
function getRunningVersion() {
  try {
    const version = app.getVersion();
    if (typeof version !== 'string') return null;
    const trimmed = version.trim();
    // Package versions are semver; reject malformed metadata before embedding
    // it into the loading/offline HTML, rather than substituting a fake version.
    return trimmed.length <= 128 && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(trimmed)
      ? trimmed
      : null;
  } catch {
    return null;
  }
}

function getVersionCopy() {
  let locale = 'ar';
  try {
    locale = String(app.getLocale()).toLowerCase().split(/[-_]/)[0];
  } catch {
    // Keep the desktop's existing Arabic default if locale is unavailable.
  }
  const copy = {
    ar: {
      version: 'إصدار تطبيق سطح المكتب المثبت',
      unavailable: 'غير متاح',
      updates: 'التحديثات',
      updateUnavailable: 'التحقق من التحديثات غير متاح',
      updateExplanation: 'هذه النسخة لا تتحقق من توفر تحديثات. الإصدار المثبت لا يؤكد أنك تستخدم أحدث إصدار، ولا يحدد إصدار الموقع.',
      ok: 'موافق',
    },
    en: {
      version: 'Installed desktop version',
      unavailable: 'Unavailable',
      updates: 'Updates',
      updateUnavailable: 'Update checking is unavailable',
      updateExplanation: 'This build does not check for updates. The installed version does not confirm that you have the latest release or identify the website version.',
      ok: 'OK',
    },
    ku: {
      version: 'وەشانی دامەزراوی ئەپی دەسکتۆپ',
      unavailable: 'بەردەست نییە',
      updates: 'نوێکردنەوەکان',
      updateUnavailable: 'پشکنینی نوێکردنەوە بەردەست نییە',
      updateExplanation: 'ئەم وەشانە پشکنینی نوێکردنەوە ناکات. وەشانی دامەزراو پشتڕاست ناکاتەوە کە نوێترین وەشانت هەیە و وەشانی ماڵپەڕ دیاری ناکات.',
      ok: 'باشە',
    },
  };
  return copy[locale === 'ckb' ? 'ku' : locale] || copy.ar;
}

function getVersionLabel() {
  const copy = getVersionCopy();
  return `${copy.version}: ${getRunningVersion() ?? copy.unavailable}`;
}

// Keep global references
let mainWindow = null;
let isOnline = false;
let connectionState = 'loading';
let intendedAppURL = null;
let offlinePageURL = null;
let rendererBridge = null;
let backupSequence = 0;
let rendererBridgeEpoch = 0;
const printWindows = new Set();
const pendingPrints = new Map();
const PRINT_REQUEST_TTL_MS = 120 * 1000;
let desktopDocumentGeneration = 0;
const BRIDGE_PROTOCOL_VERSION = 1;
const BRIDGE_CAPABILITIES = Object.freeze([
  ...contract.requiredCapabilities, 'portable-backup-v1', 'independent-restore-v1',
]);

// Determine if we're in development or production
const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

// Server configuration
const SERVER_PORT = 3000;
const DEV_URL = `http://localhost:${SERVER_PORT}`;
const PROD_URL = 'https://mustafa.manus.space';
const APP_URL = nativeAcceptance?.origin ?? (isDev ? DEV_URL : PROD_URL);

// Paths for local data
const USER_DATA_PATH = app.getPath('userData');
const BACKUP_PATH = path.join(USER_DATA_PATH, 'backups');
const CACHE_PATH = path.join(USER_DATA_PATH, 'cache');
const OFFLINE_DB_PATH = path.join(USER_DATA_PATH, 'offline-data.json');
const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
const BACKUP_REQUEST_TTL_MS = 60 * 1000;
const pendingBackupExports = new Map();
const pendingRestores = new Map();
const RESTORE_REQUEST_TTL_MS = 5 * 60 * 1000;

// Ensure directories exist
function ensureDirectories() {
  [BACKUP_PATH, CACHE_PATH].forEach(dir => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  });
}

/**
 * Get professional loading screen HTML
 */
function getLoadingHTML() {
  return `
<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>Milon Sales Tracker</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    
    body {
      font-family: 'Segoe UI', 'Cairo', Tahoma, sans-serif;
      background: linear-gradient(135deg, #0a0a0f 0%, #1a1a2e 50%, #16213e 100%);
      color: white;
      display: flex;
      justify-content: center;
      align-items: center;
      height: 100vh;
      overflow: hidden;
    }
    
    .container {
      text-align: center;
      z-index: 10;
    }
    
    /* Logo */
    .logo-container {
      margin-bottom: 40px;
      animation: float 3s ease-in-out infinite;
    }
    
    .logo {
      width: 120px;
      height: 120px;
      background: linear-gradient(135deg, #00d4ff 0%, #0099cc 100%);
      border-radius: 30px;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 20px;
      box-shadow: 0 20px 60px rgba(0, 212, 255, 0.3);
    }
    
    .logo svg {
      width: 70px;
      height: 70px;
      fill: white;
    }
    
    .brand-name {
      font-size: 42px;
      font-weight: 700;
      background: linear-gradient(135deg, #00d4ff, #00ff88);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
      letter-spacing: 2px;
    }
    
    .brand-subtitle {
      font-size: 16px;
      color: #6b7280;
      margin-top: 8px;
      letter-spacing: 4px;
    }
    
    /* Loading indicator */
    .loading-section {
      margin-top: 50px;
    }
    
    .loading-bar-container {
      width: 300px;
      height: 4px;
      background: rgba(255, 255, 255, 0.1);
      border-radius: 2px;
      margin: 0 auto 20px;
      overflow: hidden;
    }
    
    .loading-bar {
      height: 100%;
      width: 30%;
      background: linear-gradient(90deg, #00d4ff, #00ff88, #00d4ff);
      background-size: 200% 100%;
      border-radius: 2px;
      animation: loading 1.5s ease-in-out infinite;
    }
    
    .loading-text {
      font-size: 14px;
      color: #9ca3af;
      animation: pulse 2s ease-in-out infinite;
    }
    
    .loading-dots::after {
      content: '';
      animation: dots 1.5s steps(4, end) infinite;
    }
    
    /* Version info */
    .version {
      position: fixed;
      bottom: 30px;
      left: 50%;
      transform: translateX(-50%);
      font-size: 12px;
      color: #4b5563;
    }
    
    /* Background effects */
    .bg-gradient {
      position: fixed;
      top: -50%;
      left: -50%;
      width: 200%;
      height: 200%;
      background: radial-gradient(circle at 30% 30%, rgba(0, 212, 255, 0.05) 0%, transparent 50%),
                  radial-gradient(circle at 70% 70%, rgba(0, 255, 136, 0.05) 0%, transparent 50%);
      animation: rotate 30s linear infinite;
      z-index: 1;
    }
    
    .particles {
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      z-index: 2;
      pointer-events: none;
    }
    
    .particle {
      position: absolute;
      width: 4px;
      height: 4px;
      background: rgba(0, 212, 255, 0.5);
      border-radius: 50%;
      animation: particle-float 15s infinite;
    }
    
    /* Animations */
    @keyframes float {
      0%, 100% { transform: translateY(0); }
      50% { transform: translateY(-10px); }
    }
    
    @keyframes loading {
      0% { transform: translateX(-100%); }
      100% { transform: translateX(400%); }
    }
    
    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.5; }
    }
    
    @keyframes dots {
      0% { content: ''; }
      25% { content: '.'; }
      50% { content: '..'; }
      75% { content: '...'; }
      100% { content: ''; }
    }
    
    @keyframes rotate {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    
    @keyframes particle-float {
      0%, 100% { 
        transform: translateY(100vh) scale(0);
        opacity: 0;
      }
      10% {
        opacity: 1;
        transform: translateY(90vh) scale(1);
      }
      90% {
        opacity: 1;
        transform: translateY(10vh) scale(1);
      }
      100% {
        transform: translateY(0) scale(0);
        opacity: 0;
      }
    }
  </style>
</head>
<body>
  <div class="bg-gradient"></div>
  
  <div class="particles">
    <div class="particle" style="left: 10%; animation-delay: 0s;"></div>
    <div class="particle" style="left: 20%; animation-delay: 2s;"></div>
    <div class="particle" style="left: 30%; animation-delay: 4s;"></div>
    <div class="particle" style="left: 40%; animation-delay: 1s;"></div>
    <div class="particle" style="left: 50%; animation-delay: 3s;"></div>
    <div class="particle" style="left: 60%; animation-delay: 5s;"></div>
    <div class="particle" style="left: 70%; animation-delay: 2.5s;"></div>
    <div class="particle" style="left: 80%; animation-delay: 1.5s;"></div>
    <div class="particle" style="left: 90%; animation-delay: 3.5s;"></div>
  </div>
  
  <div class="container">
    <div class="logo-container">
      <div class="logo">
        <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
        </svg>
      </div>
      <div class="brand-name">MILON</div>
      <div class="brand-subtitle">SALES TRACKER</div>
    </div>
    
    <div class="loading-section">
      <div class="loading-bar-container">
        <div class="loading-bar"></div>
      </div>
      <div class="loading-text">
        جاري التحميل<span class="loading-dots"></span>
      </div>
    </div>
  </div>
  
  <div class="version">${getVersionLabel()}</div>
</body>
</html>`;
}

/**
 * Get professional offline page HTML
 */
function getOfflineHTML() {
  return `
<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>غير متصل - Milon Sales Tracker</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    
    body {
      font-family: 'Segoe UI', 'Cairo', Tahoma, sans-serif;
      background: linear-gradient(135deg, #0a0a0f 0%, #1a1a2e 50%, #16213e 100%);
      color: white;
      display: flex;
      justify-content: center;
      align-items: center;
      height: 100vh;
      overflow: hidden;
    }
    
    .container {
      text-align: center;
      z-index: 10;
      max-width: 500px;
      padding: 40px;
    }
    
    .icon-container {
      margin-bottom: 30px;
    }
    
    .icon {
      width: 100px;
      height: 100px;
      background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto;
      box-shadow: 0 20px 60px rgba(239, 68, 68, 0.3);
      animation: pulse-icon 2s ease-in-out infinite;
    }
    
    .icon svg {
      width: 50px;
      height: 50px;
      fill: white;
    }
    
    h1 {
      font-size: 32px;
      font-weight: 700;
      margin-bottom: 15px;
      color: #f87171;
    }
    
    .message {
      font-size: 16px;
      color: #9ca3af;
      margin-bottom: 40px;
      line-height: 1.8;
    }
    
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      background: linear-gradient(135deg, #00d4ff 0%, #0099cc 100%);
      color: white;
      border: none;
      padding: 16px 40px;
      border-radius: 12px;
      font-size: 16px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.3s ease;
      box-shadow: 0 10px 30px rgba(0, 212, 255, 0.3);
    }
    
    .btn:hover {
      transform: translateY(-2px);
      box-shadow: 0 15px 40px rgba(0, 212, 255, 0.4);
    }
    
    .btn:active {
      transform: translateY(0);
    }
    
    .btn svg {
      width: 20px;
      height: 20px;
      fill: currentColor;
    }
    
    .tips {
      margin-top: 50px;
      padding: 25px;
      background: rgba(255, 255, 255, 0.05);
      border-radius: 16px;
      border: 1px solid rgba(255, 255, 255, 0.1);
    }
    
    .tips-title {
      font-size: 14px;
      color: #6b7280;
      margin-bottom: 15px;
    }
    
    .tips-list {
      list-style: none;
      text-align: right;
    }
    
    .tips-list li {
      font-size: 13px;
      color: #9ca3af;
      padding: 8px 0;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    
    .tips-list li::before {
      content: '•';
      color: #00d4ff;
    }
    
    .version {
      position: fixed;
      bottom: 30px;
      left: 50%;
      transform: translateX(-50%);
      font-size: 12px;
      color: #4b5563;
    }
    
    @keyframes pulse-icon {
      0%, 100% { transform: scale(1); }
      50% { transform: scale(1.05); }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="icon-container">
      <div class="icon">
        <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <path d="M23.64 7c-.45-.34-4.93-4-11.64-4C5.28 3 .81 6.66.36 7l10.08 12.56c.8 1 2.32 1 3.12 0L23.64 7z" opacity="0.3"/>
          <path d="M21.98 11L12 23.56 2.02 11C1.9 10.86 1.8 10.72 1.7 10.58L12 21.56l10.3-10.98c-.1.14-.2.28-.32.42z"/>
          <path d="M1.41 9.59L12 22.15l10.59-12.56C22.45 9.34 17.97 6 12 6S1.55 9.34 1.41 9.59z" opacity="0.3"/>
          <path d="M2 16l1.41 1.41 3.18-3.18-1.42-1.41L2 16zm18 0l-3.17-3.18-1.41 1.41 3.17 3.18L22 16z"/>
        </svg>
      </div>
    </div>
    
    <h1>غير متصل بالإنترنت</h1>
    <p class="message">
      لا يمكن الاتصال بالخادم. يعمل التطبيق متصلًا فقط؛ لا تُرحّل معاملات مالية دون اتصال. تأكد من الاتصال وحاول مرة أخرى. راجع حالة أي عملية غير مؤكدة قبل تكرارها.
    </p>
    
    <button class="btn" onclick="window.electronAPI?.retryConnection()">
      <svg viewBox="0 0 24 24">
        <path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/>
      </svg>
      إعادة المحاولة
    </button>
    
    <div class="tips">
      <div class="tips-title">نصائح لحل المشكلة:</div>
      <ul class="tips-list">
        <li>تحقق من اتصال Wi-Fi أو كابل الإنترنت</li>
        <li>أعد تشغيل جهاز الراوتر</li>
        <li>تأكد من عدم وجود جدار حماية يمنع الاتصال</li>
        <li>جرب الاتصال بشبكة أخرى</li>
      </ul>
    </div>
  </div>
  
  <div class="version">Milon Sales Tracker — ${getVersionLabel()}</div>
</body>
</html>`;
}

/**
 * Create the main application window
 */
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'Milon Sales Tracker',
    icon: path.join(__dirname, '../build/icon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
    show: false,
    backgroundColor: '#0a0a0f',
  });
  const window = mainWindow;

  // Create application menu with shortcuts
  const menuTemplate = [
    {
      label: 'ملف',
      submenu: [
        {
          label: 'بيع جديد',
          accelerator: 'CmdOrCtrl+N',
          click: () => navigateTo('new-sale'),
        },
        {
          label: 'طباعة',
          accelerator: 'CmdOrCtrl+P',
          click: async () => {
            const sender = mainWindow?.webContents;
            const lease = rendererBridge;
            const generation = desktopDocumentGeneration;
            const result = await handlePrint();
            if (sender && !sender.isDestroyed?.() && sender === mainWindow?.webContents &&
                generation === desktopDocumentGeneration && lease === rendererBridge) {
              nativeAutomation?.observeResult({ operation: 'print', ...result });
              sender.send('desktop-operation-result', { operation: 'print', ...result });
            }
            return result;
          },
        },
        {
          label: 'نسخ احتياطي',
          accelerator: 'CmdOrCtrl+B',
          click: () => handleBackup(),
        },
        { type: 'separator' },
        {
          label: 'تحديث',
          accelerator: 'F5',
          click: () => connectionState === 'offline' ? loadApp() : mainWindow.reload(),
        },
        { type: 'separator' },
        {
          label: 'خروج',
          accelerator: 'Alt+F4',
          click: () => app.quit(),
        },
      ],
    },
    {
      label: 'تنقل',
      submenu: [
        { label: 'لوحة التحكم', accelerator: 'CmdOrCtrl+1', click: () => navigateTo('dashboard') },
        { label: 'المشتريات', accelerator: 'CmdOrCtrl+2', click: () => navigateTo('purchases') },
        { label: 'إدارة المخزون', accelerator: 'CmdOrCtrl+3', click: () => navigateTo('inventory') },
        { label: 'الصيانة', accelerator: 'CmdOrCtrl+4', click: () => navigateTo('maintenance') },
        { label: 'المرتجعات', accelerator: 'CmdOrCtrl+5', click: () => navigateTo('returns') },
        { label: 'الإحصائيات والأرباح', accelerator: 'CmdOrCtrl+6', click: () => navigateTo('reports') },
        { label: 'الإعدادات', accelerator: 'CmdOrCtrl+7', click: () => navigateTo('settings') },
      ],
    },
    {
      label: 'تحرير',
      submenu: [
        { label: 'تراجع', accelerator: 'CmdOrCtrl+Z', role: 'undo' },
        { label: 'إعادة', accelerator: 'Shift+CmdOrCtrl+Z', role: 'redo' },
        { type: 'separator' },
        { label: 'قص', accelerator: 'CmdOrCtrl+X', role: 'cut' },
        { label: 'نسخ', accelerator: 'CmdOrCtrl+C', role: 'copy' },
        { label: 'لصق', accelerator: 'CmdOrCtrl+V', role: 'paste' },
        { label: 'تحديد الكل', accelerator: 'CmdOrCtrl+A', role: 'selectAll' },
      ],
    },
    {
      label: 'عرض',
      submenu: [
        {
          label: 'تكبير',
          accelerator: 'CmdOrCtrl+Plus',
          click: () => {
            const currentZoom = mainWindow.webContents.getZoomFactor();
            mainWindow.webContents.setZoomFactor(currentZoom + 0.1);
          },
        },
        {
          label: 'تصغير',
          accelerator: 'CmdOrCtrl+-',
          click: () => {
            const currentZoom = mainWindow.webContents.getZoomFactor();
            mainWindow.webContents.setZoomFactor(Math.max(0.5, currentZoom - 0.1));
          },
        },
        {
          label: 'إعادة تعيين الحجم',
          accelerator: 'CmdOrCtrl+0',
          click: () => mainWindow.webContents.setZoomFactor(1),
        },
        { type: 'separator' },
        {
          label: 'ملء الشاشة',
          accelerator: 'F11',
          click: () => mainWindow.setFullScreen(!mainWindow.isFullScreen()),
        },
        { type: 'separator' },
        {
          label: 'أدوات المطور',
          accelerator: 'F12',
          click: () => mainWindow.webContents.toggleDevTools(),
          visible: isDev,
        },
      ],
    },
    {
      label: 'أدوات',
      submenu: [
        {
          label: 'التحقق من التحديثات',
          click: () => checkForUpdates(),
        },
        {
          label: 'استعادة نسخة احتياطية',
          click: () => handleRestore(),
        },
      ],
    },
    {
      label: 'مساعدة',
      submenu: [
        {
          label: 'اختصارات لوحة المفاتيح',
          click: () => showShortcutsHelp(),
        },
        { type: 'separator' },
        {
          label: 'حول التطبيق',
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'حول Milon Sales Tracker',
              message: 'Milon Sales Tracker',
              detail: `${getVersionLabel()}\nنظام إدارة المبيعات والمخزون\n\n© 2026 Milon Store\n\nالميزات:\n• اختصارات لوحة المفاتيح\n• إشعارات سطح المكتب\n• تصدير محمول جزئي عند توفر المستهلك والصلاحية\n• طباعة داخلية\n• متصل فقط؛ لا بيع أو استعادة مالية محلية`,
              buttons: ['موافق'],
            });
          },
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(menu);

  // Show loading screen immediately
  mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(getLoadingHTML())}`);
  
  // Show window when ready
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  installConnectionLifecycle(mainWindow);

  // Never navigate the privileged window to a different origin.
  const protectNavigation = (event, url) => {
    if (window !== mainWindow) { event.preventDefault(); return; }
    if (isAppURL(url)) return;
    event.preventDefault();
    openExternalLink(url);
  };
  mainWindow.webContents.on?.('will-navigate', protectNavigation);
  mainWindow.webContents.on?.('will-redirect', protectNavigation);

  // Only blank report documents opened by the hosted application stay inside.
  // Their opener can write the existing AR/EN/CKB report without a privileged bridge.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (window !== mainWindow) return { action: 'deny' };
    if ((url === 'about:blank' || url === '') && isAppURL(window.webContents.getURL()) && printWindows.size < 3) {
      return { action: 'allow', overrideBrowserWindowOptions: {
        parent: mainWindow, width: 1000, height: 900, autoHideMenuBar: true,
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: '' },
      } };
    }
    openExternalLink(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on?.('did-create-window', (child, details) => {
    if (window !== mainWindow || !isAppURL(window.webContents.getURL()) ||
        (details.url !== 'about:blank' && details.url !== '') || printWindows.size >= 3) { child.close(); return; }
    printWindows.add(child);
    child.on('closed', () => {
      printWindows.delete(child);
      pendingPrints.get(child.webContents)?.finish({ status: 'unconfirmed', success: false, error: 'أُغلقت نافذة التقرير قبل تأكيد الطباعة' });
    });
    child.webContents.on?.('render-process-gone', () => {
      pendingPrints.get(child.webContents)?.finish({ status: 'unconfirmed', success: false, error: 'تعطل مستند التقرير؛ تحقق من نظام الطباعة قبل تكرارها' });
      printWindows.delete(child);
      if (!child.isDestroyed?.()) child.close();
    });
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const blockNavigation = (event, url) => {
      if (url !== 'about:blank') event.preventDefault();
    };
    child.webContents.on('will-navigate', blockNavigation);
    child.webContents.on('will-redirect', blockNavigation);
  });

  // Handle window close
  mainWindow.on('closed', () => {
    if (window !== mainWindow) return;
    cancelPendingBackup('تم إغلاق نافذة التطبيق');
    cancelPendingRestore('تم إغلاق التطبيق؛ تحقق من إيصال الاستعادة قبل أي محاولة جديدة');
    cancelPendingPrints('أُغلق التطبيق؛ نتيجة الطباعة غير مؤكدة، تحقق من نظام الطباعة قبل تكرارها');
    closeReportWindows();
    rendererBridgeEpoch++;
    rendererBridge = null;
    isOnline = false;
    connectionState = 'loading';
    offlinePageURL = null;
    mainWindow = null;
  });

  // Load the actual app after showing loading screen
  setTimeout(() => {
    if (window === mainWindow && !window.isDestroyed?.()) loadApp();
  }, 1500);
}

/**
 * Navigate to a specific route
 */
function navigateTo(action) {
  if (!mainWindow || !rendererBridge?.capabilities.includes('navigation-v1') || connectionState !== 'app') {
    dialog.showMessageBox(mainWindow, { type: 'info', title: 'أوامر سطح المكتب',
      message: 'الأمر غير متاح قبل اتصال جسر الواجهة. افتح التطبيق أو حدّث الغلاف والواجهة.', buttons: ['موافق'] });
    return { status: 'unsupported' };
  }
  mainWindow.webContents.send('desktop-command', { action });
  return { status: 'started' };
}

function isAppURL(url) {
  try { const parsed = new URL(url); return !parsed.username && !parsed.password && parsed.origin === APP_URL; }
  catch { return false; }
}

function openExternalLink(url) {
  if (nativeAcceptance) return; // No OS-mediated network escape from acceptance.
  try {
    if (!['https:', 'http:', 'mailto:'].includes(new URL(url).protocol)) return;
    Promise.resolve(shell.openExternal(url)).catch(error => console.error('External link failed:', error.message));
  } catch { /* Not an external URL (e.g. about:blank); never pass it to the OS. */ }
}

function installConnectionLifecycle(window) {
  const contents = window.webContents;
  let bridgeBeforeNavigation = null;
  let bridgeEpochBeforeNavigation = -1;
  contents.on?.('did-start-navigation', (event, url, inPlace, isMainFrame) => {
    if (window !== mainWindow || isMainFrame === false || inPlace || !isAppURL(url)) return;
    bridgeBeforeNavigation = connectionState === 'app' ? rendererBridge : null;
    bridgeEpochBeforeNavigation = rendererBridgeEpoch;
    desktopDocumentGeneration++;
    cancelPendingPrints('تغير مستند التطبيق قبل تأكيد الطباعة؛ تحقق من نظام الطباعة قبل تكرارها');
    closeReportWindows();
    cancelPendingBackup('تم تغيير مستند التطبيق؛ أعد طلب النسخة');
    cancelPendingRestore('تم تغيير المستند؛ تحقق من إيصال الاستعادة قبل تكرار الطلب');
    rendererBridge = null;
    intendedAppURL = url;
    connectionState = 'loading';
    isOnline = false;
  });
  contents.on?.('did-navigate-in-page', (event, url, isMainFrame) => {
    if (window === mainWindow && isMainFrame !== false && isAppURL(url)) intendedAppURL = url;
  });
  contents.on?.('did-fail-load', (event, code, description, url, isMainFrame) => {
    if (window !== mainWindow || isMainFrame === false || !isAppURL(url) || connectionState === 'offline') return;
    if (code === -3) return; // A superseded navigation is not a connection failure.
    // An obsolete navigation must not replace a later intended application page.
    if (url && intendedAppURL && url !== intendedAppURL) return;
    showOffline(window);
  });
  contents.on?.('did-finish-load', () => {
    if (window !== mainWindow || !isAppURL(contents.getURL()) || connectionState === 'offline') return;
    const recovered = !isOnline;
    intendedAppURL = contents.getURL();
    connectionState = 'app';
    isOnline = true;
    if (recovered) showNotification('مرحباً بك', 'تم تحميل تطبيق Milon المتصل؛ تخضع العمليات للتحقق من الخادم');
  });
  contents.on?.('will-prevent-unload', () => {
    // Do not call preventDefault: Electron's default honors the page's veto.
    // No replacement document, retry or re-send is allowed over a dirty draft.
    if (window !== mainWindow || !isAppURL(contents.getURL())) return;
    intendedAppURL = contents.getURL();
    connectionState = 'app';
    isOnline = true;
    // A veto keeps the document, not a disposed/replaced account's lease.
    if (rendererBridgeEpoch === bridgeEpochBeforeNavigation) rendererBridge = bridgeBeforeNavigation ?? rendererBridge;
    bridgeBeforeNavigation = null;
  });
  contents.on?.('render-process-gone', () => {
    if (window !== mainWindow) return;
    desktopDocumentGeneration++;
    showOffline(window);
  });
}

function showOffline(window) {
  if (window !== mainWindow) return;
  isOnline = false;
  connectionState = 'offline';
  rendererBridge = null;
  rendererBridgeEpoch++;
  cancelPendingPrints('انقطع التطبيق قبل تأكيد الطباعة؛ لا تكرر الطلب قبل فحص نظام الطباعة');
  closeReportWindows();
  cancelPendingBackup('انقطع تحميل التطبيق؛ لم تكتمل النسخة');
  cancelPendingRestore('انقطع الاتصال؛ نتيجة الاستعادة غير مؤكدة، لا تكررها قبل التحقق المستقل');
  offlinePageURL = `data:text/html;charset=utf-8,${encodeURIComponent(getOfflineHTML())}`;
  Promise.resolve(window.loadURL(offlinePageURL)).catch(error => console.error('Offline document failed:', error.message));
}

/** Retry only the intended hosted GET, never a financial mutation or an outbox. */
async function loadApp() {
  if (!mainWindow) return { status: 'failed' };
  const window = mainWindow;
  const url = isAppURL(intendedAppURL) ? intendedAppURL : APP_URL;
  intendedAppURL = url;
  connectionState = 'loading';
  isOnline = false;
  try { await window.loadURL(url); }
  catch {
    if (window === mainWindow && intendedAppURL === url && connectionState === 'loading') showOffline(window);
  }
  return { status: 'started' };
}

/**
 * Show desktop notification
 */
function showNotification(title, body, onClick) {
  if (Notification.isSupported()) {
    const notification = new Notification({
      title: title,
      body: body,
      icon: path.join(__dirname, '../build/icon.ico'),
      silent: false,
    });
    
    if (onClick) {
      notification.on('click', onClick);
    }
    
    notification.show();
  }
}

/**
 * Handle printing
 */
async function handlePrint() {
  if (!mainWindow || !isAppURL(mainWindow.webContents.getURL())) return { status: 'unavailable', success: false };
  const focused = BrowserWindow.getFocusedWindow?.();
  const target = focused && printWindows.has(focused) ? focused : mainWindow;
  const contents = target.webContents;
  if (target.isDestroyed?.() || contents.isDestroyed?.()) return { status: 'unavailable', success: false };
  if (pendingPrints.has(contents)) return { status: 'busy', success: false };
  const options = { silent: false, printBackground: true, color: true,
    margins: { marginType: 'default' }, landscape: false, scaleFactor: 100 };
  return new Promise(resolve => {
    let settled = false;
    const request = { timer: null, finish(result) {
      if (settled) return false;
      settled = true;
      clearTimeout(request.timer);
      pendingPrints.delete(contents);
      resolve(result);
      return true;
    } };
    pendingPrints.set(contents, request);
    request.timer = setTimeout(() => request.finish({ status: 'unconfirmed', success: false,
      error: 'انتهت مهلة تأكيد الطباعة؛ تحقق من نظام الطباعة قبل أي إعادة طلب' }), PRINT_REQUEST_TTL_MS);
    try {
      contents.print(options, (success, failureReason) => {
        if (settled) return;
        if (success) {
          // The spooler accepted the request; this cannot prove paper delivery.
          request.finish({ status: 'submitted', success: true });
          showNotification('طباعة', 'تم قبول طلب الطباعة بواسطة النظام');
        } else if (/cancel/i.test(String(failureReason))) {
          request.finish({ status: 'cancelled', success: false });
        } else {
          const error = String(failureReason || 'فشل طلب الطباعة');
          request.finish({ status: 'failed', success: false, error });
          dialog.showErrorBox('خطأ في الطباعة', error);
        }
      });
    } catch (error) {
      if (!request.finish({ status: 'failed', success: false, error: error.message })) return;
      dialog.showErrorBox('خطأ', 'فشل في الطباعة: ' + error.message);
    }
  });
}

function cancelPendingPrints(error) {
  for (const request of pendingPrints.values()) request.finish({ status: 'unconfirmed', success: false, error });
}

function closeReportWindows() {
  for (const child of [...printWindows]) {
    printWindows.delete(child);
    try { if (!child.isDestroyed?.()) child.close(); }
    catch (error) { console.error('Report close failed:', error.message); }
  }
}

/**
 * Only the currently displayed application origin may use privileged IPC. The
 * renderer never supplies a filesystem path; native dialogs choose it instead.
 */
function isTrustedRenderer(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;

  if (event.senderFrame && event.sender.mainFrame && event.senderFrame !== event.sender.mainFrame) return false;
  const senderUrl = event.senderFrame?.url || event.sender.getURL();
  return isAppURL(senderUrl) && isAppURL(event.sender.getURL());
}

function isJsonFile(filePath) {
  return path.extname(filePath).toLowerCase() === '.json';
}

function serializeBackupData(data) {
  const serialized = JSON.stringify(data, null, 2);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_BACKUP_BYTES) {
    throw new Error('حجم النسخة الاحتياطية يتجاوز الحد المسموح');
  }
  return serialized;
}

/**
 * Handle a user-initiated backup. The selected path remains only in main
 * process memory and is consumed once when the renderer supplies its data.
 */
function backupResult(sender, request, result) {
  if (pendingBackupExports.get(sender.id) !== request) return;
  pendingBackupExports.delete(sender.id);
  clearTimeout(request.timer);
  if (sender.isDestroyed?.()) return;
  try {
    nativeAutomation?.observeResult({ operation: 'portable-backup', requestId: request.requestId, ...result });
    sender.send('desktop-operation-result', { operation: 'portable-backup', requestId: request.requestId, ...result });
  } catch (error) {
    console.error('Backup result delivery failed:', error.message);
  }
}

function cancelPendingBackup(error) {
  if (!mainWindow) return;
  const sender = mainWindow.webContents;
  const pending = pendingBackupExports.get(sender.id);
  if (pending) backupResult(sender, pending, { status: 'failed', error });
}

async function handleBackup(sender = mainWindow?.webContents) {
  if (!sender || connectionState !== 'app' || !isAppURL(sender.getURL()) || !rendererBridge?.capabilities.includes('portable-backup-v1')) {
    const error = 'التصدير المحمول غير موصول في هذه الواجهة. ليس نسخة ERP كاملة؛ استخدم خدمة النسخ الكاملة المعتمدة.';
    dialog.showMessageBox(mainWindow, { type: 'info', title: 'حدود النسخ الاحتياطي', message: error, buttons: ['موافق'] });
    return { success: false, status: 'unsupported', error };
  }
  if (pendingBackupExports.has(sender.id)) return { success: false, status: 'busy' };
  const request = { requestId: `${Date.now()}-${++backupSequence}`, filePath: null,
    bridgeId: rendererBridge.bridgeId, expiresAt: Date.now() + BACKUP_REQUEST_TTL_MS, timer: null };
  pendingBackupExports.set(sender.id, request);
  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
      title: 'تصدير محمول جزئي — ليس نسخة استعادة ERP كاملة',
      defaultPath: path.join(BACKUP_PATH, `milon-portable-export-${timestamp}.json`),
      filters: [{ name: 'JSON Files', extensions: ['json'] }],
    });
    if (pendingBackupExports.get(sender.id) !== request) return { success: false, status: 'cancelled' };
    if (canceled || !filePath) {
      backupResult(sender, request, { status: 'cancelled' });
      return { success: false, status: 'cancelled', canceled: true };
    }
    if (!isJsonFile(filePath)) throw new Error('يجب حفظ النسخة بامتداد JSON');
    request.filePath = filePath;
    request.expiresAt = Date.now() + BACKUP_REQUEST_TTL_MS;
    request.timer = setTimeout(() => {
      if (pendingBackupExports.get(sender.id) !== request) return;
      backupResult(sender, request, { status: 'failed', error: 'انتهت مهلة التصدير دون تأكيد؛ لم يكتمل حفظ النسخة' });
      dialog.showErrorBox('فشل النسخ الاحتياطي', 'انتهت المهلة دون استلام بيانات صالحة من الواجهة');
    }, BACKUP_REQUEST_TTL_MS);
    sender.send('request-backup-data', { requestId: request.requestId, format: 'portable-operational-export', protocolVersion: 1 });
    return { success: false, status: 'started', requestId: request.requestId };
  } catch (error) {
    backupResult(sender, request, { status: 'failed', error: error.message });
    dialog.showErrorBox('فشل النسخ الاحتياطي', error.message);
    return { success: false, status: 'failed', error: error.message };
  }
}

/** Only an independently reconciled recovery adapter may enable this command. */
async function handleRestore() {
  const sender = mainWindow?.webContents;
  if (!sender || connectionState !== 'app' || !isAppURL(sender.getURL()) || !rendererBridge?.capabilities.includes('independent-restore-v1')) {
    const error = 'الاستعادة الكاملة غير موصولة بخدمة استعادة مستقلة ومصالحة معتمدة. التصدير المحمول جزئي؛ لم تتغير البيانات.';
    await dialog.showMessageBox(mainWindow, { type: 'warning', title: 'الاستعادة غير متاحة', message: error, buttons: ['موافق'] });
    return { success: false, status: 'unsupported', error };
  }
  if (pendingRestores.has(sender.id)) return { success: false, status: 'busy' };
  const request = { requestId: `restore-${Date.now()}-${++backupSequence}`, bridgeId: rendererBridge.bridgeId,
    archive: null, timer: null, dispatched: false };
  pendingRestores.set(sender.id, request);
  try {
    const selected = await dialog.showOpenDialog(mainWindow, { title: 'استعادة مستقلة إلى وجهة فارغة — مصالحة إلزامية',
      properties: ['openFile'], filters: [{ name: 'Recovery JSON', extensions: ['json'] }] });
    if (pendingRestores.get(sender.id) !== request) return { success: false, status: 'cancelled' };
    if (selected.canceled || selected.filePaths?.length !== 1) {
      restoreResult(sender, request, { status: 'cancelled', success: false });
      return { success: false, status: 'cancelled' };
    }
    const file = selected.filePaths[0];
    if (!isJsonFile(file)) throw new Error('امتداد الاستعادة غير صالح');
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_BACKUP_BYTES) throw new Error('ملف الاستعادة غير صالح أو يتجاوز الحجم المسموح');
    const text = fs.readFileSync(file, 'utf8');
    if (Buffer.byteLength(text, 'utf8') > MAX_BACKUP_BYTES) throw new Error('حجم الاستعادة غير مسموح');
    request.archive = JSON.parse(text);
    if (!contract.validRecoveryArchive(request.archive)) throw new Error('ليست نسخة استعادة مستقلة كاملة ذات بيان مخطط؛ لا يمكن استعادة التصدير الجزئي');
    const confirmation = await dialog.showMessageBox(mainWindow, { type: 'warning', title: 'تأكيد الاستعادة المستقلة',
      message: 'سترسل النسخة إلى خدمة مخولة لإنشاء استعادة في قاعدة مستقلة فارغة فقط. لا تُعلن النتيجة قبل مصالحة مالية ومخزنية مستقلة.',
      buttons: ['إلغاء', 'استعادة مستقلة'], defaultId: 0, cancelId: 0 });
    if (pendingRestores.get(sender.id) !== request) return { success: false, status: 'cancelled' };
    if (confirmation.response !== 1) {
      restoreResult(sender, request, { status: 'cancelled', success: false });
      return { success: false, status: 'cancelled' };
    }
    request.dispatched = true;
    request.timer = setTimeout(() => restoreResult(sender, request, { status: 'unconfirmed', success: false,
      error: 'انتهت المهلة دون مصالحة؛ تحقق من إيصال الخادم ولا تكرر الطلب تلقائياً' }), RESTORE_REQUEST_TTL_MS);
    sender.send('restore-backup-data', { requestId: request.requestId, protocolVersion: 1, format: 'xm-independent-recovery', archive: request.archive });
    return { success: false, status: 'started', requestId: request.requestId };
  } catch (error) {
    const status = request.dispatched ? 'unconfirmed' : 'failed';
    restoreResult(sender, request, { success: false, status, error: error.message });
    dialog.showErrorBox('فشل الاستعادة المستقلة', error.message);
    return { success: false, status, error: error.message };
  }
}

function restoreResult(sender, request, result) {
  if (pendingRestores.get(sender.id) !== request) return;
  pendingRestores.delete(sender.id);
  clearTimeout(request.timer);
  if (!sender.isDestroyed?.()) {
    nativeAutomation?.observeResult({ operation: 'independent-restore', requestId: request.requestId, ...result });
    try { sender.send('desktop-operation-result', { operation: 'independent-restore', requestId: request.requestId, ...result }); }
    catch (error) { console.error('Restore result delivery failed:', error.message); }
  }
}
function cancelPendingRestore(error) {
  const sender = mainWindow?.webContents;
  const request = sender && pendingRestores.get(sender.id);
  if (request) restoreResult(sender, request, { success: false, status: request.dispatched ? 'unconfirmed' : 'cancelled', error });
}

function getBridgeInfo() {
  return { shellVersion: getRunningVersion(), protocolVersion: BRIDGE_PROTOCOL_VERSION,
    capabilities: [...BRIDGE_CAPABILITIES], webBuildId: rendererBridge?.webBuildId ?? null,
    minimumShellVersion: contract.minimumShellVersion,
    negotiatedCapabilities: [...(rendererBridge?.capabilities ?? [])],
    onlineOnly: true, offlinePosting: false, fullRestore: false,
    update: { mode: 'manual', providerConfigured: false, verifiedLatest: false } };
}

/**
 * No update provider is configured; do not pretend a successful remote check.
 */
function checkForUpdates() {
  const copy = getVersionCopy();
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: copy.updates,
    message: copy.updateUnavailable,
    detail: `${getVersionLabel()}\n${copy.updateExplanation}`,
    buttons: [copy.ok],
  });
}

/**
 * Show keyboard shortcuts help
 */
function showShortcutsHelp() {
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'اختصارات لوحة المفاتيح',
    message: 'اختصارات لوحة المفاتيح',
    detail: `
الملفات:
  Ctrl+N    بيع جديد
  Ctrl+P    طباعة
  Ctrl+B    نسخ احتياطي
  F5        تحديث

التنقل:
  Ctrl+1    لوحة التحكم
  Ctrl+2    المشتريات
  Ctrl+3    إدارة المخزون
  Ctrl+4    الصيانة
  Ctrl+5    المرتجعات من سجل المبيعات — اختر الفاتورة
  Ctrl+6    الإحصائيات والأرباح
  Ctrl+7    الإعدادات

العرض:
  Ctrl++    تكبير
  Ctrl+-    تصغير
  Ctrl+0    إعادة تعيين الحجم
  F11       ملء الشاشة
    `.trim(),
    buttons: ['موافق'],
  });
}

/**
 * Save offline data
 */
function saveOfflineData(data) {
  try {
    fs.writeFileSync(OFFLINE_DB_PATH, JSON.stringify(data, null, 2));
    return true;
  } catch (error) {
    console.error('Failed to save offline data:', error);
    return false;
  }
}

/**
 * Load offline data
 */
function loadOfflineData() {
  try {
    if (fs.existsSync(OFFLINE_DB_PATH)) {
      const data = fs.readFileSync(OFFLINE_DB_PATH, 'utf-8');
      return JSON.parse(data);
    }
  } catch (error) {
    console.error('Failed to load offline data:', error);
  }
  return null;
}

// Ensure directories exist on startup
ensureDirectories();

// App lifecycle events
app.whenReady().then(() => {
  if (nativeAcceptance) nativeAcceptance.installNetworkIsolation(session.defaultSession);
  nativeAutomation?.prepareSession(session.defaultSession);
  createWindow();
  nativeAutomation?.attach({ getWindow: () => mainWindow, isAppURL, getBridgeInfo, Menu,
    getConnectionState: () => connectionState, session: session.defaultSession, retryConnection: loadApp });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// IPC handlers for renderer communication
ipcMain.handle('get-app-version', () => {
  return getRunningVersion();
});

ipcMain.handle('show-notification', (event, { title, body }) => {
  if (!isTrustedRenderer(event)) return false;
  showNotification(title, body);
  return true;
});

ipcMain.handle('print-page', (event) => {
  if (!isTrustedRenderer(event)) return false;
  return handlePrint();
});

ipcMain.handle('create-backup', (event) => {
  if (!isTrustedRenderer(event)) return { success: false, error: 'Unauthorized renderer' };
  return handleBackup(event.sender);
});

ipcMain.handle('restore-backup', event => isTrustedRenderer(event) ? handleRestore() : { success: false, status: 'denied' });

ipcMain.handle('is-online', () => isOnline);
ipcMain.handle('get-desktop-bridge-info', event => isTrustedRenderer(event) ? getBridgeInfo() : null);
ipcMain.handle('desktop-bridge-ready', (event, info) => {
  if (!isTrustedRenderer(event)) return false;
  rendererBridgeEpoch++;
  if (info?.protocolVersion !== BRIDGE_PROTOCOL_VERSION || !Array.isArray(info.capabilities) ||
      !contract.metadata(info.bridgeId) || !contract.metadata(info.webBuildId) ||
      !contract.versionAtLeast(getRunningVersion(), contract.minimumShellVersion) ||
      !contract.versionAtLeast(getRunningVersion(), info.minimumShellVersion) ||
      !contract.requiredCapabilities.every(cap => info.capabilities.includes(cap))) {
    rendererBridge = null;
    cancelPendingBackup('تفاوض الجسر غير مدعوم؛ لم تكتمل النسخة');
    cancelPendingRestore('تفاوض الجسر غير مدعوم؛ تحقق من إيصال الاستعادة قبل أي تكرار');
    cancelPendingPrints('تفاوض الجسر غير مدعوم؛ نتيجة الطباعة السابقة غير مؤكدة');
    closeReportWindows();
    return false;
  }
  cancelPendingBackup('تم تغيير جلسة المستهلك');
  cancelPendingRestore('تم تغيير الجلسة؛ تحقق من إيصال الاستعادة قبل تكرار الطلب');
  cancelPendingPrints('تم تغيير الجلسة؛ نتيجة الطباعة السابقة غير مؤكدة');
  closeReportWindows();
  rendererBridge = {
    bridgeId: info.bridgeId,
    webBuildId: typeof info.webBuildId === 'string' && /^[a-zA-Z0-9._+-]{1,128}$/.test(info.webBuildId) ? info.webBuildId : null,
    capabilities: info.capabilities.filter(item => BRIDGE_CAPABILITIES.includes(item)),
  };
  if (nativeAcceptance) nativeAcceptance.recordStartup(getBridgeInfo());
  return true;
});
ipcMain.handle('desktop-bridge-dispose', (event, bridgeId) => {
  if (!isTrustedRenderer(event)) return false;
  if (bridgeId !== rendererBridge?.bridgeId) {
    // Navigation temporarily hides the lease. A disposal still revokes its
    // beforeunload snapshot, but an old dispose never revokes a new active lease.
    if (!rendererBridge && contract.metadata(bridgeId)) rendererBridgeEpoch++;
    return false;
  }
  rendererBridgeEpoch++;
  rendererBridge = null;
  cancelPendingBackup('تم فصل مستهلك النسخ الاحتياطي');
  cancelPendingRestore('تم فصل المستهلك؛ تحقق من إيصال الاستعادة قبل تكرار الطلب');
  cancelPendingPrints('تم فصل المستهلك؛ نتيجة الطباعة السابقة غير مؤكدة');
  closeReportWindows();
  return true;
});
ipcMain.handle('retry-app-connection', event => {
  if (!mainWindow || event.sender !== mainWindow.webContents || connectionState !== 'offline' ||
      (event.senderFrame && event.sender.mainFrame && event.senderFrame !== event.sender.mainFrame) ||
      (event.senderFrame?.url || event.sender.getURL()) !== offlinePageURL) return { status: 'denied' };
  return loadApp();
});
ipcMain.handle('get-desktop-connection-state', () => ({ state: connectionState, hostedDocumentLoaded: isOnline, onlineOnly: true }));

ipcMain.handle('save-offline-data', (event, data) => {
  return isTrustedRenderer(event) && saveOfflineData(data);
});

ipcMain.handle('load-offline-data', (event) => {
  return isTrustedRenderer(event) ? loadOfflineData() : null;
});

// This event is accepted only once, after the same trusted renderer chose a
// destination through the main-process native save dialog.
ipcMain.on('backup-data-ready', (event, response) => {
  if (!isTrustedRenderer(event)) return;
  const pending = pendingBackupExports.get(event.sender.id);
  if (!pending || !pending.filePath || pending.bridgeId !== rendererBridge?.bridgeId || pending.requestId !== response?.requestId || pending.expiresAt < Date.now()) return;
  if (response.error) {
    backupResult(event.sender, pending, { status: 'failed', error: String(response.error).slice(0, 500) });
    dialog.showErrorBox('فشل النسخ الاحتياطي', String(response.error).slice(0, 500));
    return;
  }
  try {
    const data = response.data;
    if (!data || typeof data !== 'object' || typeof data.version !== 'string' || !data.data ||
        typeof data.data !== 'object' || Array.isArray(data.data) || typeof data.exportDate !== 'string') {
      throw new Error('بيانات تصدير محمول غير صالحة؛ لم يُحفظ الملف');
    }
    const serialized = serializeBackupData(data);
    fs.writeFileSync(pending.filePath, serialized, { encoding: 'utf8', flag: 'w' });
    if (fs.readFileSync(pending.filePath, 'utf8') !== serialized) throw new Error('فشل التحقق من الملف المحفوظ');
    backupResult(event.sender, pending, { status: 'completed', verified: 'file-readback', format: 'portable-operational-export' });
    showNotification('تصدير محمول', 'تم حفظ الملف والتحقق من قراءته. هذا تصدير جزئي وليس نسخة استعادة ERP كاملة.');
  } catch (error) {
    backupResult(event.sender, pending, { status: 'failed', error: error.message });
    dialog.showErrorBox('خطأ', 'فشل في حفظ النسخة الاحتياطية: ' + error.message);
  }
});

ipcMain.on('restore-data-ready', (event, response) => {
  if (!isTrustedRenderer(event)) return;
  const pending = pendingRestores.get(event.sender.id);
  if (!pending || !pending.dispatched || pending.bridgeId !== rendererBridge?.bridgeId || pending.requestId !== response?.requestId) return;
  if (!contract.validRecoveryReceipt(response.receipt, pending.requestId, pending.archive) || !contract.validReconciliation(response.reconciliation, response.receipt)) {
    restoreResult(event.sender, pending, { success: false, status: 'unconfirmed', error: 'لم تكتمل الاستعادة والمصالحة المستقلة؛ تحقق من إيصال الخادم قبل أي تكرار' });
    return;
  }
  restoreResult(event.sender, pending, { success: true, status: 'completed', verified: 'independent-reconciliation' });
  showNotification('استعادة مستقلة', 'اكتملت الاستعادة في الوجهة المستقلة ومصالحة البيانات؛ لم تُستبدل قاعدة المتجر الحالية.');
});
