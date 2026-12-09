document.documentElement.classList.add('js-ready');

// Let the saloon doors finish their entrance, then remove the overlay.
const intro = document.getElementById('saloon-intro');
if (intro) {
  const removeIntro = () => intro.remove();
  intro.addEventListener('animationend', removeIntro, { once: true });
  window.setTimeout(removeIntro, 2800);
}

// Reveal sections as they enter the viewport.
const revealItems = [...document.querySelectorAll('[data-reveal]')];
if ('IntersectionObserver' in window) {
  const revealObserver = new IntersectionObserver((entries, observer) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.14, rootMargin: '0px 0px -36px 0px' });
  revealItems.forEach((item) => revealObserver.observe(item));
} else {
  revealItems.forEach((item) => item.classList.add('is-visible'));
}

// Mobile saloon navigation.
const menuToggle = document.querySelector('.menu-toggle');
const nav = document.querySelector('.nav');
function setMenuOpen(open) {
  nav?.classList.toggle('is-open', open);
  menuToggle?.setAttribute('aria-expanded', String(open));
  menuToggle?.setAttribute('aria-label', open ? 'Cerrar menú de navegación' : 'Abrir menú de navegación');
}
menuToggle?.addEventListener('click', () => {
  setMenuOpen(menuToggle.getAttribute('aria-expanded') !== 'true');
});
nav?.querySelectorAll('a').forEach((link) => link.addEventListener('click', () => setMenuOpen(false)));

// Menu pages work with both pointer and keyboard navigation.
const tabs = [...document.querySelectorAll('.menu-tab')];
const pages = [...document.querySelectorAll('.menu-page')];
function selectPage(tab, moveFocus = false) {
  const selectedPage = tab.dataset.page;
  tabs.forEach((item) => {
    const active = item === tab;
    item.classList.toggle('active', active);
    item.setAttribute('aria-selected', String(active));
    item.tabIndex = active ? 0 : -1;
  });
  pages.forEach((page) => {
    const active = page.id === `menu-page-${selectedPage}`;
    page.hidden = !active;
    page.classList.toggle('active', active);
  });
  if (moveFocus) tab.focus();
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectPage(tab));
  tab.addEventListener('keydown', (event) => {
    let nextIndex;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex !== undefined) {
      event.preventDefault();
      selectPage(tabs[nextIndex], true);
    }
  });
});

// Enlarge carta pages in an accessible custom lightbox.
const menuDialog = document.getElementById('menu-dialog');
const dialogImage = document.getElementById('dialog-menu-image');
let dialogReturnFocus = null;
function closeMenuDialog() {
  if (!menuDialog || menuDialog.hidden) return;
  menuDialog.hidden = true;
  dialogImage?.removeAttribute('src');
  dialogReturnFocus?.focus();
}
document.querySelectorAll('[data-menu-image]').forEach((button) => {
  button.addEventListener('click', () => {
    const image = button.querySelector('img');
    if (!image || !menuDialog || !dialogImage) return;
    dialogReturnFocus = button;
    dialogImage.src = image.currentSrc || image.src;
    dialogImage.alt = image.alt;
    menuDialog.hidden = false;
    document.querySelector('[data-dialog-close]')?.focus();
  });
});
document.querySelector('[data-dialog-close]')?.addEventListener('click', closeMenuDialog);
menuDialog?.addEventListener('click', (event) => {
  if (event.target === menuDialog) closeMenuDialog();
});

// Background music: request autoplay on arrival, then retry on the first visit interaction
// if the browser requires a user gesture. The visible buttons always let the visitor pause it.
const music = document.getElementById('saloon-music');
const musicButtons = [document.getElementById('music-toggle'), document.getElementById('sound-float')].filter(Boolean);
let musicPausedByVisitor = false;
let autoplayTried = false;
function renderMusicState(playing) {
  musicButtons.forEach((button) => {
    button.setAttribute('aria-pressed', String(playing));
    const label = playing ? 'Pausar música western' : 'Activar música western';
    button.setAttribute('aria-label', label);
    if (button.id === 'music-toggle') {
      const text = button.querySelector('.music-label');
      if (text) text.textContent = playing ? 'PAUSAR MÚSICA' : 'ACTIVAR MÚSICA';
    }
    if (button.id === 'sound-float') button.title = label;
  });
}
async function startMusic() {
  if (!music) return;
  music.volume = 0.27;
  try {
    await music.play();
    renderMusicState(true);
  } catch (_error) {
    renderMusicState(false);
  }
}
if (music) {
  music.addEventListener('play', () => renderMusicState(true));
  music.addEventListener('pause', () => renderMusicState(false));
  autoplayTried = true;
  startMusic();
}
musicButtons.forEach((button) => {
  button.addEventListener('click', async () => {
    if (!music) return;
    if (music.paused) {
      musicPausedByVisitor = false;
      await startMusic();
    } else {
      musicPausedByVisitor = true;
      music.pause();
    }
  });
});

// Short licensed sound cues for the site's controls and calls to action.
const audioEffects = {};
if (typeof Howl !== 'undefined') {
  audioEffects.click = new Howl({ src: ['assets/button-click.mp3'], sprite: { cue: [0, 120] }, volume: 0.18, preload: true });
  audioEffects.bell = new Howl({ src: ['assets/saloon-bell.mp3'], sprite: { cue: [0, 950] }, volume: 0.34, preload: true });
  audioEffects.sizzle = new Howl({ src: ['assets/frying-pan-sizzle.mp3'], sprite: { cue: [0, 2900] }, volume: 0.48, preload: true });
}
const sizzleButton = document.getElementById('sizzle-button');
const sizzleStatus = document.getElementById('sizzle-status');
sizzleButton?.addEventListener('click', () => {
  if (!audioEffects.sizzle) {
    if (sizzleStatus) sizzleStatus.textContent = 'El sonido no está disponible';
    return;
  }
  audioEffects.sizzle.stop();
  audioEffects.sizzle.play('cue');
  sizzleButton.classList.add('is-playing');
  if (sizzleStatus) sizzleStatus.textContent = 'La parrilla ya está sonando';
});
audioEffects.sizzle?.on('end', () => {
  sizzleButton?.classList.remove('is-playing');
  if (sizzleStatus) sizzleStatus.textContent = 'Buen provecho';
});

document.addEventListener('click', (event) => {
  const control = event.target.closest('button, a.btn, .nav a, .header-order, .social-links a, .text-arrow, .footer-bottom a');
  if (!control) return;
  if (control.id !== 'sizzle-button') {
    const cue = control.dataset.sound === 'bell' ? audioEffects.bell : audioEffects.click;
    cue?.play('cue');
  }
  // A real tap/click unlocks playback when an autoplay policy blocked page load.
  if (music?.paused && !musicPausedByVisitor && control.id !== 'music-toggle' && control.id !== 'sound-float') {
    if (!autoplayTried || music.paused) startMusic();
    autoplayTried = true;
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (menuDialog && !menuDialog.hidden) closeMenuDialog();
    if (nav?.classList.contains('is-open')) {
      setMenuOpen(false);
      menuToggle?.focus();
    }
  }
});

const year = document.getElementById('year');
if (year) year.textContent = new Date().getFullYear();
