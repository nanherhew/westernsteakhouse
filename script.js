document.documentElement.classList.add('js-ready');
const webFonts=document.getElementById('western-type');
if(webFonts)webFonts.media='all';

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

const music = document.getElementById('saloon-music');
const musicButtons = [document.getElementById('music-toggle'), document.getElementById('sound-float')].filter(Boolean);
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

}
musicButtons.forEach((button) => {
  button.addEventListener('click', async () => {
    if (!music) return;
    if (music.paused) {
      await startMusic();
    } else {
      music.pause();
    }
  });
});

// Short licensed sound cues for the site's controls and calls to action.
const audioEffects = {};
if (typeof Howl !== 'undefined') {
  audioEffects.sizzle = new Howl({ src: ['assets/frying-pan-sizzle.mp3'], sprite: { cue: [0, 2900] }, volume: 0.48, preload: false });
}
const sizzleButton = document.getElementById('sizzle-button');
const sizzleStatus = document.getElementById('sizzle-status');
sizzleButton?.addEventListener('click', () => {
  if (!audioEffects.sizzle) {
    if (sizzleStatus) sizzleStatus.textContent = 'El sonido no está disponible';
    return;
  }
  if(audioEffects.sizzle.state()==="unloaded")audioEffects.sizzle.load();
  audioEffects.sizzle.stop();
  audioEffects.sizzle.play('cue');
  sizzleButton.classList.add('is-playing');
  if (sizzleStatus) sizzleStatus.textContent = 'La parrilla ya está sonando';
});
audioEffects.sizzle?.on('end', () => {
  sizzleButton?.classList.remove('is-playing');
  if (sizzleStatus) sizzleStatus.textContent = 'Buen provecho';
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {

    if (nav?.classList.contains('is-open')) {
      setMenuOpen(false);
      menuToggle?.focus();
    }
  }
});

const year = document.getElementById('year');
if (year) year.textContent = new Date().getFullYear();
