import type { ParsedScript } from '@voice-prompter/engine';

/** Fraction of the viewport height where the next word is kept. */
const READING_LINE = 0.35;

interface WordSpan {
  el: HTMLElement;
  /** First spoken-word index belonging to this display token (inclusive). */
  start: number;
  /** Past-the-end spoken-word index belonging to this display token (exclusive). */
  end: number;
}

/** Renders the script and keeps the next word to read at the reading line. */
export class PrompterView {
  private words: WordSpan[] = [];
  private spokenToWord: number[] = [];
  private pos = 0;

  constructor(
    private readonly viewport: HTMLElement,
    private readonly content: HTMLElement,
    onSeek: (spokenIndex: number) => void,
  ) {
    content.addEventListener('click', (event) => {
      const word = (event.target as HTMLElement).closest<HTMLElement>('[data-i]');
      if (word?.dataset.i !== undefined) onSeek(Number(word.dataset.i));
    });
  }

  render(script: ParsedScript): void {
    this.content.textContent = '';
    this.words = [];
    this.spokenToWord = [];
    const fragment = document.createDocumentFragment();
    for (const token of script.tokens) {
      if (token.kind === 'break') {
        fragment.append(document.createElement('br'));
        continue;
      }
      const span = document.createElement('span');
      span.textContent = token.text;
      if (token.kind === 'word') {
        span.className = 'w';
        span.dataset.i = String(token.spokenIndex);
        const wordIdx = this.words.length;
        const end = token.spokenIndex + token.spokenLength;
        this.words.push({ el: span, start: token.spokenIndex, end });
        for (let s = token.spokenIndex; s < end; s++) {
          this.spokenToWord[s] = wordIdx;
        }
      } else {
        span.className = token.kind === 'cue' ? 'cue' : 'sym';
      }
      fragment.append(span, document.createTextNode(' '));
    }
    this.content.append(fragment);
    this.pos = 0;
    this.paint(0, true);
    this.scroll(true);
  }

  /** `position` is the spoken-word index of the next word to read. */
  setPosition(position: number, instant = false): void {
    if (position === this.pos && !instant) return;
    this.paint(position, instant);
    this.scroll(instant);
  }

  /** Re-anchor after a size change. */
  refresh(): void {
    this.scroll(true);
  }

  private wordIndexFor(spokenIndex: number): number {
    if (this.words.length === 0) return 0;
    if (spokenIndex <= 0) return 0;
    if (spokenIndex >= this.spokenToWord.length) return this.words.length - 1;
    return this.spokenToWord[spokenIndex] ?? this.words.length - 1;
  }

  private paint(position: number, full: boolean): void {
    if (this.words.length === 0) {
      this.pos = position;
      return;
    }
    const prevWord = this.wordIndexFor(this.pos);
    const nextWord = this.wordIndexFor(position);
    const from = full ? 0 : Math.max(0, Math.min(prevWord, nextWord) - 1);
    const to = full ? this.words.length - 1 : Math.min(this.words.length - 1, Math.max(prevWord, nextWord) + 1);
    for (let i = from; i <= to; i++) {
      const word = this.words[i];
      if (!word) continue;
      word.el.classList.toggle('read', word.end <= position);
      word.el.classList.toggle('next', word.start <= position && position < word.end);
    }
    this.pos = position;
  }

  private scroll(instant: boolean): void {
    const target = this.words[this.wordIndexFor(this.pos)]?.el;
    if (!target) return;
    const offset = Math.max(0, target.offsetTop - this.viewport.clientHeight * READING_LINE);
    this.content.style.transition = instant ? 'none' : '';
    this.content.style.transform = `translateY(${-offset}px)`;
    if (instant) void this.content.offsetHeight; // flush so the next change animates again
  }
}
