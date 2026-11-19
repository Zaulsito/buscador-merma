// Tablas estándar de codificación EAN-13 (GS1)
export const L_CODES = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
export const G_CODES = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
export const R_CODES = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];

export const PARITIES = [
  "LLLLLL", // 0
  "LLGLGG", // 1
  "LLGGLG", // 2 (Prefijo 24, 20-29 balanzas)
  "LLGGGL", // 3
  "LGLLGG", // 4
  "LGGLLG", // 5
  "LGGGLL", // 6
  "LGLGLG", // 7
  "LGLGGL", // 8
  "LGGLGL"  // 9
];

/**
 * Calcula el Dígito Verificador GS1 Modulo 10 para los primeros 12 dígitos.
 */
export function calcEan13CheckDigit(code12) {
  if (!code12 || code12.length !== 12) return 0;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = parseInt(code12[i], 10);
    if (isNaN(digit)) return 0;
    sum += i % 2 === 0 ? digit * 1 : digit * 3;
  }
  const mod = sum % 10;
  return mod === 0 ? 0 : 10 - mod;
}

/**
 * Genera la secuencia de 95 módulos binarios (0 y 1) para un código EAN-13.
 */
export function buildEan13Modules(code13) {
  if (!code13 || code13.length !== 13) return null;
  const first = parseInt(code13[0], 10);
  if (isNaN(first)) return null;

  const parity = PARITIES[first] || "LLLLLL";
  const modules = [];

  // Guardia Inicial: 101 (3 módulos)
  "101".split("").forEach(b => modules.push({ bit: b === "1", isGuard: true }));

  // 6 Dígitos Izquierdos (posiciones 1 a 6)
  for (let i = 1; i <= 6; i++) {
    const d = parseInt(code13[i], 10);
    if (isNaN(d)) return null;
    const p = parity[i - 1];
    const pattern = p === "L" ? L_CODES[d] : G_CODES[d];
    pattern.split("").forEach(b => modules.push({ bit: b === "1", isGuard: false }));
  }

  // Guardia Central: 01010 (5 módulos)
  "01010".split("").forEach(b => modules.push({ bit: b === "1", isGuard: true }));

  // 6 Dígitos Derechos (posiciones 7 a 12)
  for (let i = 7; i <= 12; i++) {
    const d = parseInt(code13[i], 10);
    if (isNaN(d)) return null;
    const pattern = R_CODES[d];
    pattern.split("").forEach(b => modules.push({ bit: b === "1", isGuard: false }));
  }

  // Guardia Final: 101 (3 módulos)
  "101".split("").forEach(b => modules.push({ bit: b === "1", isGuard: true }));

  return modules; // Exactamente 95 módulos
}

/**
 * Normaliza cualquier entrada de código de barra (11, 12, 13 dígitos o corto)
 * a su estructura EAN-13 estándar (code12 + checkDigit + fullEan13).
 */
export function normalizeEanInput(raw) {
  if (!raw && raw !== 0) {
    return { code12: "", checkDigit: 0, expectedCheckDigit: 0, fullEan13: "", isValido: false, formato: "Vacío" };
  }
  const clean = String(raw).replace(/\D/g, "");
  if (!clean) {
    return { code12: "", checkDigit: 0, expectedCheckDigit: 0, fullEan13: "", isValido: false, formato: "Vacío" };
  }

  // Caso 1: 13 dígitos (EAN-13 completo estándar)
  if (clean.length === 13) {
    const code12 = clean.slice(0, 12);
    const expectedCd = calcEan13CheckDigit(code12);
    const actualCd = parseInt(clean[12], 10);
    return {
      code12,
      checkDigit: actualCd,
      expectedCheckDigit: expectedCd,
      fullEan13: clean,
      isValido: expectedCd === actualCd,
      formato: "EAN-13"
    };
  }

  // Caso 2: 12 dígitos (UPC-A estándar o 12 dígitos sin check digit)
  if (clean.length === 12) {
    // Si ya es un UPC-A válido de 12 dígitos con su check digit al final:
    const candidate12 = "0" + clean.slice(0, 11);
    const upcCd = calcEan13CheckDigit(candidate12);
    const lastDigit = parseInt(clean[11], 10);
    if (upcCd === lastDigit) {
      return {
        code12: candidate12,
        checkDigit: lastDigit,
        expectedCheckDigit: upcCd,
        fullEan13: candidate12 + String(lastDigit),
        isValido: true,
        formato: "UPC-A / EAN-13"
      };
    }
    // Si no coincide, se asume payload de 12 dígitos y se calcula el 13
    const cd = calcEan13CheckDigit(clean);
    return {
      code12: clean,
      checkDigit: cd,
      expectedCheckDigit: cd,
      fullEan13: clean + String(cd),
      isValido: true,
      formato: "EAN-13"
    };
  }

  // Caso 3: 11 dígitos (UPC-A sin el 0 inicial, ej: 80432402719)
  if (clean.length === 11) {
    const candidate12 = "00" + clean.slice(0, 10);
    const expectedCd = calcEan13CheckDigit(candidate12);
    const lastDigit = parseInt(clean[10], 10);
    if (expectedCd === lastDigit) {
      return {
        code12: candidate12,
        checkDigit: lastDigit,
        expectedCheckDigit: expectedCd,
        fullEan13: candidate12 + String(lastDigit),
        isValido: true,
        formato: "UPC / EAN-13"
      };
    }
    const code12 = clean.padStart(12, "0");
    const cd = calcEan13CheckDigit(code12);
    return {
      code12,
      checkDigit: cd,
      expectedCheckDigit: cd,
      fullEan13: code12 + String(cd),
      isValido: true,
      formato: "EAN-13"
    };
  }

  // Caso 4: Códigos cortos (PLU o EAN-8)
  const code12 = clean.padStart(12, "0").slice(-12);
  const cd = calcEan13CheckDigit(code12);
  return {
    code12,
    checkDigit: cd,
    expectedCheckDigit: cd,
    fullEan13: code12 + String(cd),
    isValido: true,
    formato: clean.length <= 8 ? "EAN-8 / Corto" : "EAN-13"
  };
}
