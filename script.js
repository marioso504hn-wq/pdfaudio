// script.js — ReaderVoice (PDF -> texto -> TTS), guardado en IndexedDB
// Requiere PDF.js incluido en index.html

const pdfListEl = document.getElementById('pdfList');
const fileInput = document.getElementById('fileInput');
const clearAllBtn = document.getElementById('clearAll');

const pageInfo = document.getElementById('pageInfo');
const prevPageBtn = document.getElementById('prevPage');
const nextPageBtn = document.getElementById('nextPage');

const textContent = document.getElementById('textContent');
const playBtn = document.getElementById('playBtn');
const pauseBtn = document.getElementById('pauseBtn');
const stopBtn = document.getElementById('stopBtn');

const voiceSelect = document.getElementById('voiceSelect');
const rateEl = document.getElementById('rate');
const volumeEl = document.getElementById('volume');

const likeBtn = document.getElementById('likeBtn');
const dislikeBtn = document.getElementById('dislikeBtn');

const progressEl = document.getElementById('progress');
const progressPct = document.getElementById('progressPct');

const commentModal = document.getElementById('commentModal');
const commentText = document.getElementById('commentText');
const commentStars = document.getElementById('commentStars');
const commentContext = document.getElementById('commentContext');
const saveCommentBtn = document.getElementById('saveComment');
const cancelCommentBtn = document.getElementById('cancelComment');

let db;
const DB_NAME = 'readervoice-db';
const STORE_PDFS = 'pdfs';
const STORE_META = 'meta';

// Estado app
let currentPdfId = null;
let currentPdfDoc = null;
let currentPage = 1;
let totalPages = 0;
let pageTextSentences = []; // array of sentences for current page
let currentSentenceIdx = 0;

let utterance = null;
let playing = false;
let voices = [];
let userVolume = 1;
let userRate = 1;

// Util: abrir indexedDB
function openDB(){
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const idb = e.target.result;
      if (!idb.objectStoreNames.contains(STORE_PDFS)) {
        idb.createObjectStore(STORE_PDFS, { keyPath: 'id' });
      }
      if (!idb.objectStoreNames.contains(STORE_META)) {
        idb.createObjectStore(STORE_META, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => { db = req.result; resolve(db); };
    req.onerror = () => reject(req.error);
  });
}

// Guardar PDF (arrayBuffer + name + metadata)
async function savePdf(id, name, arrayBuffer){
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE_PDFS, 'readwrite');
    const store = tx.objectStore(STORE_PDFS);
    const item = { id, name, data: arrayBuffer, created: Date.now() , meta: {
      page:1, sentence:0, tachados: {}, comments: {}, liked: 0 // liked: 1 like, -1 dislike, 0 none
    }};
    const p = store.put(item);
    p.onsuccess = () => res(true);
    p.onerror = () => rej(p.error);
  });
}

function deletePdf(id){
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE_PDFS, 'readwrite');
    tx.objectStore(STORE_PDFS).delete(id).onsuccess = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

function listPdfs(){
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE_PDFS, 'readonly');
    const store = tx.objectStore(STORE_PDFS);
    const req = store.getAll();
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

function updateMeta(id, meta){
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE_PDFS, 'readwrite');
    const store = tx.objectStore(STORE_PDFS);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const v = getReq.result;
      if (!v) return rej('not found');
      v.meta = {...v.meta, ...meta};
      const putReq = store.put(v);
      putReq.onsuccess = () => res(true);
      putReq.onerror = () => rej(putReq.error);
    };
    getReq.onerror = () => rej(getReq.error);
  });
}

function getPdf(id){
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE_PDFS, 'readonly');
    const store = tx.objectStore(STORE_PDFS);
    const req = store.get(id);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

// Helpers
function uid(){
  return Math.random().toString(36).slice(2,9);
}

function bytesToBlobUrl(buffer, mime='application/pdf'){
  const blob = new Blob([buffer], { type: mime });
  return URL.createObjectURL(blob);
}

// Inicializar app
(async function init(){
  await openDB();
  await populateVoiceList();
  renderPdfList();
})();

// Cargar voces
function populateVoiceList(){
  return new Promise((resolve) => {
    function setVoices(){
      voices = speechSynthesis.getVoices().filter(v=>v.lang && v.name);
      voiceSelect.innerHTML = '';
      voices.forEach((v, i) => {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = `${v.name} — ${v.lang}`;
        voiceSelect.appendChild(opt);
      });
      resolve();
    }
    setVoices();
    if (speechSynthesis.onvoiceschanged !== undefined) {
      speechSynthesis.onvoiceschanged = setVoices;
    }
  });
}

