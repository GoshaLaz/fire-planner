import { PLAYBACK_SECONDS } from './config.ts';

/**
 * Bottom timeline: play/pause button + time slider over a simulated fire.
 * Нижній таймлайн: кнопка відтворення/паузи + повзунок часу для змодельованої пожежі.
 */
export class Timeline {
  private readonly playButton: HTMLButtonElement;
  private readonly slider: HTMLInputElement;
  private readonly label: HTMLElement;
  private readonly onTime: () => void;

  /**
   * Current time, min. `Infinity` when no simulation is loaded (show everything).
   * Поточний час, хв. `Infinity`, коли симуляцію не завантажено (показати все).
   */
  private current = Infinity;
  /**
   * Time the last cell catches fire, min.
   * Час, коли загоряється остання клітинка, хв.
   */
  private end = 0;
  private isLoaded = false;
  private playing = false;
  private lastFrame = 0;
  private frameId = 0;

  constructor(playButton: HTMLButtonElement, slider: HTMLInputElement, label: HTMLElement, onTime: () => void) {
    this.playButton = playButton;
    this.slider = slider;
    this.label = label;
    this.onTime = onTime;
    playButton.addEventListener('click', () => (this.playing ? this.pause() : this.play()));
    slider.addEventListener('input', () => {
      this.pause();
      this.setTime(Number(slider.value));
    });
    this.reset();
  }

  get time(): number {
    return this.current;
  }

  get loaded(): boolean {
    return this.isLoaded;
  }

  /**
   * Enables the timeline for a fire that lasts `end` minutes and jumps to the end.
   * Вмикає таймлайн для пожежі тривалістю `end` хвилин і переходить у кінець.
   */
  load(end: number): void {
    this.pause();
    this.isLoaded = true;
    this.end = end;
    this.slider.max = String(end);
    this.slider.disabled = false;
    this.playButton.disabled = false;
    this.setTime(end);
  }

  /**
   * Disables the timeline (no simulation). Does not redraw.
   * Вимикає таймлайн (симуляції немає). Не перемальовує.
   */
  reset(): void {
    this.pause();
    this.isLoaded = false;
    this.current = Infinity;
    this.end = 0;
    this.slider.max = '0';
    this.slider.value = '0';
    this.slider.disabled = true;
    this.playButton.disabled = true;
    this.label.textContent = 'Press Simulate';
  }

  private play(): void {
    if (!this.isLoaded) return;
    if (this.current >= this.end) this.setTime(0);
    this.playing = true;
    this.playButton.textContent = 'Pause';
    this.lastFrame = performance.now();
    this.frameId = requestAnimationFrame((now) => this.tick(now));
  }

  private pause(): void {
    this.playing = false;
    cancelAnimationFrame(this.frameId);
    this.playButton.textContent = 'Play';
  }

  private tick(now: number): void {
    if (!this.playing) return;
    const dt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    const t = this.current + (dt * this.end) / PLAYBACK_SECONDS;
    if (t >= this.end) {
      this.setTime(this.end);
      this.pause();
      return;
    }
    this.setTime(t);
    this.frameId = requestAnimationFrame((n) => this.tick(n));
  }

  private setTime(t: number): void {
    this.current = t;
    this.slider.value = String(t);
    this.label.textContent = `${formatMinutes(t)} / ${formatMinutes(this.end)}`;
    this.onTime();
  }
}

/**
 * 135 -> "2 h 15 min", 45 -> "45 min".
 * Форматує хвилини для інтерфейсу: 135 -> "2 h 15 min", 45 -> "45 min".
 */
export function formatMinutes(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
