// Lab Notes（实验手记）列表渲染、筛选搜索与文章阅读弹窗
// 注意：模块顶层同步挂载 window.noteDialog，确保 site-polish.js 恢复 #/notes/<slug> 时立即可用。
import { findNoteBySlug, labNotes } from './data/notes.js';

const CATEGORY_COLORS = {
  推理部署: '#38bdf8',
  算法工程: '#818cf8',
  边缘部署: '#34d399',
};

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

function noteSearchText(note) {
  const secText = (note.sections || [])
    .map((sec) => {
      const p = (sec.paragraphs || []).join(' ');
      const t = sec.table ? [...sec.table.headers, ...sec.table.rows.flat()].join(' ') : '';
      return `${sec.heading || ''} ${p} ${t}`;
    })
    .join(' ');
  return `${note.title} ${note.summary} ${(note.tags || []).join(' ')} ${secText}`.toLowerCase();
}

const listEl = document.getElementById('notes-list');
const footEl = document.getElementById('notes-foot');
const countEl = document.getElementById('notes-count');
const filterBtns = document.querySelectorAll('#notes-filters .news-filter');
const searchInput = document.getElementById('notes-search');
const searchClear = document.getElementById('notes-search-clear');
const searchWrap = searchInput?.closest('.news-search-wrap');

const modal = document.getElementById('news-modal');
const modalBackdrop = modal?.querySelector('.news-modal-backdrop');
const modalCloseBtn = modal?.querySelector('.news-modal-close');
const modalMeta = document.getElementById('notes-modal-meta');
const modalTitle = document.getElementById('notes-modal-title');
const modalTags = document.getElementById('notes-modal-tags');
const modalBody = document.getElementById('notes-modal-body');
const modalCta = document.getElementById('notes-modal-cta');

const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
const closeDelay = () => (motionPreference.matches ? 0 : 180);

let currentFilter = 'all';
let currentKeyword = '';
let activeNote = null;
let closeTimer = null;

function renderSections(sections) {
  return (sections || [])
    .map((sec) => {
      const paras = (sec.paragraphs || [])
        .map((p) => `<p>${escapeHtml(p)}</p>`)
        .join('');
      const code = sec.code
        ? `<pre class="notes-code"><code>${escapeHtml(sec.code)}</code></pre>`
        : '';
      const table = sec.table
        ? `<div class="notes-table-wrap"><table class="notes-table"><thead><tr>${sec.table.headers
            .map((h) => `<th>${escapeHtml(h)}</th>`)
            .join('')}</tr></thead><tbody>${sec.table.rows
            .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
            .join('')}</tbody></table></div>`
        : '';
      return `<section class="notes-section"><h4>${escapeHtml(sec.heading)}</h4>${paras}${code}${table}</section>`;
    })
    .join('');
}

function renderList() {
  if (!listEl) return;
  if (countEl) {
    countEl.textContent = `${labNotes.length} 篇手记 · 零后端静态直出`;
  }

  const filtered = labNotes.filter((note) => {
    const catOk = currentFilter === 'all' || note.category === currentFilter;
    if (!catOk) return false;
    if (!currentKeyword) return true;
    return noteSearchText(note).includes(currentKeyword);
  });

  if (!filtered.length) {
    const msg =
      currentKeyword && currentFilter !== 'all'
        ? `分类「${currentFilter}」下未找到包含「${currentKeyword}」的手记`
        : currentKeyword
          ? `未找到包含「${currentKeyword}」的手记`
          : '该分类下暂无手记';
    listEl.innerHTML = `<p class="news-no-items">${escapeHtml(msg)}</p>`;
  } else {
    const allowFeatured = currentFilter === 'all' && !currentKeyword;
    listEl.innerHTML = filtered
      .map((note) => {
        const color = CATEGORY_COLORS[note.category] || '#818cf8';
        const isFeatured = allowFeatured && note.featured;
        const tagsHtml = (note.tags || [])
          .map((t) => `<span class="note-tag">${escapeHtml(t)}</span>`)
          .join('');
        return `<article class="note-card${isFeatured ? ' note-card--featured' : ''}" data-slug="${escapeHtml(note.slug)}" tabindex="0" role="button" aria-label="阅读手记：${escapeHtml(note.title)}">
          <div class="note-card-meta">
            <span class="news-cat-tag" style="background:${color}1a;color:${color};border-color:${color}4d">${escapeHtml(note.category)}</span>
            ${isFeatured ? '<span class="note-featured-badge">置顶复盘</span>' : ''}
            <span class="news-time">${escapeHtml(note.date)} · ${escapeHtml(note.readTime)}</span>
          </div>
          <h3 class="note-card-title">${escapeHtml(note.title)}</h3>
          <p class="note-card-summary">${escapeHtml(note.summary)}</p>
          <div class="note-card-foot">
            <div class="note-card-tags">${tagsHtml}</div>
            <span class="note-card-more">阅读复盘 <svg class="ico -arrow-right" viewBox="0 0 24 24"><use href="#i-arrow-right"/></svg></span>
          </div>
        </article>`;
      })
      .join('');
  }

  if (footEl) {
    footEl.textContent =
      filtered.length === labNotes.length
        ? `共 ${labNotes.length} 篇工程手记 · 内容均来自仓库实测与脱敏现场复盘`
        : `显示 ${filtered.length} / ${labNotes.length} 篇工程手记`;
  }
}