// UI: lista de PDFs
async function renderPdfList(){
  const items = await listPdfs();
  pdfListEl.innerHTML = '';
  if (items.length === 0){
    const li = document.createElement('li');
    li.className = 'pdf-item muted';
    li.textContent = 'No hay PDFs guardados. Añade uno nuevo.';
    pdfListEl.appendChild(li);
    return;
  }
  items.sort((a,b)=>b.created - a.created);
  for (const item of items){
    const li = document.createElement('li');
    li.className = 'pdf-item';
    li.dataset.id = item.id;
    const meta = document.createElement('div');
    meta.className = 'meta';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = item.name;
    const sub = document.createElement('div');
    sub.className = 'sub muted';
    sub.textContent = new Date(item.created).toLocaleString();
    meta.appendChild(name);
    meta.appendChild(sub);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '8px';
    const openBtn = document.createElement('button'); openBtn.className='btn'; openBtn.textContent='Abrir';
    const delBtn = document.createElement('button'); delBtn.className='btn warn'; delBtn.textContent='Eliminar';
    actions.appendChild(openBtn); actions.appendChild(delBtn);

    li.appendChild(meta);
    li.appendChild(actions);
    pdfListEl.appendChild(li);

    openBtn.addEventListener('click', async (ev) => {
      await openPdf(item.id);
    });
    delBtn.addEventListener('click', async (ev) => {
      if (!confirm('Eliminar este PDF permanentemente?')) return;
      await deletePdf(item.id);
      if (currentPdfId === item.id){
        unloadCurrent();
      }
      renderPdfList();
    });
  }
}

// Manejo archivos
fileInput.addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const id = uid();
  const ab = await f.arrayBuffer();
  await savePdf(id, f.name, ab);
  fileInput.value = '';
  renderPdfList();
});

// Clear all
clearAllBtn.addEventListener('click', async () => {
  if (!confirm('Eliminar todos los PDFs?')) return;
  // open transaction and clear
  const tx = db.transaction(STORE_PDFS, 'readwrite');
  tx.objectStore(STORE_PDFS).clear();
  tx.oncomplete = () => renderPdfList();
});

// Abrir PDF (cargar en pdf.js)
async function openPdf(id){
  const item = await getPdf(id);
  if (!item) return alert('PDF no encontrado');
  currentPdfId = id;

  // cargar con pdf.js desde blob url
  const url = bytesToBlobUrl(item.data);
  const loadingTask = pdfjsLib.getDocument({ url });
  const pdf = await loadingTask.promise;
  currentPdfDoc = pdf;
  // recuperar meta guardada
  const meta = item.meta || {};
  currentPage = meta.page || 1;
  currentSentenceIdx = meta.sentence || 0;
  totalPages = pdf.numPages;

  updatePageInfo();
  renderPage(currentPage);
  // actualizar like/dislike y progreso
  updateLikeUI(meta.liked || 0);
  updateProgressUi();
}

// Unload
function unloadCurrent(){
  currentPdfId = null;
  currentPdfDoc = null;
  currentPage = 1;
  totalPages = 0;
  pageTextSentences = [];
  currentSentenceIdx = 0;
  textContent.innerHTML = '';
  renderPdfList();
  updatePageInfo();
  updateProgressUi();
}

// Navegación páginas
prevPageBtn.addEventListener('click', () => {
  if (!currentPdfDoc) return;
  if (currentPage <= 1) return;
  currentPage--;
  currentSentenceIdx = 0;
  renderPage(currentPage);
  saveProgress();
});
nextPageBtn.addEventListener('click', () => {
  if (!currentPdfDoc) return;
  if (currentPage >= totalPages) return;
  currentPage++;
  currentSentenceIdx = 0;
  renderPage(currentPage);
  saveProgress();
});

function updatePageInfo(){
  pageInfo.textContent = `${currentPage} / ${totalPages || '—'}`;
}

