// content.js - Chụp màn hình vùng chọn (có thể kéo dài/chỉnh sửa) & toàn trang chống lỗi quota

(function () {
  if (window.__screenCaptureProV2) return;
  window.__screenCaptureProV2 = true;

  let busy = false;
  let cancelCapture = false;

  const Z = '2147483647';
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  // ── Helper Functions ──────────────────────────────────
  const msg = (m) => new Promise((resolve) => chrome.runtime.sendMessage(m, resolve));

  const loadImg = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Lỗi nạp ảnh chụp.'));
    img.src = src;
  });

  const el = (tag, styles, text) => {
    const e = document.createElement(tag);
    if (styles) Object.assign(e.style, styles);
    if (text) e.textContent = text;
    return e;
  };

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const nextPaint = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 40)));

  async function captureTab() {
    const res = await msg({ action: 'CAPTURE_VISIBLE_TAB' });
    if (!res || !res.dataUrl) throw new Error(res?.error || 'Không nhận được ảnh từ trình duyệt.');
    return loadImg(res.dataUrl);
  }

  function canvasToDataUrl(canvas, fmt) {
    const mime = fmt === 'jpg' ? 'image/jpeg' : 'image/png';
    const quality = fmt === 'jpg' ? 0.92 : undefined;
    const url = canvas.toDataURL(mime, quality);
    if (!url || url === 'data:,' || url.length < 50) {
      throw new Error('Ảnh quá lớn vượt quá giới hạn bộ nhớ đồ họa Canvas.');
    }
    return url;
  }

  async function triggerDownload(dataUrl, opts, type) {
    const res = await msg({
      action: 'DOWNLOAD_IMAGE',
      dataUrl,
      format: opts.format,
      folderName: opts.folderName,
      captureType: type
    });
    if (!res || !res.success) {
      throw new Error(res?.error || 'Tải file thất bại.');
    }
    return res;
  }

  function savedMessage(dl, downloadedText) {
    if (dl.via === 'filesystem') return `✅ Đã lưu trực tiếp vào thư mục "${dl.folder}"!`;
    if (dl.folderLost) return `⚠️ Không ghi được vào thư mục "${dl.folderLost}" (Chrome đã thu lại quyền). Ảnh đã lưu vào Tải xuống; mở extension và chọn lại thư mục.`;
    return downloadedText;
  }

  function showToast(text) {
    const old = document.getElementById('__sc_toast');
    if (old) old.remove();

    const t = el('div', {
      position: 'fixed', bottom: '24px', left: '50%', transform: 'translateX(-50%)',
      backgroundColor: 'rgba(15, 23, 42, 0.95)', color: '#ffffff',
      padding: '10px 22px', borderRadius: '24px', fontSize: '13px',
      fontFamily: FONT, fontWeight: '500', boxShadow: '0 6px 22px rgba(0,0,0,0.35)',
      zIndex: Z, pointerEvents: 'none', opacity: '0',
      transition: 'opacity 0.25s ease, transform 0.25s ease'
    }, text);

    t.id = '__sc_toast';
    document.documentElement.appendChild(t);
    requestAnimationFrame(() => {
      t.style.opacity = '1';
      t.style.transform = 'translateX(-50%) translateY(-6px)';
    });
    setTimeout(() => {
      t.style.opacity = '0';
      setTimeout(() => t.remove(), 300);
    }, 3500);
  }

  // ── Router nhận lệnh từ Popup ─────────────────────────
  chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
    if (req.action === 'PING') {
      sendResponse({ status: 'PONG' });
      return true;
    }
    if (busy) {
      sendResponse({ status: 'BUSY' });
      return true;
    }
    if (req.action === 'START_AREA_CAPTURE') {
      startAreaCapture(req.options || {});
      sendResponse({ status: 'OK' });
      return true;
    }
    if (req.action === 'START_FULL_CAPTURE') {
      startFullPageCapture(req.options || {});
      sendResponse({ status: 'OK' });
      return true;
    }
  });

  // =========================================================================
  // 1. CHỤP VÙNG CHỌN (HỖ TRỢ CHỈNH SỬA & KÉO DÀI HƠN MÀN HÌNH)
  // =========================================================================
  function startAreaCapture(options) {
    busy = true;

    // Tọa độ vùng chọn theo tài liệu (Document coordinates)
    let rect = { x: 0, y: 0, w: 0, h: 0 };
    let isDrawing = false;
    let isDraggingBox = false;
    let activeHandle = null;
    let dragStart = { x: 0, y: 0, rectX: 0, rectY: 0, rectW: 0, rectH: 0 };

    // Lớp phủ toàn màn hình
    const overlay = el('div', {
      position: 'fixed', inset: '0', zIndex: Z,
      backgroundColor: 'rgba(0, 0, 0, 0.45)', cursor: 'crosshair',
      userSelect: 'none', webkitUserSelect: 'none', overflow: 'hidden'
    });

    // Banner hướng dẫn
    const tip = el('div', {
      position: 'absolute', top: '16px', left: '50%', transform: 'translateX(-50%)',
      backgroundColor: 'rgba(15, 23, 42, 0.94)', color: '#ffffff',
      padding: '8px 18px', borderRadius: '20px', fontSize: '13px',
      fontFamily: FONT, fontWeight: '500', boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
      pointerEvents: 'none', zIndex: Z
    }, '📐 Kéo chuột để vẽ vùng chọn • Kéo mép để chỉnh sửa độ dài • Nhấn ESC để hủy');
    overlay.appendChild(tip);

    // Khung chữ nhật hiển thị vùng chọn
    const box = el('div', {
      position: 'fixed', display: 'none',
      border: '2px solid #38bdf8',
      outline: '9999px solid rgba(0, 0, 0, 0.45)',
      backgroundColor: 'rgba(255, 255, 255, 0.02)',
      boxShadow: '0 0 12px rgba(56, 189, 248, 0.5)',
      cursor: 'move', zIndex: Z
    });

    // 8 điểm kéo chỉnh kích thước (Resize Handles)
    const handles = {};
    const handlePositions = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    const cursors = {
      nw: 'nwse-resize', n: 'ns-resize', ne: 'nesw-resize', e: 'ew-resize',
      se: 'nwse-resize', s: 'ns-resize', sw: 'nesw-resize', w: 'ew-resize'
    };

    handlePositions.forEach((pos) => {
      const hEl = el('div', {
        position: 'absolute', width: '9px', height: '9px',
        backgroundColor: '#ffffff', border: '1.5px solid #0284c7',
        borderRadius: '2px', cursor: cursors[pos], display: 'none',
        zIndex: Z
      });
      handles[pos] = hEl;
      box.appendChild(hEl);
    });

    // Thanh công cụ hành động gắn liền với khung chọn
    const toolbar = el('div', {
      position: 'fixed', display: 'none', alignItems: 'center', gap: '8px',
      backgroundColor: 'rgba(15, 23, 42, 0.95)', color: '#ffffff',
      padding: '6px 12px', borderRadius: '8px', boxShadow: '0 4px 16px rgba(0,0,0,0.35)',
      zIndex: Z, fontFamily: FONT, fontSize: '12px', userSelect: 'none'
    });

    const sizeBadge = el('span', { fontWeight: '600', color: '#38bdf8', marginRight: '4px' }, '0 × 0');
    toolbar.appendChild(sizeBadge);

    const btnConfirm = el('button', {
      backgroundColor: '#16a34a', color: '#ffffff', border: 'none',
      padding: '4px 10px', borderRadius: '4px', cursor: 'pointer',
      fontWeight: '600', fontSize: '12px'
    }, '✅ Chụp & Tải');
    toolbar.appendChild(btnConfirm);

    const btnCancel = el('button', {
      backgroundColor: 'rgba(239, 68, 68, 0.25)', color: '#fca5a5',
      border: '1px solid rgba(239, 68, 68, 0.5)', padding: '4px 8px',
      borderRadius: '4px', cursor: 'pointer', fontWeight: '600', fontSize: '12px'
    }, 'Hủy');
    toolbar.appendChild(btnCancel);

    document.documentElement.appendChild(overlay);
    document.documentElement.appendChild(box);
    document.documentElement.appendChild(toolbar);

    // Cập nhật vị trí box và toolbar theo viewport
    function updateBoxView() {
      const viewX = rect.x - window.scrollX;
      const viewY = rect.y - window.scrollY;

      Object.assign(box.style, {
        left: viewX + 'px',
        top: viewY + 'px',
        width: rect.w + 'px',
        height: rect.h + 'px'
      });

      // Cập nhật vị trí 8 handles
      const hw = 9, hh = 9;
      const halfW = rect.w / 2 - hw / 2;
      const halfH = rect.h / 2 - hh / 2;

      handles.nw.style.left = -hw/2 + 'px'; handles.nw.style.top = -hh/2 + 'px';
      handles.n.style.left = halfW + 'px'; handles.n.style.top = -hh/2 + 'px';
      handles.ne.style.right = -hw/2 + 'px'; handles.ne.style.top = -hh/2 + 'px';
      handles.e.style.right = -hw/2 + 'px'; handles.e.style.top = halfH + 'px';
      handles.se.style.right = -hw/2 + 'px'; handles.se.style.bottom = -hh/2 + 'px';
      handles.s.style.left = halfW + 'px'; handles.s.style.bottom = -hh/2 + 'px';
      handles.sw.style.left = -hw/2 + 'px'; handles.sw.style.bottom = -hh/2 + 'px';
      handles.w.style.left = -hw/2 + 'px'; handles.w.style.top = halfH + 'px';

      sizeBadge.textContent = `${Math.round(rect.w)} × ${Math.round(rect.h)} px`;

      // Đặt toolbar ở mép dưới vùng chọn, hoặc mép trên nếu quá sát đáy màn hình
      let tbTop = viewY + rect.h + 8;
      if (tbTop + 40 > window.innerHeight) {
        tbTop = Math.max(10, viewY - 42);
      }
      toolbar.style.left = Math.max(10, viewX) + 'px';
      toolbar.style.top = tbTop + 'px';
    }

    // Khi người dùng cuộn trang, cập nhật lại tọa độ hiển thị của vùng chọn
    window.addEventListener('scroll', updateBoxView, { passive: true });

    // Hủy và dọn dẹp
    function cleanup() {
      window.removeEventListener('scroll', updateBoxView);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('mouseup', onMouseUp, true);
      overlay.remove();
      box.remove();
      toolbar.remove();
      busy = false;
    }

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        cleanup();
        showToast('Đã hủy chụp.');
      } else if (e.key === 'Enter' && rect.w >= 10 && rect.h >= 10) {
        executeAreaCapture();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);

    btnCancel.onclick = () => { cleanup(); showToast('Đã hủy.'); };
    btnConfirm.onclick = () => { executeAreaCapture(); };

    // Bắt đầu vẽ hoặc tương tác chuột
    overlay.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      isDrawing = true;
      dragStart.x = e.clientX + window.scrollX;
      dragStart.y = e.clientY + window.scrollY;

      rect = { x: dragStart.x, y: dragStart.y, w: 0, h: 0 };
      overlay.style.backgroundColor = 'transparent';
      box.style.display = 'block';
      toolbar.style.display = 'none';
      handlePositions.forEach((p) => handles[p].style.display = 'none');
      updateBoxView();
    });

    box.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      // Kiểm tra xem có bấm vào handle không
      const handleTarget = Object.keys(handles).find((k) => handles[k] === e.target);
      if (handleTarget) {
        activeHandle = handleTarget;
      } else {
        isDraggingBox = true;
      }
      dragStart.x = e.clientX + window.scrollX;
      dragStart.y = e.clientY + window.scrollY;
      dragStart.rectX = rect.x;
      dragStart.rectY = rect.y;
      dragStart.rectW = rect.w;
      dragStart.rectH = rect.h;
      toolbar.style.display = 'none';
      e.stopPropagation();
    });

    const onMouseMove = (e) => {
      const curDocX = e.clientX + window.scrollX;
      const curDocY = e.clientY + window.scrollY;

      // Tự động cuộn trang khi kéo chuột sát mép màn hình trên/dưới
      if (isDrawing || activeHandle || isDraggingBox) {
        if (e.clientY > window.innerHeight - 45) {
          window.scrollBy(0, 16);
        } else if (e.clientY < 45 && window.scrollY > 0) {
          window.scrollBy(0, -16);
        }
      }

      // 1. Đang vẽ khung ban đầu
      if (isDrawing) {
        rect.x = Math.min(dragStart.x, curDocX);
        rect.y = Math.min(dragStart.y, curDocY);
        rect.w = Math.abs(curDocX - dragStart.x);
        rect.h = Math.abs(curDocY - dragStart.y);
        updateBoxView();
        return;
      }

      // 2. Đang di chuyển vị trí cả khung
      if (isDraggingBox) {
        const dx = curDocX - dragStart.x;
        const dy = curDocY - dragStart.y;
        rect.x = Math.max(0, dragStart.rectX + dx);
        rect.y = Math.max(0, dragStart.rectY + dy);
        updateBoxView();
        return;
      }

      // 3. Đang kéo handle để chỉnh kích thước (kéo dài theo bất kỳ hướng nào)
      if (activeHandle) {
        const dx = curDocX - dragStart.x;
        const dy = curDocY - dragStart.y;

        if (activeHandle.includes('e')) {
          rect.w = Math.max(20, dragStart.rectW + dx);
        }
        if (activeHandle.includes('s')) {
          rect.h = Math.max(20, dragStart.rectH + dy);
        }
        if (activeHandle.includes('w')) {
          const newW = Math.max(20, dragStart.rectW - dx);
          rect.x = dragStart.rectX + (dragStart.rectW - newW);
          rect.w = newW;
        }
        if (activeHandle.includes('n')) {
          const newH = Math.max(20, dragStart.rectH - dy);
          rect.y = dragStart.rectY + (dragStart.rectH - newH);
          rect.h = newH;
        }
        updateBoxView();
      }
    };

    const onMouseUp = () => {
      if (isDrawing || isDraggingBox || activeHandle) {
        isDrawing = false;
        isDraggingBox = false;
        activeHandle = null;

        if (rect.w >= 15 && rect.h >= 15) {
          // Bật chế độ chỉnh sửa: Hiện 8 handle và thanh công cụ
          handlePositions.forEach((p) => handles[p].style.display = 'block');
          toolbar.style.display = 'flex';
          updateBoxView();
        } else {
          // Kéo quá nhỏ thì ẩn
          box.style.display = 'none';
          toolbar.style.display = 'none';
          overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.45)';
        }
      }
    };

    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('mouseup', onMouseUp, true);

    // Tiến hành chụp vùng đã chọn (kể cả vùng kéo dài hơn màn hình)
    let capturing = false;
    async function executeAreaCapture() {
      // Enter hoặc bấm nút hai lần không được chụp hai lần
      if (capturing || rect.w < 10 || rect.h < 10) return;
      capturing = true;

      // Tạm ẩn các lớp UI
      overlay.style.display = 'none';
      box.style.display = 'none';
      toolbar.style.display = 'none';
      await nextPaint();

      const origScrollX = window.scrollX;
      const origScrollY = window.scrollY;

      try {
        const vh = window.innerHeight;
        const vw = window.innerWidth;

        // Nếu vùng chọn nằm trọn vẹn trong màn hình hiện tại
        if (rect.h <= vh && rect.y >= origScrollY && rect.y + rect.h <= origScrollY + vh) {
          const img = await captureTab();
          const scaleX = img.width / vw;
          const scaleY = img.height / vh;

          const cropX = Math.round((rect.x - origScrollX) * scaleX);
          const cropY = Math.round((rect.y - origScrollY) * scaleY);
          const cropW = Math.round(rect.w * scaleX);
          const cropH = Math.round(rect.h * scaleY);

          const canvas = document.createElement('canvas');
          canvas.width = cropW;
          canvas.height = cropH;
          canvas.getContext('2d').drawImage(img, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

          const dataUrl = canvasToDataUrl(canvas, options.format);
          const dl = await triggerDownload(dataUrl, options, 'area');
          showToast(savedMessage(dl, '✅ Đã chụp vùng chọn và tải xuống!'));
        } else {
          // Vùng chọn kéo dài hơn màn hình: Tự động cuộn và ghép ảnh phần vùng chọn
          showToast('📸 Đang cuộn và chụp vùng chọn kéo dài...');
          
          // Cuộn tới góc trên của vùng chọn
          window.scrollTo(0, rect.y);
          await wait(350);

          const sample = await captureTab();
          const scaleX = sample.width / vw;
          const scaleY = sample.height / vh;

          const canvas = document.createElement('canvas');
          canvas.width = Math.round(rect.w * scaleX);
          canvas.height = Math.round(rect.h * scaleY);
          const ctx = canvas.getContext('2d');

          let y = rect.y;
          const maxY = rect.y + rect.h;

          while (y < maxY) {
            window.scrollTo(0, y);
            await wait(350);

            const curScrollY = window.scrollY;
            const img = await captureTab();

            const drawH = Math.min(vh, maxY - y);
            const srcY = Math.max(0, (y - curScrollY) * scaleY);
            const srcH = Math.min(img.height - srcY, drawH * scaleY);

            const srcX = Math.max(0, (rect.x - window.scrollX) * scaleX);
            const srcW = Math.min(img.width - srcX, rect.w * scaleX);

            const destY = (y - rect.y) * scaleY;

            ctx.drawImage(
              img,
              srcX, srcY, srcW, srcH,
              0, destY, Math.round(rect.w * scaleX), srcH
            );

            y += drawH;
          }

          const dataUrl = canvasToDataUrl(canvas, options.format);
          const dl = await triggerDownload(dataUrl, options, 'area');
          showToast(savedMessage(dl, '✅ Đã chụp vùng chọn kéo dài thành công!'));
        }
      } catch (err) {
        console.error('Lỗi chụp vùng chọn:', err);
        showToast('❌ ' + (err.message || err));
      } finally {
        window.scrollTo(origScrollX, origScrollY);
        cleanup();
      }
    }
  }

  // =========================================================================
  // 2. CHỤP TOÀN TRANG (CHỐNG LỖI QUOTA CHROME)
  // =========================================================================
  async function startFullPageCapture(options) {
    busy = true;
    cancelCapture = false;

    // HUD tiến trình
    const hud = el('div', {
      position: 'fixed', bottom: '24px', right: '24px', width: '280px',
      backgroundColor: 'rgba(15, 23, 42, 0.94)', color: '#ffffff',
      padding: '16px', borderRadius: '12px', boxShadow: '0 8px 30px rgba(0,0,0,0.4)',
      fontFamily: FONT, fontSize: '13px', zIndex: Z, backdropFilter: 'blur(8px)', boxSizing: 'border-box'
    });

    const hdr = el('div', { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' });
    hdr.appendChild(el('div', { fontWeight: '600' }, '📸 Đang chụp toàn trang...'));
    const btnCancel = el('button', {
      backgroundColor: 'rgba(239,68,68,0.2)', border: '1px solid rgba(239,68,68,0.4)',
      color: '#fca5a5', padding: '3px 9px', borderRadius: '4px', fontSize: '11px',
      cursor: 'pointer', fontWeight: '600'
    }, 'Hủy');
    btnCancel.onclick = () => { cancelCapture = true; };
    hdr.appendChild(btnCancel);
    hud.appendChild(hdr);

    const barWrap = el('div', { width: '100%', height: '6px', backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: '3px', overflow: 'hidden', marginBottom: '8px' });
    const barFill = el('div', { width: '0%', height: '100%', backgroundColor: '#38bdf8', transition: 'width 0.25s', borderRadius: '3px' });
    barWrap.appendChild(barFill);
    hud.appendChild(barWrap);

    const statusTxt = el('div', { fontSize: '11px', color: '#94a3b8' }, 'Đang chuẩn bị cuộn trang...');
    hud.appendChild(statusTxt);
    document.documentElement.appendChild(hud);

    const setProgress = (pct) => {
      barFill.style.width = pct + '%';
      statusTxt.textContent = `Đang cuộn và ghép ảnh (${pct}%)...`;
    };

    const origScrollX = window.scrollX;
    const origScrollY = window.scrollY;
    const origScrollBehavior = document.documentElement.style.scrollBehavior;
    document.documentElement.style.scrollBehavior = 'auto';
    const origOverflowY = document.documentElement.style.overflowY;
    document.documentElement.style.overflowY = 'hidden';

    // Ẩn thanh menu cố định sau khung đầu tiên
    const fixedElements = [];
    document.querySelectorAll('*').forEach((node) => {
      if (hud.contains(node)) return;
      const pos = getComputedStyle(node).position;
      if (pos === 'fixed' || pos === 'sticky') {
        fixedElements.push({ node, vis: node.style.visibility });
      }
    });

    try {
      const doc = document.documentElement;
      const body = document.body;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const totalW = Math.max(doc.scrollWidth, doc.offsetWidth, doc.clientWidth, body?.scrollWidth || 0, vw);
      const totalH = Math.max(doc.scrollHeight, doc.offsetHeight, doc.clientHeight, body?.scrollHeight || 0, vh);

      // Cuộn lên đầu trang
      window.scrollTo(0, 0);
      await wait(350);

      hud.style.display = 'none';
      await nextPaint();
      const firstImg = await captureTab();
      hud.style.display = 'block';

      const scaleX = firstImg.width / vw;
      const scaleY = firstImg.height / vh;

      // Giới hạn chiều cao an toàn canvas
      const MAX_H = 28000;
      const canvasScale = Math.min(1, MAX_H / (totalH * scaleY));

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(totalW * scaleX * canvasScale);
      canvas.height = Math.round(totalH * scaleY * canvasScale);
      const ctx = canvas.getContext('2d');

      let currentY = 0;
      let isFirst = true;

      while (currentY < totalH && !cancelCapture) {
        window.scrollTo(0, currentY);
        // Chờ 350ms cho trang ổn định (background service worker sẽ điều tiết queue đảm bảo không vượt quá 2 lần/giây)
        await wait(350);

        if (currentY > 0) {
          fixedElements.forEach((f) => f.node.style.visibility = 'hidden');
        }

        hud.style.display = 'none';
        await nextPaint();

        // Khung đầu tiên dùng luôn ảnh mẫu để tiết kiệm lượt gọi quota
        const img = (isFirst && currentY === 0) ? firstImg : await captureTab();
        isFirst = false;
        hud.style.display = 'block';

        const drawH = Math.min(vh, totalH - currentY);
        const actualScrollY = window.scrollY;

        const srcY = Math.max(0, (currentY - actualScrollY) * scaleY);
        const srcH = Math.min(img.height - srcY, drawH * scaleY);
        const srcW = Math.min(img.width, totalW * scaleX);

        ctx.drawImage(
          img,
          0, srcY, srcW, srcH,
          0, currentY * scaleY * canvasScale, canvas.width, drawH * scaleY * canvasScale
        );

        currentY += drawH;
        setProgress(Math.min(100, Math.round((currentY / totalH) * 100)));
      }

      fixedElements.forEach((f) => f.node.style.visibility = f.vis);

      if (cancelCapture) {
        showToast('Đã hủy chụp toàn trang.');
        return;
      }

      statusTxt.textContent = 'Đang xuất và lưu ảnh...';
      const dataUrl = canvasToDataUrl(canvas, options.format);
      const dl = await triggerDownload(dataUrl, options, 'full');
      showToast(savedMessage(dl, '✅ Đã chụp toàn trang và tải xuống!'));
    } catch (err) {
      console.error('Lỗi chụp toàn trang:', err);
      showToast('❌ ' + (err.message || err));
    } finally {
      fixedElements.forEach((f) => f.node.style.visibility = f.vis);
      document.documentElement.style.scrollBehavior = origScrollBehavior;
      document.documentElement.style.overflowY = origOverflowY;
      window.scrollTo(origScrollX, origScrollY);
      hud.remove();
      busy = false;
      cancelCapture = false;
    }
  }
})();