function openNoteModal(slug) {
  if (!modal) return;
  const note = findNoteBySlug(slug);
  if (!note) return;

  activeNote = note;
  clearTimeout(closeTimer);
  window.siteNavigation?.record({ panel: 'news', note: note.slug });

  const color = CATEGORY_COLORS[note.category] || '#818cf8';
  if (modalMeta) {
    modalMeta.innerHTML = `
      <span class="news-cat-tag" style="background:${color}1a;color:${color};border-color:${color}4d">${escapeHtml(note.category)}</span>
      <span class="news-source">${escapeHtml(note.date)}</span>
      <span class="news-time">${escapeHtml(note.readTime)}</span>
    `;
  }
  if (modalTitle) modalTitle.textContent = note.title;
  if (modalTags) {
    modalTags.innerHTML = (note.tags || [])
      .map((t) => `<span class="note-tag">${escapeHtml(t)}</span>`)
      .join('');
  }
  if (modalBody) modalBody.innerHTML = renderSections(note.sections);

  if (modalCta) {
    if (note.cta?.route) {
      modalCta.hidden = false;
      modalCta.textContent = `${note.cta.label} ↗`;
      modalCta.onclick = () => {
        const targetRoute = note.cta.route;
        closeNoteModal(true);
        window.siteNavigation?.go(targetRoute);
      };
    } else {
      modalCta.hidden = true;
      modalCta.onclick = null;
    }
  }

  modal.classList.remove('hidden', 'closing');
  modal.setAttribute('aria-hidden', 'false');
  const card = modal.querySelector('.news-modal-card');
  if (card) card.scrollTop = 0;
  document.body.style.overflow = 'hidden';
  window.activateFocusTrap?.(modal);
}

function closeNoteModal(immediate = false) {
  if (!modal || modal.classList.contains('hidden') || modal.classList.contains('closing')) return;
  if (immediate !== true && window.siteNavigation?.closeNote?.()) return;
  clearTimeout(closeTimer);
  window.deactivateFocusTrap?.();
  activeNote = null;
  const finish = () => {
    modal.classList.add('hidden');
    modal.classList.remove('closing');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  };
  if (immediate === true) {
    finish();
  } else {
    modal.classList.add('closing');
    modal.setAttribute('aria-hidden', 'true');
    closeTimer = setTimeout(finish, closeDelay());
  }
}

// 同步暴露弹窗接口供 site-polish.js 在初始 hash 解析时调用
window.noteDialog = { open: openNoteModal, close: closeNoteModal };

if (listEl) {
  listEl.addEventListener('click', (e) => {
    const card = e.target instanceof Element ? e.target.closest('.note-card') : null;
    const slug = card?.getAttribute('data-slug');
    if (slug) openNoteModal(slug);
  });
  listEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target instanceof Element ? e.target.closest('.note-card') : null;
    const slug = card?.getAttribute('data-slug');
    if (!slug) return;
    e.preventDefault();
    openNoteModal(slug);
  });
}

filterBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    filterBtns.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentFilter = btn.getAttribute('data-cat') || 'all';
    renderList();
  });
});

function setKeyword(raw) {
  currentKeyword = String(raw || '').trim().toLowerCase();
  searchWrap?.classList.toggle('has-text', Boolean(currentKeyword));
  renderList();
}

if (searchInput) {
  let composing = false;
  searchInput.addEventListener('compositionstart', () => {
    composing = true;
  });
  searchInput.addEventListener('compositionend', (e) => {
    composing = false;
    setKeyword(e.target.value);
  });
  searchInput.addEventListener('input', (e) => {
    if (!composing) setKeyword(e.target.value);
  });
}

searchClear?.addEventListener('click', () => {
  if (!searchInput) return;
  searchInput.value = '';
  setKeyword('');
  searchInput.focus();
});

modalCloseBtn?.addEventListener('click', () => closeNoteModal());
modalBackdrop?.addEventListener('click', () => closeNoteModal());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modal && !modal.classList.contains('hidden') && activeNote) {
    closeNoteModal();
  }
});

renderList();
