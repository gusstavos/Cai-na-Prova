const CHARS = "abcdefghijklmnopqrstuvwxyz";

function randomSegment(len: number): string {
  let s = "";
  for (let i = 0; i < len; i++) {
    s += CHARS[Math.floor(Math.random() * CHARS.length)];
  }
  return s;
}

export function generateMeetLink(): string {
  const a = randomSegment(3);
  const b = randomSegment(4);
  const c = randomSegment(3);
  return `https://meet.google.com/${a}-${b}-${c}`;
}
