const form = document.getElementById("key-form");
const input = document.getElementById("key");
const message = document.getElementById("message");
const edit = document.getElementById("edit");

function showSaved() {
  form.hidden = true;
  input.value = "";
  edit.hidden = false;
  message.textContent = "Đã lưu key trên thiết bị này.";
}

try {
  if (localStorage.getItem("gemini-api-key")) showSaved();
} catch {
  message.textContent = "Trình duyệt đang chặn lưu dữ liệu. Hãy cho phép để lưu key.";
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const key = input.value.trim();
  if (!key) {
    message.textContent = "Hãy nhập API key.";
    return;
  }
  try {
    localStorage.setItem("gemini-api-key", key);
    showSaved();
  } catch {
    message.textContent = "Không lưu được key. Hãy cho phép trình duyệt lưu dữ liệu rồi thử lại.";
  }
});

edit.addEventListener("click", () => {
  form.hidden = false;
  edit.hidden = true;
  message.textContent = "";
  input.focus();
});

// Mã đồng bộ trang đang đọc của Text to Speech (xem reading-progress.js)
const syncForm = document.getElementById("sync-form");
const syncInput = document.getElementById("sync-key");
const syncMessage = document.getElementById("sync-message");
const syncEdit = document.getElementById("sync-edit");

function showSyncSaved() {
  syncForm.hidden = true;
  syncInput.value = "";
  syncEdit.hidden = false;
  syncMessage.textContent = "Đã lưu mã đồng bộ trên thiết bị này.";
}

try {
  if (localStorage.getItem("reading-sync-key")) showSyncSaved();
} catch {
  syncMessage.textContent = "Trình duyệt đang chặn lưu dữ liệu. Hãy cho phép để lưu mã.";
}

syncForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const key = syncInput.value.trim();
  if (!key) {
    syncMessage.textContent = "Hãy nhập mã đồng bộ.";
    return;
  }
  syncMessage.textContent = "Đang kiểm tra mã...";
  try {
    const res = await fetch("/api/progress", { headers: { "x-sync-key": key } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      syncMessage.textContent = data.error || `Không kiểm tra được mã (HTTP ${res.status}).`;
      return;
    }
  } catch {
    syncMessage.textContent = "Không kết nối được. Kiểm tra mạng rồi thử lại.";
    return;
  }
  try {
    localStorage.setItem("reading-sync-key", key);
    showSyncSaved();
  } catch {
    syncMessage.textContent = "Không lưu được mã. Hãy cho phép trình duyệt lưu dữ liệu rồi thử lại.";
  }
});

syncEdit.addEventListener("click", () => {
  syncForm.hidden = false;
  syncEdit.hidden = true;
  syncMessage.textContent = "";
  syncInput.focus();
});
