import { describe, expect, it } from 'vitest';
import { noisySpeech, ScriptAligner, TranscriptBuffer, VoiceFollower } from '../src';
import { SCRIPT } from './fixtures';

const words = (text: string) => text.split(/\s+/);

/** Speak `text` into the follower one word at a time and return the final position. */
function speak(follower: VoiceFollower, text: string): number {
  let position = follower.aligner.position;
  for (const w of words(text)) position = follower.handle({ words: [w], final: true }).position;
  return position;
}

/** Position the aligner should report after the reader has just finished saying `phrase`. */
function positionAfter(aligner: ScriptAligner, phrase: string): number {
  const target = words(phrase);
  const spoken = aligner.script.spoken.map((s) => s.norm);
  for (let i = 0; i + target.length <= spoken.length; i++) {
    if (target.every((w, k) => spoken[i + k] === w)) return i + target.length;
  }
  throw new Error(`phrase not in script: ${phrase}`);
}

describe('ScriptAligner', () => {
  it('follows a clean reading from the start', () => {
    const follower = new VoiceFollower(new ScriptAligner(SCRIPT));
    speak(follower, 'good morning everyone and thank you for joining us today');
    expect(follower.aligner.position).toBe(10);
  });

  it('registers the first word or two of the script', () => {
    const follower = new VoiceFollower(new ScriptAligner(SCRIPT));
    follower.handle({ words: ['good'], final: true });
    expect(follower.aligner.position).toBeGreaterThanOrEqual(1);
  });

  it('is idempotent when the same words arrive twice', () => {
    const aligner = new ScriptAligner(SCRIPT);
    aligner.update(['good', 'morning', 'everyone', 'and', 'thank']);
    const first = aligner.position;
    aligner.update(['good', 'morning', 'everyone', 'and', 'thank']);
    expect(aligner.position).toBe(first);
  });

  it('ignores ad-libs between script words', () => {
    const follower = new VoiceFollower(new ScriptAligner(SCRIPT));
    speak(follower, 'good morning everyone and you know thank you for basically joining us today');
    expect(follower.aligner.position).toBe(10);
  });

  it('tolerates recognition errors in individual words', () => {
    const follower = new VoiceFollower(new ScriptAligner(SCRIPT));
    speak(follower, 'good mourning everyone and thank you for joining us today');
    expect(follower.aligner.position).toBe(10);
  });

  it('does not move on unrelated speech', () => {
    const follower = new VoiceFollower(new ScriptAligner(SCRIPT));
    speak(follower, 'good morning everyone and thank you');
    const before = follower.aligner.position;
    speak(follower, 'sorry I need to check whether the microphone is working properly');
    expect(follower.aligner.position).toBe(before);
  });

  it('jumps forward when the presenter skips a section', () => {
    const aligner = new ScriptAligner(SCRIPT);
    const follower = new VoiceFollower(aligner);
    const phrase = 'to sum up renewable energy is no longer a niche option';
    speak(follower, 'good morning everyone and thank you for joining us today');
    speak(follower, phrase);
    expect(aligner.position).toBe(positionAfter(aligner, phrase));
  });

  it('jumps back when the presenter restarts an earlier sentence', () => {
    const aligner = new ScriptAligner(SCRIPT);
    const follower = new VoiceFollower(aligner);
    const sentence = 'our first chart shows the share of renewable energy in the electricity mix';
    speak(follower, 'first the problem electricity demand across the region is growing quickly and most of that demand is still met by coal and gas');
    speak(follower, 'second the opportunity solar generation costs have fallen sharply over the last decade');
    const ahead = aligner.position;
    speak(follower, sentence);
    expect(aligner.position).toBe(positionAfter(aligner, sentence));
    expect(aligner.position).toBeGreaterThan(ahead);

    // Restart the opportunity sentence: a real backward jump.
    const restart = 'solar generation costs have fallen sharply over the last decade';
    speak(follower, restart);
    expect(aligner.position).toBe(positionAfter(aligner, restart));
  });

  it('picks the nearest of two repeated phrases', () => {
    const text = 'the end of the first part. we continue here. the end of the second part. done';
    const aligner = new ScriptAligner(text);
    const follower = new VoiceFollower(aligner);
    speak(follower, 'the end of the first part we continue here the end of the second part');
    // 15 words spoken in total; the next word to read is "done" at index 15, not index 6 or 11.
    expect(aligner.position).toBe(15);
  });

  it('does not treat cue markers as spoken words', () => {
    const aligner = new ScriptAligner('Before. [PAUSE] After the pause we go on.');
    const follower = new VoiceFollower(aligner);
    speak(follower, 'before after the pause');
    expect(aligner.position).toBe(4);
  });

  it('never moves past the end', () => {
    const aligner = new ScriptAligner('one two three');
    aligner.update(['one', 'two', 'three']);
    expect(aligner.finished).toBe(true);
    aligner.update(['one', 'two', 'three', 'four']);
    expect(aligner.position).toBe(3);
  });

  it('supports manual seeking and sentence navigation', () => {
    const aligner = new ScriptAligner('One two. Three four five. Six.');
    aligner.seek(3);
    expect(aligner.prevSentenceStart()).toBe(2);
    expect(aligner.nextSentenceStart()).toBe(5);
    aligner.seek(2);
    expect(aligner.prevSentenceStart()).toBe(0);
    aligner.seek(99);
    expect(aligner.position).toBe(aligner.spokenCount);
  });
});

