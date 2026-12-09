const toggle = document.querySelector('.menu-toggle');
const nav = document.querySelector('.nav');
const introScreen = document.getElementById('intro-screen');

introScreen?.addEventListener('animationend', () => introScreen.remove(), { once: true });

const revealItems = [...document.querySelectorAll('.section, .callout, .flavor-marquee')];
revealItems.forEach((item) => item.classList.add('reveal-ready'));
if ('IntersectionObserver' in window) {
  const revealObserver = new IntersectionObserver((entries, observer) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  revealItems.forEach((item) => revealObserver.observe(item));
} else {
  revealItems.forEach((item) => item.classList.add('is-visible'));
}

function setMenuOpen(open) {
  nav?.classList.toggle('open', open);
  toggle?.setAttribute('aria-expanded', String(open));
  toggle?.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
}

toggle?.addEventListener('click', () => {
  setMenuOpen(toggle.getAttribute('aria-expanded') !== 'true');
});

nav?.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => setMenuOpen(false));
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && nav?.classList.contains('open')) {
    setMenuOpen(false);
    toggle?.focus();
  }
});

const tabs = [...document.querySelectorAll('.tab')];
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

const menuDialog = document.getElementById('menu-dialog');
const dialogImage = document.getElementById('dialog-menu-image');
document.querySelectorAll('[data-menu-image]').forEach((button) => {
  button.addEventListener('click', () => {
    const image = button.querySelector('img');
    if (!image || !menuDialog || !dialogImage) return;
    dialogImage.src = image.currentSrc || image.src;
    dialogImage.alt = image.alt;
    menuDialog.showModal();
  });
});
document.querySelector('[data-dialog-close]')?.addEventListener('click', () => menuDialog?.close());
menuDialog?.addEventListener('click', (event) => {
  if (event.target === menuDialog) menuDialog.close();
});
menuDialog?.addEventListener('close', () => {
  if (dialogImage) dialogImage.removeAttribute('src');
});

const soundButton = document.getElementById('sound-button');
const soundStatus = document.getElementById('sound-status');
let grillSound = null;
if (typeof Howl !== 'undefined') {
  grillSound = new Howl({
    src: ['assets/frying-pan-sizzle.mp3'],
    sprite: { shortSizzle: [0, 2900] },
    volume: 0.48,
    preload: false,
    onplay: () => {
      soundButton?.classList.add('sound-playing');
      if (soundStatus) soundStatus.textContent = 'La parrilla ya está sonando';
    },
    onend: () => {
      soundButton?.classList.remove('sound-playing');
      if (soundStatus) soundStatus.textContent = 'Buen provecho';
    },
    onloaderror: () => {
      if (soundStatus) soundStatus.textContent = 'No se pudo cargar el sonido';
    },
    onplayerror: () => {
      if (soundStatus) soundStatus.textContent = 'Toca de nuevo para escuchar el sonido';
    },
  });
}
soundButton?.addEventListener('click', () => {
  if (!grillSound) {
    if (soundStatus) soundStatus.textContent = 'El sonido no está disponible';
    return;
  }
  grillSound.stop();
  grillSound.play('shortSizzle');
});

const year = document.getElementById('year');
if (year) year.textContent = new Date().getFullYear();