// Renderizar página: extraer texto y dividir en frases
async function renderPage(pageNum){
  textContent.innerHTML = 'Cargando página…';
  const page = await currentPdfDoc.getPage(pageNum);
  const textContentObj = await page.getTextContent();
  // textContentObj.items contiene bloques; concatenamos en un texto 'plano'
  const fullText = textContentObj.items.map(i => i.str).join(' ');
  // Dividir en oraciones simples por punto, ? o !, preservando separadores
  const sentences = fullText.split(/(?<=[.?!])\s+/).filter(s=>s.trim().length);
  pageTextSentences = sentences;

  // render como spans (cada palabra en span)
  textContent.innerHTML = '';
  sentences.forEach((sent, sIdx) => {
    const spanSent = document.createElement('div');
    spanSent.className = 'sentence';
    spanSent.dataset.sidx = sIdx;

    // cada palabra envuelta para poder tachar
    const words = sent.split(/\s+/);
    words.forEach((w, wIdx) => {
      const wspan = document.createElement('span');
      wspan.className = 'word';
      wspan.dataset.widx = wIdx;
      wspan.dataset.sidx = sIdx;
      wspan.textContent = w + (wIdx < words.length - 1 ? ' ' : '');
      // evento tachado toggle
      wspan.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        toggleTachado(sIdx, wIdx, wspan);
      });
      spanSent.appendChild(wspan);
    });

    // si existe comentario en esta oración / palabra, mostrar ícono (cargado de meta)
    // click en la oración abre modal de comentario para la selección activa
    spanSent.addEventListener('dblclick', (ev) => {
      // seleccionar texto => abrir modal
      const sel = window.getSelection().toString().trim();
      openCommentModal(pageNum, sIdx, sel || spanSent.textContent.trim());
    });

    textContent.appendChild(spanSent);
  });

  // aplicar tachados y comentarios guardados desde meta
  const item = await getPdf(currentPdfId);
  const meta = item.meta || {};
  if (meta.tachados){
    for (const key in meta.tachados){
      // key form "p-s-w" (page-sidx-widx)
      if (!key.startsWith(`${pageNum}-`)) continue;
      const parts = key.split('-');
      const s = parts[1], w = parts[2];
      const sel = textContent.querySelector(`.word[data-sidx="${s}"][data-widx="${w}"]`);
      if (sel) sel.classList.add('tachado');
    }
  }
  if (meta.comments){
    for (const ckey in meta.comments){
      if (!ckey.startsWith(`${pageNum}-`)) continue;
      const c = meta.comments[ckey]; // {sentenceIdx, text, stars}
      // find sentence element
      const sEl = textContent.querySelector(`.sentence[data-sidx="${c.sentenceIdx}"]`);
      if (sEl){
        const ico = document.createElement('span');
        ico.className = 'comment-ico';
        ico.textContent = '★';
        ico.title = `${c.stars}★ — ${c.text}`;
        ico.addEventListener('click', (ev) => {
          ev.stopPropagation();
          alert(`Comentario (${c.stars}★):\n\n${c.text}`);
        });
        sEl.appendChild(ico);
      }
    }
  }

  updatePageInfo();
  // highlight current sentence if returning progress
  currentSentenceIdx = (item.meta && item.meta.page === pageNum) ? (item.meta.sentence || 0) : 0;
  highlightCurrentSentence();
  updateProgressUi();
}

// Tachar palabra toggle
async function toggleTachado(sIdx, wIdx, el){
  const key = `${currentPage}-${sIdx}-${wIdx}`;
  const item = await getPdf(currentPdfId);
  if (!item) return;
  const meta = item.meta || {};
  meta.tachados = meta.tachados || {};
  if (el.classList.contains('tachado')){
    delete meta.tachados[key];
    el.classList.remove('tachado');
  } else {
    meta.tachados[key] = true;
    el.classList.add('tachado');
  }
  await updateMeta(currentPdfId, { tachados: meta.tachados });
}

// Comentarios modal
let pendingComment = null;
function openCommentModal(pageNum, sentenceIdx, contextText){
  pendingComment = { page: pageNum, sentenceIdx };
  commentContext.textContent = `Contexto: "${contextText.slice(0,120)}"`;
  commentText.value = '';
  commentStars.value = '3';
  commentModal.classList.remove('hidden');
}
cancelCommentBtn.addEventListener('click', () => {
  commentModal.classList.add('hidden');
  pendingComment = null;
});
saveCommentBtn.addEventListener('click', async () => {
  if (!pendingComment) return;
  const txt = commentText.value.trim();
  const stars = parseInt(commentStars.value,10) || 3;
  if (!txt) return alert('Escriba un comentario.');
  const key = `${pendingComment.page}-${pendingComment.sentenceIdx}-${Date.now()}`;
  const item = await getPdf(currentPdfId);
  const meta = item.meta || {};
  meta.comments = meta.comments || {};
  meta.comments[key] = { sentenceIdx: pendingComment.sentenceIdx, text: txt, stars };
  await updateMeta(currentPdfId, { comments: meta.comments });
  commentModal.classList.add('hidden');
  // re-render page to show icon
  renderPage(currentPage);
});

