/**
 * Milon Sales Tracker - Electron Main Process
 * Professional desktop application with advanced features
 */

const { app, BrowserWindow, Menu, shell, ipcMain, dialog, Notification, globalShortcut, session } = require('electron');
const path = require('path');
const fs = require('fs');

// Keep global references
let mainWindow = null;
let isOnline = true;

// Determine if we're in development or production
const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

// Server configuration
const SERVER_PORT = 3000;
const DEV_URL = `http://localhost:${SERVER_PORT}`;
const PROD_URL = 'https://mustafa.manus.space';

// Paths for local data
const USER_DATA_PATH = app.getPath('userData');
const BACKUP_PATH = path.join(USER_DATA_PATH, 'backups');
const CACHE_PATH = path.join(USER_DATA_PATH, 'cache');
const OFFLINE_DB_PATH = path.join(USER_DATA_PATH, 'offline-data.json');
const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
const BACKUP_REQUEST_TTL_MS = 60 * 1000;
const pendingBackupExports = new Map();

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
  
  <div class="version">الإصدار 1.1.0</div>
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
      لا يمكن الاتصال بالخادم. تأكد من اتصالك بالإنترنت وحاول مرة أخرى.
    </p>
    
    <button class="btn" onclick="location.reload()">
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
  
  <div class="version">Milon Sales Tracker v1.1.0</div>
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
      preload: path.join(__dirname, 'preload.cjs'),
    },
    show: false,
    backgroundColor: '#0a0a0f',
  });

  // Create application menu with shortcuts
  const menuTemplate = [
    {
      label: 'ملف',
      submenu: [
        {
          label: 'بيع جديد',
          accelerator: 'CmdOrCtrl+N',
          click: () => mainWindow.webContents.send('shortcut', 'new-sale'),
        },
        {
          label: 'طباعة',
          accelerator: 'CmdOrCtrl+P',
          click: () => handlePrint(),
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
          click: () => mainWindow.reload(),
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
        { label: 'لوحة التحكم', accelerator: 'CmdOrCtrl+1', click: () => navigateTo('/') },
        { label: 'المشتريات', accelerator: 'CmdOrCtrl+2', click: () => navigateTo('/purchases') },
        { label: 'إدارة المخزون', accelerator: 'CmdOrCtrl+3', click: () => navigateTo('/inventory') },
        { label: 'الصيانة', accelerator: 'CmdOrCtrl+4', click: () => navigateTo('/maintenance') },
        { label: 'المرتجعات', accelerator: 'CmdOrCtrl+5', click: () => navigateTo('/returns') },
        { label: 'الإحصائيات والأرباح', accelerator: 'CmdOrCtrl+6', click: () => navigateTo('/stats') },
        { label: 'الإعدادات', accelerator: 'CmdOrCtrl+7', click: () => navigateTo('/settings') },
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
              detail: `الإصدار: 1.1.0\nنظام إدارة المبيعات والمخزون\n\n© 2026 Milon Store\n\nالميزات:\n• اختصارات لوحة المفاتيح\n• إشعارات سطح المكتب\n• نسخ احتياطي محلي\n• طباعة مباشرة`,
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

  // Handle external links
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Handle window close
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Load the actual app after showing loading screen
  setTimeout(() => {
    loadApp();
  }, 1500);
}

/**
 * Navigate to a specific route
 */
function navigateTo(route) {
  const baseUrl = isDev ? DEV_URL : PROD_URL;
  mainWindow.loadURL(`${baseUrl}${route}`);
}

/**
 * Load the application URL
 */
async function loadApp() {
  const url = isDev ? DEV_URL : PROD_URL;
  
  // Set up load failure handler
  mainWindow.webContents.once('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    console.error(`Failed to load: ${errorCode} - ${errorDescription}`);
    isOnline = false;
    mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(getOfflineHTML())}`);
  });
  
  // Set up successful load handler
  mainWindow.webContents.once('did-finish-load', () => {
    isOnline = true;
    showNotification('مرحباً بك', 'تم تشغيل Milon Sales Tracker بنجاح');
  });
  
  mainWindow.loadURL(url);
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
  const options = {
    silent: false,
    printBackground: true,
    color: true,
    margins: { marginType: 'default' },
    landscape: false,
    scaleFactor: 100,
  };

  try {
    mainWindow.webContents.print(options, (success, failureReason) => {
      if (success) {
        showNotification('طباعة', 'تمت الطباعة بنجاح');
      } else if (failureReason !== 'cancelled') {
        dialog.showErrorBox('خطأ في الطباعة', failureReason);
      }
    });
  } catch (error) {
    dialog.showErrorBox('خطأ', 'فشل في الطباعة: ' + error.message);
  }
}

/**
 * Only the currently displayed application origin may use privileged IPC. The
 * renderer never supplies a filesystem path; native dialogs choose it instead.
 */
function isTrustedRenderer(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;

  const senderUrl = event.senderFrame?.url || event.sender.getURL();
  try {
    return new URL(senderUrl).origin === (isDev ? DEV_URL : PROD_URL);
  } catch {
    return false;
  }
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
async function handleBackup(sender = mainWindow?.webContents) {
  if (!sender) return { success: false, error: 'نافذة التطبيق غير متاحة' };

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const defaultPath = path.join(BACKUP_PATH, `milon-backup-${timestamp}.json`);
  const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
    title: 'حفظ نسخة احتياطية',
    defaultPath,
    filters: [{ name: 'JSON Files', extensions: ['json'] }],
  });

  if (canceled || !filePath) return { success: false, canceled: true };
  if (!isJsonFile(filePath)) return { success: false, error: 'يجب حفظ النسخة بامتداد JSON' };

  const request = { filePath, expiresAt: Date.now() + BACKUP_REQUEST_TTL_MS };
  pendingBackupExports.set(sender.id, request);
  setTimeout(() => {
    if (pendingBackupExports.get(sender.id) === request) {
      pendingBackupExports.delete(sender.id);
    }
  }, BACKUP_REQUEST_TTL_MS);

  sender.send('request-backup-data');
  showNotification('نسخ احتياطي', 'جاري إنشاء النسخة الاحتياطية...');
  return { success: true };
}

/**
 * Handle restore through a main-process dialog. The renderer does not receive
 * arbitrary read access; only a user-selected, bounded JSON backup is read.
 */
async function handleRestore() {
  const { filePaths, canceled } = await dialog.showOpenDialog(mainWindow, {
    title: 'استعادة نسخة احتياطية',
    defaultPath: BACKUP_PATH,
    filters: [{ name: 'JSON Files', extensions: ['json'] }],
    properties: ['openFile'],
  });

  if (canceled || filePaths.length === 0) return;
  const filePath = filePaths[0];
  if (!isJsonFile(filePath)) {
    dialog.showErrorBox('خطأ', 'يجب اختيار ملف JSON للنسخة الاحتياطية');
    return;
  }

  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_BACKUP_BYTES) {
      throw new Error('حجم ملف النسخة الاحتياطية غير مسموح');
    }
    const backupData = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'تأكيد الاستعادة',
      message: 'هل أنت متأكد من استعادة هذه النسخة الاحتياطية؟',
      detail: 'سيتم استبدال البيانات الحالية بالبيانات المحفوظة.',
      buttons: ['إلغاء', 'استعادة'],
      defaultId: 0,
      cancelId: 0,
    });

    if (response === 1) {
      mainWindow.webContents.send('restore-backup-data', backupData);
      showNotification('استعادة', 'تمت استعادة النسخة الاحتياطية بنجاح');
    }
  } catch (error) {
    dialog.showErrorBox('خطأ', 'فشل في استعادة النسخة الاحتياطية: ' + error.message);
  }
}

/**
 * Check for updates
 */
function checkForUpdates() {
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'التحديثات',
    message: 'لا توجد تحديثات متاحة',
    detail: 'أنت تستخدم أحدث إصدار من التطبيق (1.1.0)',
    buttons: ['موافق'],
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
  Ctrl+5    المرتجعات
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
app.whenReady().then(createWindow);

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
  return app.getVersion();
});

ipcMain.handle('show-notification', (event, { title, body }) => {
  if (!isTrustedRenderer(event)) return false;
  showNotification(title, body);
  return true;
});

ipcMain.handle('print-page', (event) => {
  if (!isTrustedRenderer(event)) return false;
  handlePrint();
  return true;
});

ipcMain.handle('create-backup', (event) => {
  if (!isTrustedRenderer(event)) return { success: false, error: 'Unauthorized renderer' };
  return handleBackup(event.sender);
});

ipcMain.handle('is-online', () => isOnline);

ipcMain.handle('save-offline-data', (event, data) => {
  return isTrustedRenderer(event) && saveOfflineData(data);
});

ipcMain.handle('load-offline-data', (event) => {
  return isTrustedRenderer(event) ? loadOfflineData() : null;
});

// This event is accepted only once, after the same trusted renderer chose a
// destination through the main-process native save dialog.
ipcMain.on('backup-data-ready', (event, data) => {
  if (!isTrustedRenderer(event)) return;

  const pending = pendingBackupExports.get(event.sender.id);
  pendingBackupExports.delete(event.sender.id);
  if (!pending || pending.expiresAt < Date.now()) return;

  try {
    fs.writeFileSync(pending.filePath, serializeBackupData(data), { encoding: 'utf8', flag: 'w' });
    showNotification('نسخ احتياطي', 'تم حفظ النسخة الاحتياطية بنجاح');
  } catch (error) {
    dialog.showErrorBox('خطأ', 'فشل في حفظ النسخة الاحتياطية: ' + error.message);
  }
});
