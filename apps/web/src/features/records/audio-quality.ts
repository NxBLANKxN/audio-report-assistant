export const audioQualities = [
  { bitsPerSecond: 128000, label: '標準 · 128 kbps' },
  { bitsPerSecond: 192000, label: '高音質 · 192 kbps' },
] as const

export type AudioBitrate = typeof audioQualities[number]['bitsPerSecond']
export const defaultAudioBitrate: AudioBitrate = 192000