// READING (TTS) — leemos oración por oración
playBtn.addEventListener('click', async () => {
  if (!currentPdfId) return alert('Abre un PDF primero.');
  if (!pageTextSentences.length) return alert('Carga una página primero.');
  userVolume = parseFloat(volumeEl.value);
  userRate = parseFloat(rateEl.value);

  if (playing && utterance && speechSynthesis.paused) {
    speechSynthesis.resume();
    playing = true;
    return;
  }
  if (playing) return;

  playing = true;
  speakFrom(currentSentenceIdx);
});

pauseBtn.addEventListener('click', () => {
  if (speechSynthesis.speaking) {
    speechSynthesis.pause();
    playing = false;
  }
});

stopBtn.addEventListener('click', () => {
  speechSynthesis.cancel();
  playing = false;
  currentSentenceIdx = 0;
  highlightCurrentSentence();
});

// Función que lee desde un índice de oración en la página
function speakFrom(startIdx){
  if (!pageTextSentences || startIdx >= pageTextSentences.length) {
    // si la página terminó, intentar pasar a siguiente
    if (currentPage < totalPages){
      currentPage++;
      renderPage(currentPage).then(()=> {
        currentSentenceIdx = 0;
        speakFrom(0);
      });
      saveProgress();
    } else {
      playing = false;
      return;
    }
    return;
  }

  const text = pageTextSentences[startIdx];
  utterance = new SpeechSynthesisUtterance(text);
  const vIdx = parseInt(voiceSelect.value || '0', 10);
  if (voices[vIdx]) utterance.voice = voices[vIdx];
  utterance.rate = userRate;
  utterance.volume = userVolume;
  utterance.onstart = () => {
    currentSentenceIdx = startIdx;
    highlightCurrentSentence();
    saveProgress();
  };
  utterance.onend = () => {
    // avanzar a la siguiente
    if (!playing) return;
    speakFrom(startIdx + 1);
  };
  utterance.onerror = (e) => {
    console.error('TTS error',e);
    playing = false;
  };
  speechSynthesis.speak(utterance);
}

// Resaltar la frase actual
function highlightCurrentSentence(){
  const prev = textContent.querySelector('.sentence.current');
  if (prev) prev.classList.remove('current');
  const cur = textContent.querySelector(`.sentence[data-sidx="${currentSentenceIdx}"]`);
  if (cur) {
    cur.classList.add('current');
    // scroll into view si es necesario
    cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

// Guardar progreso actual (page + sentence)
async function saveProgress(){
  if (!currentPdfId) return;
  await updateMeta(currentPdfId, { page: currentPage, sentence: currentSentenceIdx });
  updateProgressUi();
}

// actualizar UI like/dislike
function updateLikeUI(val){
  if (val === 1){
    likeBtn.classList.add('active');
    dislikeBtn.classList.remove('active');
  } else if (val === -1){
    dislikeBtn.classList.add('active');
    likeBtn.classList.remove('active');
  } else {
    likeBtn.classList.remove('active'); dislikeBtn.classList.remove('active');
  }
}

// like/dislike handlers
likeBtn.addEventListener('click', async () => {
  if (!currentPdfId) return;
  const item = await getPdf(currentPdfId);
  const meta = item.meta || {};
  const newVal = (meta.liked === 1) ? 0 : 1;
  await updateMeta(currentPdfId, { liked: newVal });
  updateLikeUI(newVal);
});
dislikeBtn.addEventListener('click', async () => {
  if (!currentPdfId) return;
  const item = await getPdf(currentPdfId);
  const meta = item.meta || {};
  const newVal = (meta.liked === -1) ? 0 : -1;
  await updateMeta(currentPdfId, { liked: newVal });
  updateLikeUI(newVal);
});

// Actualiza la barra de progreso (porcentaje del libro)
async function updateProgressUi(){
  if (!currentPdfId) { progressEl.value = 0; progressPct.textContent='0%'; return; }
  const item = await getPdf(currentPdfId);
  const meta = item.meta || {};
  const page = meta.page || 1;
  // porcentaje por páginas aproximado
  const pct = Math.round((page / totalPages) * 100);
  progressEl.value = pct;
  progressPct.textContent = pct + '%';
}

// Al cerrar o cambiar de página guardamos
window.addEventListener('beforeunload', () => {
  try { saveProgress(); } catch(e){}
});

// Al cambiar la selección de voz/params
voiceSelect.addEventListener('change', () => {});
rateEl.addEventListener('change', () => {});
volumeEl.addEventListener('change', () => {});

// Auto-guardar progreso cada 5s si está leyendo
setInterval(() => {
  if (currentPdfId && playing) saveProgress();
}, 5000);

// Inicial: desactivar botones si no hay pdf
renderPdfList();
