import { sample } from './logic.js';

const SLOTS = 36;
const STEP = 360 / SLOTS;
const HALF_VIEW = 9; // slots each side of the top that can be on screen

let audio;
function click() {
  audio ??= new AudioContext();
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = 'triangle';
  osc.frequency.value = 900;
  gain.gain.setValueAtTime(0.12, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.04);
  osc.connect(gain).connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime + 0.05);
}

export class Wheel {
  top = 0; // slot under the pointer
  angle = 0;

  constructor(root) {
    this.root = root;
    this.cards = Array.from({ length: SLOTS }, (_, i) => {
      const card = document.createElement('div');
      card.className = 'card';
      card.style.setProperty('--at', `${i * STEP}deg`);
      root.append(card);
      return card;
    });
  }

  #put(slot, game) {
    const card = this.cards[slot];
    if (card.dataset.id === String(game?.id)) return;
    card.dataset.id = game?.id;
    const name = document.createElement('span');
    name.textContent = game?.name ?? '';
    card.replaceChildren(name);
    if (!game?.cover) return;
    const img = new Image();
    img.alt = '';
    img.onerror = () => img.remove(); // the name underneath stays
    img.src = game.cover;
    card.append(img);
  }

  /** Deals covers from the pool. `hiddenOnly` leaves the ones on screen alone. */
  deal(pool, hiddenOnly = false) {
    const games = sample(pool, SLOTS);
    for (let i = 0; i < SLOTS; i++) {
      const away = Math.min((i - this.top + SLOTS) % SLOTS, (this.top - i + SLOTS) % SLOTS);
      if (!hiddenOnly || away > HALF_VIEW) this.#put(i, games[i % games.length]);
    }
    this.root.classList.remove('landed');
  }

  show(game) {
    this.#put(this.top, game);
    this.#land();
  }

  #land() {
    this.cards.forEach((c, i) => c.classList.toggle('winner', i === this.top));
    this.root.classList.add('landed');
  }

  /** Turns until `winner` is under the pointer. The winner is already decided: the wheel only shows it. */
  async spin(pool, winner, sound) {
    this.deal(pool, true);
    const slot = (this.top + SLOTS / 2) % SLOTS;
    this.#put(slot, winner);
    const from = this.angle;
    const to = from - 360 * 4 - 180;
    this.angle = to;
    this.top = slot;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.anim = this.root.animate(
      [{ transform: `rotate(${from}deg)` }, { transform: `rotate(${to}deg)` }],
      { duration: still ? 0 : 5500, easing: 'cubic-bezier(.12,.6,.08,1)', fill: 'forwards' },
    );
    let last = 0;
    const tick = () => {
      const { progress } = this.anim?.effect.getComputedTiming() ?? {};
      if (progress == null || progress === 1) return;
      const passed = Math.floor((progress * (from - to)) / STEP + 0.5);
      if (passed !== last && sound) click();
      last = passed;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    await this.anim.finished;
    this.root.style.transform = `rotate(${to}deg)`;
    this.anim.cancel();
    this.anim = null;
    this.#land();
  }

  stop() {
    this.anim?.finish();
  }
}
