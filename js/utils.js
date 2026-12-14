export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function formatMinutes(totalMins) {
  const safe = Math.max(0, Math.round(Number(totalMins) || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function isLabUnit(unit) {
  if (!unit) return false;
  if (unit.unitType === "lab" || unit.unitType === "project") return true;
  const lower = String(unit.title || "").trim().toLowerCase();
  return lower.startsWith("exercise -") || lower.startsWith("case study -");
}

export function isProjectUnit(unit) {
  return Boolean(unit && unit.unitType === "project");
}

export function isAssessmentUnit(unit) {
  if (!unit) return false;
  if (unit.unitType === "quiz") return true;
  const lower = String(unit.title || "").trim().toLowerCase();
  return (
    lower === "knowledge check" ||
    lower === "check your knowledge" ||
    lower === "module assessment"
  );
}

export function isReadingUnit(unit) {
  return Boolean(unit && unit.unitType === "reading");
}

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function parseIsoMs(iso) {
  if (!iso || typeof iso !== "string") return NaN;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : NaN;
}

export function generateSalt() {
  const bytes = new Uint8Array(16);
  if (window.crypto && typeof window.crypto.getRandomValues === "function") {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function sha256Fallback(ascii) {
  function rightRotate(value, amount) {
    return (value >>> amount) | (value << (32 - amount));
  }
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = "";
  const words = [];
  const asciiBitLength = ascii.length * 8;
  let hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  ascii += "\x80";
  while ((ascii.length % 64) - 56) ascii += "\x00";
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;
  for (let j = 0; j < words.length;) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const a = hash[0], e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
              (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
              w[i - 7] +
              (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
            0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
      hash.length = 8;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? "0" : "") + b.toString(16);
    }
  }
  return result;
}

export async function hashPassword(password, salt) {
  const payload = `${salt}:${password}`;
  try {
    if (window.crypto && window.crypto.subtle) {
      const data = new TextEncoder().encode(payload);
      const digest = await window.crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    }
  } catch (_) {
    // Fall through to pure-JS SHA-256
  }
  const utf8Bytes = unescape(encodeURIComponent(payload));
  return sha256Fallback(utf8Bytes);
}

export function getCourseIconSvg(icon, sizeClass = "w-5 h-5") {
  switch (icon) {
    case "bar-chart":
      return `
        <svg class="${sizeClass}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="4" y="12" width="3.5" height="8" rx="1.2" fill="#8CC0A6" />
          <rect x="10.25" y="8" width="3.5" height="12" rx="1.2" fill="#CAE1D4" />
          <rect x="16.5" y="4" width="3.5" height="16" rx="1.2" fill="#FFFFFF" />
        </svg>`;
    case "database":
      return `
        <svg class="${sizeClass} text-white" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <ellipse cx="12" cy="6" rx="7" ry="3" />
          <path d="M5 6v6c0 1.66 3.13 3 7 3s7-1.34 7-3V6" />
          <path d="M5 12v6c0 1.66 3.13 3 7 3s7-1.34 7-3v-6" />
        </svg>`;
    case "code":
      return `
        <svg class="${sizeClass} text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5" />
        </svg>`;
    case "sigma":
      return `
        <svg class="${sizeClass} text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M18 5H6l6 7-6 7h12" />
        </svg>`;
    case "cpu":
      return `
        <svg class="${sizeClass} text-white" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="7" y="7" width="10" height="10" rx="2" />
          <path stroke-linecap="round" d="M9 3v4m6-4v4M9 17v4m6-4v4M3 9h4m-4 6h4m10-6h4m-4 6h4" />
        </svg>`;
    case "briefcase":
      return `
        <svg class="${sizeClass} text-white" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M20.25 7.5H3.75a1.5 1.5 0 00-1.5 1.5v9a1.5 1.5 0 001.5 1.5h16.5a1.5 1.5 0 001.5-1.5V9a1.5 1.5 0 00-1.5-1.5z" />
          <path stroke-linecap="round" stroke-linejoin="round" d="M15.75 7.5V5.25A1.5 1.5 0 0014.25 3.75h-4.5a1.5 1.5 0 00-1.5 1.5V7.5" />
        </svg>`;
    default:
      return `
        <svg class="${sizeClass} text-white" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
        </svg>`;
  }
}
