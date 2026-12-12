// background.js - Service Worker: Điều phối chụp màn hình chống lỗi quota & ghi file

// Hàng đợi điều tiết cuộc gọi captureVisibleTab để không vượt quá giới hạn 2 lần/giây của Chrome
let lastCaptureTime = 0;
const MIN_CAPTURE_INTERVAL = 850; // ms: Đảm bảo tối đa ~1.17 lần/giây, an toàn tuyệt đối với quota

function throttledCaptureVisibleTab(windowId) {
  return new Promise((resolve, reject) => {
    const doCapture = () => {
      chrome.tabs.captureVisibleTab(windowId, { format: 'png' }, (dataUrl) => {
        if (chrome.runtime.lastError) {
          const errMsg = chrome.runtime.lastError.message || '';
          // Nếu gặp lỗi vượt quota, tự động đợi 1200ms và thử lại
          if (errMsg.includes('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND')) {
            setTimeout(() => {
              chrome.tabs.captureVisibleTab(windowId, { format: 'png' }, (retryUrl) => {
                if (chrome.runtime.lastError) {
                  reject(new Error(chrome.runtime.lastError.message));
                } else if (!retryUrl) {
                  reject(new Error('Không nhận được ảnh.'));
                } else {
                  lastCaptureTime = Date.now();
                  resolve(retryUrl);
                }
              });
            }, 1200);
            return;
          }
          reject(new Error(errMsg));
        } else if (!dataUrl) {
          reject(new Error('Không nhận được ảnh từ tab.'));
        } else {
          lastCaptureTime = Date.now();
          resolve(dataUrl);
        }
      });
    };

    const now = Date.now();
    const waitTime = Math.max(0, MIN_CAPTURE_INTERVAL - (now - lastCaptureTime));
    if (waitTime > 0) {
      setTimeout(doCapture, waitTime);
    } else {
      doCapture();
    }
  });
}

// Đọc thư mục đã lưu từ IndexedDB
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('ScreenCaptureDB', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('handles');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getHandleFromDB() {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction('handles', 'readonly');
      const req = tx.objectStore('handles').get('targetDir');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

// Chuyển DataURL sang Uint8Array
function dataUrlToBytes(dataUrl) {
  const parts = dataUrl.split(',');
  const bstr = atob(parts[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return u8arr;
}

// Lắng nghe các tin nhắn
chrome.runtime.onMessage.addListener((req, sender, respond) => {
  if (req.action === 'CAPTURE_VISIBLE_TAB') {
    const wid = sender?.tab?.windowId ?? null;
    throttledCaptureVisibleTab(wid)
      .then((dataUrl) => respond({ dataUrl }))
      .catch((err) => respond({ error: err.message }));
    return true; // Giữ kênh async
  }

  if (req.action === 'DOWNLOAD_IMAGE') {
    handleDownload(req, respond);
    return true; // Giữ kênh async
  }
});

async function handleDownload(req, respond) {
  const { dataUrl, format, folderName, captureType } = req;
  if (!dataUrl || dataUrl.length < 50) {
    respond({ success: false, error: 'Dữ liệu ảnh rỗng.' });
    return;
  }

  const ts = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${ts.getFullYear()}-${pad(ts.getMonth() + 1)}-${pad(ts.getDate())}_${pad(ts.getHours())}-${pad(ts.getMinutes())}-${pad(ts.getSeconds())}`;
  const ext = format === 'jpg' ? 'jpg' : 'png';
  const fileName = `Screenshot_${captureType === 'full' ? 'Full' : 'Area'}_${stamp}.${ext}`;

  // 1. Ưu tiên lưu trực tiếp qua File System Access API nếu người dùng đã cấp quyền chọn thư mục
  let lostFolder = null;
  try {
    const dirHandle = await getHandleFromDB();
    if (dirHandle) lostFolder = dirHandle.name; // cleared below once the write succeeds
    if (dirHandle) {
      const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      const bytes = dataUrlToBytes(dataUrl);
      await writable.write(bytes);
      await writable.close();
      lostFolder = null;
      respond({ success: true, via: 'filesystem', folder: dirHandle.name });
      return;
    }
  } catch (fsErr) {
    console.warn('Ghi trực tiếp qua FileSystem API chưa được, chuyển sang chrome.downloads:', fsErr);
  }

  // 2. Dự phòng qua chrome.downloads nếu chưa chọn thư mục ngoài hoặc quyền FS bị hạn chế
  let finalPath = fileName;
  if (folderName && typeof folderName === 'string') {
    const clean = folderName.trim().replace(/[<>:"/\\|?*]/g, '_');
    if (clean) finalPath = `${clean}/${fileName}`;
  }

  chrome.downloads.download({
    url: dataUrl,
    filename: finalPath,
    saveAs: false
  }, (id) => {
    if (chrome.runtime.lastError) {
      respond({ success: false, error: chrome.runtime.lastError.message });
    } else {
      // folderLost: đã chọn thư mục nhưng không ghi được (thường do Chrome thu lại quyền sau khi khởi động lại)
      respond({ success: true, downloadId: id, folderLost: lostFolder });
    }
  });
}