describe('TranscriptBuffer', () => {
  it('replaces interim hypotheses and keeps finals', () => {
    const buffer = new TranscriptBuffer();
    buffer.push({ words: ['hello'], final: false });
    buffer.push({ words: ['hello', 'wor'], final: false });
    expect(buffer.tail()).toEqual(['hello', 'wor']);
    buffer.push({ words: ['hello', 'world'], final: true });
    buffer.push({ words: ['and'], final: false });
    expect(buffer.tail()).toEqual(['hello', 'world', 'and']);
  });
});

describe('noisy reading simulation', () => {
  const spokenWords = new ScriptAligner(SCRIPT).script.spoken.map((s) => s.norm);

  for (const seed of [1, 2, 3, 4, 5]) {
    it(`stays in sync through a full script with 10% substitutions, 5% drops, 5% ad-libs (seed ${seed})`, () => {
      const aligner = new ScriptAligner(SCRIPT);
      const follower = new VoiceFollower(aligner);
      const heard = noisySpeech(spokenWords, { seed });

      // Track true progress: the reader is at the script word we are currently speaking.
      let maxError = 0;
      let heardIndex = 0;
      let truth = 0;
      for (const word of heard) {
        follower.handle({ words: [word], final: true });
        heardIndex++;
        truth = Math.min(spokenWords.length, Math.round((heardIndex / heard.length) * spokenWords.length));
        // Ignore the first few words while the window fills.
        if (heardIndex > 6) maxError = Math.max(maxError, Math.abs(aligner.position - truth));
      }
      expect(maxError).toBeLessThanOrEqual(12);
      expect(aligner.position).toBeGreaterThanOrEqual(spokenWords.length - 4);
    });
  }

  it('recovers after the presenter loses their place', () => {
    const aligner = new ScriptAligner(SCRIPT);
    const follower = new VoiceFollower(aligner);
    const heard = noisySpeech(spokenWords, { seed: 7 });
    const half = Math.floor(heard.length / 2);
    for (const w of heard.slice(0, 40)) follower.handle({ words: [w], final: true });
    // Presenter jumps ahead to the middle of the script.
    for (const w of heard.slice(half)) follower.handle({ words: [w], final: true });
    expect(aligner.position).toBeGreaterThanOrEqual(spokenWords.length - 6);
  });
});
