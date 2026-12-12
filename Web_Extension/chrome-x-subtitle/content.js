// Lớp phụ đề tiếng Việt đặt trên video đang phát. Bám theo thẻ <video>, không phụ thuộc class của X.
(() => {
  if (window.__xsubLoaded) return;
  window.__xsubLoaded = true;

  const root = document.createElement('div');
  root.id = 'xsub-root';
  const note = document.createElement('div');
  note.className = 'xsub-note';
  const line = document.createElement('div');
  line.className = 'xsub-line';
  root.append(note, line);

  let hideTimer = null;
  let noteTimer = null;
  let lastId = 0;
  let timer = null;

  chrome.storage.local.get({ fontSize: 22 }, (s) => root.style.setProperty('--xsub-size', s.fontSize + 'px'));
  chrome.storage.onChanged.addListener((c) => {
    if (c.fontSize) root.style.setProperty('--xsub-size', c.fontSize.newValue + 'px');
  });

  function mount() {
    const host = document.fullscreenElement || document.body;
    if (root.parentNode !== host) host.appendChild(root);
    if (!timer) timer = setInterval(place, 250);
    place();
  }

  // Video nằm trong vùng nhìn thấy và to nhất; ưu tiên video đang phát.
  function pickVideo() {
    let best = null, bestScore = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
      const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      const score = w * h * (v.paused ? 0.2 : 1);
      if (score > bestScore) { best = v; bestScore = score; }
    }
    return best;
  }

  function place() {
    const host = document.fullscreenElement || document.body;
    if (root.parentNode !== host) host.appendChild(root);
    const v = pickVideo();
    if (v) {
      const r = v.getBoundingClientRect();
      root.style.left = Math.max(r.left, 0) + 'px';
      root.style.width = (Math.min(r.right, innerWidth) - Math.max(r.left, 0)) + 'px';
      root.style.top = 'auto';
      root.style.bottom = Math.max(innerHeight - Math.min(r.bottom, innerHeight), 0) + r.height * 0.1 + 'px';
    } else {
      root.style.left = '10%';
      root.style.width = '80%';
      root.style.bottom = '48px';
    }
  }

  function show(text) {
    line.textContent = text;
    root.classList.add('xsub-on');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => root.classList.remove('xsub-on'), 7000);
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'xsub-caption' && msg.id > lastId) {
      lastId = msg.id;
      mount();
      show(msg.vi);
    } else if (msg.type === 'xsub-notice') {
      mount();
      note.textContent = msg.text;
      note.style.display = 'block';
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => { note.style.display = 'none'; }, 6000);
    } else if (msg.type === 'xsub-hide') {
      clearInterval(timer);
      timer = null;
      root.remove();
    }
  });
})();
