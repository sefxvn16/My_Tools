// popup.js - Quản lý cài đặt & thư mục lưu qua File System Access API

document.addEventListener('DOMContentLoaded', () => {
  const $ = (id) => document.getElementById(id);
  const fmtPng = $('fmt-png'), fmtJpg = $('fmt-jpg');
  const cardPng = $('card-png'), cardJpg = $('card-jpg');
  const boxUnselected = $('box-unselected'), boxSelected = $('box-selected');
  const folderDisplay = $('folder-name-display');
  const btnChooseFolder = $('btn-choose-folder'), btnChangeFolder = $('btn-change-folder');
  const rememberFolder = $('remember-folder');
  const btnArea = $('btn-area'), btnFull = $('btn-full'), status = $('status');

  const RESTRICTED = [
    'chrome://', 'chrome-extension://', 'edge://', 'about:', 'view-source:',
    'https://chrome.google.com/webstore', 'https://chromewebstore.google.com'
  ];

  let currentFolderName = '';

  // --- IndexedDB lưu trữ FileSystemDirectoryHandle ---
  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('ScreenCaptureDB', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('handles');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveHandleToDB(handle) {
    try {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('handles', 'readwrite');
        tx.objectStore('handles').put(handle, 'targetDir');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      console.warn('Không thể lưu handle vào DB:', e);
    }
  }

  async function clearHandleFromDB() {
    try {
      const db = await openDB();
      const tx = db.transaction('handles', 'readwrite');
      tx.objectStore('handles').delete('targetDir');
    } catch {}
  }

  // --- UI cập nhật thư mục ---
  function updateFolderUI(name) {
    currentFolderName = name || '';
    if (currentFolderName) {
      folderDisplay.textContent = currentFolderName;
      folderDisplay.title = currentFolderName;
      boxSelected.style.display = 'block';
      boxUnselected.style.display = 'none';
    } else {
      boxSelected.style.display = 'none';
      boxUnselected.style.display = 'block';
    }
  }

  const syncCards = () => {
    cardPng.classList.toggle('active', fmtPng.checked);
    cardJpg.classList.toggle('active', fmtJpg.checked);
  };

  const showErr = (msg) => { status.textContent = msg; status.style.display = 'block'; };

  // --- Tải cài đặt đã lưu ---
  chrome.storage.local.get(['format', 'folderName', 'rememberFolder'], (r) => {
    if (r.format === 'jpg') fmtJpg.checked = true;
    syncCards();

    rememberFolder.checked = r.rememberFolder !== undefined ? Boolean(r.rememberFolder) : true;
    if (rememberFolder.checked && r.folderName) {
      updateFolderUI(r.folderName);
    } else {
      updateFolderUI('');
      // Không nhớ thư mục: bỏ thư mục đã chọn ở lần trước để không âm thầm lưu vào đó
      if (!rememberFolder.checked) clearHandleFromDB();
    }
  });

  // --- Chọn thư mục qua cửa sổ File Picker ---
  async function pickFolder() {
    try {
      if (typeof window.showDirectoryPicker !== 'function') {
        showErr('Trình duyệt không hỗ trợ File System Access API.');
        return;
      }
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      if (handle) {
        updateFolderUI(handle.name);
        await saveHandleToDB(handle);
        if (rememberFolder.checked) {
          chrome.storage.local.set({ folderName: handle.name, rememberFolder: true });
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        showErr('Lỗi chọn thư mục: ' + (err.message || err));
      }
    }
  }

  btnChooseFolder.addEventListener('click', pickFolder);
  btnChangeFolder.addEventListener('click', pickFolder);

  rememberFolder.addEventListener('change', () => {
    if (!rememberFolder.checked) {
      chrome.storage.local.remove(['folderName']);
      chrome.storage.local.set({ rememberFolder: false });
      clearHandleFromDB();
    } else if (currentFolderName) {
      chrome.storage.local.set({ folderName: currentFolderName, rememberFolder: true });
    }
  });

  fmtPng.addEventListener('change', () => {
    syncCards();
    chrome.storage.local.set({ format: 'png' });
  });

  fmtJpg.addEventListener('change', () => {
    syncCards();
    chrome.storage.local.set({ format: 'jpg' });
  });

  // --- Chuẩn bị Tab & Chụp ---
  async function prepareTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) { showErr('Không tìm thấy tab.'); return null; }
    if (RESTRICTED.some((p) => (tab.url || '').startsWith(p))) {
      showErr('Không thể chụp trên trang hệ thống hoặc Web Store.'); return null;
    }
    // Ping content script; inject nếu chưa có
    try { await chrome.tabs.sendMessage(tab.id, { action: 'PING' }); }
    catch {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      await new Promise((r) => setTimeout(r, 120));
    }
    return tab;
  }

  async function capture(action) {
    const btn = action === 'START_AREA_CAPTURE' ? btnArea : btnFull;
    try {
      const tab = await prepareTab();
      if (!tab) return;
      btn.disabled = true;

      const opts = {
        format: fmtJpg.checked ? 'jpg' : 'png',
        folderName: currentFolderName
      };

      await chrome.tabs.sendMessage(tab.id, { action, options: opts });
      window.close();
    } catch (e) {
      btn.disabled = false;
      showErr(e.message || String(e));
    }
  }

  btnArea.addEventListener('click', () => capture('START_AREA_CAPTURE'));
  btnFull.addEventListener('click', () => capture('START_FULL_CAPTURE'));
});
