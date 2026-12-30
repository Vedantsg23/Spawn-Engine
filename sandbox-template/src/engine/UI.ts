export interface OverlayOptions {
  title: string;
  /** Plain text. Line breaks are kept. */
  message?: string;
  /** Without a label the overlay has no button. */
  buttonLabel?: string;
  onAction?: () => void;
}

/** Ignore the button briefly, so a key mashed at the moment of death cannot skip the results. */
const ACTION_DELAY_MS = 350;

/** The HUD: score at the top left, status at the top right, and a centered overlay card. */
export class UI {
  private readonly score: HTMLElement;
  private readonly status: HTMLElement;
  private readonly overlay: HTMLElement;
  private readonly title: HTMLElement;
  private readonly message: HTMLElement;
  private readonly button: HTMLButtonElement;
  private action: (() => void) | undefined;
  private shownAt = 0;

  constructor(root: HTMLElement = UI.findRoot()) {
    this.score = UI.element('div', 'hud-chip hud-score');
    this.status = UI.element('div', 'hud-chip hud-status');
    this.overlay = UI.element('div', 'hud-overlay');
    const card = UI.element('div', 'hud-card');
    this.title = UI.element('h1');
    this.message = UI.element('p');
    this.button = UI.element('button');
    this.button.type = 'button';
    this.button.addEventListener('click', () => {
      if (performance.now() - this.shownAt < ACTION_DELAY_MS) return;
      this.action?.();
    });
    card.append(this.title, this.message, this.button);
    this.overlay.append(card);
    root.replaceChildren(this.score, this.status, this.overlay);
  }

  get isOverlayVisible(): boolean {
    return this.overlay.classList.contains('is-visible');
  }

  setScore(value: number | string, label = 'Score'): void {
    UI.setText(this.score, label ? `${label} ${value}` : String(value));
  }

  /** Short text such as a timer or lives. An empty string hides it. */
  setStatus(text: string): void {
    UI.setText(this.status, text);
  }

  showOverlay({ title, message = '', buttonLabel, onAction }: OverlayOptions): void {
    this.title.textContent = title;
    this.message.textContent = message;
    this.message.hidden = message === '';
    this.button.textContent = buttonLabel ?? '';
    this.button.hidden = !buttonLabel;
    this.action = onAction;
    this.shownAt = performance.now();
    this.overlay.classList.add('is-visible');
    if (buttonLabel) requestAnimationFrame(() => this.button.focus({ preventScroll: true }));
  }

  hideOverlay(): void {
    this.overlay.classList.remove('is-visible');
    this.action = undefined;
    this.button.blur();
  }

  private static findRoot(): HTMLElement {
    const root = document.getElementById('hud');
    if (!root) throw new Error('UI needs an element with id "hud" in index.html');
    return root;
  }

  private static element<K extends keyof HTMLElementTagNameMap>(tag: K, className = ''): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    node.className = className;
    return node;
  }

  private static setText(node: HTMLElement, text: string): void {
    if (node.textContent !== text) node.textContent = text;
  }
}
