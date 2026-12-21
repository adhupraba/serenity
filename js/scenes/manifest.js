export const HUB = Object.freeze({
  id: 'hub', title: 'Serenity', line: 'a place to linger',
  hue: '#E8C9A0', veil: ['#0E1626', '#263A5C'],
});

export const STOPS = Object.freeze([
  { id: 'stillwater', title: 'Stillwater', line: 'a pond that holds the evening', hue: '#8FA6C4', veil: ['#EFE2D8', '#C9D3E3'], timeOfDay: true, module: './stillwater.js', bed: 'pond', audio: { src: './audio/stillwater.mp3', title: null, artist: null, license: null, source: null } },
  { id: 'cloudfield', title: 'Cloudfield', line: 'the sky, breathing slowly', hue: '#E9BFA8', veil: ['#F4DFD2', '#CDBFDF'], timeOfDay: false, module: './cloudfield.js', bed: 'air', audio: { src: './audio/cloudfield.mp3', title: null, artist: null, license: null, source: null } },
  { id: 'hush', title: 'Hush', line: 'a small fire under an enormous night', hue: '#F2C48D', veil: ['#0E1626', '#22355A'], timeOfDay: false, module: './hush.js', bed: 'ember', audio: { src: './audio/hush.mp3', title: null, artist: null, license: null, source: null } },
  { id: 'quietgarden', title: 'The Quiet Garden', line: 'sand, stone, and slow wind', hue: '#C9A27E', veil: ['#F3E7D3', '#C9D3BA'], timeOfDay: false, module: './quietgarden.js', bed: 'wind', audio: { src: './audio/quietgarden.mp3', title: null, artist: null, license: null, source: null } },
  { id: 'silentink', title: 'Silent Ink', line: 'colour thinking out loud', hue: '#8FB3B8', veil: ['#EFE9DC', '#7C93AE'], timeOfDay: false, module: './silentink.js', bed: 'bell', audio: { src: './audio/silentink.mp3', title: null, artist: null, license: null, source: null } },
]);

export function getStop(id) {
  return STOPS.find((stop) => stop.id === id) ?? null;
}

export function stopIndex(id) {
  return STOPS.findIndex((stop) => stop.id === id);
}

export function nextStop(id) {
  return STOPS[(stopIndex(id) + 1) % STOPS.length];
}
