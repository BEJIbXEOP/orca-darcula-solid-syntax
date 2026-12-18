// Orca gives custom editors text without a path. Match a compact fingerprint,
// then compare the complete normalized text before selecting an indexed file.
export function normalize(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}

export function fingerprint(text) {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return text.length + ':' + (hash >>> 0)
}
