// The turn-taking of a spoken conversation: when the user has finished
// talking, when they start talking over the reply, and which part of a reply
// that is still being written can be read out already. No I/O here.

/** Silence after the last word before it counts as the user's turn ending. */
const PAUSE_MS = 1400;
/** After "and", a comma or a hesitation, more is probably coming. */
const PAUSE_UNFINISHED_MS = 2600;

const UNFINISHED = /(?:[,:;–-]|\b(?:and|or|but|so|because|then|with|the|a|an|to|of|for|if|when|that|like|um+|uh+|er+|et|ou|mais|und|oder|y|o|pero))\s*$/i;

export function pauseAfter(text: string): number {
  return UNFINISHED.test(text) ? PAUSE_UNFINISHED_MS : PAUSE_MS;
}

/** Whether the whole utterance asks to end the conversation. */
export function endsConversation(text: string): boolean {
  return /^(?:ok(?:ay)?|thanks|thank you)?[\s,.]*(?:stop listening|end (?:the )?(?:conversation|call)|hang up|good ?bye|bye(?: bye)?)[\s.!]*$/i.test(text.trim());
}

const openFence = (text: string) => (text.match(/^\s*(?:```|~~~)/gm)?.length ?? 0) % 2 === 1;

/**
 * The part of a growing reply that is ready to be read after `from`: whole
 * sentences, never the inside of a code block that is still open.
 */
export function nextToSay(markdown: string, from: number, done: boolean): { text: string; next: number } {
  const rest = markdown.slice(from);
  if (done) return { text: rest, next: markdown.length };
  let cut = 0;
  for (const m of rest.matchAll(/[.!?…]["'”’)*_`]*\s|\n/g)) {
    const at = (m.index ?? 0) + m[0].length;
    if (!openFence(rest.slice(0, at))) cut = at;
  }
  return { text: rest.slice(0, cut), next: from + cut };
}

/**
 * Tells speech from background noise by loudness. The noise level is learnt
 * while nobody speaks, so a fan or the reply coming out of the speakers
 * raises the bar instead of setting it off.
 */
export class SpeechGate {
  private floor = 0;
  private learnt = 0;
  private loudSince = 0;
  private lastLoud = 0;
  private talking = false;

  /** `overNoise`: the user is talking already, over noise this loud. */
  constructor(private readonly o: { startMs: number; endMs: number; ratio: number; min: number; learnMs?: number; overNoise?: number | null }) {
    if (typeof o.overNoise === "number") {
      this.talking = true;
      this.floor = o.overNoise;
    }
  }

  get noise(): number {
    return this.floor;
  }

  /** One loudness reading (RMS, 0 to 1) at `now` milliseconds. */
  feed(level: number, now: number): "start" | "end" | null {
    if (!this.learnt) {
      this.learnt = now;
      if (this.talking) this.lastLoud = now;
      else this.floor = level;
    }
    const learning = now - this.learnt < (this.o.learnMs ?? 0);
    const loud = !learning && level > Math.max(this.o.min, this.floor * this.o.ratio);
    if (learning) this.floor = Math.max(this.floor, level);
    // Falls quickly, rises slowly, and not at all from the user's own voice.
    else if (level < this.floor) this.floor += (level - this.floor) * 0.2;
    else if (!this.talking && !loud) this.floor += (level - this.floor) * 0.05;

    if (loud) {
      this.lastLoud = now;
      this.loudSince ||= now;
      if (!this.talking && now - this.loudSince >= this.o.startMs) {
        this.talking = true;
        return "start";
      }
      return null;
    }
    // A gap between two syllables is not a pause.
    if (now - this.lastLoud > 180) this.loudSince = 0;
    if (this.talking && now - this.lastLoud >= this.o.endMs) {
      this.talking = false;
      return "end";
    }
    return null;
  }
}

/** Hears the end of an utterance while recording. */
export const utteranceGate = (overNoise?: number | null) => new SpeechGate({ startMs: 120, endMs: PAUSE_MS, ratio: 2.5, min: 0.012, overNoise });
/** Hears the user talk over a reply: longer and louder, as the speakers are on. */
export const interruptGate = () => new SpeechGate({ startMs: 260, endMs: PAUSE_MS, ratio: 3, min: 0.03, learnMs: 700 });
