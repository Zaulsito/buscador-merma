import React, { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { useTheme } from "../context/ThemeContext";
import { db } from "../firebase/config";
import { doc, setDoc, onSnapshot, serverTimestamp, collection, addDoc, deleteDoc, updateDoc } from "firebase/firestore";
import toast from "react-hot-toast";
import * as XLSX from "xlsx";
import JSZip from "jszip";
import defaultLayoutData from "../data/supermercado_exact_layout.json";

// Utilidades para exportación OpenXML DrawingML a Excel
const escapeXml = (str) => {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
};

const cleanHex = (colorStr, fallback = "3B82F6") => {
  if (!colorStr) return fallback;
  const hex = String(colorStr).replace("#", "").trim();
  if (hex.length === 6) return hex.toUpperCase();
  if (hex.length === 3) return (hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2]).toUpperCase();
  return fallback;
};

// Colores oficiales por sección (ordenados alfabéticamente)
const SECCION_COLORES = {
  "Abarrotes": "#3b82f6",
  "Aseo y Limpieza": "#8b5cf6",
  "Botillería": "#a855f7",
  "Cajas": "#10b981",
  "Carnicería": "#ef4444",
  "Fiambrería": "#eab308",
  "General": "#64748b",
  "Lácteos": "#06b6d4",
  "Mascotas": "#14b8a6",
  "Menaje y Hogar": "#f97316",
  "Mundo Bio": "#84cc16",
  "Panadería": "#f97316",
  "Pasillo Central": "#22c55e",
  "Pastelería": "#ec4899",
  "Perfumería": "#ec4899",
  "Pescadería": "#0284c7",
  "Servicios": "#06b6d4",
  "Textil": "#6F4E37",
  "Verdulería": "#22c55e"
};

const SECCIONES_LISTA = Object.keys(SECCION_COLORES).sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" }));

const PALETA_FALLBACK = [
  "#3b82f6", "#a855f7", "#ef4444", "#eab308", "#0284c7", 
  "#06b6d4", "#8b5cf6", "#f97316", "#ec4899", "#22c55e", 
  "#84cc16", "#14b8a6", "#6F4E37", "#f43f5e", "#6366f1"
];

const getSeccionColor = (seccion) => {
  if (!seccion) return SECCION_COLORES.General;
  if (SECCION_COLORES[seccion]) return SECCION_COLORES[seccion];
  let hash = 0;
  for (let i = 0; i < seccion.length; i++) {
    hash = seccion.charCodeAt(i) + ((hash << 5) - hash);
  }
  const idx = Math.abs(hash) % PALETA_FALLBACK.length;
  return PALETA_FALLBACK[idx];
};

// Normalizar texto sin acentos ni mayúsculas
const normalizeText = (text) => {
  if (!text || typeof text !== "string") return "";
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
};

// Normalizar código de pasillo (ej: "Pasillo 14-A" -> "14A", "16C" -> "16C", "10-C2" -> "10C2")
const extraerCodigoPasillo = (texto) => {
  if (!texto) return null;
  const match = String(texto).match(/(\d+)[\s-_]*([A-Da-d]\d*)/);
  if (match) return (match[1] + match[2]).toUpperCase();
  return null;
};

// Formatear código de pasillo con guión estándar (ej: "9D" -> "9-D", "10c2" -> "10-C2", "Pasillo 11-C" -> "11-C")
const formatearCodigoPasillo = (cod) => {
  if (!cod) return "";
  const clean = String(cod).trim().replace(/^pasillo\s+/i, "").trim();
  const match = clean.match(/^(\d+)[\s-_]*([A-Za-z]\d*)$/);
  if (match) return `${match[1]}-${match[2].toUpperCase()}`;
  return clean.toUpperCase();
};

// Estimación de ancho en unidades para texto SVG en fuente negrita
const estimateUnits = (str) => {
  let units = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i].toUpperCase();
    if (ch === ' ' || ch === 'I' || ch === '1' || ch === 'J' || ch === 'L' || ch === '.' || ch === ',') {
      units += 0.32;
    } else if (ch === 'M' || ch === 'W') {
      units += 0.85;
    } else if (ch === '/' || ch === '-') {
      units += 0.40;
    } else {
      units += 0.60;
    }
  }
  return units;
};

const estimateTextWidth = (str, fontSize) => estimateUnits(str) * fontSize;

// Divide un texto en varias líneas si supera el espacio disponible del módulo
const getWrappedSvgLines = (text, availLength, availThickness, preferredFontSize = 10.5, minFontSize = 7) => {
  if (!text || typeof text !== 'string') {
    return { lines: [], fontSize: preferredFontSize, lineHeight: preferredFontSize * 1.2 };
  }
  const clean = text.trim();
  if (!clean) {
    return { lines: [], fontSize: preferredFontSize, lineHeight: preferredFontSize * 1.2 };
  }

  // Separar en palabras, respetando también '/' y '-' si no hay espacios
  let words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    if (words[0].includes('/')) {
      const parts = words[0].split('/');
      words = parts.map((p, idx) => idx < parts.length - 1 ? p + '/' : p);
    } else if (words[0].includes('-')) {
      const parts = words[0].split('-');
      words = parts.map((p, idx) => idx < parts.length - 1 ? p + '-' : p);
    }
  }

  // 1. Probar si el texto completo cabe en una sola línea sin desbordar
  if (estimateTextWidth(clean, preferredFontSize) <= availLength && availThickness >= preferredFontSize) {
    return { lines: [clean], fontSize: preferredFontSize, lineHeight: preferredFontSize * 1.2 };
  }

  // 2. Probar distribución en múltiples líneas reduciendo gradualmente el tamaño de fuente si es necesario
  for (let f = preferredFontSize; f >= minFontSize; f -= 0.5) {
    const fRound = Math.round(f * 10) / 10;
    const lineHeight = fRound * 1.2;
    const maxLines = Math.max(1, Math.floor(availThickness / lineHeight));

    // Si con esta fuente cabe en 1 sola línea:
    if (estimateTextWidth(clean, fRound) <= availLength) {
      return { lines: [clean], fontSize: fRound, lineHeight };
    }

    // Si tenemos espacio para 2 o más líneas y hay palabras separables:
    if (maxLines >= 2 && words.length >= 2) {
      const candidateLines = [];
      let currentLine = words[0];
      let fits = true;

      for (let i = 1; i < words.length; i++) {
        const nextWord = words[i];
        const testLine = currentLine.endsWith('/') || currentLine.endsWith('-')
          ? currentLine + nextWord
          : currentLine + ' ' + nextWord;

        if (estimateTextWidth(testLine, fRound) <= availLength) {
          currentLine = testLine;
        } else {
          if (estimateTextWidth(currentLine, fRound) > availLength) {
            fits = false;
            break;
          }
          candidateLines.push(currentLine);
          currentLine = nextWord;
        }
      }

      if (estimateTextWidth(currentLine, fRound) > availLength) {
        fits = false;
      }
      candidateLines.push(currentLine);

      if (fits && candidateLines.length <= maxLines) {
        return { lines: candidateLines, fontSize: fRound, lineHeight };
      }
    }
  }

  // 3. Fallback: ajustar fontSize al máximo que permita que quepa la línea más larga
  const fallbackF = Math.max(6.5, Math.min(minFontSize, (availLength / Math.max(1, estimateUnits(clean)))));
  const lineHeight = fallbackF * 1.2;
  const maxLines = Math.max(1, Math.floor(availThickness / lineHeight));

  if (maxLines >= 2 && words.length >= 2) {
    const lines = [];
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = cur + ' ' + words[i];
      if (estimateTextWidth(test, fallbackF) <= availLength) {
        cur = test;
      } else {
        lines.push(cur);
        cur = words[i];
      }
    }
    lines.push(cur);
    return { lines: lines.slice(0, maxLines), fontSize: fallbackF, lineHeight };
  }

  return { lines: [clean], fontSize: fallbackF, lineHeight };
};

const TARGET_TEMPLATE_VERSION = defaultLayoutData.templateVersion || "excel_392_v1";
const DEFAULT_CANVAS_WIDTH = defaultLayoutData.width || 2492;
const DEFAULT_CANVAS_HEIGHT = defaultLayoutData.height || 1284;

export default function MapaSupermercadoLeaflet({
  productos = [],
  sectores = [],
  categorias = [],
  productoEnfocado = null,
  onVerProducto = null,
  onDisenoGuardado = null,
  onRecargarSectores = null,
  onActualizarProductoUbicacion = null,
  onCrearProductoConUbicacion = null
}) {
  const { t } = useTheme();
  const containerRef = useRef(null);
  const importInputRef = useRef(null);

  // Modos: "interactivo" (vista cliente/personal con búsqueda y radar) o "editor" (constructor visual)
  const [modo, setModo] = useState("editor");

  // Elementos del plano (Góndolas, Zonas, Corredores)
  const [elementos, setElementos] = useState([]);
  const elementosRef = useRef([]);
  useEffect(() => {
    elementosRef.current = elementos;
  }, [elementos]);
  const [cargandoPlano, setCargandoPlano] = useState(true);
  const [guardandoPlano, setGuardandoPlano] = useState(false);

  // Secciones / Categorías conectadas con los productos y en orden alfabético
  const seccionesDisponibles = useMemo(() => {
    const set = new Set();

    // 1. Categorías del área de productos (vienen en el prop categorias)
    (categorias || []).forEach(cat => {
      const nom = typeof cat === "string" ? cat.trim() : (cat?.nombre || "").trim();
      if (nom) set.add(nom);
    });

    // 2. Secciones base del sistema (incluye Textil, Cajas, Pasillo Central, Servicios, General, etc.)
    SECCIONES_LISTA.forEach(sec => set.add(sec));

    // 3. Secciones asignadas a algún elemento en el plano
    (elementos || []).forEach(el => {
      if (el?.seccion && typeof el.seccion === "string" && el.seccion.trim()) {
        set.add(el.seccion.trim());
      }
    });

    // 4. Orden estricto alfabético A-Z en español
    return Array.from(set).sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" }));
  }, [categorias, elementos]);

  // Pasillos detectados en el plano (ej: 7-D, 8-D, 9-D, 11-D, etc.)
  const pasillosDetectadosEnMapa = useMemo(() => {
    const set = new Set();
    (elementos || []).forEach(el => {
      if (el.pasillo && typeof el.pasillo === "string" && el.pasillo.trim()) {
        set.add(formatearCodigoPasillo(el.pasillo.trim()));
      }
      const cod = extraerCodigoPasillo(el.nombre || el.codigo || "");
      if (cod) {
        set.add(formatearCodigoPasillo(cod));
      }
    });
    return Array.from(set).sort((a, b) => {
      const numA = parseInt(a, 10) || 0;
      const numB = parseInt(b, 10) || 0;
      if (numA !== numB) return numA - numB;
      return a.localeCompare(b, "es", { sensitivity: "base" });
    });
  }, [elementos]);

  // Configuración del Lienzo (Canvas)
  const [canvasWidth, setCanvasWidth] = useState(DEFAULT_CANVAS_WIDTH);
  const [canvasHeight, setCanvasHeight] = useState(DEFAULT_CANVAS_HEIGHT);
  const [snapGrid, setSnapGrid] = useState(20); // 10, 20, 40 o 0 (desactivado)
  const [mostrarGrid, setMostrarGrid] = useState(true);

  // Navegación en el Lienzo (Pan y Zoom)
  const [zoom, setZoom] = useState(0.55);
  const [pan, setPan] = useState({ x: 20, y: 20 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0 });

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const canvasWidthRef = useRef(canvasWidth);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  useEffect(() => {
    canvasWidthRef.current = canvasWidth;
  }, [canvasWidth]);

  // Selección y Manipulación en el Editor (soporta Selección Múltiple)
  const [seleccionIds, setSeleccionIds] = useState([]);
  const seleccionId = seleccionIds.length === 1 ? seleccionIds[0] : (seleccionIds[0] || null);
  const setSeleccionId = useCallback((id) => {
    setSeleccionIds(id ? [id] : []);
  }, []);
  const [draggingAction, setDraggingAction] = useState(null); // 'move' | 'resize-se' | 'resize-nw' | 'resize-e' | 'resize-s' | etc.
  const draggingActionRef = useRef(null);
  const dragStartRef = useRef({ mouseX: 0, mouseY: 0, targetElemId: null, elemX: 0, elemY: 0, elemW: 0, elemH: 0, initialElements: [] });
  const [marqueeBox, setMarqueeBox] = useState(null); // { startX, startY, currentX, currentY }

  // Identificador de sesión y control de sincronización en tiempo real
  const clientIdRef = useRef(`cli_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const lastAppliedTokenRef = useRef(null);
  const hasLoadedInitialRef = useRef(false);
  const hasMigratedRef = useRef(false);
  const pendingRemoteDocRef = useRef(null);

  useEffect(() => {
    draggingActionRef.current = draggingAction;
  }, [draggingAction]);

  // Portapapeles (Copiar y Pegar)
  const [portapapeles, setPortapapeles] = useState(null);
  const pasteCountRef = useRef(0);

  // Colores Recientes del Tintero (máximo 3)
  const [coloresRecientes, setColoresRecientes] = useState(() => {
    try {
      const saved = localStorage.getItem("mapa_colores_recientes");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(c => typeof c === "string" && /^#[0-9a-fA-F]{3,8}$/.test(c)).slice(0, 3);
        }
      }
    } catch (e) {
      console.warn("Error leyendo colores recientes:", e);
    }
    return [];
  });

  const recentColorTimeoutRef = useRef(null);

  const agregarColorReciente = useCallback((color) => {
    if (!color || typeof color !== "string") return;
    const hex = color.trim().toLowerCase();
    if (!/^#[0-9a-f]{3,8}$/i.test(hex)) return;

    if (recentColorTimeoutRef.current) {
      clearTimeout(recentColorTimeoutRef.current);
    }

    recentColorTimeoutRef.current = setTimeout(() => {
      setColoresRecientes(prev => {
        const sinActual = prev.filter(c => c.toLowerCase() !== hex);
        const actualizados = [hex, ...sinActual].slice(0, 3);
        try {
          localStorage.setItem("mapa_colores_recientes", JSON.stringify(actualizados));
        } catch (e) {
          console.warn("Error guardando colores recientes:", e);
        }
        return actualizados;
      });
    }, 250);
  }, []);

  const agregarColorRecienteInmediato = useCallback((color) => {
    if (!color || typeof color !== "string") return;
    const hex = color.trim().toLowerCase();
    if (!/^#[0-9a-f]{3,8}$/i.test(hex)) return;

    if (recentColorTimeoutRef.current) {
      clearTimeout(recentColorTimeoutRef.current);
    }

    setColoresRecientes(prev => {
      const sinActual = prev.filter(c => c.toLowerCase() !== hex);
      const actualizados = [hex, ...sinActual].slice(0, 3);
      try {
        localStorage.setItem("mapa_colores_recientes", JSON.stringify(actualizados));
      } catch (e) {
        console.warn("Error guardando colores recientes:", e);
      }
      return actualizados;
    });
  }, []);

  // Historial de cambios (Undo / Redo)
  const [history, setHistory] = useState([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const historyIdxRef = useRef(-1);

  useEffect(() => {
    historyIdxRef.current = historyIdx;
  }, [historyIdx]);

  // Función robusta para registrar estado en historial (Undo/Redo)
  const pushHistory = useCallback((newElems) => {
    if (!newElems || !Array.isArray(newElems)) return;
    setHistory(prev => {
      const currentIdx = historyIdxRef.current;
      const validIdx = Math.max(-1, Math.min(currentIdx, prev.length - 1));
      const cut = validIdx >= 0 ? prev.slice(0, validIdx + 1) : [];
      const updated = [...cut, JSON.stringify(newElems)];
      
      // Limitar historial a un máximo de 40 estados
      while (updated.length > 40) {
        updated.shift();
      }

      const newIdx = updated.length - 1;
      historyIdxRef.current = newIdx;
      setHistoryIdx(newIdx);
      return updated;
    });
  }, []);

  const undo = useCallback(() => {
    setHistory(prev => {
      if (!prev || prev.length === 0) return prev;
      const currentIdx = Math.min(historyIdxRef.current, prev.length - 1);
      if (currentIdx > 0) {
        const targetIdx = currentIdx - 1;
        const entry = prev[targetIdx];
        if (entry) {
          try {
            const targetState = JSON.parse(entry);
            if (Array.isArray(targetState)) {
              setElementos(targetState);
              setSeleccionIds([]); // Limpiar selección para evitar IDs inexistentes
              historyIdxRef.current = targetIdx;
              setHistoryIdx(targetIdx);
              toast("Deshecho", { icon: "↩️", duration: 1200 });
            }
          } catch (err) {
            console.warn("Error en undo parse:", err);
          }
        }
      }
      return prev;
    });
  }, []);

  const redo = useCallback(() => {
    setHistory(prev => {
      if (!prev || prev.length === 0) return prev;
      const currentIdx = Math.max(0, Math.min(historyIdxRef.current, prev.length - 1));
      if (currentIdx < prev.length - 1) {
        const targetIdx = currentIdx + 1;
        const entry = prev[targetIdx];
        if (entry) {
          try {
            const targetState = JSON.parse(entry);
            if (Array.isArray(targetState)) {
              setElementos(targetState);
              setSeleccionIds([]);
              historyIdxRef.current = targetIdx;
              setHistoryIdx(targetIdx);
              toast("Rehecho", { icon: "↪️", duration: 1200 });
            }
          } catch (err) {
            console.warn("Error en redo parse:", err);
          }
        }
      }
      return prev;
    });
  }, []);

  // Búsqueda y Spotlight en Modo Interactivo
  const [busqueda, setBusqueda] = useState("");
  const [mostrarSugerencias, setMostrarSugerencias] = useState(false);
  const [spotlightActivo, setSpotlightActivo] = useState(null);
  const [pasilloDetalle, setPasilloDetalle] = useState(null);

  // Modo Pantalla Completa y Panel Lateral
  const [pantallaCompleta, setPantallaCompleta] = useState(false);
  const [panelLateralVisible, setPanelLateralVisible] = useState(true);

  // Guardar respaldo local consistente en localStorage
  const guardarBackupLocal = useCallback((elems, w = DEFAULT_CANVAS_WIDTH, h = DEFAULT_CANVAS_HEIGHT) => {
    try {
      localStorage.setItem(
        "mapa_supermercado_diseno_local",
        JSON.stringify({
          templateVersion: TARGET_TEMPLATE_VERSION,
          width: w,
          height: h,
          elementos: elems
        })
      );
    } catch (e) {
      console.warn("Error guardando respaldo local:", e);
    }
  }, []);

  // Aplicar estado sincronizado desde Firestore en el lienzo
  const aplicarPlanoRemoto = useCallback((nextElems, nextWidth, nextHeight, { isRemoteUpdate = false, token = null } = {}) => {
    if (token) {
      lastAppliedTokenRef.current = token;
    }
    setElementos(nextElems);
    setCanvasWidth(nextWidth);
    setCanvasHeight(nextHeight);
    pushHistory(nextElems);
    guardarBackupLocal(nextElems, nextWidth, nextHeight);

    const byId = new Map(nextElems.map((el) => [el.id, el]));
    setSeleccionIds((prev) => prev.filter((id) => byId.has(id)));
    setSpotlightActivo((prev) => (prev ? byId.get(prev.id) || null : null));
    setPasilloDetalle((prev) => (prev ? byId.get(prev.id) || null : null));

    if (isRemoteUpdate) {
      toast("Mapa actualizado en tiempo real", { icon: "🔄", duration: 2200 });
    }
  }, [guardarBackupLocal, pushHistory]);

  // Flush si llegó actualización remota mientras el usuario arrastraba un módulo
  useEffect(() => {
    if (!draggingAction && pendingRemoteDocRef.current) {
      const pending = pendingRemoteDocRef.current;
      pendingRemoteDocRef.current = null;
      aplicarPlanoRemoto(pending.elementos, pending.width, pending.height, {
        isRemoteUpdate: true,
        token: pending.token
      });
    }
  }, [draggingAction, aplicarPlanoRemoto]);

  // Publicar plano en Firestore con identificador de sesión para evitar ecos y actualizar al instante otros dispositivos
  const syncPlanoNube = useCallback(async (nextElems, nextWidth = canvasWidth, nextHeight = canvasHeight) => {
    const saveToken = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    lastAppliedTokenRef.current = saveToken;
    guardarBackupLocal(nextElems, nextWidth, nextHeight);
    await setDoc(doc(db, "auditoria_sectores", "_diseno_mapa_"), {
      templateVersion: TARGET_TEMPLATE_VERSION,
      width: nextWidth,
      height: nextHeight,
      elementos: nextElems,
      lastClientId: clientIdRef.current,
      lastSaveToken: saveToken,
      updatedAt: serverTimestamp()
    }, { merge: true });
    if (onDisenoGuardado) onDisenoGuardado(nextElems);
    return saveToken;
  }, [canvasHeight, canvasWidth, guardarBackupLocal, onDisenoGuardado]);

  // Suscripción en tiempo real a Firestore (PC <-> Celular <-> otras pestañas/apps)
  useEffect(() => {
    setCargandoPlano(true);
    const targetList = defaultLayoutData.elementos || [];
    const targetWidth = DEFAULT_CANVAS_WIDTH;
    const targetHeight = DEFAULT_CANVAS_HEIGHT;
    const mapaRef = doc(db, "auditoria_sectores", "_diseno_mapa_");

    const unsubscribe = onSnapshot(
      mapaRef,
      async (snap) => {
        try {
          if (snap.exists()) {
            const data = snap.data() || {};
            if (data.templateVersion === TARGET_TEMPLATE_VERSION && Array.isArray(data.elementos)) {
              const token = data.lastSaveToken || null;
              const isSelfEcho = Boolean(token && token === lastAppliedTokenRef.current);

              if (!hasLoadedInitialRef.current) {
                hasLoadedInitialRef.current = true;
                aplicarPlanoRemoto(
                  data.elementos,
                  data.width || targetWidth,
                  data.height || targetHeight,
                  { isRemoteUpdate: false, token }
                );
                setCargandoPlano(false);
                return;
              }

              if (isSelfEcho) {
                return;
              }

              if (draggingActionRef.current) {
                pendingRemoteDocRef.current = {
                  elementos: data.elementos,
                  width: data.width || targetWidth,
                  height: data.height || targetHeight,
                  token
                };
                return;
              }

              aplicarPlanoRemoto(
                data.elementos,
                data.width || targetWidth,
                data.height || targetHeight,
                {
                  isRemoteUpdate: data.lastClientId !== clientIdRef.current,
                  token
                }
              );
              return;
            }
          }

          // Migrar una sola vez desde la plantilla base si Firestore aún no tiene esta templateVersion
          if (!hasLoadedInitialRef.current) {
            hasLoadedInitialRef.current = true;
            aplicarPlanoRemoto(targetList, targetWidth, targetHeight, { isRemoteUpdate: false });
          }

          if (!hasMigratedRef.current) {
            hasMigratedRef.current = true;
            try {
              const saveToken = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
              lastAppliedTokenRef.current = saveToken;
              guardarBackupLocal(targetList, targetWidth, targetHeight);
              await setDoc(mapaRef, {
                templateVersion: TARGET_TEMPLATE_VERSION,
                elementos: targetList,
                width: targetWidth,
                height: targetHeight,
                lastClientId: clientIdRef.current,
                lastSaveToken: saveToken,
                updatedAt: serverTimestamp()
              }, { merge: true });
            } catch (e) {
              console.warn("Error sincronizando plantilla base inicial en Firestore:", e);
            }
          }
        } finally {
          setCargandoPlano(false);
        }
      },
      (err) => {
        console.warn("No se pudo escuchar Firestore en tiempo real, usando respaldo local/base:", err);
        if (!hasLoadedInitialRef.current) {
          hasLoadedInitialRef.current = true;
          try {
            const local = localStorage.getItem("mapa_supermercado_diseno_local");
            if (local) {
              const parsed = JSON.parse(local);
              const localElems = Array.isArray(parsed)
                ? parsed
                : (Array.isArray(parsed?.elementos) ? parsed.elementos : null);
              if (Array.isArray(localElems) && localElems.length > 0) {
                const localW = !Array.isArray(parsed) && parsed?.width ? parsed.width : targetWidth;
                const localH = !Array.isArray(parsed) && parsed?.height ? parsed.height : targetHeight;
                aplicarPlanoRemoto(localElems, localW, localH, { isRemoteUpdate: false });
                setCargandoPlano(false);
                return;
              }
            }
          } catch (e) {
            console.warn("Error leyendo localStorage:", e);
          }

          aplicarPlanoRemoto(targetList, targetWidth, targetHeight, { isRemoteUpdate: false });
        }
        setCargandoPlano(false);
      }
    );

    return () => unsubscribe();
  }, [aplicarPlanoRemoto, guardarBackupLocal]);

  // Convertir layout por defecto a elementos editables
  const cargarPlantillaInicial = async () => {
    if (elementos.length > 0 && !window.confirm("¿Deseas cargar la plantilla base desde cero y reemplazar el plano actual?")) {
      return;
    }
    const list = defaultLayoutData.elementos || [];
    const w = DEFAULT_CANVAS_WIDTH;
    const h = DEFAULT_CANVAS_HEIGHT;
    setElementos(list);
    setCanvasWidth(w);
    setCanvasHeight(h);
    setSeleccionIds([]);
    pushHistory(list);
    try {
      await syncPlanoNube(list, w, h);
    } catch (e) {
      console.warn("Error sync plantilla:", e);
    }
    toast.success("Plantilla base del supermercado cargada");
  };

  // Guardar plano en Firebase Firestore
  const guardarPlanoEnFirestore = async () => {
    setGuardandoPlano(true);
    const toastId = toast.loading("Guardando plano del supermercado...");
    try {
      await syncPlanoNube(elementos, canvasWidth, canvasHeight);
      toast.success("¡Plano guardado y sincronizado en todos los dispositivos!", { id: toastId });
    } catch (err) {
      console.error(err);
      toast.error("Error al guardar el plano en la nube", { id: toastId });
    } finally {
      setGuardandoPlano(false);
    }
  };

  // Exportar respaldo JSON descargable del plano actual
  const exportarPlanoJson = () => {
    try {
      const payload = {
        templateVersion: TARGET_TEMPLATE_VERSION,
        exportedAt: new Date().toISOString(),
        width: canvasWidth,
        height: canvasHeight,
        elementos
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `plano-supermercado-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Respaldo JSON exportado (${elementos.length} elementos)`);
    } catch (err) {
      console.error(err);
      toast.error("No se pudo exportar el respaldo JSON");
    }
  };

  // Exportar plano visual dibujado y catálogo a Microsoft Excel (.xlsx)
  const exportarPlanoExcel = async () => {
    const toastId = toast.loading("Dibujando mapa y generando archivo Excel...", {
      icon: "📊"
    });

    try {
      const wb = XLSX.utils.book_new();

      // 1. Hoja 1: Contenedor para el MAPA DIBUJADO con formas vectoriales nativas
      const wsDrawing = XLSX.utils.aoa_to_sheet([[" "], [" "]]);
      XLSX.utils.book_append_sheet(wb, wsDrawing, "MAPA DIBUJADO");

      // 2. Hoja 2: Pasillos y Góndolas (Tabla detallada)
      const dataPasillos = elementos.map((el) => {
        const codEl = (el.codigo || "").toUpperCase().trim();
        const nomEl = (el.nombre || "").toLowerCase().trim();
        const prodsVinculados = productos.filter((p) => {
          const ubiRaw = (p.ubicacion || p.sector || "");
          const codProd = extraerCodigoPasillo(ubiRaw);
          const ubiLower = ubiRaw.toLowerCase();
          if (codEl && codProd === codEl) return true;
          if (nomEl && nomEl.length >= 3 && ubiLower.includes(nomEl)) return true;
          return false;
        });

        const tipoLegible = {
          gondola_h: "Góndola Horizontal",
          gondola_v: "Góndola Vertical",
          pasillo: "Pasillo",
          seccion: "Sección",
          zona: "Zona",
          linea_h: "Línea Horizontal",
          linea_v: "Línea Vertical",
          linea_cross: "Línea Cruzada"
        }[el.tipo] || el.tipo || "Módulo";

        return {
          "Código Pasillo": el.codigo || "S/C",
          "Nombre / Módulo": el.nombre || "",
          "Sección": el.seccion || "General",
          "Tipo de Módulo": tipoLegible,
          "Artículos / Contenido": el.desc || "",
          "Cant. Productos": prodsVinculados.length,
          "Productos Asignados": prodsVinculados.map((p) => p.nombre).slice(0, 10).join("; ") + (prodsVinculados.length > 10 ? ` (+${prodsVinculados.length - 10} más)` : ""),
          "Posición X": el.x,
          "Posición Y": el.y,
          "Ancho (px)": el.w,
          "Alto (px)": el.h,
          "Rotación": `${el.rotation || 0}°`,
          "Color": el.color || ""
        };
      });

      const wsPasillos = XLSX.utils.json_to_sheet(dataPasillos);
      wsPasillos["!cols"] = [
        { wch: 16 }, // Código Pasillo
        { wch: 28 }, // Nombre / Módulo
        { wch: 18 }, // Sección
        { wch: 20 }, // Tipo de Módulo
        { wch: 32 }, // Artículos / Contenido
        { wch: 16 }, // Cant. Productos
        { wch: 45 }, // Productos Asignados
        { wch: 12 }, // X
        { wch: 12 }, // Y
        { wch: 12 }, // Ancho
        { wch: 12 }, // Alto
        { wch: 10 }, // Rotación
        { wch: 12 }  // Color
      ];
      XLSX.utils.book_append_sheet(wb, wsPasillos, "Pasillos y Góndolas");

      // 3. Hoja 3: Productos por Ubicación
      const dataProductos = productos.map((p) => {
        const codUbi = extraerCodigoPasillo(p.ubicacion || p.sector);
        return {
          "Ubicación en Mapa": p.ubicacion || p.sector || "Sin ubicación asignada",
          "Código Pasillo": codUbi || "",
          "Nombre del Producto": p.nombre || "",
          "Marca": p.marca || "",
          "Categoría": p.categoria || "",
          "EAN": p.ean || "",
          "SKU": p.sku || "",
          "Precio Normal ($)": p.precio !== null && p.precio !== undefined ? p.precio : "",
          "Precio Oferta ($)": p.precioOferta !== null && p.precioOferta !== undefined ? p.precioOferta : "",
          "¿En Oferta?": p.enOferta ? "SÍ" : "NO"
        };
      });

      const wsProductos = XLSX.utils.json_to_sheet(dataProductos);
      wsProductos["!cols"] = [
        { wch: 26 }, // Ubicación en Mapa
        { wch: 16 }, // Código Pasillo
        { wch: 36 }, // Nombre del Producto
        { wch: 20 }, // Marca
        { wch: 18 }, // Categoría
        { wch: 16 }, // EAN
        { wch: 14 }, // SKU
        { wch: 18 }, // Precio Normal
        { wch: 18 }, // Precio Oferta
        { wch: 12 }  // ¿En Oferta?
      ];
      XLSX.utils.book_append_sheet(wb, wsProductos, "Productos por Ubicación");

      // 4. Hoja 4: Resumen por Sección
      const seccionStats = {};
      seccionesDisponibles.forEach((sec) => {
        seccionStats[sec] = {
          seccion: sec,
          color: getSeccionColor(sec),
          modulos: 0,
          codigos: new Set(),
          productosCount: 0
        };
      });

      elementos.forEach((el) => {
        const sec = el.seccion || "General";
        if (!seccionStats[sec]) {
          seccionStats[sec] = {
            seccion: sec,
            color: getSeccionColor(sec),
            modulos: 0,
            codigos: new Set(),
            productosCount: 0
          };
        }
        seccionStats[sec].modulos += 1;
        if (el.codigo) seccionStats[sec].codigos.add(el.codigo);
      });

      productos.forEach((p) => {
        const cod = extraerCodigoPasillo(p.ubicacion || p.sector);
        const elemMatch = elementos.find((el) => el.codigo && el.codigo === cod);
        const sec = elemMatch?.seccion || p.categoria || "General";
        if (seccionStats[sec]) {
          seccionStats[sec].productosCount += 1;
        }
      });

      const dataResumen = Object.values(seccionStats)
        .filter((s) => s.modulos > 0 || s.productosCount > 0)
        .map((s) => ({
          "Sección": s.seccion,
          "Color Oficial": s.color,
          "Total Módulos / Góndolas": s.modulos,
          "Códigos de Pasillo": Array.from(s.codigos).join(", ") || "S/C",
          "Total Productos Asignados": s.productosCount
        }));

      const wsResumen = XLSX.utils.json_to_sheet(dataResumen);
      wsResumen["!cols"] = [
        { wch: 22 },
        { wch: 15 },
        { wch: 25 },
        { wch: 30 },
        { wch: 26 }
      ];
      XLSX.utils.book_append_sheet(wb, wsResumen, "Resumen por Sección");

      // Generar el archivo binario base con XLSX
      const xlsxArray = XLSX.write(wb, { type: "array", bookType: "xlsx" });

      // Cargar en JSZip para inyectar DrawingML con las formas dibujadas
      const zip = await JSZip.loadAsync(xlsxArray);

      // Registrar Drawing en [Content_Types].xml
      let ct = await zip.file("[Content_Types].xml").async("text");
      if (!ct.includes("drawing+xml")) {
        ct = ct.replace("</Types>", '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>');
        zip.file("[Content_Types].xml", ct);
      }

      // Construir las formas nativas de Excel para el mapa
      const COL_EMU = 609600;
      const ROW_EMU = 190500;
      let shapesXml = "";

      elementos.forEach((el, index) => {
        const shapeId = index + 2;
        const emuX = Math.round((el.x || 0) * 9525);
        const emuY = Math.round((el.y || 0) * 9525);
        const emuW = Math.max(9525, Math.round((el.w || 20) * 9525));
        const emuH = Math.max(9525, Math.round((el.h || 20) * 9525));

        const colFrom = Math.floor(emuX / COL_EMU);
        const colOffFrom = emuX % COL_EMU;
        const rowFrom = Math.floor(emuY / ROW_EMU);
        const rowOffFrom = emuY % ROW_EMU;

        const colTo = Math.floor((emuX + emuW) / COL_EMU);
        const colOffTo = (emuX + emuW) % COL_EMU;
        const rowTo = Math.floor((emuY + emuH) / ROW_EMU);
        const rowOffTo = (emuY + emuH) % ROW_EMU;

        const isRound = el.tipo === "gondola_h" || el.tipo === "gondola_v";
        const isOval = el.isOval || el.tipo === "ovalo";
        const isLine = el.tipo && el.tipo.startsWith("linea_");

        const geom = isOval ? "ellipse" : (isRound ? "roundRect" : (isLine ? "line" : "rect"));
        const rot = el.rotation ? Math.round(el.rotation * 60000) : 0;
        const rotAttr = rot ? ` rot="${rot}"` : "";

        const fillColor = cleanHex(el.color, "3B82F6");
        const borderColor = cleanHex(el.borde, "1E293B");
        const textColor = cleanHex(el.textColor, "FFFFFF");

        const textPrimary = el.nombre || el.codigo || "";
        const textCode = el.codigo && el.nombre ? el.codigo : "";

        let textParas = "";
        if (textCode) {
          textParas += `
            <a:p>
              <a:pPr algn="ctr"/>
              <a:r>
                <a:rPr lang="es-CL" sz="850" b="1">
                  <a:solidFill><a:srgbClr val="${textColor}"/></a:solidFill>
                </a:rPr>
                <a:t>${escapeXml(textCode)}</a:t>
              </a:r>
            </a:p>`;
        }
        if (textPrimary) {
          textParas += `
            <a:p>
              <a:pPr algn="ctr"/>
              <a:r>
                <a:rPr lang="es-CL" sz="950" b="1">
                  <a:solidFill><a:srgbClr val="${textColor}"/></a:solidFill>
                </a:rPr>
                <a:t>${escapeXml(textPrimary)}</a:t>
              </a:r>
            </a:p>`;
        }

        shapesXml += `
  <xdr:twoCellAnchor>
    <xdr:from><xdr:col>${colFrom}</xdr:col><xdr:colOff>${colOffFrom}</xdr:colOff><xdr:row>${rowFrom}</xdr:row><xdr:rowOff>${rowOffFrom}</xdr:rowOff></xdr:from>
    <xdr:to><xdr:col>${colTo}</xdr:col><xdr:colOff>${colOffTo}</xdr:colOff><xdr:row>${rowTo}</xdr:row><xdr:rowOff>${rowOffTo}</xdr:rowOff></xdr:to>
    <xdr:sp macro="" textlink="">
      <xdr:nvSpPr>
        <xdr:cNvPr id="${shapeId}" name="${escapeXml(el.nombre || 'Elemento')} ${shapeId}"/>
        <xdr:cNvSpPr/>
      </xdr:nvSpPr>
      <xdr:spPr>
        <a:xfrm${rotAttr}>
          <a:off x="${emuX}" y="${emuY}"/>
          <a:ext cx="${emuW}" cy="${emuH}"/>
        </a:xfrm>
        <a:prstGeom prst="${geom}">
          <a:avLst/>
        </a:prstGeom>
        ${isLine ? '<a:noFill/>' : `<a:solidFill><a:srgbClr val="${fillColor}"/></a:solidFill>`}
        <a:ln w="${isLine ? '25400' : '15000'}">
          <a:solidFill><a:srgbClr val="${borderColor}"/></a:solidFill>
        </a:ln>
      </xdr:spPr>
      <xdr:txBody>
        <a:bodyPr vertOverflow="clip" horzOverflow="clip" rtlCol="0" anchor="ctr"/>
        <a:lstStyle/>
        ${textParas || '<a:p><a:pPr algn="ctr"/></a:p>'}
      </xdr:txBody>
    </xdr:sp>
    <xdr:clientData/>
  </xdr:twoCellAnchor>`;
      });

      zip.file("xl/drawings/drawing1.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
${shapesXml}
</xdr:wsDr>`);

      // Relación de dibujo para la primera hoja (MAPA DIBUJADO)
      const sheetRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdDrawing1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>';
      zip.file("xl/worksheets/_rels/sheet1.xml.rels", sheetRels);

      // Vincular <drawing> en xl/worksheets/sheet1.xml y ajustar zoom para ver el plano completo
      let sheet1 = await zip.file("xl/worksheets/sheet1.xml").async("text");
      if (!sheet1.includes("<sheetView")) {
        sheet1 = sheet1.replace("<sheetViews>", '<sheetViews><sheetView tabSelected="1" workbookViewId="0" zoomScale="45" zoomScaleNormal="45"/>');
      }
      if (!sheet1.includes("<drawing")) {
        sheet1 = sheet1.replace("</worksheet>", '<drawing xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rIdDrawing1"/></worksheet>');
        zip.file("xl/worksheets/sheet1.xml", sheet1);
      }

      // Descargar el archivo Excel enriquecido
      const finalBlob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(finalBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mapa_supermercado_dibujado_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast.success("¡Mapa dibujado en Excel exportado con éxito!", { id: toastId });
    } catch (err) {
      console.error("Error al exportar mapa a Excel:", err);
      toast.error(`Error al generar Excel: ${err.message}`, { id: toastId });
    }
  };

  // Importar respaldo JSON desde archivo local
  const importarPlanoJson = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rawElems = Array.isArray(parsed)
        ? parsed
        : (Array.isArray(parsed?.elementos) ? parsed.elementos : null);

      if (!Array.isArray(rawElems) || rawElems.length === 0) {
        toast.error("El archivo JSON no contiene elementos válidos de plano");
        return;
      }

      const validElems = rawElems.filter(
        (el) => el && typeof el === "object" && Number.isFinite(Number(el.x)) && Number.isFinite(Number(el.y))
      ).map((el, idx) => ({
        ...el,
        id: el.id || `imp_${Date.now()}_${idx}`,
        x: Number(el.x),
        y: Number(el.y),
        w: Math.max(8, Number(el.w) || 40),
        h: Math.max(8, Number(el.h) || 20)
      }));

      if (validElems.length === 0) {
        toast.error("Ningún elemento del JSON tiene coordenadas válidas");
        return;
      }

      const nextW = !Array.isArray(parsed) && Number(parsed?.width) > 0 ? Number(parsed.width) : canvasWidth;
      const nextH = !Array.isArray(parsed) && Number(parsed?.height) > 0 ? Number(parsed.height) : canvasHeight;

      setElementos(validElems);
      setCanvasWidth(nextW);
      setCanvasHeight(nextH);
      setSeleccionIds([]);
      pushHistory(validElems);

      try {
        await syncPlanoNube(validElems, nextW, nextH);
      } catch (err) {
        console.warn("Error guardando JSON importado en Firestore:", err);
      }

      toast.success(`Plano importado y sincronizado (${validElems.length} elementos)`);
    } catch (err) {
      console.error(err);
      toast.error("Archivo JSON inválido o dañado");
    }
  };

  // Vaciar lienzo para empezar de 0
  const vaciarLienzo = async () => {
    if (!window.confirm("¿Estás seguro de que deseas vaciar el lienzo y empezar desde cero?")) return;
    setElementos([]);
    setSeleccionId(null);
    setPasilloDetalle(null);
    setSpotlightActivo(null);
    pushHistory([]);
    try {
      await syncPlanoNube([], canvasWidth, canvasHeight);
    } catch (e) {
      console.warn(e);
    }
    toast("Lienzo vaciado por completo", { icon: "✨" });
  };

  // Aplicar ajuste de imán (Snap to Grid)
  const snap = useCallback((val) => {
    if (!snapGrid || snapGrid <= 0) return Math.round(val);
    return Math.round(val / snapGrid) * snapGrid;
  }, [snapGrid]);

  // Agregar nuevo elemento al centro de la vista
  const agregarElemento = (tipo = "gondola_h") => {
    const centerViewX = snap((-pan.x + 400) / zoom);
    const centerViewY = snap((-pan.y + 300) / zoom);

    let nuevo = null;
    const nuevoId = `elem_${Date.now()}`;

    if (tipo === "gondola_h") {
      nuevo = {
        id: nuevoId,
        tipo: "gondola",
        nombre: `Pasillo Nuevo`,
        codigo: "",
        seccion: "Abarrotes",
        desc: "Descripción de productos",
        x: centerViewX,
        y: centerViewY,
        w: snap(320),
        h: snap(36),
        color: SECCION_COLORES.Abarrotes,
        borde: "#1e293b"
      };
    } else if (tipo === "gondola_v") {
      nuevo = {
        id: nuevoId,
        tipo: "gondola",
        nombre: `Pasillo Nuevo`,
        codigo: "",
        seccion: "Abarrotes",
        desc: "Descripción de productos",
        x: centerViewX,
        y: centerViewY,
        w: snap(36),
        h: snap(320),
        color: SECCION_COLORES.Abarrotes,
        borde: "#1e293b"
      };
    } else if (tipo === "zona") {
      nuevo = {
        id: nuevoId,
        tipo: "zona",
        nombre: `Nueva Sección`,
        codigo: "",
        seccion: "General",
        desc: "Área especial del local",
        x: centerViewX,
        y: centerViewY,
        w: snap(240),
        h: snap(160),
        color: "#1e293b",
        borde: "#3b82f6"
      };
    } else if (tipo === "pasillo") {
      nuevo = {
        id: nuevoId,
        tipo: "pasillo",
        nombre: `Pasillo Peatonal`,
        codigo: "",
        seccion: "Pasillo Central",
        desc: "Corredor de tránsito libre",
        x: centerViewX,
        y: centerViewY,
        w: snap(600),
        h: snap(60),
        color: "#dcfce7",
        borde: "#22c55e"
      };
    } else if (tipo === "linea_h" || tipo === "linea_v" || tipo === "linea_cruz") {
      const orientacion = tipo === "linea_v" ? "v" : (tipo === "linea_cruz" ? "diag1" : "h");
      const label = tipo === "linea_v" ? "Línea Vertical" : (tipo === "linea_cruz" ? "Línea Cruzada" : "Línea Horizontal");
      nuevo = {
        id: nuevoId,
        tipo: "linea",
        orientacion,
        estiloLinea: "solid",
        grosor: 3,
        rotacion: 0,
        nombre: label,
        codigo: "",
        seccion: "Decoración",
        desc: "Línea estética del plano",
        x: centerViewX,
        y: centerViewY,
        w: orientacion === "v" ? 20 : Math.max(60, snap(200)),
        h: orientacion === "h" ? 20 : (orientacion === "v" ? Math.max(60, snap(200)) : Math.max(40, snap(100))),
        color: "#94a3b8",
        borde: "#94a3b8"
      };
    }

    if (nuevo) {
      const next = [...elementos, nuevo];
      setElementos(next);
      setSeleccionId(nuevoId);
      pushHistory(next);
      toast.success(`+ ${nuevo.nombre} agregado`);
    }
  };

  // Copiar elemento(s) seleccionado(s) al portapapeles
  const copiarSeleccionado = useCallback(() => {
    if (seleccionIds.length === 0) return;
    const seleccionados = elementos.filter(e => seleccionIds.includes(e.id));
    if (seleccionados.length === 0) return;
    setPortapapeles(JSON.parse(JSON.stringify(seleccionados)));
    pasteCountRef.current = 0;
    toast.success(
      seleccionados.length === 1
        ? `Copiado: ${seleccionados[0].nombre || seleccionados[0].id}`
        : `Copiados ${seleccionados.length} módulos seleccionados`,
      { icon: "📋", duration: 1500 }
    );
  }, [seleccionIds, elementos]);

  // Pegar elemento(s) desde el portapapeles
  const pegarElemento = useCallback(() => {
    if (!portapapeles || (Array.isArray(portapapeles) && portapapeles.length === 0)) {
      toast("El portapapeles está vacío. Selecciona uno o varios módulos y cópialos con Ctrl+C.", { icon: "ℹ️", duration: 2000 });
      return;
    }
    const lista = Array.isArray(portapapeles) ? portapapeles : [portapapeles];
    pasteCountRef.current += 1;
    const offset = snap(24 * pasteCountRef.current);

    const nuevosElementos = lista.map((elem, idx) => {
      const nuevoId = `elem_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`;
      return {
        ...JSON.parse(JSON.stringify(elem)),
        id: nuevoId,
        bloqueado: false, // La copia pegada inicia libre para posicionar
        x: Math.min(canvasWidth - (elem.w || 40), Math.max(0, snap(elem.x + offset))),
        y: Math.min(canvasHeight - (elem.h || 40), Math.max(0, snap(elem.y + offset)))
      };
    });

    const next = [...elementos, ...nuevosElementos];
    setElementos(next);
    setSeleccionIds(nuevosElementos.map(n => n.id));
    pushHistory(next);
    toast.success(
      nuevosElementos.length === 1
        ? `Pegado: ${nuevosElementos[0].nombre || nuevosElementos[0].id}`
        : `Pegados ${nuevosElementos.length} módulos en bloque`,
      { icon: "📋" }
    );
  }, [portapapeles, canvasWidth, canvasHeight, elementos, pushHistory, snap]);

  // Duplicar elemento(s) seleccionado(s) en cualquiera de las 4 direcciones
  const duplicarSeleccionado = useCallback((direccion = "abajo") => {
    if (seleccionIds.length === 0) return;
    const seleccionados = elementos.filter(e => seleccionIds.includes(e.id));
    if (seleccionados.length === 0) return;

    // Bounding box global del grupo seleccionado para calcular desplazamiento en bloque
    const minX = Math.min(...seleccionados.map(e => e.x));
    const maxX = Math.max(...seleccionados.map(e => e.x + e.w));
    const minY = Math.min(...seleccionados.map(e => e.y));
    const maxY = Math.max(...seleccionados.map(e => e.y + e.h));
    const totalW = maxX - minX;
    const totalH = maxY - minY;

    let deltaX = 0;
    let deltaY = 0;
    if (direccion === "abajo") deltaY = snap(totalH + 10);
    else if (direccion === "arriba") deltaY = -snap(totalH + 10);
    else if (direccion === "derecha") deltaX = snap(totalW + 10);
    else if (direccion === "izquierda") deltaX = -snap(totalW + 10);

    const nuevos = seleccionados.map((elem, idx) => ({
      ...JSON.parse(JSON.stringify(elem)),
      id: `elem_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
      bloqueado: false, // La copia duplicada inicia desbloqueada para reubicarla
      x: Math.min(canvasWidth - elem.w, Math.max(0, snap(elem.x + deltaX))),
      y: Math.min(canvasHeight - elem.h, Math.max(0, snap(elem.y + deltaY)))
    }));

    const next = [...elementos, ...nuevos];
    setElementos(next);
    setSeleccionIds(nuevos.map(n => n.id));
    pushHistory(next);
    toast.success(
      nuevos.length === 1
        ? `Duplicado: ${nuevos[0].nombre || nuevos[0].id}`
        : `Duplicados ${nuevos.length} módulos hacia ${direccion}`
    );
  }, [seleccionIds, elementos, canvasWidth, canvasHeight, pushHistory, snap]);

  // Alternar bloqueo/candado del elemento o elementos seleccionados (protege contra movimientos accidentales)
  const toggleBloqueoSeleccionados = useCallback(() => {
    if (seleccionIds.length === 0) return;
    const seleccionados = elementos.filter(e => seleccionIds.includes(e.id));
    const todosBloqueados = seleccionados.length > 0 && seleccionados.every(e => e.bloqueado);
    const nuevoEstado = !todosBloqueados;

    setElementos(prev => {
      const next = prev.map(el => {
        if (!seleccionIds.includes(el.id)) return el;
        return { ...el, bloqueado: nuevoEstado };
      });
      pushHistory(next);
      return next;
    });

    if (nuevoEstado) {
      toast.success(
        seleccionados.length === 1
          ? `🔒 "${seleccionados[0].nombre || 'Módulo'}" bloqueado contra movimientos`
          : `🔒 ${seleccionados.length} módulos bloqueados`,
        { duration: 2000 }
      );
    } else {
      toast(
        seleccionados.length === 1
          ? `🔓 "${seleccionados[0].nombre || 'Módulo'}" desbloqueado`
          : `🔓 ${seleccionados.length} módulos desbloqueados`,
        { duration: 2000 }
      );
    }
  }, [seleccionIds, elementos, pushHistory]);

  // Eliminar elemento(s) seleccionado(s)
  const eliminarSeleccionado = useCallback(() => {
    if (seleccionIds.length === 0) return;
    const seleccionados = elementos.filter(e => seleccionIds.includes(e.id));
    const bloqueados = seleccionados.filter(e => e.bloqueado);
    if (bloqueados.length > 0) {
      toast.error(
        bloqueados.length === 1
          ? "El módulo está bloqueado con candado. Desbloquéalo para eliminarlo."
          : `Hay ${bloqueados.length} módulos bloqueados. Desbloquéalos para eliminarlos.`,
        { icon: "🔒", duration: 2500 }
      );
      return;
    }
    const count = seleccionIds.length;
    const next = elementos.filter(e => !seleccionIds.includes(e.id));
    setElementos(next);
    setSeleccionIds([]);
    pushHistory(next);
    toast(count === 1 ? "Elemento eliminado" : `${count} elementos eliminados`, { icon: "🗑️" });
  }, [seleccionIds, elementos, pushHistory]);

  // Atajos de teclado (Supr, Ctrl+A, Ctrl+C, Ctrl+V, Ctrl+D, Ctrl+Z, Ctrl+Y, Alt+Flechas)
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Ignorar si el usuario está escribiendo en un input
      if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;

      if (e.key === "Escape" && pantallaCompleta) {
        e.preventDefault();
        setPantallaCompleta(false);
        return;
      }

      const isModifier = e.ctrlKey || e.metaKey;

      if (e.key === "Delete" || e.key === "Backspace") {
        if (seleccionIds.length > 0 && modo === "editor") {
          e.preventDefault();
          eliminarSeleccionado();
        }
      } else if (isModifier && e.key.toLowerCase() === "a") {
        if (modo === "editor") {
          e.preventDefault();
          setSeleccionIds(elementos.map(el => el.id));
          toast(`Seleccionados ${elementos.length} elementos del plano`, { icon: "📦", duration: 1500 });
        }
      } else if (isModifier && e.key.toLowerCase() === "c") {
        if (seleccionIds.length > 0 && modo === "editor") {
          e.preventDefault();
          copiarSeleccionado();
        }
      } else if (isModifier && e.key.toLowerCase() === "v") {
        if (modo === "editor") {
          e.preventDefault();
          pegarElemento();
        }
      } else if (isModifier && e.key.toLowerCase() === "d") {
        if (seleccionIds.length > 0 && modo === "editor") {
          e.preventDefault();
          if (e.shiftKey) {
            duplicarSeleccionado("arriba");
          } else {
            duplicarSeleccionado("abajo");
          }
        }
      } else if (e.altKey && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        if (seleccionIds.length > 0 && modo === "editor") {
          e.preventDefault();
          const dirMap = {
            ArrowUp: "arriba",
            ArrowDown: "abajo",
            ArrowLeft: "izquierda",
            ArrowRight: "derecha"
          };
          duplicarSeleccionado(dirMap[e.key]);
        }
      } else if (isModifier && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (isModifier && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [seleccionIds, modo, elementos, historyIdx, portapapeles, copiarSeleccionado, pegarElemento, duplicarSeleccionado, eliminarSeleccionado, pantallaCompleta, redo, undo]);

  // Manejo de Drag & Drop y Resize en el Canvas (con soporte de arrastre en grupo)
  const handleMouseDownElement = (e, elemId, action = "move") => {
    if (modo !== "editor") return;
    e.stopPropagation();

    const isMultiKey = e.shiftKey || e.ctrlKey || e.metaKey;
    let nextSelection = [...seleccionIds];

    if (isMultiKey) {
      if (nextSelection.includes(elemId)) {
        nextSelection = nextSelection.filter(id => id !== elemId);
      } else {
        nextSelection.push(elemId);
      }
      setSeleccionIds(nextSelection);
    } else {
      if (!nextSelection.includes(elemId)) {
        nextSelection = [elemId];
        setSeleccionIds([elemId]);
      }
    }

    setDraggingAction(action);

    const targetElem = elementos.find(el => el.id === elemId);
    if (!targetElem) return;

    const selectedList = elementos.filter(el => nextSelection.includes(el.id));
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      targetElemId: elemId,
      elemX: targetElem.x,
      elemY: targetElem.y,
      elemW: targetElem.w,
      elemH: targetElem.h,
      initialElements: selectedList.map(el => ({
        id: el.id,
        x: el.x,
        y: el.y,
        w: el.w,
        h: el.h
      }))
    };
  };

  const handleMouseMove = (e) => {
    // Si estamos haciendo Panning (mover el lienzo con el mouse)
    if (isPanning) {
      setPan({
        x: e.clientX - panStartRef.current.x,
        y: e.clientY - panStartRef.current.y
      });
      return;
    }

    // Si estamos haciendo Selección por Caja (Marquee drag con Shift)
    if (marqueeBox) {
      const rect = containerRef.current?.getBoundingClientRect();
      const mouseCanvasX = (e.clientX - (rect?.left || 0) - pan.x) / zoom;
      const mouseCanvasY = (e.clientY - (rect?.top || 0) - pan.y) / zoom;
      setMarqueeBox(prev => prev ? { ...prev, currentX: mouseCanvasX, currentY: mouseCanvasY } : null);

      const x1 = Math.min(marqueeBox.startX, mouseCanvasX);
      const x2 = Math.max(marqueeBox.startX, mouseCanvasX);
      const y1 = Math.min(marqueeBox.startY, mouseCanvasY);
      const y2 = Math.max(marqueeBox.startY, mouseCanvasY);

      const intersectados = elementos.filter(elem => {
        return elem.x < x2 && (elem.x + elem.w) > x1 && elem.y < y2 && (elem.y + elem.h) > y1;
      }).map(elem => elem.id);

      setSeleccionIds(intersectados);
      return;
    }

    // Si estamos moviendo o redimensionando elemento(s)
    if (draggingAction && seleccionIds.length > 0) {
      const dx = (e.clientX - dragStartRef.current.mouseX) / zoom;
      const dy = (e.clientY - dragStartRef.current.mouseY) / zoom;

      // Movimiento en bloque de todos los módulos seleccionados
      if (draggingAction === "move") {
        const initList = dragStartRef.current.initialElements || [];
        setElementos(prev => prev.map(el => {
          const init = initList.find(i => i.id === el.id);
          if (!init) return el;
          if (el.bloqueado) return el; // Bloqueado con candado: no se mueve
          return {
            ...el,
            x: Math.min(canvasWidth - init.w, Math.max(0, snap(init.x + dx))),
            y: Math.min(canvasHeight - init.h, Math.max(0, snap(init.y + dy)))
          };
        }));
        return;
      }

      // Rotación interactiva alrededor del centro del módulo
      if (draggingAction === "rotate") {
        const targetId = dragStartRef.current.targetElemId || seleccionIds[0];
        const rect = containerRef.current?.getBoundingClientRect();
        const mouseCanvasX = (e.clientX - (rect?.left || 0) - pan.x) / zoom;
        const mouseCanvasY = (e.clientY - (rect?.top || 0) - pan.y) / zoom;
        const cx = dragStartRef.current.elemX + dragStartRef.current.elemW / 2;
        const cy = dragStartRef.current.elemY + dragStartRef.current.elemH / 2;
        let deg = Math.round((Math.atan2(mouseCanvasY - cy, mouseCanvasX - cx) * 180) / Math.PI + 90);
        deg = ((deg % 360) + 360) % 360;
        if (e.shiftKey) {
          deg = (Math.round(deg / 15) * 15) % 360;
        }
        setElementos(prev => prev.map(el => (el.id === targetId && !el.bloqueado ? { ...el, rotacion: deg } : el)));
        return;
      }

      // Redimensionamiento individual (proyectando el delta en el eje rotado del módulo)
      const targetId = dragStartRef.current.targetElemId || seleccionIds[0];
      setElementos(prev => prev.map(el => {
        if (el.id !== targetId) return el;
        if (el.bloqueado) return el; // Bloqueado con candado: no se redimensiona

        const rad = ((el.rotacion || 0) * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const ldx = dx * cos + dy * sin;
        const ldy = -dx * sin + dy * cos;
        const minSize = el.tipo === "linea" ? 8 : (snapGrid || 10);

        if (draggingAction === "resize-se") {
          return {
            ...el,
            w: Math.max(minSize, snap(dragStartRef.current.elemW + ldx)),
            h: Math.max(minSize, snap(dragStartRef.current.elemH + ldy))
          };
        } else if (draggingAction === "resize-e") {
          return {
            ...el,
            w: Math.max(minSize, snap(dragStartRef.current.elemW + ldx))
          };
        } else if (draggingAction === "resize-s") {
          return {
            ...el,
            h: Math.max(minSize, snap(dragStartRef.current.elemH + ldy))
          };
        } else if (draggingAction === "resize-w") {
          const newW = Math.max(minSize, snap(dragStartRef.current.elemW - ldx));
          const newX = snap(dragStartRef.current.elemX + (dragStartRef.current.elemW - newW));
          return { ...el, x: newX, w: newW };
        } else if (draggingAction === "resize-n") {
          const newH = Math.max(minSize, snap(dragStartRef.current.elemH - ldy));
          const newY = snap(dragStartRef.current.elemY + (dragStartRef.current.elemH - newH));
          return { ...el, y: newY, h: newH };
        } else if (draggingAction === "resize-nw") {
          const newW = Math.max(minSize, snap(dragStartRef.current.elemW - ldx));
          const newX = snap(dragStartRef.current.elemX + (dragStartRef.current.elemW - newW));
          const newH = Math.max(minSize, snap(dragStartRef.current.elemH - ldy));
          const newY = snap(dragStartRef.current.elemY + (dragStartRef.current.elemH - newH));
          return { ...el, x: newX, y: newY, w: newW, h: newH };
        } else if (draggingAction === "resize-ne") {
          const newW = Math.max(minSize, snap(dragStartRef.current.elemW + ldx));
          const newH = Math.max(minSize, snap(dragStartRef.current.elemH - ldy));
          const newY = snap(dragStartRef.current.elemY + (dragStartRef.current.elemH - newH));
          return { ...el, y: newY, w: newW, h: newH };
        } else if (draggingAction === "resize-sw") {
          const newW = Math.max(minSize, snap(dragStartRef.current.elemW - ldx));
          const newX = snap(dragStartRef.current.elemX + (dragStartRef.current.elemW - newW));
          const newH = Math.max(minSize, snap(dragStartRef.current.elemH + ldy));
          return { ...el, x: newX, w: newW, h: newH };
        }
        return el;
      }));
    }
  };

  const handleMouseUp = () => {
    if (isPanning) {
      setIsPanning(false);
    }
    if (marqueeBox) {
      setMarqueeBox(null);
    }
    if (draggingAction) {
      setDraggingAction(null);
      setElementos(current => {
        pushHistory(current);
        return current;
      });
    }
  };

  // Manejo de clic en fondo del lienzo (Deselección y Selección Marquee con Shift)
  const handleMouseDownCanvas = (e) => {
    // Si presiona Shift en modo editor al hacer clic en fondo, inicia Marquee selection
    if (modo === "editor" && e.shiftKey) {
      const rect = containerRef.current?.getBoundingClientRect();
      const mouseCanvasX = (e.clientX - (rect?.left || 0) - pan.x) / zoom;
      const mouseCanvasY = (e.clientY - (rect?.top || 0) - pan.y) / zoom;
      setMarqueeBox({
        startX: mouseCanvasX,
        startY: mouseCanvasY,
        currentX: mouseCanvasX,
        currentY: mouseCanvasY
      });
      return;
    }

    // Clic en el fondo deselecciona si no se presiona Shift o Ctrl
    if (e.target.tagName === "svg" || e.target.id === "canvas-bg") {
      if (!e.shiftKey && !e.ctrlKey) {
        setSeleccionIds([]);
        setPasilloDetalle(null);
      }
    }

    // Panning con clic primario en fondo o botón del medio
    if (e.button === 0 || e.button === 1) {
      setIsPanning(true);
      panStartRef.current = {
        x: e.clientX - pan.x,
        y: e.clientY - pan.y
      };
    }
  };

  // Zoom con rueda del ratón y gestos táctiles (Pinch to Zoom & Pan con 1 o 2 dedos en móvil)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Zoom con rueda del ratón en escritorio
    const onWheel = (e) => {
      e.preventDefault();
      const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
      setZoom(prev => Math.min(2.5, Math.max(0.2, prev * zoomFactor)));
    };

    // Gestos Touch en dispositivos móviles / tabletas
    let touchStartDist = 0;
    let touchStartZoom = 1;
    let touchStartPan = { x: 0, y: 0 };
    let isTouchingMap = false;

    const onTouchStart = (e) => {
      // 2 dedos: Pinch to Zoom
      if (e.touches.length === 2) {
        e.preventDefault();
        isTouchingMap = true;
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        touchStartDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        touchStartZoom = zoomRef.current;
        return;
      }

      // 1 dedo: Mover el mapa (Pan)
      if (e.touches.length === 1) {
        const target = e.target;
        const isMapSurface = target.tagName === "svg" || 
                             target.id === "canvas-bg" || 
                             target.getAttribute("id") === "canvas-bg" ||
                             target.tagName === "pattern" ||
                             (target.tagName === "rect" && !target.classList.contains("cursor-pointer"));
        
        if (isMapSurface) {
          e.preventDefault();
          isTouchingMap = true;
          const t1 = e.touches[0];
          touchStartPan = {
            x: t1.clientX - panRef.current.x,
            y: t1.clientY - panRef.current.y
          };
        }
      }
    };

    const onTouchMove = (e) => {
      if (!isTouchingMap) return;

      // 2 dedos: Pellizcar para hacer zoom (Pinch to zoom)
      if (e.touches.length === 2 && touchStartDist > 0) {
        e.preventDefault();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const currentDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        const factor = currentDist / touchStartDist;
        const newZoom = Math.min(2.5, Math.max(0.2, touchStartZoom * factor));
        setZoom(newZoom);
        return;
      }

      // 1 dedo: Desplazamiento del plano (Pan)
      if (e.touches.length === 1) {
        e.preventDefault();
        const t1 = e.touches[0];
        setPan({
          x: t1.clientX - touchStartPan.x,
          y: t1.clientY - touchStartPan.y
        });
      }
    };

    const onTouchEnd = (e) => {
      if (e.touches.length === 0) {
        isTouchingMap = false;
        touchStartDist = 0;
      } else if (e.touches.length === 1) {
        const t1 = e.touches[0];
        touchStartPan = {
          x: t1.clientX - panRef.current.x,
          y: t1.clientY - panRef.current.y
        };
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: false });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: false });
    el.addEventListener("touchcancel", onTouchEnd, { passive: false });

    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, []);

  // Actualizar propiedades del elemento seleccionado desde el Inspector
  const updateElemento = (field, value) => {
    if (!seleccionId) return;
    setElementos(prev => {
      const next = prev.map(el => {
        if (el.id !== seleccionId) return el;
        if (el.bloqueado && ["x", "y", "w", "h"].includes(field)) return el;
        const updated = { ...el, [field]: value };
        // Si cambia la sección, sugerir su color oficial si no se ha cambiado a mano
        if (field === "seccion") {
          updated.color = getSeccionColor(value);
        }
        // Si cambia el nombre, extraer código si aplica
        if (field === "nombre") {
          const cod = extraerCodigoPasillo(value);
          if (cod) updated.codigo = cod;
        }
        return updated;
      });
      pushHistory(next);
      return next;
    });
  };

  // Actualizar Pasillo y Lado (Izquierdo / Derecho / Único) de la góndola seleccionada
  const updatePasilloYLado = useCallback(async (nuevoPasillo, nuevoLado, { persistir = false, mostrarToast = false } = {}) => {
    if (!seleccionId) return;
    let ubicacionTexto = "";
    const next = elementosRef.current.map(el => {
      if (el.id !== seleccionId) return el;
      const pLimpio = (nuevoPasillo !== undefined ? nuevoPasillo : (el.pasillo || "")).trim();
      const lLimpio = (nuevoLado !== undefined ? nuevoLado : (el.lado || "")).trim();

      const codPasillo = pLimpio ? formatearCodigoPasillo(pLimpio) : "";
      let codigoGen = codPasillo;
      if (codPasillo && lLimpio && lLimpio !== "Único") {
        codigoGen = `${codPasillo} ${lLimpio}`.trim();
      }
      ubicacionTexto = codigoGen ? `Pasillo ${codigoGen}` : "";

      return {
        ...el,
        tipoUbicacion: "pasillo",
        pasillo: codPasillo,
        lado: lLimpio,
        gondola: "",
        codigo: ubicacionTexto
      };
    });

    elementosRef.current = next;
    setElementos(next);
    pushHistory(next);

    if (persistir) {
      try {
        await syncPlanoNube(next);
        if (mostrarToast && ubicacionTexto) {
          toast.success(`Ubicación guardada: ${ubicacionTexto}`);
        }
      } catch (err) {
        console.error("Error sincronizando pasillo en Firestore:", err);
        toast.error("No se pudo guardar la ubicación en la nube");
      }
    }
  }, [seleccionId, pushHistory, syncPlanoNube]);

  // Actualizar Pasillo y Lado en lote para selección múltiple
  const updatePasilloYLadoEnLote = useCallback(async (nuevoPasillo, nuevoLado) => {
    if (!seleccionIds || seleccionIds.length === 0) return;
    const next = elementosRef.current.map(el => {
      if (!seleccionIds.includes(el.id)) return el;
      const pLimpio = (nuevoPasillo !== undefined ? nuevoPasillo : (el.pasillo || "")).trim();
      const lLimpio = (nuevoLado !== undefined ? nuevoLado : (el.lado || "")).trim();

      const codPasillo = pLimpio ? formatearCodigoPasillo(pLimpio) : "";
      let codigoGen = codPasillo;
      if (codPasillo && lLimpio && lLimpio !== "Único") {
        codigoGen = `${codPasillo} ${lLimpio}`.trim();
      }

      return {
        ...el,
        tipoUbicacion: "pasillo",
        pasillo: codPasillo,
        lado: lLimpio,
        gondola: "",
        codigo: codigoGen ? `Pasillo ${codigoGen}` : (el.codigo || "")
      };
    });

    elementosRef.current = next;
    setElementos(next);
    pushHistory(next);

    try {
      await syncPlanoNube(next);
      toast.success(`Ubicación guardada en ${seleccionIds.length} módulos`);
    } catch (err) {
      console.error("Error sincronizando lote en Firestore:", err);
      toast.error("Error al guardar las ubicaciones en la nube");
    }
  }, [seleccionIds, pushHistory, syncPlanoNube]);

  const elementoSeleccionado = useMemo(() => {
    return seleccionIds.length === 1 ? elementos.find(e => e.id === seleccionIds[0]) : null;
  }, [elementos, seleccionIds]);

  // Sección activa del elemento seleccionado
  const seccionActivaElemento = elementoSeleccionado?.seccion || "";

  // Pestaña activa del inspector de módulo: "propiedades" | "categorizar" | "productos"
  const [tabInspector, setTabInspector] = useState("propiedades");
  const [desplegableTabsAbierto, setDesplegableTabsAbierto] = useState(false);

  // Secciones colapsables en "Propiedades" (ocultas por defecto a solicitud del usuario)
  const [mostrarColores, setMostrarColores] = useState(false);
  const [mostrarDimensiones, setMostrarDimensiones] = useState(false);
  const [mostrarComandos, setMostrarComandos] = useState(false);

  // Estados para la pestaña "Productos"
  const [busquedaProductoGondola, setBusquedaProductoGondola] = useState("");
  const [soloSeccionActual, setSoloSeccionActual] = useState(true);

  // Estado local para inputs de nueva góndola o pasillo en el inspector
  const [inputNuevaGondola, setInputNuevaGondola] = useState("");
  const [inputNuevoPasillo, setInputNuevoPasillo] = useState("");
  const [tipoUbicacionTab, setTipoUbicacionTab] = useState(null); // 'pasillo' | 'gondola' | null (auto)

  // Filtro de sección para el explorador cuando no hay góndola seleccionada
  const [seccionFiltroCategorizar, setSeccionFiltroCategorizar] = useState("Abarrotes");

  // Ubicación canónica calculada del elemento seleccionado (ej: "Pasillo 13-A Derecho" o "Góndola Carnicería 1")
  const ubicacionElementoSeleccionado = useMemo(() => {
    if (!elementoSeleccionado || elementoSeleccionado.tipo === "linea") return "";
    if (elementoSeleccionado.gondola) return elementoSeleccionado.gondola.trim();
    if (elementoSeleccionado.codigo && elementoSeleccionado.tipoUbicacion === "gondola") return elementoSeleccionado.codigo.trim();
    if (elementoSeleccionado.pasillo) {
      const ladoStr = elementoSeleccionado.lado && elementoSeleccionado.lado !== "Único" ? ` ${elementoSeleccionado.lado}` : "";
      return `Pasillo ${elementoSeleccionado.pasillo}${ladoStr}`.trim();
    }
    return "";
  }, [elementoSeleccionado]);

  // Productos actualmente vinculados a esta góndola/ubicación
  const productosEnGondolaActual = useMemo(() => {
    if (!ubicacionElementoSeleccionado || !Array.isArray(productos)) return [];
    const targetNorm = normalizeText(ubicacionElementoSeleccionado);
    const targetSinPasillo = targetNorm.replace(/^pasillo\s+/, "");
    return productos.filter(p => {
      const pUbiNorm = normalizeText(p.ubicacion || "");
      if (!pUbiNorm) return false;
      return pUbiNorm === targetNorm || pUbiNorm === targetSinPasillo || pUbiNorm === `pasillo ${targetSinPasillo}`;
    });
  }, [ubicacionElementoSeleccionado, productos]);

  // Productos disponibles/candidatos para asignar (filtrados por sección y búsqueda)
  const productosCandidatosGondola = useMemo(() => {
    if (!Array.isArray(productos)) return [];
    const secNorm = normalizeText(seccionActivaElemento);
    const busqNorm = normalizeText(busquedaProductoGondola.trim());

    return productos.filter(p => {
      if (soloSeccionActual && secNorm) {
        const catNorm = normalizeText(p.categoria || p.seccion || "");
        if (catNorm !== secNorm) return false;
      }
      if (busqNorm) {
        const nom = normalizeText(p.nombre || "");
        const ean = normalizeText(p.ean || "");
        const sku = normalizeText(p.sku || "");
        const mrc = normalizeText(p.marca || "");
        return nom.includes(busqNorm) || ean.includes(busqNorm) || sku.includes(busqNorm) || mrc.includes(busqNorm);
      }
      return true;
    }).slice(0, 40);
  }, [productos, seccionActivaElemento, soloSeccionActual, busquedaProductoGondola]);

  // Asignar producto a esta góndola
  const handleAsignarProductoAGondola = async (producto) => {
    if (!ubicacionElementoSeleccionado) {
      toast.error("Esta góndola no tiene pasillo o nombre asignado aún. Ve a 'Categorizar' primero.");
      setTabInspector("categorizar");
      return;
    }
    const nuevaUbi = ubicacionElementoSeleccionado;
    const secCat = seccionActivaElemento || producto.categoria || "";

    if (onActualizarProductoUbicacion) {
      onActualizarProductoUbicacion(producto.id, nuevaUbi, secCat);
    } else {
      try {
        await updateDoc(doc(db, "auditoria_productos", producto.id), {
          ubicacion: nuevaUbi,
          categoria: secCat,
          updatedAt: serverTimestamp()
        });
        toast.success(`✓ "${producto.nombre}" asignado a ${nuevaUbi}`);
      } catch (err) {
        console.error(err);
        toast.error("Error al asignar producto");
      }
    }
  };

  // Desvincular producto de esta góndola
  const handleDesvincularProductoDeGondola = async (producto) => {
    if (onActualizarProductoUbicacion) {
      onActualizarProductoUbicacion(producto.id, "", producto.categoria);
    } else {
      try {
        await updateDoc(doc(db, "auditoria_productos", producto.id), {
          ubicacion: "",
          updatedAt: serverTimestamp()
        });
        toast.success(`"${producto.nombre}" desvinculado`);
      } catch (err) {
        console.error(err);
        toast.error("Error al desvincular producto");
      }
    }
  };

  // Determinar si la selección actual es de tipo Góndola o Pasillo
  const tipoUbicacionActual = useMemo(() => {
    if (tipoUbicacionTab) return tipoUbicacionTab;
    if (elementoSeleccionado?.tipoUbicacion) return elementoSeleccionado.tipoUbicacion;
    if (elementoSeleccionado?.gondola) return "gondola";
    if (elementoSeleccionado?.pasillo) return "pasillo";
    const secNorm = normalizeText(seccionActivaElemento);
    const seccionesSinPasillo = ["carniceria", "pescaderia", "panaderia", "pasteleria", "fiambreria", "verduleria", "cajas", "servicios"];
    if (seccionesSinPasillo.includes(secNorm)) return "gondola";
    return "pasillo";
  }, [tipoUbicacionTab, elementoSeleccionado, seccionActivaElemento]);

  // Góndolas creadas para la sección del elemento seleccionado
  const gondolasDeSeccion = useMemo(() => {
    if (!seccionActivaElemento) return [];
    const secNorm = normalizeText(seccionActivaElemento);
    const mapa = new Map();

    // 1. Desde sectores de Firestore (prop sectores)
    (sectores || []).forEach(s => {
      if (normalizeText(s.seccion) === secNorm) {
        const nom = (s.nombre || "").trim();
        const tipoNorm = normalizeText(s.tipo || "");
        const isGondola = tipoNorm === "gondola" || normalizeText(nom).includes("gondola");
        if (isGondola && nom && !mapa.has(normalizeText(nom))) {
          mapa.set(normalizeText(nom), {
            id: s.id,
            nombre: nom,
            seccion: s.seccion,
            tipo: "Góndola",
            origen: "firestore",
            firestoreId: s.id
          });
        }
      }
    });

    // 2. Desde elementos en el mapa
    (elementos || []).forEach(el => {
      if (normalizeText(el.seccion) === secNorm) {
        const nom = (el.gondola || (el.tipoUbicacion === "gondola" ? el.codigo : "") || "").trim();
        if (nom && !mapa.has(normalizeText(nom))) {
          mapa.set(normalizeText(nom), {
            id: `map_${el.id}`,
            nombre: nom,
            seccion: el.seccion,
            tipo: "Góndola",
            origen: "mapa"
          });
        }
      }
    });

    return Array.from(mapa.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true }));
  }, [seccionActivaElemento, sectores, elementos]);

  // Pasillos creados para la sección del elemento seleccionado (unificados sin duplicar "11-C" y "Pasillo 11-C")
  const pasillosDeSeccion = useMemo(() => {
    if (!seccionActivaElemento) return [];
    const secNorm = normalizeText(seccionActivaElemento);
    const mapa = new Map();
    const getClavePasillo = (txt) => {
      const cod = extraerCodigoPasillo(txt);
      if (cod) return cod.toLowerCase();
      return normalizeText(txt || "").replace(/^pasillo\s+/, "").trim();
    };

    // 1. Desde sectores de Firestore (excluye estrictamente tipo Góndola)
    (sectores || []).forEach(s => {
      if (normalizeText(s.seccion) === secNorm) {
        const nom = (s.nombre || "").trim();
        const tipoNorm = normalizeText(s.tipo || "");
        const isGondola = tipoNorm === "gondola" || normalizeText(nom).includes("gondola");
        if (!isGondola && nom) {
          const key = getClavePasillo(nom);
          const cod = extraerCodigoPasillo(nom);
          const labelLimpio = cod ? formatearCodigoPasillo(cod) : nom.replace(/^pasillo\s+/i, "").trim();
          if (key && !mapa.has(key)) {
            mapa.set(key, {
              id: s.id,
              nombre: labelLimpio || nom,
              nombreOriginal: nom,
              seccion: s.seccion,
              tipo: "Pasillo",
              origen: "firestore",
              firestoreId: s.id
            });
          }
        }
      }
    });

    // 2. Desde elementos en el mapa
    (elementos || []).forEach(el => {
      if (normalizeText(el.seccion) === secNorm) {
        const p = (el.pasillo || "").trim();
        if (p) {
          const key = getClavePasillo(p);
          const labelLimpio = formatearCodigoPasillo(p);
          if (key && !mapa.has(key)) {
            mapa.set(key, {
              id: `map_${el.id}`,
              nombre: labelLimpio || p,
              seccion: el.seccion,
              tipo: "Pasillo",
              origen: "mapa"
            });
          }
        }
      }
    });

    return Array.from(mapa.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true }));
  }, [seccionActivaElemento, sectores, elementos]);

  // Góndolas para la sección filtrada en el explorador (cuando no hay selección en el plano)
  const gondolasDeSeccionFiltro = useMemo(() => {
    if (!seccionFiltroCategorizar) return [];
    const secNorm = normalizeText(seccionFiltroCategorizar);
    const mapa = new Map();

    (sectores || []).forEach(s => {
      if (normalizeText(s.seccion) === secNorm) {
        const nom = (s.nombre || "").trim();
        const tipoNorm = normalizeText(s.tipo || "");
        const isGondola = tipoNorm === "gondola" || normalizeText(nom).includes("gondola");
        if (isGondola && nom && !mapa.has(normalizeText(nom))) {
          mapa.set(normalizeText(nom), {
            id: s.id,
            nombre: nom,
            seccion: s.seccion,
            tipo: "Góndola",
            origen: "firestore",
            firestoreId: s.id
          });
        }
      }
    });

    (elementos || []).forEach(el => {
      if (normalizeText(el.seccion) === secNorm) {
        const nom = (el.gondola || (el.tipoUbicacion === "gondola" ? el.codigo : "") || "").trim();
        if (nom && !mapa.has(normalizeText(nom))) {
          mapa.set(normalizeText(nom), {
            id: `map_${el.id}`,
            nombre: nom,
            seccion: el.seccion,
            tipo: "Góndola",
            origen: "mapa"
          });
        }
      }
    });

    return Array.from(mapa.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true }));
  }, [seccionFiltroCategorizar, sectores, elementos]);

  // Pasillos para la sección filtrada en el explorador (cuando no hay selección en el plano)
  const pasillosDeSeccionFiltro = useMemo(() => {
    if (!seccionFiltroCategorizar) return [];
    const secNorm = normalizeText(seccionFiltroCategorizar);
    const mapa = new Map();
    const getClavePasillo = (txt) => {
      const cod = extraerCodigoPasillo(txt);
      if (cod) return cod.toLowerCase();
      return normalizeText(txt || "").replace(/^pasillo\s+/, "").trim();
    };

    (sectores || []).forEach(s => {
      if (normalizeText(s.seccion) === secNorm) {
        const nom = (s.nombre || "").trim();
        const tipoNorm = normalizeText(s.tipo || "");
        const isGondola = tipoNorm === "gondola" || normalizeText(nom).includes("gondola");
        if (!isGondola && nom) {
          const key = getClavePasillo(nom);
          const cod = extraerCodigoPasillo(nom);
          const labelLimpio = cod ? formatearCodigoPasillo(cod) : nom.replace(/^pasillo\s+/i, "").trim();
          if (key && !mapa.has(key)) {
            mapa.set(key, {
              id: s.id,
              nombre: labelLimpio || nom,
              nombreOriginal: nom,
              seccion: s.seccion,
              tipo: "Pasillo",
              origen: "firestore",
              firestoreId: s.id
            });
          }
        }
      }
    });

    (elementos || []).forEach(el => {
      if (normalizeText(el.seccion) === secNorm) {
        const p = (el.pasillo || "").trim();
        if (p) {
          const key = getClavePasillo(p);
          const labelLimpio = formatearCodigoPasillo(p);
          if (key && !mapa.has(key)) {
            mapa.set(key, {
              id: `map_${el.id}`,
              nombre: labelLimpio || p,
              seccion: el.seccion,
              tipo: "Pasillo",
              origen: "mapa"
            });
          }
        }
      }
    });

    return Array.from(mapa.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true }));
  }, [seccionFiltroCategorizar, sectores, elementos]);

  // Siguiente número de góndola para esta sección (ej: "Góndola Carnicería 1", "2"...)
  const siguienteNumeroGondola = useMemo(() => {
    if (!gondolasDeSeccion || gondolasDeSeccion.length === 0) return 1;
    let maxNum = 0;
    gondolasDeSeccion.forEach(g => {
      const match = g.nombre.match(/(\d+)/);
      if (match) {
        const n = parseInt(match[1], 10);
        if (n > maxNum) maxNum = n;
      }
    });
    return maxNum + 1;
  }, [gondolasDeSeccion]);

  // Actualizar Góndola asignada
  const updateGondolaAsignada = useCallback(async (nombreGondola, { persistir = false, mostrarToast = false } = {}) => {
    if (!seleccionId) return;
    const gLimpio = (nombreGondola || "").trim();
    const next = elementosRef.current.map(el => {
      if (el.id !== seleccionId) return el;
      return {
        ...el,
        tipoUbicacion: "gondola",
        gondola: gLimpio,
        codigo: gLimpio,
        pasillo: "",
        lado: ""
      };
    });

    elementosRef.current = next;
    setElementos(next);
    pushHistory(next);

    if (persistir) {
      try {
        await syncPlanoNube(next);
        if (mostrarToast && gLimpio) {
          toast.success(`Ubicación guardada: ${gLimpio}`);
        }
      } catch (err) {
        console.error("Error sincronizando góndola en Firestore:", err);
        toast.error("No se pudo guardar la góndola en la nube");
      }
    }
  }, [seleccionId, pushHistory, syncPlanoNube]);

  // Crear góndola en Firestore y asignarla al elemento
  const crearYAplicarGondola = useCallback(async (nombreGondola) => {
    const gLimpio = (nombreGondola || "").trim();
    if (!gLimpio) return;
    const sec = elementoSeleccionado?.seccion || "General";
    const secNorm = normalizeText(sec);
    const gNorm = normalizeText(gLimpio);

    try {
      const yaExiste = (sectores || []).some(s =>
        normalizeText(s.seccion) === secNorm && normalizeText(s.nombre) === gNorm
      );

      if (!yaExiste) {
        await addDoc(collection(db, "auditoria_sectores"), {
          nombre: gLimpio,
          seccion: sec,
          tipo: "Góndola",
          items: [],
          productos: [],
          createdAt: serverTimestamp()
        });
      }

      await updateGondolaAsignada(gLimpio, { persistir: true });
      setInputNuevaGondola("");
      toast.success(yaExiste ? `Góndola "${gLimpio}" asignada y guardada` : `Góndola "${gLimpio}" creada y guardada`);
      if (onRecargarSectores) onRecargarSectores();
    } catch (e) {
      console.error(e);
      toast.error("Error al guardar góndola");
    }
  }, [elementoSeleccionado, sectores, updateGondolaAsignada, onRecargarSectores]);

  // Crear pasillo en Firestore y asignarlo al elemento
  const crearYAplicarPasillo = useCallback(async (codPasillo) => {
    const pLimpio = (codPasillo || "").trim();
    if (!pLimpio) return;
    const sec = elementoSeleccionado?.seccion || "General";
    const secNorm = normalizeText(sec);
    const formateado = formatearCodigoPasillo(pLimpio);
    const nombreSector = `Pasillo ${formateado}`;
    const codExtraido = extraerCodigoPasillo(formateado);
    const ladoActual = elementoSeleccionado?.lado || "Único";

    try {
      const yaExiste = (sectores || []).some(s => {
        if (normalizeText(s.seccion) !== secNorm) return false;
        if (normalizeText(s.nombre) === normalizeText(nombreSector)) return true;
        if (codExtraido && extraerCodigoPasillo(s.nombre) === codExtraido) return true;
        return false;
      });

      if (!yaExiste) {
        await addDoc(collection(db, "auditoria_sectores"), {
          nombre: nombreSector,
          seccion: sec,
          tipo: "Pasillo",
          items: [],
          productos: [],
          createdAt: serverTimestamp()
        });
      }

      await updatePasilloYLado(formateado, ladoActual, { persistir: true });
      setInputNuevoPasillo("");
      const ladoLabel = ladoActual && ladoActual !== "Único" ? ` ${ladoActual}` : "";
      toast.success(
        yaExiste
          ? `Pasillo "${formateado}${ladoLabel}" asignado y guardado`
          : `Pasillo "${formateado}${ladoLabel}" creado y guardado`
      );
      if (onRecargarSectores) onRecargarSectores();
    } catch (e) {
      console.error(e);
      toast.error("Error al guardar pasillo");
    }
  }, [elementoSeleccionado, sectores, updatePasilloYLado, onRecargarSectores]);

  // Eliminar góndola o pasillo de la sección (Firestore + desvincular del mapa)
  const eliminarGondolaOPasillo = useCallback(async (item) => {
    if (!item) return;
    if (!window.confirm(`¿Seguro que deseas eliminar la ubicación "${item.nombre}"?`)) return;
    try {
      if (item.firestoreId) {
        await deleteDoc(doc(db, "auditoria_sectores", item.firestoreId));
      } else {
        const secNorm = normalizeText(seccionActivaElemento);
        const match = (sectores || []).find(s =>
          normalizeText(s.nombre) === normalizeText(item.nombre) &&
          normalizeText(s.seccion) === secNorm
        );
        if (match) {
          await deleteDoc(doc(db, "auditoria_sectores", match.id));
        }
      }

      const itemNorm = normalizeText(item.nombre);
      const itemCod = extraerCodigoPasillo(item.nombre);
      const next = elementosRef.current.map(el => {
        if (normalizeText(el.gondola || "") === itemNorm) {
          return { ...el, gondola: "", codigo: "" };
        }
        const elCod = extraerCodigoPasillo(el.pasillo || "");
        if (
          normalizeText(el.pasillo || "") === itemNorm ||
          normalizeText(el.codigo || "") === itemNorm ||
          (itemCod && elCod && elCod === itemCod && normalizeText(el.seccion || "") === normalizeText(seccionActivaElemento))
        ) {
          return { ...el, pasillo: "", lado: "", codigo: "" };
        }
        return el;
      });

      elementosRef.current = next;
      setElementos(next);
      pushHistory(next);
      await syncPlanoNube(next);

      toast.success(`Ubicación "${item.nombre}" eliminada`);
      if (onRecargarSectores) onRecargarSectores();
    } catch (e) {
      console.error(e);
      toast.error("Error al eliminar la ubicación");
    }
  }, [seccionActivaElemento, sectores, pushHistory, syncPlanoNube, onRecargarSectores]);

  const elementosSeleccionados = useMemo(() => {
    return elementos.filter(e => seleccionIds.includes(e.id));
  }, [elementos, seleccionIds]);

  const isTodosBloqueados = useMemo(() => {
    if (seleccionIds.length === 0) return false;
    const sel = elementos.filter(e => seleccionIds.includes(e.id));
    return sel.length > 0 && sel.every(e => e.bloqueado);
  }, [seleccionIds, elementos]);

  // Activar cuentagotas / tintero nativo (EyeDropper API de Chrome / Edge)
  const activarCuentagotas = async (forMulti = false) => {
    if (typeof window !== "undefined" && "EyeDropper" in window) {
      try {
        const eyeDropper = new window.EyeDropper();
        const result = await eyeDropper.open();
        if (result && result.sRGBHex) {
          const hex = result.sRGBHex.toLowerCase();
          agregarColorRecienteInmediato(hex);
          if (forMulti) {
            setElementos(prev => {
              const next = prev.map(el => {
                if (!seleccionIds.includes(el.id)) return el;
                return { ...el, color: hex };
              });
              pushHistory(next);
              return next;
            });
            toast.success(`Color ${hex} aplicado a ${seleccionIds.length} módulos`, { icon: "🎨" });
          } else {
            updateElemento("color", hex);
            toast.success(`Color tomado con tintero: ${hex}`, { icon: "🎨" });
          }
        }
      } catch (err) {
        // Cancelado por el usuario con Escape
      }
    } else {
      const input = document.getElementById(forMulti ? "multi-color-picker" : "single-color-picker");
      if (input) input.click();
    }
  };

  // Transformación de rotación centrada en el módulo
  const getModuleTransform = (elem) => {
    if (!elem.rotacion) return undefined;
    const cx = elem.x + elem.w / 2;
    const cy = elem.y + elem.h / 2;
    return `rotate(${elem.rotacion} ${cx} ${cy})`;
  };

  // Segmentos geométricos para líneas estéticas según su orientación
  const getLineaSegmentos = (elem) => {
    const x1 = elem.x;
    const y1 = elem.y;
    const x2 = elem.x + elem.w;
    const y2 = elem.y + elem.h;
    const cx = elem.x + elem.w / 2;
    const cy = elem.y + elem.h / 2;
    const orient = elem.orientacion || "h";
    if (orient === "v") return [{ x1: cx, y1, x2: cx, y2 }];
    if (orient === "diag1") return [{ x1, y1, x2, y2 }];
    if (orient === "diag2") return [{ x1, y1: y2, x2, y2: y1 }];
    if (orient === "cruz") return [{ x1, y1, x2, y2 }, { x1, y1: y2, x2, y2: y1 }];
    return [{ x1, y1: cy, x2, y2: cy }];
  };

  // Renderiza la figura base del módulo (óvalo/círculo cuando viene marcado como ellipse, o rectángulo redondeado)
  const renderModuleShape = (elem, { fill, stroke, strokeWidth, className, rx = 3 }) => {
    const isEllipse = elem.forma === "ellipse" || ((elem.id === "xl_209" || elem.id === "xl_210" || elem.id === "xl_309") && elem.forma !== "rect");
    if (isEllipse) {
      return (
        <ellipse
          cx={elem.x + elem.w / 2}
          cy={elem.y + elem.h / 2}
          rx={elem.w / 2}
          ry={elem.h / 2}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          className={className}
        />
      );
    }
    return (
      <rect
        x={elem.x}
        y={elem.y}
        width={elem.w}
        height={elem.h}
        rx={rx}
        ry={rx}
        fill={fill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        className={className}
      />
    );
  };

  // Renderizado SVG de texto multilínea para módulos (salto de línea automático cuando supera el tamaño del módulo)
  const renderSvgElementText = (elem, customFill = null) => {
    if (!elem.nombre) return null;
    const isVertical = elem.h > elem.w;
    const availLength = Math.max(10, (isVertical ? elem.h : elem.w) - 6);
    const availThickness = Math.max(10, (isVertical ? elem.w : elem.h) - 4);

    const baseFontSize = isVertical
      ? Math.min(11, Math.max(8, elem.w * 0.58))
      : Math.min(11, Math.max(8, elem.h * 0.52));

    const { lines, fontSize, lineHeight } = getWrappedSvgLines(
      elem.nombre,
      availLength,
      availThickness,
      baseFontSize,
      7
    );

    const cx = elem.x + elem.w / 2;
    const cy = elem.y + elem.h / 2;
    const fill = elem.textColor || customFill || "#090d16";

    if (isVertical) {
      return (
        <g transform={`rotate(-90, ${cx}, ${cy})`} pointerEvents="none">
          {lines.map((line, idx) => {
            const yOffset = (idx - (lines.length - 1) / 2) * lineHeight;
            return (
              <text
                key={idx}
                x={cx}
                y={cy + yOffset}
                textAnchor="middle"
                dominantBaseline="central"
                fill={fill}
                fontSize={fontSize}
                fontWeight="900"
                letterSpacing="0.3"
              >
                {line}
              </text>
            );
          })}
        </g>
      );
    }

    return (
      <g pointerEvents="none">
        {lines.map((line, idx) => {
          const yOffset = (idx - (lines.length - 1) / 2) * lineHeight;
          return (
            <text
              key={idx}
              x={cx}
              y={cy + yOffset}
              textAnchor="middle"
              dominantBaseline="central"
              fill={fill}
              fontSize={fontSize}
              fontWeight="900"
              letterSpacing="0.4"
            >
              {line}
            </text>
          );
        })}
      </g>
    );
  };

  // Renderizar asideros de redimensión interactivos para elemento seleccionado (cuando solo hay 1 seleccionado)
  const renderResizeHandles = (elem) => {
    if (modo !== "editor" || seleccionIds.length !== 1 || seleccionIds[0] !== elem.id) return null;

    if (elem.bloqueado) {
      return (
        <g pointerEvents="none">
          {/* Marco de selección ámbar punteado para indicar elemento bloqueado */}
          <rect
            x={elem.x - 2}
            y={elem.y - 2}
            width={elem.w + 4}
            height={elem.h + 4}
            fill="none"
            stroke="#f59e0b"
            strokeWidth="2.5"
            strokeDasharray="5, 3"
          />
          {/* Badge de Candado en la esquina superior derecha */}
          <g transform={`translate(${elem.x + elem.w - 18}, ${Math.max(2, elem.y - 10)})`}>
            <rect width="18" height="18" rx="5" fill="#f59e0b" stroke="#ffffff" strokeWidth="1" />
            <text x="9" y="13" textAnchor="middle" fontSize="11" fill="#000000" fontWeight="bold">🔒</text>
          </g>
        </g>
      );
    }

    return (
      <g pointerEvents="all">
        {/* Marco de selección punteado */}
        <rect
          x={elem.x - 3}
          y={elem.y - 3}
          width={elem.w + 6}
          height={elem.h + 6}
          fill="none"
          stroke="#ec4899"
          strokeWidth="2"
          strokeDasharray="4, 4"
          pointerEvents="none"
        />

        {/* Esquinas (NW, NE, SW, SE) */}
        <rect
          x={elem.x - 5}
          y={elem.y - 5}
          width="10"
          height="10"
          fill="#ec4899"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-nw-resize"
          onMouseDown={(e) => handleMouseDownElement(e, elem.id, "resize-nw")}
        />
        <rect
          x={elem.x + elem.w - 5}
          y={elem.y - 5}
          width="10"
          height="10"
          fill="#ec4899"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-ne-resize"
          onMouseDown={(e) => handleMouseDownElement(e, elem.id, "resize-ne")}
        />
        <rect
          x={elem.x - 5}
          y={elem.y + elem.h - 5}
          width="10"
          height="10"
          fill="#ec4899"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-sw-resize"
          onMouseDown={(e) => handleMouseDownElement(e, elem.id, "resize-sw")}
        />
        <rect
          x={elem.x + elem.w - 5}
          y={elem.y + elem.h - 5}
          width="10"
          height="10"
          fill="#ec4899"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-se-resize"
          onMouseDown={(e) => handleMouseDownElement(e, elem.id, "resize-se")}
        />

        {/* Bordes laterales (N, S, W, E) */}
        <rect
          x={elem.x + elem.w / 2 - 5}
          y={elem.y - 5}
          width="10"
          height="8"
          fill="#ec4899"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-n-resize"
          onMouseDown={(e) => handleMouseDownElement(e, elem.id, "resize-n")}
        />
        <rect
          x={elem.x + elem.w / 2 - 5}
          y={elem.y + elem.h - 3}
          width="10"
          height="8"
          fill="#ec4899"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-s-resize"
          onMouseDown={(e) => handleMouseDownElement(e, elem.id, "resize-s")}
        />
        <rect
          x={elem.x - 5}
          y={elem.y + elem.h / 2 - 5}
          width="8"
          height="10"
          fill="#ec4899"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-w-resize"
          onMouseDown={(e) => handleMouseDownElement(e, elem.id, "resize-w")}
        />
        <rect
          x={elem.x + elem.w - 3}
          y={elem.y + elem.h / 2 - 5}
          width="8"
          height="10"
          fill="#ec4899"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-e-resize"
          onMouseDown={(e) => handleMouseDownElement(e, elem.id, "resize-e")}
        />

        {/* Asidero circular superior para girar el módulo libremente (Shift = saltos de 15°) */}
        <line
          x1={elem.x + elem.w / 2}
          y1={elem.y - 3}
          x2={elem.x + elem.w / 2}
          y2={elem.y - 22}
          stroke="#a855f7"
          strokeWidth="1.5"
          strokeDasharray="3, 2"
          pointerEvents="none"
        />
        <circle
          cx={elem.x + elem.w / 2}
          cy={elem.y - 26}
          r="6.5"
          fill="#a855f7"
          stroke="#ffffff"
          strokeWidth="1.5"
          className="cursor-grab active:cursor-grabbing"
          onMouseDown={(e) => handleMouseDownElement(e, elem.id, "rotate")}
        >
          <title>Arrastra para girar (mantén Shift para pasos de 15°)</title>
        </circle>
        {draggingAction === "rotate" && (
          <g pointerEvents="none">
            <rect
              x={elem.x + elem.w / 2 + 11}
              y={elem.y - 35}
              width="38"
              height="18"
              rx="4"
              fill="#0f172a"
              stroke="#a855f7"
              strokeWidth="1"
            />
            <text
              x={elem.x + elem.w / 2 + 30}
              y={elem.y - 22.5}
              textAnchor="middle"
              fill="#e9d5ff"
              fontSize="10"
              fontWeight="800"
            >
              {elem.rotacion || 0}°
            </text>
          </g>
        )}
      </g>
    );
  };

  const [productoFocoInfo, setProductoFocoInfo] = useState(null);

  // Buscador inteligente de góndola exacta por Pasillo y Lado o por Góndola (ej: "Pasillo 9-D Derecho", "Góndola Carnicería 1", etc.)
  const buscarGondolaPorUbicacion = useCallback((ubiString, seccionProd = "") => {
    if (!ubiString) return null;
    const ubiNorm = normalizeText(ubiString);

    // 0. Coincidencia exacta por góndola asignada o código directo (ej: "Góndola Carnicería 1")
    let match = elementos.find(e => {
      if (e.tipo === "linea") return false;
      const gNorm = normalizeText(e.gondola || "");
      const cNorm = normalizeText(e.codigo || "");
      const uNorm = normalizeText(e.ubicacion || "");
      return (gNorm && gNorm === ubiNorm) || (cNorm && cNorm === ubiNorm) || (uNorm && uNorm === ubiNorm);
    });
    if (match) return match;

    // 1. Coincidencia exacta con pasillo + lado (ej: "pasillo 9-d derecho" o "9-d derecho")
    match = elementos.find(e => {
      if (e.tipo === "linea") return false;
      const cod1 = normalizeText(`${e.pasillo || ""} ${e.lado || ""}`);
      const cod2 = normalizeText(`pasillo ${e.pasillo || ""} ${e.lado || ""}`);
      const cod3 = normalizeText(e.codigo || "");
      return (cod1 && cod1 === ubiNorm) || (cod2 && cod2 === ubiNorm) || (cod3 && cod3 === ubiNorm);
    });
    if (match) return match;

    // 2. Si el producto especifica lado ("derecho" o "izquierdo") y pasillo ("9-d"):
    const esDerecho = ubiNorm.includes("derech");
    const esIzquierdo = ubiNorm.includes("izquierd");
    const codPasillo = extraerCodigoPasillo(ubiString);

    if (codPasillo && (esDerecho || esIzquierdo)) {
      match = elementos.find(e => {
        if (e.tipo === "linea") return false;
        const eCod = extraerCodigoPasillo(e.pasillo || e.codigo || e.nombre || "");
        if (eCod !== codPasillo) return false;
        const eLado = normalizeText(`${e.lado || ""} ${e.codigo || ""}`);
        if (esDerecho && eLado.includes("derech")) return true;
        if (esIzquierdo && eLado.includes("izquierd")) return true;
        return false;
      });
      if (match) return match;
    }

    // 3. Coincidencia por código de pasillo (ej: "9-D" o "9D"), sin confundir lado opuesto
    if (codPasillo) {
      match = elementos.find(e => {
        if (e.tipo === "linea") return false;
        const eCod = extraerCodigoPasillo(e.pasillo || e.codigo || e.nombre || "");
        if (eCod !== codPasillo) return false;
        const eLado = normalizeText(`${e.lado || ""} ${e.codigo || ""}`);
        if (esDerecho && eLado.includes("izquierd")) return false;
        if (esIzquierdo && eLado.includes("derech")) return false;
        return true;
      });
      if (match) return match;
    }

    // 4. Coincidencia en nombre del módulo (ej: "VINOS 9-D")
    match = elementos.find(e => {
      if (e.tipo === "linea") return false;
      const n = normalizeText(e.nombre || "");
      return n && (n.includes(ubiNorm) || ubiNorm.includes(n));
    });
    if (match) return match;

    // 5. Coincidencia por sección
    if (seccionProd) {
      const secNorm = normalizeText(seccionProd);
      match = elementos.find(e => e.tipo !== "linea" && normalizeText(e.seccion || "") === secNorm);
      if (match) return match;
    }

    return null;
  }, [elementos]);

  // Si viene un producto enfocado desde afuera (ej: clic en "Ver en mapa")
  useEffect(() => {
    if (!productoEnfocado) return;
    const target = buscarGondolaPorUbicacion(
      productoEnfocado.ubicacion || productoEnfocado.sector,
      productoEnfocado.seccion || productoEnfocado.categoria
    );

    if (target) {
      setModo("interactivo");
      iluminarSector(target, productoEnfocado.nombre, productoEnfocado);
      toast.success(
        `Ubicado en ${target.codigo || (target.pasillo ? `Pasillo ${target.pasillo} ${target.lado || ""}` : target.nombre)}`,
        { icon: "📍", duration: 3500 }
      );
    }
  }, [productoEnfocado, buscarGondolaPorUbicacion]);

  // Iluminar un sector en Modo Interactivo
  const iluminarSector = (target, nombreItem = "", prodObj = null) => {
    setSpotlightActivo(target);
    setPasilloDetalle(target);
    setProductoFocoInfo(prodObj);

    // Centrar vista en el elemento iluminado
    const targetCenterX = target.x + target.w / 2;
    const targetCenterY = target.y + target.h / 2;
    const contW = containerRef.current?.clientWidth || 900;
    const contH = containerRef.current?.clientHeight || 650;
    setPan({
      x: contW / 2 - targetCenterX * zoom,
      y: contH / 2 - targetCenterY * zoom
    });
  };

  // Búsqueda en tiempo real (respeta Pasillo + Lado exacto Izquierdo/Derecho y Góndolas)
  const resultadosBusqueda = useMemo(() => {
    if (!busqueda.trim()) return [];
    const q = normalizeText(busqueda);

    const matchPasillos = elementos.filter(e =>
      e.tipo !== "linea" && (
        normalizeText(e.nombre || "").includes(q) ||
        normalizeText(e.codigo || "").includes(q) ||
        normalizeText(e.gondola || "").includes(q) ||
        normalizeText(`${e.pasillo || ""} ${e.lado || ""}`).includes(q) ||
        normalizeText(e.seccion || "").includes(q) ||
        normalizeText(e.desc || "").includes(q)
      )
    ).slice(0, 5).map(e => ({
      tipo: "pasillo",
      titulo: `${e.nombre || e.codigo || "Góndola"} • ${e.seccion || "General"}`,
      subtitulo: e.codigo || e.gondola || e.desc || "Zona del local",
      target: e
    }));

    const matchProds = productos.filter(p =>
      normalizeText(p.nombre || "").includes(q) ||
      normalizeText(p.ean || "").includes(q) ||
      normalizeText(p.sku || "").includes(q) ||
      normalizeText(p.ubicacion || p.sector || "").includes(q)
    ).slice(0, 8).map(p => {
      const target = buscarGondolaPorUbicacion(p.ubicacion || p.sector, p.categoria || p.seccion);
      return {
        tipo: "producto",
        titulo: p.nombre,
        subtitulo: `Ubicación: ${p.ubicacion || p.sector || "Sin asignar"}`,
        producto: p,
        target
      };
    });

    return [...matchProds, ...matchPasillos];
  }, [busqueda, elementos, productos, buscarGondolaPorUbicacion]);

  // Productos ubicados exactamente en la góndola / lado de pasillo seleccionado
  const productosEnPasillo = useMemo(() => {
    if (!pasilloDetalle) return [];

    // Caso 1: Góndola con nombre propio
    if (pasilloDetalle.gondola || (pasilloDetalle.codigo && pasilloDetalle.tipoUbicacion === "gondola")) {
      const targetGondola = normalizeText(pasilloDetalle.gondola || pasilloDetalle.codigo);
      return productos.filter(p => {
        const pUbi = normalizeText(p.ubicacion || p.sector || "");
        return pUbi && pUbi === targetGondola;
      });
    }

    // Caso 2: Pasillo con código y lado (distingue Izquierdo vs Derecho vs Único)
    const codDetalle = extraerCodigoPasillo(pasilloDetalle.pasillo || pasilloDetalle.codigo || "");
    const ladoDetalle = normalizeText(pasilloDetalle.lado || "");
    const detalleEsDer = ladoDetalle.includes("derech");
    const detalleEsIzq = ladoDetalle.includes("izquierd");

    if (codDetalle) {
      const ladoCanon = pasilloDetalle.lado && pasilloDetalle.lado !== "Único" ? ` ${pasilloDetalle.lado}` : "";
      const ubiCanon = normalizeText(`Pasillo ${formatearCodigoPasillo(codDetalle)}${ladoCanon}`);
      const ubiSinPrefijo = ubiCanon.replace(/^pasillo\s+/, "");

      return productos.filter(p => {
        const rawUbi = p.ubicacion || p.sector || "";
        const pUbi = normalizeText(rawUbi);
        if (!pUbi) return false;

        if (pUbi === ubiCanon || pUbi === ubiSinPrefijo) return true;

        const pCod = extraerCodigoPasillo(rawUbi);
        if (pCod !== codDetalle) return false;

        const prodEsDer = pUbi.includes("derech");
        const prodEsIzq = pUbi.includes("izquierd");

        if (detalleEsDer) return prodEsDer;
        if (detalleEsIzq) return prodEsIzq;
        return !prodEsDer && !prodEsIzq;
      });
    }

    // Caso 3: Respaldo por nombre del módulo
    const nombreMatch = normalizeText(pasilloDetalle.nombre || "");
    if (!nombreMatch) return [];
    return productos.filter(p => {
      const pUbi = normalizeText(p.ubicacion || "");
      const pSec = normalizeText(p.sector || "");
      return (pUbi && pUbi === nombreMatch) || (pSec && pSec === nombreMatch);
    });
  }, [pasilloDetalle, productos]);

  return (
    <div className={
      pantallaCompleta
        ? "fixed inset-0 z-50 bg-[#070b14] w-screen h-screen flex flex-col p-3 sm:p-5 overflow-hidden animate-fadeIn select-none"
        : "space-y-4 select-none"
    }>
      {/* Estilos para animación de Radar Neón */}
      <style>{`
        @keyframes neonPulse {
          0%, 100% {
            filter: drop-shadow(0 0 12px rgba(236, 72, 153, 0.9)) drop-shadow(0 0 25px rgba(168, 85, 247, 0.8));
            stroke-width: 4px;
          }
          50% {
            filter: drop-shadow(0 0 25px rgba(236, 72, 153, 1)) drop-shadow(0 0 45px rgba(236, 72, 153, 1));
            stroke-width: 6px;
          }
        }
        .elem-spotlight-pulse {
          animation: neonPulse 1.2s infinite ease-in-out !important;
          stroke: #ec4899 !important;
        }
      `}</style>

      {/* Barra de Control Principal (Modo, Herramientas, Guardar) */}
      <div className={`p-3 sm:p-5 rounded-2xl sm:rounded-3xl border ${t.border} ${t.bgCard} shadow-xl flex flex-col gap-3 sm:gap-4`}>
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 sm:gap-4">
          
          {/* Título & Toggle Modo */}
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className={`p-2 sm:p-2.5 rounded-xl sm:rounded-2xl ${modo === 'editor' ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30' : 'bg-purple-500/15 text-purple-400 border border-purple-500/30'}`}>
              <span className="material-symbols-outlined text-[20px] sm:text-[24px]">
                {modo === 'editor' ? 'design_services' : 'map'}
              </span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className={`text-sm sm:text-lg font-black ${t.text}`}>
                  {modo === 'editor' ? 'Estudio de Plano' : 'Mapa Interactivo'}
                </h2>
                <span className={`text-[9px] sm:text-[10px] px-2 py-0.5 rounded-full font-bold border ${
                  modo === 'editor' 
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' 
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                }`}>
                  {modo === 'editor' ? 'CONSTRUCTOR' : 'NAVEGACIÓN'}
                </span>
              </div>
              <p className={`text-xs ${t.textSecondary} hidden sm:block`}>
                {modo === 'editor' 
                  ? 'Dibuja, arrastra y alinea góndolas y zonas con cuadrícula magnética.' 
                  : 'Busca productos o toca un pasillo para ver su ubicación en tiempo real.'}
              </p>
            </div>
          </div>

          {/* Selector de Modo & Acciones */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            
            {/* Toggle de Modo */}
            <div className={`p-1 rounded-xl sm:rounded-2xl ${t.bgInput} border ${t.border} flex items-center`}>
              <button
                onClick={() => setModo("interactivo")}
                className={`px-3 py-1.5 rounded-lg sm:rounded-xl text-xs font-black transition-all flex items-center gap-1.5 ${
                  modo === "interactivo"
                    ? "bg-purple-600 text-white shadow-md"
                    : `${t.textSecondary} hover:text-white`
                }`}
              >
                <span className="material-symbols-outlined" style={{ fontSize: 16 }}>visibility</span>
                <span>Ver Mapa</span>
              </button>
              <button
                onClick={() => setModo("editor")}
                className={`px-3 py-1.5 rounded-lg sm:rounded-xl text-xs font-black transition-all flex items-center gap-1.5 ${
                  modo === "editor"
                    ? "bg-amber-500 text-slate-950 shadow-md font-extrabold"
                    : `${t.textSecondary} hover:text-white`
                }`}
              >
                <span className="material-symbols-outlined" style={{ fontSize: 16 }}>edit</span>
                <span>Diseñar</span>
              </button>
            </div>

            {/* Acciones en Modo Editor */}
            {modo === "editor" && (
              <>
                <button
                  onClick={undo}
                  disabled={historyIdx <= 0}
                  className={`p-2 rounded-xl text-xs font-bold border ${t.border} ${t.bgInput} ${historyIdx <= 0 ? 'opacity-40 cursor-not-allowed' : 'hover:text-white'} transition-all`}
                  title="Deshacer (Ctrl+Z)"
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 17 }}>undo</span>
                </button>
                <button
                  onClick={redo}
                  disabled={historyIdx >= history.length - 1}
                  className={`p-2 rounded-xl text-xs font-bold border ${t.border} ${t.bgInput} ${historyIdx >= history.length - 1 ? 'opacity-40 cursor-not-allowed' : 'hover:text-white'} transition-all`}
                  title="Rehacer (Ctrl+Y)"
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 17 }}>redo</span>
                </button>

                {/* Copiar y Pegar en Barra Superior */}
                <button
                  onClick={copiarSeleccionado}
                  disabled={seleccionIds.length === 0}
                  className={`p-2 rounded-xl text-xs font-bold border ${t.border} ${t.bgInput} ${seleccionIds.length === 0 ? 'opacity-40 cursor-not-allowed' : 'hover:text-white hover:border-blue-500/40 text-blue-300'} transition-all`}
                  title={seleccionIds.length > 0 ? `Copiar ${seleccionIds.length} módulo(s) seleccionado(s) (Ctrl+C)` : "Selecciona uno o más módulos para copiar"}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 17 }}>content_copy</span>
                </button>
                <button
                  onClick={pegarElemento}
                  disabled={!portapapeles || (Array.isArray(portapapeles) && portapapeles.length === 0)}
                  className={`p-2 rounded-xl text-xs font-bold border ${t.border} ${t.bgInput} ${!portapapeles ? 'opacity-40 cursor-not-allowed' : 'text-purple-300 border-purple-500/40 hover:text-white hover:bg-purple-600/20'} transition-all`}
                  title={portapapeles ? "Pegar módulos del portapapeles (Ctrl+V)" : "Portapapeles vacío (copia con Ctrl+C)"}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 17 }}>content_paste</span>
                </button>

                {/* Botón Guardar en Nube */}
                <button
                  onClick={guardarPlanoEnFirestore}
                  disabled={guardandoPlano}
                  className="px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-xl text-xs font-black bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 transition-all hover:scale-105"
                  title="Guardar plano en la nube para que todos los usuarios lo vean"
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 17 }}>save</span>
                  <span>{guardandoPlano ? "..." : "Guardar"}</span>
                </button>
              </>
            )}

            {/* Zoom / Reset */}
            <div className={`p-1 rounded-xl sm:rounded-2xl ${t.bgInput} border ${t.border} flex items-center gap-1 text-xs`}>
              <button
                onClick={() => setZoom(prev => Math.max(0.2, prev - 0.1))}
                className="w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-lg hover:bg-white/10 text-slate-300 text-xs"
                title="Alejar"
              >
                -
              </button>
              <span className="px-1.5 sm:px-2 font-mono text-[10px] sm:text-[11px] font-bold text-slate-300">
                {Math.round(zoom * 100)}%
              </span>
              <button
                onClick={() => setZoom(prev => Math.min(2.5, prev + 0.1))}
                className="w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-lg hover:bg-white/10 text-slate-300 text-xs"
                title="Acercar"
              >
                +
              </button>
              <button
                onClick={() => {
                  setZoom(0.55);
                  setPan({ x: 20, y: 20 });
                }}
                className="px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-lg hover:bg-white/10 text-[10px] font-bold text-purple-300"
                title="Restablecer Vista"
              >
                Centrar
              </button>
            </div>

            {/* Botón Pantalla Completa */}
            <button
              onClick={() => setPantallaCompleta(!pantallaCompleta)}
              className={`px-2.5 sm:px-3 py-1.5 rounded-xl sm:rounded-2xl text-xs font-bold border transition-all flex items-center gap-1 sm:gap-1.5 shadow-md ${
                pantallaCompleta
                  ? "bg-purple-600 text-white border-purple-400 ring-2 ring-purple-500/40"
                  : `${t.bgInput} ${t.textSecondary} ${t.border} hover:text-white hover:border-purple-500/40`
              }`}
              title={pantallaCompleta ? "Salir de Pantalla Completa (Esc)" : "Abrir Estudio en Pantalla Completa"}
            >
              <span className="material-symbols-outlined text-[16px] sm:text-[18px]">
                {pantallaCompleta ? "fullscreen_exit" : "fullscreen"}
              </span>
              <span className="hidden sm:inline">{pantallaCompleta ? "Salir" : "Pantalla Completa"}</span>
            </button>

            {/* Botón Alternar Panel Lateral / Solo Mapa */}
            <button
              onClick={() => setPanelLateralVisible(!panelLateralVisible)}
              className={`px-2.5 sm:px-3 py-1.5 rounded-xl sm:rounded-2xl text-xs font-bold border transition-all flex items-center gap-1 sm:gap-1.5 shadow-md ${
                !panelLateralVisible
                  ? "bg-indigo-600 text-white border-indigo-400 ring-2 ring-indigo-500/40"
                  : `${t.bgInput} ${t.textSecondary} ${t.border} hover:text-white hover:border-purple-500/40`
              }`}
              title={panelLateralVisible ? "Ocultar panel lateral (Ver mapa completo sin nada a los lados)" : "Mostrar panel lateral"}
            >
              <span className="material-symbols-outlined text-[16px] sm:text-[18px]">
                {panelLateralVisible ? "dock_to_right" : "view_sidebar"}
              </span>
              <span className="hidden sm:inline">{panelLateralVisible ? "Ocultar Lateral" : "Solo Mapa"}</span>
            </button>

            {/* Botón Exportar a Excel */}
            <button
              onClick={exportarPlanoExcel}
              className="px-2.5 sm:px-3 py-1.5 rounded-xl sm:rounded-2xl text-xs font-bold border transition-all flex items-center gap-1 sm:gap-1.5 shadow-md bg-emerald-600/15 hover:bg-emerald-600 text-emerald-300 hover:text-white border-emerald-500/40 active:scale-95"
              title="Descargar el plano completo, góndolas y productos en Excel (.xlsx)"
            >
              <span className="material-symbols-outlined text-[16px] sm:text-[18px]">table_chart</span>
              <span className="hidden sm:inline">Excel</span>
            </button>

          </div>
        </div>

        {/* Barra de Herramientas de Creación (Solo en Modo Editor) */}
        {modo === "editor" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 sm:pt-3 border-t border-white/5">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0 py-0.5">
              <span className={`text-[10px] sm:text-xs font-bold ${t.textSecondary} shrink-0 mr-0.5`}>+ Agregar:</span>
              <button
                onClick={() => agregarElemento("gondola_h")}
                className="shrink-0 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg sm:rounded-xl text-xs font-bold bg-blue-600/20 text-blue-300 border border-blue-500/40 hover:bg-blue-600 hover:text-white transition-all flex items-center gap-1 shadow-sm"
              >
                <span className="material-symbols-outlined text-[15px]">table_rows</span>
                <span>Góndola H</span>
              </button>
              <button
                onClick={() => agregarElemento("gondola_v")}
                className="shrink-0 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg sm:rounded-xl text-xs font-bold bg-purple-600/20 text-purple-300 border border-purple-500/40 hover:bg-purple-600 hover:text-white transition-all flex items-center gap-1 shadow-sm"
              >
                <span className="material-symbols-outlined text-[15px]">view_column</span>
                <span>Góndola V</span>
              </button>
              <button
                onClick={() => agregarElemento("zona")}
                className="shrink-0 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg sm:rounded-xl text-xs font-bold bg-amber-600/20 text-amber-300 border border-amber-500/40 hover:bg-amber-600 hover:text-white transition-all flex items-center gap-1 shadow-sm"
              >
                <span className="material-symbols-outlined text-[15px]">crop_square</span>
                <span>Sección</span>
              </button>
              <button
                onClick={() => agregarElemento("pasillo")}
                className="shrink-0 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg sm:rounded-xl text-xs font-bold bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-600 hover:text-white transition-all flex items-center gap-1 shadow-sm"
              >
                <span className="material-symbols-outlined text-[15px]">directions_walk</span>
                <span>Pasillo</span>
              </button>
              <div className="shrink-0 flex items-center rounded-lg sm:rounded-xl border border-slate-500/40 bg-slate-700/25 overflow-hidden shadow-sm">
                <span className="px-2 py-1 sm:py-1.5 text-[11px] font-bold text-slate-300 border-r border-slate-500/30">
                  Línea:
                </span>
                <button
                  onClick={() => agregarElemento("linea_h")}
                  className="px-2 py-1 sm:py-1.5 text-xs font-black text-slate-200 hover:bg-slate-600 hover:text-white transition-colors border-r border-slate-500/30"
                  title="Agregar línea horizontal (—)"
                >
                  —
                </button>
                <button
                  onClick={() => agregarElemento("linea_v")}
                  className="px-2 py-1 sm:py-1.5 text-xs font-black text-slate-200 hover:bg-slate-600 hover:text-white transition-colors border-r border-slate-500/30"
                  title="Agregar línea vertical (|)"
                >
                  |
                </button>
                <button
                  onClick={() => agregarElemento("linea_cruz")}
                  className="px-2 py-1 sm:py-1.5 text-xs font-black text-slate-200 hover:bg-slate-600 hover:text-white transition-colors"
                  title="Agregar línea cruzada / diagonal (╲)"
                >
                  ╲
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 py-0.5">
              {/* Selector de Imán (Snap to Grid) */}
              <div className="flex items-center gap-1 text-xs shrink-0">
                <span className={`text-[10px] sm:text-[11px] font-bold ${t.textSecondary}`}>Imán:</span>
                {[0, 10, 20, 40].map(sz => (
                  <button
                    key={sz}
                    onClick={() => setSnapGrid(sz)}
                    className={`px-1.5 py-0.5 sm:px-2 sm:py-1 rounded-md sm:rounded-lg text-[10px] font-black border transition-all ${
                      snapGrid === sz
                        ? "bg-purple-600 text-white border-purple-400"
                        : `${t.bgInput} ${t.textSecondary} ${t.border} hover:text-white`
                    }`}
                  >
                    {sz === 0 ? "Off" : `${sz}px`}
                  </button>
                ))}
              </div>

              {/* Botón Plantilla, Respaldo JSON y Vaciar */}
              <div className="flex items-center gap-1 shrink-0">
                <input
                  ref={importInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={importarPlanoJson}
                  className="hidden"
                />
                <button
                  onClick={exportarPlanoJson}
                  className={`p-1 rounded-lg sm:rounded-xl text-xs font-bold border ${t.border} ${t.bgInput} ${t.textSecondary} hover:text-white`}
                  title="Descargar respaldo JSON del mapa actual"
                >
                  <span className="material-symbols-outlined text-[15px] sm:text-[17px]">download</span>
                </button>
                <button
                  onClick={exportarPlanoExcel}
                  className="p-1 rounded-lg sm:rounded-xl text-xs font-bold border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-600 hover:text-white transition-all"
                  title="Exportar plano y catálogo a Excel (.xlsx)"
                >
                  <span className="material-symbols-outlined text-[15px] sm:text-[17px]">table_chart</span>
                </button>
                <button
                  onClick={() => importInputRef.current?.click()}
                  className={`p-1 rounded-lg sm:rounded-xl text-xs font-bold border ${t.border} ${t.bgInput} ${t.textSecondary} hover:text-white`}
                  title="Importar respaldo JSON del mapa"
                >
                  <span className="material-symbols-outlined text-[15px] sm:text-[17px]">upload</span>
                </button>
                <button
                  onClick={cargarPlantillaInicial}
                  className={`px-2 py-1 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold border ${t.border} ${t.bgInput} ${t.textSecondary} hover:text-white`}
                  title="Cargar plantilla base del supermercado"
                >
                  Plantilla Base
                </button>
                <button
                  onClick={vaciarLienzo}
                  className="p-1 rounded-lg sm:rounded-xl text-xs font-bold border border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-500/20 hover:text-red-200"
                  title="Limpiar todo el lienzo para empezar de cero"
                >
                  <span className="material-symbols-outlined text-[15px] sm:text-[17px]">delete_sweep</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* Barra de Búsqueda Interactiva (Solo en Modo Interactivo) */
          <div className="relative pt-2 border-t border-white/5">
            <div className="relative flex items-center">
              <span className="material-symbols-outlined absolute left-3.5 text-purple-400 pointer-events-none" style={{ fontSize: 20 }}>
                search
              </span>
              <input
                type="text"
                placeholder="🔍 Busca cualquier producto o pasillo para iluminarlo en el mapa (ej: Arroz, Pisco, Pan, 14-A, Carnicería)..."
                value={busqueda}
                onChange={(e) => {
                  setBusqueda(e.target.value);
                  setMostrarSugerencias(true);
                }}
                onFocus={() => setMostrarSugerencias(true)}
                className={`w-full py-3 pl-11 pr-24 rounded-2xl ${t.bgInput} border border-purple-500/40 text-sm font-semibold ${t.text} placeholder:text-slate-500 focus:outline-none focus:border-purple-400 focus:ring-2 focus:ring-purple-500/30 shadow-inner`}
              />
              {busqueda && (
                <button
                  onClick={() => {
                    setBusqueda("");
                    setMostrarSugerencias(false);
                  }}
                  className="absolute right-3 px-2 py-1 rounded-lg text-xs text-slate-400 hover:text-white bg-slate-800/60"
                >
                  Limpiar
                </button>
              )}
            </div>

            {/* Sugerencias flotantes */}
            {mostrarSugerencias && resultadosBusqueda.length > 0 && (
              <div className={`absolute top-full left-0 right-0 mt-2 z-50 rounded-2xl ${t.bgCard} border border-purple-500/40 shadow-2xl overflow-hidden max-h-80 overflow-y-auto animate-fadeIn backdrop-blur-xl`}>
                <div className="p-2 space-y-1">
                  {resultadosBusqueda.map((res, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        if (res.target) {
                          iluminarSector(res.target, res.producto?.nombre || res.target.nombre, res.producto || null);
                        } else if (res.tipo === "producto") {
                          toast.error(`No se encontró una góndola asignada a "${res.producto?.ubicacion || "Sin asignar"}" en el plano`);
                        }
                        setMostrarSugerencias(false);
                      }}
                      className="w-full text-left p-2.5 rounded-xl transition-all flex items-center justify-between hover:bg-purple-600/20 group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                          res.tipo === 'producto' 
                            ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' 
                            : 'bg-purple-500/10 text-purple-400 border border-purple-500/20'
                        }`}>
                          <span className="material-symbols-outlined" style={{ fontSize: 18 }}>
                            {res.tipo === 'producto' ? 'shopping_bag' : 'shelves'}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <div className={`text-xs font-bold ${t.text} truncate group-hover:text-purple-300`}>
                            {res.titulo}
                          </div>
                          <div className={`text-[11px] ${t.textSecondary} truncate`}>
                            {res.subtitulo}
                          </div>
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-pink-500/20 text-pink-300 border border-pink-500/40 shrink-0">
                        🎯 Iluminar
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Área de Trabajo: Lienzo (Canvas) + Panel Lateral */}
      <div className={`grid grid-cols-1 ${panelLateralVisible ? "xl:grid-cols-12 lg:grid-cols-3" : ""} gap-4 ${pantallaCompleta ? "flex-1 min-h-0 mt-3" : ""}`}>
        
        {/* LIENZO DE DIBUJO Y NAVEGACIÓN */}
        <div className={`${panelLateralVisible ? "xl:col-span-9 lg:col-span-2" : "w-full"} ${pantallaCompleta ? "h-full min-h-0 flex flex-col" : ""}`}>
          <div
            ref={containerRef}
            id="canvas-bg"
            onMouseDown={handleMouseDownCanvas}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            className={`rounded-2xl sm:rounded-3xl border ${t.border} overflow-hidden shadow-2xl relative bg-[#070b14] select-none touch-none ${
              isPanning ? 'cursor-grab' : (modo === 'editor' ? 'cursor-default' : 'cursor-default')
            } ${pantallaCompleta ? "flex-1 h-full min-h-0" : ""}`}
            style={{ 
              height: pantallaCompleta ? "100%" : "680px",
              touchAction: "none"
            }}
          >
            {/* SVG del Lienzo */}
            <svg
              width="100%"
              height="100%"
              className="w-full h-full"
            >
              <defs>
                {/* Cuadrícula milimétrica */}
                <pattern id="studioGridSmall" width="20" height="20" patternUnits="userSpaceOnUse">
                  <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#172554" strokeWidth="0.5" opacity="0.3" />
                </pattern>
                <pattern id="studioGridLarge" width="100" height="100" patternUnits="userSpaceOnUse">
                  <rect width="100" height="100" fill="url(#studioGridSmall)" />
                  <path d="M 100 0 L 0 0 0 100" fill="none" stroke="#3b82f6" strokeWidth="0.8" opacity="0.4" />
                </pattern>
              </defs>

              {/* Fondo transformable con Pan y Zoom */}
              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                
                {/* Fondo del área del supermercado con cuadrícula */}
                <rect
                  x="0"
                  y="0"
                  width={canvasWidth}
                  height={canvasHeight}
                  fill="#0b0f19"
                  stroke="#1e293b"
                  strokeWidth="3"
                />
                {mostrarGrid && (
                  <rect
                    x="0"
                    y="0"
                    width={canvasWidth}
                    height={canvasHeight}
                    fill="url(#studioGridLarge)"
                    pointerEvents="none"
                  />
                )}

                {/* Mensaje de Lienzo en Blanco cuando no hay elementos */}
                {elementos.length === 0 && (
                  <g pointerEvents="none">
                    <rect
                      x={canvasWidth / 2 - 280}
                      y={canvasHeight / 2 - 110}
                      width="560"
                      height="220"
                      rx="24"
                      fill="#0f172a"
                      fillOpacity="0.95"
                      stroke="#3b82f6"
                      strokeWidth="2"
                      strokeDasharray="6, 6"
                    />
                    <text x={canvasWidth / 2} y={canvasHeight / 2 - 45} textAnchor="middle" fill="#ffffff" fontSize="22" fontWeight="900">
                      ✨ Plano en blanco listo para diseñar
                    </text>
                    <text x={canvasWidth / 2} y={canvasHeight / 2 - 10} textAnchor="middle" fill="#94a3b8" fontSize="13" fontWeight="500">
                      Todo lo anterior ha sido eliminado. Puedes empezar de cero:
                    </text>
                    <text x={canvasWidth / 2} y={canvasHeight / 2 + 25} textAnchor="middle" fill="#60a5fa" fontSize="14" fontWeight="800">
                      + Góndola Horizontal • + Góndola Vertical • + Sección
                    </text>
                    <text x={canvasWidth / 2} y={canvasHeight / 2 + 60} textAnchor="middle" fill="#64748b" fontSize="12" fontWeight="500">
                      Usa el botón "Pantalla Completa" para diseñar cómodamente con cuadrícula imán
                    </text>
                  </g>
                )}

                {/* 1. Capa de Pasillos Peatonales (Fondo) */}
                {elementos.filter(e => e.tipo === "pasillo").map(elem => {
                  const isSelected = seleccionIds.includes(elem.id);
                  const isSpotlight = spotlightActivo?.id === elem.id;
                  return (
                    <g
                      key={elem.id}
                      transform={getModuleTransform(elem)}
                      onMouseDown={(e) => handleMouseDownElement(e, elem.id, "move")}
                      onClick={() => {
                        if (modo === "interactivo") {
                          setPasilloDetalle(elem);
                        }
                      }}
                      className="cursor-pointer"
                    >
                      <rect
                        x={elem.x}
                        y={elem.y}
                        width={elem.w}
                        height={elem.h}
                        rx="4"
                        ry="4"
                        fill={elem.color || "#dcfce7"}
                        fillOpacity={0.85}
                        stroke={isSelected ? "#ec4899" : (elem.borde || "#22c55e")}
                        strokeWidth={isSelected ? 3 : 1.5}
                        className={isSpotlight ? "elem-spotlight-pulse" : ""}
                      />
                      {elem.h > elem.w * 2 ? (
                        <text
                          x={elem.x + elem.w / 2}
                          y={elem.y + elem.h / 2}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          transform={`rotate(-90, ${elem.x + elem.w / 2}, ${elem.y + elem.h / 2})`}
                          fill={elem.textColor || "#065f46"}
                          fontSize="15"
                          fontWeight="900"
                          letterSpacing="4"
                          pointerEvents="none"
                        >
                          {elem.nombre}
                        </text>
                      ) : (
                        <text
                          x={elem.x + elem.w / 2}
                          y={elem.y + elem.h / 2 + 4}
                          textAnchor="middle"
                          fill={elem.textColor || "#065f46"}
                          fontSize={Math.max(10, Math.min(13, elem.h * 0.45))}
                          fontWeight="800"
                          letterSpacing="1"
                          pointerEvents="none"
                        >
                          {elem.nombre}
                        </text>
                      )}
                      {renderResizeHandles(elem)}
                    </g>
                  );
                })}

                {/* 2. Capa de Zonas Grandes (Carnicería, Verdulería, Paredes, etc.) */}
                {elementos.filter(e => e.tipo === "zona").map(elem => {
                  const isSelected = seleccionIds.includes(elem.id);
                  const isSpotlight = spotlightActivo?.id === elem.id;
                  const isLightBg = elem.color === "#84cc16" || elem.color === "#99FF33" || elem.color === "#86efac" || elem.color === "#CCFF99";
                  return (
                    <g
                      key={elem.id}
                      transform={getModuleTransform(elem)}
                      onMouseDown={(e) => handleMouseDownElement(e, elem.id, "move")}
                      onClick={() => {
                        if (modo === "interactivo") {
                          setPasilloDetalle(elem);
                        }
                      }}
                      className="cursor-pointer"
                    >
                      {renderModuleShape(elem, {
                        fill: elem.color || "#1e293b",
                        stroke: isSelected ? "#ec4899" : (elem.borde || "#3b82f6"),
                        strokeWidth: isSelected ? 3.5 : 1.2,
                        className: isSpotlight ? "elem-spotlight-pulse" : "",
                        rx: 4
                      })}
                      {/* Texto de la zona con salto de línea automático si supera el tamaño */}
                      {renderSvgElementText(elem, isLightBg ? "#0f172a" : "#ffffff")}
                      {elem.desc && elem.h > 50 && (
                        <text
                          x={elem.x + elem.w / 2}
                          y={elem.y + elem.h / 2 + 20}
                          textAnchor="middle"
                          fill="#94a3b8"
                          fontSize="9"
                          fontWeight="600"
                          pointerEvents="none"
                        >
                          {elem.desc}
                        </text>
                      )}
                      {renderResizeHandles(elem)}
                    </g>
                  );
                })}

                {/* 3. Capa de Góndolas / Pasillos Principales */}
                {elementos.filter(e => e.tipo === "gondola").map(elem => {
                  const isSelected = seleccionIds.includes(elem.id);
                  const isSpotlight = spotlightActivo?.id === elem.id;
                  const isVertical = elem.h > elem.w;

                  return (
                    <g
                      key={elem.id}
                      transform={getModuleTransform(elem)}
                      onMouseDown={(e) => handleMouseDownElement(e, elem.id, "move")}
                      onClick={() => {
                        if (modo === "interactivo") {
                          iluminarSector(elem);
                        }
                      }}
                      className="cursor-pointer group"
                    >
                      {renderModuleShape(elem, {
                        fill: elem.color || "#38bdf8",
                        stroke: isSelected ? "#ec4899" : (elem.borde || "#1e293b"),
                        strokeWidth: isSelected ? 3.5 : 1.2,
                        className: isSpotlight ? "elem-spotlight-pulse" : "transition-colors",
                        rx: 3
                      })}

                      {/* Texto del elemento con salto de línea automático si supera el tamaño del módulo */}
                      {renderSvgElementText(elem, "#090d16")}

                      {/* Asideros de Redimensión en Modo Editor cuando está seleccionado */}
                      {renderResizeHandles(elem)}
                    </g>
                  );
                })}

                {/* 4. Capa de Líneas Estéticas (Solo decoración: horizontal, vertical, diagonal/cruzada) */}
                {elementos.filter(e => e.tipo === "linea").map(elem => {
                  const isSelected = seleccionIds.includes(elem.id);
                  const strokeWidth = elem.grosor || 3;
                  const segmentos = getLineaSegmentos(elem);
                  const dashArray = elem.estiloLinea === "dashed"
                    ? `${strokeWidth * 3}, ${strokeWidth * 2}`
                    : undefined;

                  return (
                    <g
                      key={elem.id}
                      transform={getModuleTransform(elem)}
                      pointerEvents={modo === "editor" ? "all" : "none"}
                      onMouseDown={(e) => handleMouseDownElement(e, elem.id, "move")}
                      className={modo === "editor" ? "cursor-move" : ""}
                    >
                      {modo === "editor" && segmentos.map((seg, idx) => (
                        <line
                          key={`hit_${idx}`}
                          x1={seg.x1}
                          y1={seg.y1}
                          x2={seg.x2}
                          y2={seg.y2}
                          stroke="transparent"
                          strokeWidth={Math.max(18, strokeWidth + 12)}
                          strokeLinecap="round"
                        />
                      ))}
                      {segmentos.map((seg, idx) => (
                        <line
                          key={`vis_${idx}`}
                          x1={seg.x1}
                          y1={seg.y1}
                          x2={seg.x2}
                          y2={seg.y2}
                          stroke={isSelected ? "#ec4899" : (elem.color || "#94a3b8")}
                          strokeWidth={isSelected ? Math.max(strokeWidth + 1, 3.5) : strokeWidth}
                          strokeLinecap="round"
                          strokeDasharray={dashArray}
                          pointerEvents="none"
                        />
                      ))}
                      {renderResizeHandles(elem)}
                    </g>
                  );
                })}

                {/* Caja de Selección Marquee (Arrastre con Shift sobre el lienzo) */}
                {marqueeBox && (
                  <rect
                    x={Math.min(marqueeBox.startX, marqueeBox.currentX)}
                    y={Math.min(marqueeBox.startY, marqueeBox.currentY)}
                    width={Math.abs(marqueeBox.currentX - marqueeBox.startX)}
                    height={Math.abs(marqueeBox.currentY - marqueeBox.startY)}
                    fill="#3b82f6"
                    fillOpacity="0.25"
                    stroke="#60a5fa"
                    strokeWidth="1.5"
                    strokeDasharray="4, 4"
                    pointerEvents="none"
                  />
                )}

              </g>
            </svg>

            {/* Banner flotante de sector iluminado o producto enfocado */}
            {spotlightActivo && modo === "interactivo" && (
              <div className="absolute top-4 left-4 z-20 flex items-center gap-3 bg-slate-900/95 border-2 border-pink-500 rounded-2xl px-4 py-3 shadow-2xl backdrop-blur-md animate-fadeIn max-w-md">
                <span className="w-3 h-3 rounded-full bg-pink-500 animate-ping shrink-0"></span>
                <div className="text-left min-w-0">
                  <div className="text-[10px] font-black text-pink-300 uppercase tracking-wider flex items-center gap-1.5 truncate">
                    <span>🎯 {productoFocoInfo ? "PRODUCTO ENCONTRADO" : "GÓNDOLA SELECCIONADA"}</span>
                    {(productoFocoInfo?.categoria || spotlightActivo.seccion) && (
                      <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[9px]">
                        {productoFocoInfo?.categoria || spotlightActivo.seccion}
                      </span>
                    )}
                  </div>
                  <div className="text-xs sm:text-sm font-black text-white truncate">
                    {productoFocoInfo?.nombre || spotlightActivo.nombre || "Góndola del plano"}
                  </div>
                  <div className="text-[11px] text-amber-300 font-bold mt-0.5 flex items-center gap-1.5 truncate">
                    <span className="material-symbols-outlined text-[14px] shrink-0">shelves</span>
                    <span className="truncate">
                      Ubicación: <strong>{spotlightActivo.codigo || (spotlightActivo.pasillo ? `Pasillo ${spotlightActivo.pasillo} ${spotlightActivo.lado && spotlightActivo.lado !== "Único" ? spotlightActivo.lado : ""}`.trim() : spotlightActivo.nombre)}</strong>
                    </span>
                    {spotlightActivo.nombre && (!spotlightActivo.codigo || !spotlightActivo.codigo.includes(spotlightActivo.nombre)) && (
                      <span className="text-slate-400 font-normal shrink-0">({spotlightActivo.nombre})</span>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => { setSpotlightActivo(null); setProductoFocoInfo(null); }}
                  className="ml-2 w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white shrink-0"
                  title="Cerrar foco"
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 14 }}>close</span>
                </button>
              </div>
            )}

            {/* Botón flotante para alternar Panel Lateral */}
            <div className="absolute top-4 right-4 z-20 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPanelLateralVisible(!panelLateralVisible)}
                className={`px-3 py-1.5 rounded-2xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-2xl backdrop-blur-md border ${
                  !panelLateralVisible
                    ? "bg-indigo-600/90 text-white border-indigo-400 hover:bg-indigo-600"
                    : "bg-slate-900/85 text-slate-300 border-white/10 hover:text-white hover:bg-slate-800"
                }`}
                title={panelLateralVisible ? "Ocultar panel lateral (Lienzo completo sin nada a los lados)" : "Mostrar panel lateral"}
              >
                <span className="material-symbols-outlined text-[16px]">
                  {panelLateralVisible ? "dock_to_right" : "view_sidebar"}
                </span>
                <span>{panelLateralVisible ? "Ocultar Lateral" : "Abrir Panel"}</span>
              </button>
            </div>

            {/* Controles flotantes en esquina inferior derecha */}
            <div className="absolute bottom-4 right-4 z-20 flex items-center gap-2 bg-slate-900/90 border border-white/10 rounded-2xl p-1.5 shadow-xl backdrop-blur-md text-xs">
              <span className="text-[10px] font-mono text-slate-400 px-2">
                Objetos: <strong>{elementos.length}</strong>
              </span>
              <button
                onClick={() => setMostrarGrid(!mostrarGrid)}
                className={`p-1.5 rounded-xl transition-all ${mostrarGrid ? 'bg-purple-600/30 text-purple-300' : 'text-slate-400 hover:text-white'}`}
                title="Mostrar u ocultar cuadrícula"
              >
                <span className="material-symbols-outlined" style={{ fontSize: 16 }}>grid_4x4</span>
              </button>
            </div>

          </div>
        </div>

        {/* PANEL LATERAL: INSPECTOR DE PROPIEDADES (EDITOR) O DETALLE DE PASILLO (INTERACTIVO) */}
        {panelLateralVisible && (
          <div className={`xl:col-span-3 lg:col-span-1 min-w-0 ${pantallaCompleta ? "h-full min-h-0 flex flex-col" : ""}`}>
          {modo === "editor" ? (
            /* INSPECTOR DE PROPIEDADES (MODO EDITOR) */
            <div 
              className={`p-4 sm:p-5 rounded-3xl border ${t.border} ${t.bgCard} shadow-lg h-full flex flex-col justify-between overflow-y-auto ${
                pantallaCompleta ? "max-h-full" : ""
              }`} 
              style={{ minHeight: pantallaCompleta ? "100%" : "680px" }}
            >
              <div className="space-y-3.5">
                {/* 1. Selector Desplegable Principal de Panel */}
                <div className="relative mb-1">
                  <button
                    type="button"
                    onClick={() => setDesplegableTabsAbierto(prev => !prev)}
                    className={`w-full flex items-center justify-between p-2.5 rounded-2xl border transition-all cursor-pointer shadow-lg backdrop-blur-md ${
                      tabInspector === "propiedades"
                        ? "bg-gradient-to-r from-amber-500/15 via-slate-900/95 to-slate-950 border-amber-500/40 hover:border-amber-400"
                        : tabInspector === "categorizar"
                          ? "bg-gradient-to-r from-emerald-500/15 via-slate-900/95 to-slate-950 border-emerald-500/40 hover:border-emerald-400"
                          : "bg-gradient-to-r from-purple-500/15 via-slate-900/95 to-slate-950 border-purple-500/40 hover:border-purple-400"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${
                        tabInspector === "propiedades"
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                          : tabInspector === "categorizar"
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                            : "bg-purple-500/20 text-purple-300 border border-purple-500/30"
                      }`}>
                        <span className="material-symbols-outlined text-[18px]">
                          {tabInspector === "propiedades" ? "tune" : tabInspector === "categorizar" ? "location_on" : "inventory_2"}
                        </span>
                      </div>
                      <div className="text-left min-w-0">
                        <div className="text-[9px] font-black tracking-wider uppercase text-slate-400 leading-none mb-0.5">
                          Panel de Edición
                        </div>
                        <div className="text-xs font-black text-white flex items-center gap-1.5 truncate">
                          <span>
                            {tabInspector === "propiedades" && "⚙️ Propiedades"}
                            {tabInspector === "categorizar" && "🏷️ Categorizar (Pasillos)"}
                            {tabInspector === "productos" && "📦 Asignar Productos"}
                          </span>
                          {tabInspector === "productos" && elementoSeleccionado && productosEnGondolaActual.length > 0 && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-purple-500/40 text-purple-200 border border-purple-400/40 font-extrabold shrink-0">
                              {productosEnGondolaActual.length}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 text-slate-400 shrink-0 pl-1.5">
                      <span className="text-[10px] font-bold text-slate-400/80 uppercase hidden xs:inline">Cambiar</span>
                      <span className={`material-symbols-outlined text-[20px] transition-transform duration-200 ${
                        desplegableTabsAbierto ? "rotate-180 text-amber-400" : ""
                      }`}>
                        expand_more
                      </span>
                    </div>
                  </button>

                  {/* Menú Flotante Desplegable */}
                  {desplegableTabsAbierto && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setDesplegableTabsAbierto(false)} />
                      <div className="absolute top-full left-0 right-0 mt-1.5 z-50 p-2 bg-slate-900/98 backdrop-blur-2xl border border-white/20 rounded-2xl shadow-2xl space-y-1.5 animate-fadeIn">
                        <div className="px-2 py-1 text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-white/10 flex items-center justify-between">
                          <span>Seleccionar Panel</span>
                          <span className="text-slate-500 font-normal">3 opciones</span>
                        </div>

                        {/* 1. Propiedades */}
                        <button
                          type="button"
                          onClick={() => {
                            setTabInspector("propiedades");
                            setDesplegableTabsAbierto(false);
                          }}
                          className={`w-full flex items-center justify-between p-2.5 rounded-xl border transition-all text-left cursor-pointer ${
                            tabInspector === "propiedades"
                              ? "bg-amber-500/20 text-amber-200 border-amber-500/50 shadow-md"
                              : "bg-white/[0.03] border-white/5 text-slate-300 hover:bg-white/10 hover:text-white hover:border-white/20"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              <span className="material-symbols-outlined text-[18px]">tune</span>
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-black text-white">⚙️ Propiedades del Módulo</div>
                              <div className="text-[10px] text-slate-400 truncate">Nombre, dimensiones, colores y bloqueo</div>
                            </div>
                          </div>
                          {tabInspector === "propiedades" && (
                            <span className="material-symbols-outlined text-amber-400 text-[18px] shrink-0">check_circle</span>
                          )}
                        </button>

                        {/* 2. Categorizar */}
                        <button
                          type="button"
                          onClick={() => {
                            setTabInspector("categorizar");
                            setDesplegableTabsAbierto(false);
                          }}
                          className={`w-full flex items-center justify-between p-2.5 rounded-xl border transition-all text-left cursor-pointer ${
                            tabInspector === "categorizar"
                              ? "bg-emerald-500/20 text-emerald-200 border-emerald-500/50 shadow-md"
                              : "bg-white/[0.03] border-white/5 text-slate-300 hover:bg-white/10 hover:text-white hover:border-white/20"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              <span className="material-symbols-outlined text-[18px]">location_on</span>
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-black text-white">🏷️ Categorizar Ubicación</div>
                              <div className="text-[10px] text-slate-400 truncate">Asignar Pasillo (Izq/Der) o Góndola</div>
                            </div>
                          </div>
                          {tabInspector === "categorizar" && (
                            <span className="material-symbols-outlined text-emerald-400 text-[18px] shrink-0">check_circle</span>
                          )}
                        </button>

                        {/* 3. Asignar Productos */}
                        <button
                          type="button"
                          onClick={() => {
                            setTabInspector("productos");
                            setDesplegableTabsAbierto(false);
                          }}
                          className={`w-full flex items-center justify-between p-2.5 rounded-xl border transition-all text-left cursor-pointer ${
                            tabInspector === "productos"
                              ? "bg-purple-500/20 text-purple-200 border-purple-500/50 shadow-md"
                              : "bg-white/[0.03] border-white/5 text-slate-300 hover:bg-white/10 hover:text-white hover:border-white/20"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-purple-500/20 text-purple-300 border border-purple-500/30">
                              <span className="material-symbols-outlined text-[18px]">inventory_2</span>
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-black text-white flex items-center gap-1.5">
                                <span>📦 Asignar Productos</span>
                                {elementoSeleccionado && productosEnGondolaActual.length > 0 && (
                                  <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-purple-500/30 text-purple-200 border border-purple-500/40 font-extrabold">
                                    {productosEnGondolaActual.length}
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate">Vincular productos del inventario con 1 clic</div>
                            </div>
                          </div>
                          {tabInspector === "productos" && (
                            <span className="material-symbols-outlined text-purple-400 text-[18px] shrink-0">check_circle</span>
                          )}
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* 2. Barra de Estado / Selección si hay elementos seleccionados */}
                {seleccionIds.length > 0 && (
                  <div className="flex items-center justify-between pb-2 border-b border-white/10">
                    <span className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5 truncate pr-2">
                      <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0"></span>
                      <span className="truncate">
                        {seleccionIds.length > 1
                          ? `${seleccionIds.length} módulos seleccionados`
                          : (elementoSeleccionado?.nombre || elementoSeleccionado?.codigo || elementoSeleccionado?.gondola || "Módulo seleccionado")}
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={toggleBloqueoSeleccionados}
                        className={`px-2 py-0.5 rounded-lg border flex items-center gap-1 text-[11px] font-bold transition-all cursor-pointer ${
                          isTodosBloqueados
                            ? "bg-amber-500/20 border-amber-500/50 text-amber-300"
                            : "bg-white/5 border-white/10 text-slate-400 hover:text-white"
                        }`}
                        title={isTodosBloqueados ? "Desbloquear" : "Bloquear con candado"}
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          {isTodosBloqueados ? "lock" : "lock_open"}
                        </span>
                        <span>{isTodosBloqueados ? "Fijado" : "Fijar"}</span>
                      </button>
                      <button
                        onClick={eliminarSeleccionado}
                        className="text-red-400 hover:text-red-300 p-1 rounded-lg hover:bg-red-500/10 transition-colors cursor-pointer"
                        title="Eliminar seleccionado"
                      >
                        <span className="material-symbols-outlined text-[16px]">delete</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* 3. Contenido según Selección y Pestaña Activa */}
                {seleccionIds.length > 1 ? (
                  /* PANEL DE SELECCIÓN MÚLTIPLE */
                  <div className="space-y-4 animate-fadeIn">
                    <div className="p-4 rounded-2xl bg-purple-600/10 border border-purple-500/30 flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <span className="material-symbols-outlined text-purple-400" style={{ fontSize: 24 }}>layers</span>
                        <div>
                          <h4 className="text-sm font-black text-white">Selección Múltiple</h4>
                          <p className="text-[11px] text-purple-300 font-semibold">{seleccionIds.length} módulos seleccionados</p>
                        </div>
                      </div>
                      <button
                        onClick={() => setSeleccionIds([])}
                        className="text-[11px] font-bold text-slate-400 hover:text-white px-2 py-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                      >
                        Limpiar
                      </button>
                    </div>

                    {/* Copiar y Pegar en Grupo */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        onClick={copiarSeleccionado}
                        className="py-2 px-2 rounded-xl text-xs font-bold border border-blue-500/30 bg-blue-500/15 hover:bg-blue-500/25 text-blue-200 flex items-center justify-center gap-1.5 transition-all shadow-md cursor-pointer"
                        title="Copiar todos los módulos seleccionados (Ctrl+C)"
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: 16 }}>content_copy</span>
                        <span>Copiar ({seleccionIds.length})</span>
                      </button>
                      <button
                        onClick={pegarElemento}
                        disabled={!portapapeles || (Array.isArray(portapapeles) && portapapeles.length === 0)}
                        className={`py-2 px-2 rounded-xl text-xs font-bold border transition-all flex items-center justify-center gap-1.5 shadow-md ${
                          portapapeles
                            ? "border-purple-500/40 bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 cursor-pointer"
                            : "border-white/5 bg-white/5 opacity-40 cursor-not-allowed text-slate-400"
                        }`}
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: 16 }}>content_paste</span>
                        <span>Pegar (Ctrl+V)</span>
                      </button>
                    </div>

                    {/* Asignar Pasillo a Selección */}
                    <div className="p-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 space-y-2">
                      <label className="text-[10px] font-black uppercase tracking-wider text-amber-300 block">
                        Asignar Pasillo a Selección ({seleccionIds.length} módulos):
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          id="bulk-pasillo-input"
                          placeholder="Ej: 9-D"
                          className={`flex-1 p-2 rounded-xl ${t.bgInput} border border-amber-500/30 text-xs font-bold text-amber-300 focus:outline-none`}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const input = document.getElementById("bulk-pasillo-input");
                            if (input && input.value.trim()) {
                              updatePasilloYLadoEnLote(input.value.trim(), undefined);
                            }
                          }}
                          className="px-3 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs cursor-pointer"
                        >
                          Asignar
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        <button
                          type="button"
                          onClick={() => updatePasilloYLadoEnLote(undefined, "Izquierdo")}
                          className="py-1 rounded-lg text-[10px] font-bold border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                        >
                          ⬅️ Izq
                        </button>
                        <button
                          type="button"
                          onClick={() => updatePasilloYLadoEnLote(undefined, "Derecho")}
                          className="py-1 rounded-lg text-[10px] font-bold border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                        >
                          ➡️ Der
                        </button>
                        <button
                          type="button"
                          onClick={() => updatePasilloYLadoEnLote(undefined, "Único")}
                          className="py-1 rounded-lg text-[10px] font-bold border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                        >
                          🔘 Único
                        </button>
                      </div>
                    </div>

                    {/* Asignar Góndolas en Lote / Auto-numerar */}
                    <div className="p-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 space-y-2">
                      <label className="text-[10px] font-black uppercase tracking-wider text-amber-300 block">
                        Asignar Góndolas a Selección ({seleccionIds.length} módulos):
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          id="bulk-gondola-input"
                          defaultValue={`Góndola ${seccionActivaElemento || "Sector"}`}
                          placeholder="Ej: Góndola Carnicería"
                          className={`flex-1 p-2 rounded-xl ${t.bgInput} border border-amber-500/30 text-xs font-bold text-amber-300 focus:outline-none`}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const input = document.getElementById("bulk-gondola-input");
                            const baseName = (input?.value || "Góndola").trim();
                            if (!baseName) return;
                            setElementos(prev => {
                              let count = 1;
                              const next = prev.map(el => {
                                if (!seleccionIds.includes(el.id)) return el;
                                const assigned = `${baseName} ${count++}`;
                                return {
                                  ...el,
                                  tipoUbicacion: "gondola",
                                  gondola: assigned,
                                  codigo: assigned,
                                  pasillo: "",
                                  lado: ""
                                };
                              });
                              pushHistory(next);
                              return next;
                            });
                            toast.success(`Góndolas numeradas correlativamente (1 a ${seleccionIds.length})`);
                          }}
                          className="px-2.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shrink-0 cursor-pointer"
                          title="Numerar correlativamente cada módulo (ej: Góndola 1, 2, 3...)"
                        >
                          1, 2, 3...
                        </button>
                      </div>
                    </div>

                    {/* Asignar Sección a Todo el Grupo */}
                    <div className="p-3 rounded-2xl border border-white/10 bg-white/5 space-y-1.5">
                      <label className={`text-[10px] font-bold ${t.textSecondary} uppercase tracking-wider block`}>
                        Cambiar sección en lote:
                      </label>
                      <div className="relative group">
                        <span className="material-symbols-outlined text-[17px] text-amber-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors group-hover:text-amber-300">
                          category
                        </span>
                        <select
                          onChange={(e) => {
                            const sec = e.target.value;
                            if (!sec) return;
                            setElementos(prev => {
                              const next = prev.map(el => {
                                if (!seleccionIds.includes(el.id)) return el;
                                return {
                                  ...el,
                                  seccion: sec,
                                  color: getSeccionColor(sec)
                                };
                              });
                              pushHistory(next);
                              return next;
                            });
                            toast.success(`Sección cambiada a "${sec}" en ${seleccionIds.length} módulos`);
                          }}
                          defaultValue=""
                          className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800/90 border border-white/10 hover:border-amber-400/50 focus:border-amber-400 focus:ring-2 focus:ring-amber-500/20 text-xs font-bold text-slate-100 appearance-none transition-all shadow-inner cursor-pointer"
                        >
                          <option value="" disabled className="bg-slate-900 text-slate-400">Seleccionar sección para todos...</option>
                          {seccionesDisponibles.map(sec => (
                            <option key={sec} value={sec} className="bg-slate-900 text-slate-100 py-1.5">{sec}</option>
                          ))}
                        </select>
                        <span className="material-symbols-outlined text-[18px] text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none transition-transform group-hover:text-white">
                          unfold_more
                        </span>
                      </div>
                    </div>

                    {/* Eliminar Grupo */}
                    <button
                      onClick={eliminarSeleccionado}
                      className="w-full py-2.5 rounded-xl text-xs font-bold border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-200 flex items-center justify-center gap-1.5 transition-all mt-3 cursor-pointer"
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: 16 }}>delete</span>
                      <span>Eliminar {seleccionIds.length} módulos (Supr)</span>
                    </button>
                  </div>
                ) : tabInspector === "propiedades" ? (
                  /* PESTAÑA 1: PROPIEDADES */
                  elementoSeleccionado ? (
                    elementoSeleccionado.tipo === "linea" ? (
                      <div className="p-3 rounded-2xl border border-slate-500/30 bg-slate-800/40 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-black text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-[15px] text-purple-300">pen_size_2</span>
                            <span>Línea Estética</span>
                          </span>
                          <span className="text-[10px] text-slate-400">Solo visual</span>
                        </div>
                        <div>
                          <label className={`text-[10px] font-bold ${t.textSecondary} block mb-1`}>Dirección / Forma:</label>
                          <div className="grid grid-cols-5 gap-1">
                            {[
                              { id: "h", label: "—", title: "Horizontal" },
                              { id: "v", label: "|", title: "Vertical" },
                              { id: "diag1", label: "╲", title: "Diagonal bajando" },
                              { id: "diag2", label: "╱", title: "Diagonal subiendo" },
                              { id: "cruz", label: "✕", title: "Cruzada (X)" }
                            ].map(op => (
                              <button
                                key={op.id}
                                type="button"
                                onClick={() => {
                                  const prevOrient = elementoSeleccionado.orientacion || "h";
                                  setElementos(prev => {
                                    const next = prev.map(el => {
                                      if (el.id !== elementoSeleccionado.id || el.bloqueado) return el;
                                      let nextW = el.w;
                                      let nextH = el.h;
                                      if (op.id === "h" && prevOrient === "v") {
                                        nextW = Math.max(40, el.h);
                                        nextH = 20;
                                      } else if (op.id === "v" && prevOrient === "h") {
                                        nextW = 20;
                                        nextH = Math.max(40, el.w);
                                      } else if ((op.id === "diag1" || op.id === "diag2" || op.id === "cruz") && (el.w < 30 || el.h < 30)) {
                                        nextW = Math.max(60, el.w);
                                        nextH = Math.max(60, el.h);
                                      }
                                      return { ...el, orientacion: op.id, w: nextW, h: nextH };
                                    });
                                    pushHistory(next);
                                    return next;
                                  });
                                }}
                                className={`py-1.5 rounded-lg text-xs font-black border transition-all ${
                                  (elementoSeleccionado.orientacion || "h") === op.id
                                    ? "bg-purple-600 text-white border-purple-400"
                                    : `${t.bgInput} ${t.textSecondary} ${t.border} hover:text-white`
                                }`}
                              >
                                {op.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3 animate-fadeIn">
                        {/* Nombre / Etiqueta visible en el mapa */}
                        <div>
                          <label className={`text-[11px] font-bold ${t.textSecondary} block mb-1`}>
                            Nombre / Etiqueta visible en plano:
                          </label>
                          <input
                            type="text"
                            value={elementoSeleccionado.nombre || ""}
                            onChange={(e) => updateElemento("nombre", e.target.value)}
                            placeholder="Ej: VINOS, BEBIDAS, GALLETAS..."
                            className={`w-full p-2.5 rounded-xl ${t.bgInput} border ${t.border} text-xs font-bold ${t.text} focus:border-amber-400 focus:outline-none`}
                          />
                        </div>

                        {/* Sección / Categoría */}
                        <div>
                          <label className={`text-[11px] font-bold ${t.textSecondary} block mb-1`}>
                            Sección / Categoría:
                          </label>
                          <div className="relative group">
                            <span className="material-symbols-outlined text-[17px] text-amber-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors group-hover:text-amber-300">
                              category
                            </span>
                            <select
                              value={elementoSeleccionado.seccion || "Abarrotes"}
                              onChange={(e) => updateElemento("seccion", e.target.value)}
                              className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800/90 border border-white/10 hover:border-amber-400/50 focus:border-amber-400 focus:ring-2 focus:ring-amber-500/20 text-xs font-bold text-slate-100 appearance-none transition-all shadow-inner cursor-pointer"
                            >
                              {seccionesDisponibles.map(sec => (
                                <option key={sec} value={sec} className="bg-slate-900 text-slate-100 py-1.5">{sec}</option>
                              ))}
                            </select>
                            <span className="material-symbols-outlined text-[18px] text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none transition-transform group-hover:text-white">
                              unfold_more
                            </span>
                          </div>
                        </div>

                        {/* Tarjeta Resumen de Ubicación y acceso directo */}
                        <div className="p-3 rounded-2xl border border-white/10 bg-white/5 flex items-center justify-between text-xs gap-2">
                          <div className="min-w-0">
                            <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">
                              Ubicación asignada:
                            </span>
                            <span className={`font-extrabold truncate block ${ubicacionElementoSeleccionado ? "text-emerald-400" : "text-amber-400"}`}>
                              {ubicacionElementoSeleccionado || "⚠️ Sin pasillo/góndola"}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setTabInspector(ubicacionElementoSeleccionado ? "productos" : "categorizar")}
                            className="px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-[11px] font-bold shrink-0 transition-colors cursor-pointer"
                          >
                            {ubicacionElementoSeleccionado ? "Ver Productos →" : "Categorizar →"}
                          </button>
                        </div>

                        {/* ACORDEÓN 1: 🎨 COLORES Y TEXTO (Oculto por defecto) */}
                        <div className={`rounded-2xl border transition-all overflow-hidden ${
                          mostrarColores 
                            ? "border-pink-500/40 bg-pink-500/5 shadow-md shadow-pink-500/5" 
                            : "border-white/10 bg-slate-900/40 hover:border-pink-500/30 hover:bg-slate-900/70"
                        }`}>
                          <button
                            type="button"
                            onClick={() => setMostrarColores(prev => !prev)}
                            className="w-full p-3 flex items-center justify-between text-xs font-bold text-slate-200 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <span className="material-symbols-outlined text-[16px] text-pink-400">palette</span>
                              <span>Color de Góndola y Texto</span>
                            </span>
                            <div className="flex items-center gap-1.5 text-slate-400">
                              <span
                                className="w-3.5 h-3.5 rounded-full border border-white/30 shadow-sm"
                                style={{ backgroundColor: elementoSeleccionado.color || "#3b82f6" }}
                              />
                              <span
                                className="material-symbols-outlined text-[18px] transition-transform duration-200"
                                style={{ transform: mostrarColores ? "rotate(180deg)" : "rotate(0deg)" }}
                              >
                                expand_more
                              </span>
                            </div>
                          </button>

                          {mostrarColores && (
                            <div className="p-3 pt-0 border-t border-white/5 space-y-3 animate-fadeIn">
                              <div>
                                <div className="flex items-center justify-between mb-1.5 mt-2">
                                  <label className={`text-[10px] font-bold ${t.textSecondary}`}>Paleta de color:</label>
                                  {coloresRecientes.length > 0 && (
                                    <span className="text-[10px] text-pink-400 font-semibold flex items-center gap-1">
                                      <span className="material-symbols-outlined text-[12px]">colorize</span>
                                      Recientes ({coloresRecientes.length}/3)
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2">
                                  <input
                                    id="single-color-picker"
                                    type="color"
                                    value={elementoSeleccionado.color || "#3b82f6"}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      updateElemento("color", val);
                                      agregarColorReciente(val);
                                    }}
                                    onBlur={(e) => agregarColorRecienteInmediato(e.target.value)}
                                    className="w-8 h-8 rounded-lg cursor-pointer border border-white/20 bg-transparent p-0 transition-transform hover:scale-105"
                                    title="Abrir selector de color o tintero"
                                  />
                                  {typeof window !== "undefined" && "EyeDropper" in window && (
                                    <button
                                      type="button"
                                      onClick={() => activarCuentagotas(false)}
                                      className="w-8 h-8 rounded-lg border border-pink-500/40 bg-pink-500/10 hover:bg-pink-500/25 text-pink-300 flex items-center justify-center transition-all hover:scale-105 shadow-sm"
                                      title="Tomar color con tintero de la pantalla"
                                    >
                                      <span className="material-symbols-outlined text-[18px]">colorize</span>
                                    </button>
                                  )}
                                  <div className="flex flex-wrap gap-1 items-center">
                                    {["#3b82f6", "#a855f7", "#ef4444", "#eab308", "#22c55e", "#f97316", "#06b6d4"].map(c => (
                                      <button
                                        key={c}
                                        type="button"
                                        onClick={() => updateElemento("color", c)}
                                        style={{ backgroundColor: c }}
                                        className={`w-5 h-5 rounded-full border transition-transform ${
                                          (elementoSeleccionado.color || "").toLowerCase() === c.toLowerCase()
                                            ? "border-white scale-125 ring-2 ring-blue-500"
                                            : "border-white/20 hover:scale-110"
                                        }`}
                                        title={`Color: ${c}`}
                                      />
                                    ))}
                                  </div>
                                </div>
                              </div>

                              {/* Color de Texto */}
                              <div>
                                <label className={`text-[10px] font-bold ${t.textSecondary} block mb-1.5`}>Color de letra:</label>
                                <div className="grid grid-cols-2 gap-2">
                                  <button
                                    type="button"
                                    onClick={() => updateElemento("textColor", "#090d16")}
                                    className={`py-1.5 px-2 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-bold transition-all ${
                                      (elementoSeleccionado.textColor || "#090d16") === "#090d16"
                                        ? "bg-slate-900 border-amber-400 text-white ring-2 ring-amber-400/30"
                                        : "bg-slate-950/60 border-white/10 text-slate-400 hover:text-white"
                                    }`}
                                  >
                                    <span className="w-3.5 h-3.5 rounded-full bg-black border border-white/40 shadow-inner"></span>
                                    <span>Letra Negra</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => updateElemento("textColor", "#ffffff")}
                                    className={`py-1.5 px-2 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-bold transition-all ${
                                      elementoSeleccionado.textColor === "#ffffff"
                                        ? "bg-slate-800 border-amber-400 text-white ring-2 ring-amber-400/30"
                                        : "bg-slate-950/60 border-white/10 text-slate-400 hover:text-white"
                                    }`}
                                  >
                                    <span className="w-3.5 h-3.5 rounded-full bg-white border border-black/20 shadow-sm"></span>
                                    <span>Letra Blanca</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* ACORDEÓN 2: 📏 DIMENSIONES MILIMÉTRICAS (Oculto por defecto) */}
                        <div className={`rounded-2xl border transition-all overflow-hidden ${
                          mostrarDimensiones 
                            ? "border-amber-500/40 bg-amber-500/5 shadow-md shadow-amber-500/5" 
                            : "border-white/10 bg-slate-900/40 hover:border-amber-500/30 hover:bg-slate-900/70"
                        }`}>
                          <button
                            type="button"
                            onClick={() => setMostrarDimensiones(prev => !prev)}
                            className="w-full p-3 flex items-center justify-between text-xs font-bold text-slate-200 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <span className="material-symbols-outlined text-[16px] text-amber-400">straighten</span>
                              <span>Dimensiones Milimétricas</span>
                            </span>
                            <div className="flex items-center gap-1.5 text-slate-400">
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-white/10 text-amber-300 font-bold border border-white/10">
                                {elementoSeleccionado.w}×{elementoSeleccionado.h} mm
                              </span>
                              <span
                                className="material-symbols-outlined text-[18px] transition-transform duration-200"
                                style={{ transform: mostrarDimensiones ? "rotate(180deg)" : "rotate(0deg)" }}
                              >
                                expand_more
                              </span>
                            </div>
                          </button>

                          {mostrarDimensiones && (
                            <div className="p-3 pt-0 border-t border-white/5 space-y-2.5 animate-fadeIn">
                              <div className="grid grid-cols-2 gap-2 text-xs mt-2">
                                <div>
                                  <span className={`text-[10px] ${t.textSecondary}`}>X:</span>
                                  <input
                                    type="number"
                                    disabled={elementoSeleccionado.bloqueado}
                                    value={elementoSeleccionado.x}
                                    onChange={(e) => updateElemento("x", parseInt(e.target.value) || 0)}
                                    className={`w-full p-1.5 rounded-lg ${t.bgInput} border ${t.border} text-xs font-mono font-bold ${t.text} ${
                                      elementoSeleccionado.bloqueado ? "opacity-60 cursor-not-allowed" : ""
                                    }`}
                                  />
                                </div>
                                <div>
                                  <span className={`text-[10px] ${t.textSecondary}`}>Y:</span>
                                  <input
                                    type="number"
                                    disabled={elementoSeleccionado.bloqueado}
                                    value={elementoSeleccionado.y}
                                    onChange={(e) => updateElemento("y", parseInt(e.target.value) || 0)}
                                    className={`w-full p-1.5 rounded-lg ${t.bgInput} border ${t.border} text-xs font-mono font-bold ${t.text} ${
                                      elementoSeleccionado.bloqueado ? "opacity-60 cursor-not-allowed" : ""
                                    }`}
                                  />
                                </div>
                                <div>
                                  <span className={`text-[10px] ${t.textSecondary}`}>Ancho (W):</span>
                                  <input
                                    type="number"
                                    disabled={elementoSeleccionado.bloqueado}
                                    value={elementoSeleccionado.w}
                                    onChange={(e) => updateElemento("w", Math.max(10, parseInt(e.target.value, 10) || 20))}
                                    className={`w-full p-1.5 rounded-lg ${t.bgInput} border ${t.border} text-xs font-mono font-bold ${t.text} ${
                                      elementoSeleccionado.bloqueado ? "opacity-60 cursor-not-allowed" : ""
                                    }`}
                                  />
                                </div>
                                <div>
                                  <span className={`text-[10px] ${t.textSecondary}`}>Alto (H):</span>
                                  <input
                                    type="number"
                                    disabled={elementoSeleccionado.bloqueado}
                                    value={elementoSeleccionado.h}
                                    onChange={(e) => updateElemento("h", Math.max(10, parseInt(e.target.value, 10) || 20))}
                                    className={`w-full p-1.5 rounded-lg ${t.bgInput} border ${t.border} text-xs font-mono font-bold ${t.text} ${
                                      elementoSeleccionado.bloqueado ? "opacity-60 cursor-not-allowed" : ""
                                    }`}
                                  />
                                </div>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* ACORDEÓN 3: ⌨️ COMANDOS Y ATAJOS (Siempre Ocultos por defecto) */}
                        <div className={`rounded-2xl border transition-all overflow-hidden ${
                          mostrarComandos 
                            ? "border-purple-500/40 bg-purple-500/5 shadow-md shadow-purple-500/5" 
                            : "border-white/10 bg-slate-900/40 hover:border-purple-500/30 hover:bg-slate-900/70"
                        }`}>
                          <button
                            type="button"
                            onClick={() => setMostrarComandos(prev => !prev)}
                            className="w-full p-3 flex items-center justify-between text-xs font-bold text-slate-200 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <span className="material-symbols-outlined text-[16px] text-purple-400">keyboard</span>
                              <span>Comandos y Atajos (Girar, Duplicar)</span>
                            </span>
                            <div className="flex items-center gap-1.5 text-slate-400">
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-white/10 text-purple-300 font-bold border border-white/10">
                                {elementoSeleccionado.rotacion || 0}°
                              </span>
                              <span
                                className="material-symbols-outlined text-[18px] transition-transform duration-200"
                                style={{ transform: mostrarComandos ? "rotate(180deg)" : "rotate(0deg)" }}
                              >
                                expand_more
                              </span>
                            </div>
                          </button>

                          {mostrarComandos && (
                            <div className="p-3 pt-0 border-t border-white/5 space-y-3 animate-fadeIn">
                              {/* Girar */}
                              <div className="space-y-1.5 mt-2">
                                <div className="flex items-center justify-between">
                                  <label className="text-[10px] font-extrabold text-purple-300 uppercase tracking-wider flex items-center gap-1">
                                    <span className="material-symbols-outlined text-[13px]">rotate_right</span>
                                    <span>Girar / Ángulo</span>
                                  </label>
                                  <span className="text-[11px] font-mono font-bold text-purple-200">
                                    {elementoSeleccionado.rotacion || 0}°
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <input
                                    type="range"
                                    min="0"
                                    max="359"
                                    disabled={elementoSeleccionado.bloqueado}
                                    value={elementoSeleccionado.rotacion || 0}
                                    onChange={(e) => updateElemento("rotacion", parseInt(e.target.value, 10) || 0)}
                                    className="flex-1 accent-purple-500 cursor-pointer"
                                  />
                                  <input
                                    type="number"
                                    min="0"
                                    max="359"
                                    disabled={elementoSeleccionado.bloqueado}
                                    value={elementoSeleccionado.rotacion || 0}
                                    onChange={(e) => {
                                      const raw = parseInt(e.target.value, 10) || 0;
                                      updateElemento("rotacion", ((raw % 360) + 360) % 360);
                                    }}
                                    className={`w-14 p-1 rounded-lg ${t.bgInput} border ${t.border} text-xs font-mono font-bold text-center ${t.text}`}
                                  />
                                </div>
                                <div className="grid grid-cols-7 gap-1">
                                  {[
                                    { label: "-90°", delta: -90 },
                                    { label: "-45°", delta: -45 },
                                    { label: "-15°", delta: -15 },
                                    { label: "0°", reset: true },
                                    { label: "+15°", delta: 15 },
                                    { label: "+45°", delta: 45 },
                                    { label: "+90°", delta: 90 }
                                  ].map((btn) => (
                                    <button
                                      key={btn.label}
                                      type="button"
                                      disabled={elementoSeleccionado.bloqueado}
                                      onClick={() => {
                                        const nextDeg = btn.reset
                                          ? 0
                                          : (((elementoSeleccionado.rotacion || 0) + btn.delta) % 360 + 360) % 360;
                                        updateElemento("rotacion", nextDeg);
                                      }}
                                      className="py-1 rounded-lg text-[10px] font-bold border border-purple-500/30 bg-purple-500/10 hover:bg-purple-500/25 text-purple-200 disabled:opacity-40 transition-all cursor-pointer"
                                    >
                                      {btn.label}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              {/* Copiar y Pegar */}
                              <div className="grid grid-cols-2 gap-1.5 pt-1">
                                <button
                                  onClick={copiarSeleccionado}
                                  className="py-1.5 px-2 rounded-xl text-xs font-bold border border-blue-500/30 bg-blue-500/10 hover:bg-blue-500/20 text-blue-200 flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer"
                                  title="Copiar elemento seleccionado (Ctrl+C)"
                                >
                                  <span className="material-symbols-outlined" style={{ fontSize: 16 }}>content_copy</span>
                                  <span>Copiar (Ctrl+C)</span>
                                </button>
                                <button
                                  onClick={pegarElemento}
                                  disabled={!portapapeles}
                                  className={`py-1.5 px-2 rounded-xl text-xs font-bold border transition-all flex items-center justify-center gap-1.5 shadow-sm ${
                                    portapapeles
                                      ? "border-purple-500/40 bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 cursor-pointer"
                                      : "border-white/5 bg-white/5 opacity-40 cursor-not-allowed text-slate-400"
                                  }`}
                                >
                                  <span className="material-symbols-outlined" style={{ fontSize: 16 }}>content_paste</span>
                                  <span>Pegar (Ctrl+V)</span>
                                </button>
                              </div>

                              {/* Duplicar Direccional */}
                              <div className="pt-1 space-y-1">
                                <span className={`text-[10px] font-bold ${t.textSecondary} uppercase tracking-wider block`}>
                                  Duplicar en dirección:
                                </span>
                                <div className="grid grid-cols-2 gap-1.5">
                                  <button
                                    onClick={() => duplicarSeleccionado("arriba")}
                                    className="py-1.5 px-2 rounded-xl text-xs font-bold border border-white/10 bg-white/5 hover:bg-white/10 text-white flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined" style={{ fontSize: 16 }}>north</span>
                                    <span>Arriba</span>
                                  </button>
                                  <button
                                    onClick={() => duplicarSeleccionado("abajo")}
                                    className="py-1.5 px-2 rounded-xl text-xs font-bold border border-white/10 bg-white/5 hover:bg-white/10 text-white flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined" style={{ fontSize: 16 }}>south</span>
                                    <span>Abajo</span>
                                  </button>
                                  <button
                                    onClick={() => duplicarSeleccionado("izquierda")}
                                    className="py-1.5 px-2 rounded-xl text-xs font-bold border border-white/10 bg-white/5 hover:bg-white/10 text-white flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined" style={{ fontSize: 16 }}>west</span>
                                    <span>Izquierda</span>
                                  </button>
                                  <button
                                    onClick={() => duplicarSeleccionado("derecha")}
                                    className="py-1.5 px-2 rounded-xl text-xs font-bold border border-white/10 bg-white/5 hover:bg-white/10 text-white flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined" style={{ fontSize: 16 }}>east</span>
                                    <span>Derecha</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  ) : (
                    /* ESTADO INICIAL CUANDO NO HAY GÓNDOLA SELECCIONADA EN PROPIEDADES */
                    <div className="py-6 text-center space-y-3 animate-fadeIn">
                      <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
                        <span className="material-symbols-outlined text-2xl">ads_click</span>
                      </div>
                      <div>
                        <h4 className={`text-sm font-bold ${t.text}`}>Ninguna góndola seleccionada</h4>
                        <p className={`text-xs ${t.textSecondary} mt-1 max-w-xs mx-auto`}>
                          Toca cualquier módulo en el plano para ver y editar sus propiedades, o elígelo directamente aquí:
                        </p>
                      </div>

                      <div className="text-left pt-2">
                        <label className="text-[10px] font-bold text-slate-400 block mb-1">
                          Elegir góndola del plano:
                        </label>
                        <div className="relative group">
                          <span className="material-symbols-outlined text-[17px] text-amber-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors group-hover:text-amber-300">
                            storefront
                          </span>
                          <select
                            value=""
                            onChange={(e) => {
                              const id = e.target.value;
                              if (id) {
                                setSeleccionIds([id]);
                                const el = elementos.find(item => item.id === id);
                                if (el) {
                                  const contW = containerRef.current?.clientWidth || 900;
                                  const contH = containerRef.current?.clientHeight || 650;
                                  setPan({
                                    x: contW / 2 - (el.x + el.w / 2) * zoom,
                                    y: contH / 2 - (el.y + el.h / 2) * zoom
                                  });
                                }
                              }
                            }}
                            className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800/90 border border-white/10 hover:border-amber-400/50 focus:border-amber-400 focus:ring-2 focus:ring-amber-500/20 text-xs font-bold text-slate-100 appearance-none transition-all shadow-inner cursor-pointer"
                          >
                            <option value="" className="bg-slate-900 text-slate-400">Seleccionar góndola del plano...</option>
                            {elementos.filter(e => e.tipo !== "linea").map(el => (
                              <option key={el.id} value={el.id} className="bg-slate-900 text-slate-100 py-1.5">
                                {el.nombre || el.codigo || el.gondola || (el.pasillo ? `Pasillo ${el.pasillo} ${el.lado || ""}` : "Góndola")} ({el.seccion || "General"})
                              </option>
                            ))}
                          </select>
                          <span className="material-symbols-outlined text-[18px] text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none transition-transform group-hover:text-white">
                            unfold_more
                          </span>
                        </div>
                      </div>

                      <div className="p-3 rounded-2xl bg-white/5 border border-white/5 text-left text-[11px] text-slate-300 space-y-1.5 mt-2">
                        <p className="font-bold text-amber-300 flex items-center gap-1">
                          <span className="material-symbols-outlined text-[15px]">layers</span>
                          <span>Selección Múltiple:</span>
                        </p>
                        <p>• Mantén <strong>Shift + Clic</strong> en varios módulos para sumarlos a la selección.</p>
                        <p>• Presiona <strong>Ctrl + A</strong> para seleccionar todos los módulos.</p>
                      </div>
                    </div>
                  )
                ) : tabInspector === "categorizar" ? (
                  /* PESTAÑA 2: CATEGORIZAR */
                  elementoSeleccionado ? (
                    <div className="space-y-3 animate-fadeIn">
                      <div className="p-3.5 rounded-2xl border border-amber-500/30 bg-amber-500/5 space-y-3">
                        {/* Selector Modo Pasillo vs Góndola */}
                        <div className="space-y-2 pb-2.5 border-b border-white/10">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5 shrink-0">
                              <span className="material-symbols-outlined text-[15px]">location_on</span>
                              <span>Categorizar por:</span>
                            </span>
                            {elementoSeleccionado.seccion && (
                              <span className="text-[9px] font-bold text-amber-300/90 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded-full truncate max-w-[130px]">
                                {elementoSeleccionado.seccion}
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-1 bg-slate-950/90 p-1 rounded-xl border border-white/10 w-full">
                            <button
                              type="button"
                              onClick={() => setTipoUbicacionTab("pasillo")}
                              className={`py-1.5 px-1 rounded-lg text-[11px] font-extrabold transition-all flex items-center justify-center gap-1 cursor-pointer ${
                                tipoUbicacionActual === "pasillo"
                                  ? "bg-amber-500 text-slate-950 shadow-md font-black"
                                  : "text-slate-400 hover:text-white"
                              }`}
                            >
                              <span>🚪</span>
                              <span>Por Pasillo</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTipoUbicacionTab("gondola");
                                if (!elementoSeleccionado.gondola) {
                                  const defaultNom = `Góndola ${seccionActivaElemento || "Sector"} ${siguienteNumeroGondola}`;
                                  updateGondolaAsignada(defaultNom);
                                }
                              }}
                              className={`py-1.5 px-1 rounded-lg text-[11px] font-extrabold transition-all flex items-center justify-center gap-1 cursor-pointer ${
                                tipoUbicacionActual === "gondola"
                                  ? "bg-amber-500 text-slate-950 shadow-md font-black"
                                  : "text-slate-400 hover:text-white"
                              }`}
                            >
                              <span>🛒</span>
                              <span>Por Góndola</span>
                            </button>
                          </div>
                        </div>

                        {/* CONTENIDO MODO GÓNDOLA */}
                        {tipoUbicacionActual === "gondola" ? (
                          <div className="space-y-2.5">
                            <button
                              type="button"
                              onClick={() => {
                                const nomAuto = `Góndola ${seccionActivaElemento || "Sector"} ${siguienteNumeroGondola}`;
                                crearYAplicarGondola(nomAuto);
                              }}
                              className="w-full py-2 px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-dashed border-amber-500/40 text-xs font-bold transition-all flex items-center justify-center gap-1.5 active:scale-98 shadow-sm cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[16px] text-amber-400 shrink-0">add_circle</span>
                              <span className="truncate">
                                Crear <strong>"Góndola {seccionActivaElemento || "Sector"} {siguienteNumeroGondola}"</strong>
                              </span>
                            </button>

                            <div>
                              <label className="text-[10px] text-slate-400 block mb-1">Nombre personalizado:</label>
                              <div className="flex items-center gap-1.5 w-full">
                                <input
                                  type="text"
                                  value={elementoSeleccionado.gondola || inputNuevaGondola}
                                  onChange={(e) => {
                                    setInputNuevaGondola(e.target.value);
                                    updateGondolaAsignada(e.target.value);
                                  }}
                                  placeholder={`Ej: Góndola ${seccionActivaElemento || "Carnicería"} 1`}
                                  className={`flex-1 min-w-0 p-2 rounded-xl ${t.bgInput} border border-amber-500/30 text-xs font-bold text-amber-300 focus:border-amber-400 focus:outline-none`}
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const val = (elementoSeleccionado.gondola || inputNuevaGondola).trim();
                                    if (val) crearYAplicarGondola(val);
                                  }}
                                  disabled={!(elementoSeleccionado.gondola || inputNuevaGondola).trim()}
                                  className="px-3 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-bold rounded-xl text-xs shrink-0 whitespace-nowrap shadow-sm cursor-pointer"
                                >
                                  Guardar
                                </button>
                              </div>
                            </div>

                            {gondolasDeSeccion.length > 0 && (
                              <div>
                                <span className="text-[10px] text-slate-400 block mb-1">
                                  Góndolas registradas ({gondolasDeSeccion.length}):
                                </span>
                                <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-0.5">
                                  {gondolasDeSeccion.map(g => {
                                    const activo = normalizeText(elementoSeleccionado.gondola || elementoSeleccionado.codigo || "") === normalizeText(g.nombre);
                                    return (
                                      <div
                                        key={g.id || g.nombre}
                                        className={`inline-flex items-center rounded-xl text-[10px] font-bold border transition-all max-w-full ${
                                          activo
                                            ? "bg-amber-500 text-slate-950 border-amber-400 shadow-md font-black"
                                            : "bg-white/5 border-white/10 text-slate-300 hover:border-amber-500/40 hover:text-white"
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => updateGondolaAsignada(g.nombre, { persistir: true, mostrarToast: true })}
                                          className="px-2 py-1 flex items-center gap-1 cursor-pointer truncate"
                                        >
                                          {activo && <span className="font-black">✓</span>}
                                          <span className="truncate">{g.nombre}</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            eliminarGondolaOPasillo(g);
                                          }}
                                          className={`px-1.5 py-1 text-[11px] rounded-r-xl transition-colors hover:bg-red-500/20 hover:text-red-400 shrink-0 ${
                                            activo ? "text-slate-950/70" : "text-slate-400"
                                          }`}
                                          title={`Eliminar "${g.nombre}"`}
                                        >
                                          ✕
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            <div className="pt-2 border-t border-white/5 flex items-center justify-between text-[11px] gap-2">
                              <span className="text-slate-400 font-medium shrink-0">Ubicación asignada:</span>
                              <span className="font-bold text-emerald-400 truncate text-right">
                                {elementoSeleccionado.gondola || elementoSeleccionado.codigo || "Sin góndola asignada"}
                              </span>
                            </div>
                          </div>
                        ) : (
                          /* CONTENIDO MODO PASILLO */
                          <div className="space-y-2.5">
                            <div>
                              <label className="text-[10px] text-slate-400 block mb-1">Código de pasillo:</label>
                              <div className="flex items-center gap-1.5 w-full">
                                <input
                                  type="text"
                                  value={elementoSeleccionado.pasillo || ""}
                                  onChange={(e) => updatePasilloYLado(e.target.value, elementoSeleccionado.lado)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" && elementoSeleccionado.pasillo) {
                                      e.preventDefault();
                                      crearYAplicarPasillo(elementoSeleccionado.pasillo);
                                    }
                                  }}
                                  placeholder="Ej: 9-D, 11-D, 13-A..."
                                  className={`flex-1 min-w-0 p-2 rounded-xl ${t.bgInput} border border-amber-500/30 text-xs font-bold text-amber-300 focus:border-amber-400 focus:outline-none`}
                                />
                                {elementoSeleccionado.pasillo && (
                                  <button
                                    type="button"
                                    onClick={() => crearYAplicarPasillo(elementoSeleccionado.pasillo)}
                                    className="px-3 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs shrink-0 whitespace-nowrap shadow-sm cursor-pointer"
                                  >
                                    Guardar
                                  </button>
                                )}
                              </div>
                            </div>

                            <div>
                              <label className={`text-[10px] font-bold ${t.textSecondary} block mb-1`}>
                                Lado del Pasillo:
                              </label>
                              <div className="grid grid-cols-3 gap-1 w-full">
                                {[
                                  { id: "Izquierdo", label: "⬅️ Izq" },
                                  { id: "Derecho", label: "➡️ Der" },
                                  { id: "Único", label: "🔘 Único" }
                                ].map(ladoOpt => {
                                  const activo = (elementoSeleccionado.lado || "Único") === ladoOpt.id;
                                  return (
                                    <button
                                      key={ladoOpt.id}
                                      type="button"
                                      onClick={() => updatePasilloYLado(
                                        elementoSeleccionado.pasillo,
                                        ladoOpt.id,
                                        {
                                          persistir: Boolean(elementoSeleccionado.pasillo),
                                          mostrarToast: Boolean(elementoSeleccionado.pasillo)
                                        }
                                      )}
                                      className={`py-1.5 px-0.5 rounded-xl text-[11px] font-bold border text-center transition-all cursor-pointer ${
                                        activo
                                          ? "bg-amber-500 text-slate-950 border-amber-400 shadow-md font-extrabold"
                                          : `${t.bgInput} ${t.textSecondary} ${t.border} hover:text-white`
                                      }`}
                                    >
                                      {ladoOpt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {(pasillosDeSeccion.length > 0 || pasillosDetectadosEnMapa.length > 0) && (
                              <div>
                                <span className="text-[10px] text-slate-400 block mb-1">Pasillos disponibles en esta sección:</span>
                                <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pr-0.5">
                                  {(pasillosDeSeccion.length > 0 ? pasillosDeSeccion : pasillosDetectadosEnMapa.map(p => ({ id: p, nombre: p }))).map(pItem => {
                                    const pNom = pItem.nombre || pItem;
                                    const pCod = formatearCodigoPasillo(extraerCodigoPasillo(pNom) || pNom);
                                    const activo = (elementoSeleccionado.pasillo || "").trim().toUpperCase() === pCod.toUpperCase();
                                    return (
                                      <div
                                        key={pItem.id || pNom}
                                        className={`inline-flex items-center rounded-lg text-[10px] font-bold border transition-all ${
                                          activo
                                            ? "bg-amber-500 text-slate-950 border-amber-400 font-extrabold shadow-sm scale-105"
                                            : "bg-white/5 border-white/10 text-slate-300 hover:border-amber-500/40 hover:text-white"
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => updatePasilloYLado(
                                            pCod,
                                            elementoSeleccionado.lado || "Único",
                                            { persistir: true, mostrarToast: true }
                                          )}
                                          className="px-2 py-0.5 cursor-pointer"
                                        >
                                          {pNom}
                                        </button>
                                        {pItem.firestoreId && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              eliminarGondolaOPasillo(pItem);
                                            }}
                                            className="px-1 py-0.5 text-slate-400 hover:text-red-400 cursor-pointer"
                                            title={`Eliminar pasillo "${pNom}"`}
                                          >
                                            ✕
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            <div className="pt-2 border-t border-white/5 flex items-center justify-between text-[11px] gap-2">
                              <span className="text-slate-400 font-medium shrink-0">Ubicación asignada:</span>
                              <span className="font-bold text-emerald-400 truncate text-right">
                                {elementoSeleccionado.pasillo 
                                  ? `Pasillo ${elementoSeleccionado.pasillo} ${elementoSeleccionado.lado && elementoSeleccionado.lado !== "Único" ? elementoSeleccionado.lado : ""}`.trim()
                                  : "Sin pasillo asignado"}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Botón para saltar a Asignar Productos */}
                      {ubicacionElementoSeleccionado && (
                        <button
                          type="button"
                          onClick={() => setTabInspector("productos")}
                          className="w-full py-2.5 px-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-black flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[16px]">inventory_2</span>
                          <span>Asignar Productos a {ubicacionElementoSeleccionado} ({productosEnGondolaActual.length}) →</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    /* EXPLORADOR DE CATEGORIZACIÓN (CUANDO NO HAY NINGUNA GÓNDOLA SELECCIONADA) */
                    <div className="space-y-3 animate-fadeIn">
                      <div className="p-3.5 rounded-2xl border border-amber-500/30 bg-amber-500/5 space-y-3">
                        <div className="flex items-center justify-between pb-2 border-b border-white/10">
                          <span className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-[16px]">location_on</span>
                            <span>Explorador de Categorización</span>
                          </span>
                          <span className="text-[10px] text-slate-400">Por Sección</span>
                        </div>

                        {/* Selector de Sección */}
                        <div>
                          <label className="text-[10px] font-bold text-slate-400 block mb-1">
                            Elige una sección para revisar sus góndolas y pasillos:
                          </label>
                          <div className="relative group">
                            <span className="material-symbols-outlined text-[17px] text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors group-hover:text-emerald-300">
                              tune
                            </span>
                            <select
                              value={seccionFiltroCategorizar}
                              onChange={(e) => setSeccionFiltroCategorizar(e.target.value)}
                              className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800/90 border border-emerald-500/30 hover:border-emerald-400/60 focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/20 text-xs font-bold text-emerald-100 appearance-none transition-all shadow-inner cursor-pointer"
                            >
                              {seccionesDisponibles.map(sec => (
                                <option key={sec} value={sec} className="bg-slate-900 text-slate-100 py-1.5">{sec}</option>
                              ))}
                            </select>
                            <span className="material-symbols-outlined text-[18px] text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none transition-transform group-hover:text-white">
                              unfold_more
                            </span>
                          </div>
                        </div>

                        {/* Lista de góndolas en esta sección */}
                        <div>
                          <span className="text-[10px] text-slate-400 block mb-1 font-semibold">
                            Góndolas en {seccionFiltroCategorizar} ({gondolasDeSeccionFiltro.length}):
                          </span>
                          {gondolasDeSeccionFiltro.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                              {gondolasDeSeccionFiltro.map(g => (
                                <button
                                  key={g.id || g.nombre}
                                  type="button"
                                  onClick={() => {
                                    const matchEl = elementos.find(el => el.gondola === g.nombre || el.codigo === g.nombre);
                                    if (matchEl) {
                                      setSeleccionIds([matchEl.id]);
                                      const contW = containerRef.current?.clientWidth || 900;
                                      const contH = containerRef.current?.clientHeight || 650;
                                      setPan({
                                        x: contW / 2 - (matchEl.x + matchEl.w / 2) * zoom,
                                        y: contH / 2 - (matchEl.y + matchEl.h / 2) * zoom
                                      });
                                    }
                                  }}
                                  className="px-2.5 py-1 rounded-xl text-[10px] font-bold bg-white/5 border border-white/10 text-slate-300 hover:border-amber-400 hover:text-white transition-all cursor-pointer flex items-center gap-1"
                                >
                                  <span>🛒</span>
                                  <span>{g.nombre}</span>
                                </button>
                              ))}
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-500 italic">No hay góndolas registradas en {seccionFiltroCategorizar}.</p>
                          )}
                        </div>

                        {/* Lista de pasillos en esta sección */}
                        <div>
                          <span className="text-[10px] text-slate-400 block mb-1 font-semibold">
                            Pasillos en {seccionFiltroCategorizar} ({pasillosDeSeccionFiltro.length}):
                          </span>
                          {pasillosDeSeccionFiltro.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                              {pasillosDeSeccionFiltro.map(p => (
                                <button
                                  key={p.id || p.nombre}
                                  type="button"
                                  onClick={() => {
                                    const cod = extraerCodigoPasillo(p.nombre) || p.nombre;
                                    const matchEl = elementos.find(el => (el.pasillo || "").toUpperCase() === cod.toUpperCase());
                                    if (matchEl) {
                                      setSeleccionIds([matchEl.id]);
                                      const contW = containerRef.current?.clientWidth || 900;
                                      const contH = containerRef.current?.clientHeight || 650;
                                      setPan({
                                        x: contW / 2 - (matchEl.x + matchEl.w / 2) * zoom,
                                        y: contH / 2 - (matchEl.y + matchEl.h / 2) * zoom
                                      });
                                    }
                                  }}
                                  className="px-2.5 py-1 rounded-xl text-[10px] font-bold bg-white/5 border border-white/10 text-slate-300 hover:border-amber-400 hover:text-white transition-all cursor-pointer flex items-center gap-1"
                                >
                                  <span>🚪</span>
                                  <span>{p.nombre}</span>
                                </button>
                              ))}
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-500 italic">No hay pasillos registrados en {seccionFiltroCategorizar}.</p>
                          )}
                        </div>

                        <div className="p-2.5 rounded-xl bg-purple-500/10 border border-purple-500/20 text-xs text-purple-200">
                          💡 <strong>Tip:</strong> Toca cualquier góndola en el plano para editarla y asignarle su pasillo o numeración.
                        </div>
                      </div>
                    </div>
                  )
                ) : (
                  /* PESTAÑA 3: ASIGNAR PRODUCTOS */
                  elementoSeleccionado ? (
                    <div className="space-y-3 animate-fadeIn">
                      {/* Cabecera de la Góndola */}
                      <div className="p-3 rounded-2xl border border-purple-500/30 bg-purple-500/10 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-black uppercase tracking-wider text-purple-300 flex items-center gap-1">
                            <span className="material-symbols-outlined text-[15px]">storefront</span>
                            <span>Góndola Seleccionada:</span>
                          </span>
                          {seccionActivaElemento && (
                            <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-200 border border-purple-500/30">
                              {seccionActivaElemento}
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-black text-white truncate">
                          {ubicacionElementoSeleccionado || elementoSeleccionado.nombre || "Sin ubicación asignada"}
                        </div>
                        {elementoSeleccionado.nombre && elementoSeleccionado.nombre !== ubicacionElementoSeleccionado && (
                          <div className="text-[10px] text-slate-400 truncate">
                            Etiqueta en mapa: <em>"{elementoSeleccionado.nombre}"</em>
                          </div>
                        )}
                      </div>

                      {/* Alerta si la góndola no tiene ubicación todavía */}
                      {!ubicacionElementoSeleccionado ? (
                        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-center space-y-2">
                          <span className="material-symbols-outlined text-amber-400 text-2xl">warning</span>
                          <p className="text-xs text-amber-200 font-semibold">
                            Primero debes categorizar esta góndola (asignarle un Pasillo o Nombre de Góndola) para poder colocarle productos.
                          </p>
                          <button
                            type="button"
                            onClick={() => setTabInspector("categorizar")}
                            className="px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-colors cursor-pointer"
                          >
                            Ir a Categorizar
                          </button>
                        </div>
                      ) : (
                        <>
                          {/* 1. Lista de Productos Actualmente Asignados */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-extrabold text-slate-200 flex items-center gap-1.5">
                                <span className="material-symbols-outlined text-emerald-400 text-[16px]">check_circle</span>
                                <span>En esta góndola ({productosEnGondolaActual.length})</span>
                              </span>
                            </div>

                            {productosEnGondolaActual.length === 0 ? (
                              <div className="p-3 rounded-xl border border-dashed border-white/10 bg-white/5 text-center text-xs text-slate-400">
                                Esta góndola aún no tiene productos.
                                <p className="text-[11px] text-purple-300 mt-1">Busca y añade productos abajo 👇</p>
                              </div>
                            ) : (
                              <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1 divide-y divide-white/5">
                                {productosEnGondolaActual.map(prod => (
                                  <div
                                    key={prod.id}
                                    className="p-2 rounded-xl bg-slate-950/60 border border-white/5 flex items-center justify-between gap-2 text-xs hover:border-purple-500/30 transition-colors"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      {prod.imagen ? (
                                        <img src={prod.imagen} alt="" className="w-8 h-8 rounded-lg object-cover shrink-0 border border-white/10" />
                                      ) : (
                                        <div className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0 text-slate-400">
                                          <span className="material-symbols-outlined text-[16px]">shopping_bag</span>
                                        </div>
                                      )}
                                      <div className="min-w-0">
                                        <div className="font-bold text-white truncate text-[11px] leading-tight">
                                          {prod.nombre}
                                        </div>
                                        <div className="text-[10px] text-slate-400 truncate">
                                          {prod.marca ? `${prod.marca} · ` : ""}{prod.sku || prod.ean || ""}
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      {onVerProducto && (
                                        <button
                                          type="button"
                                          onClick={() => onVerProducto(prod)}
                                          className="p-1 rounded-lg text-blue-400 hover:bg-blue-400/10 transition-colors cursor-pointer"
                                          title="Editar producto"
                                        >
                                          <span className="material-symbols-outlined text-[15px]">edit</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => handleDesvincularProductoDeGondola(prod)}
                                        className="p-1 rounded-lg text-red-400 hover:bg-red-400/10 transition-colors cursor-pointer"
                                        title="Desvincular de esta góndola"
                                      >
                                        <span className="material-symbols-outlined text-[15px]">close</span>
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* 2. Buscador y Filtro para Asignar Productos */}
                          <div className="pt-2 border-t border-white/10 space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-slate-300">Añadir producto a la góndola:</span>
                              {seccionActivaElemento && (
                                <button
                                  type="button"
                                  onClick={() => setSoloSeccionActual(prev => !prev)}
                                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                                    soloSeccionActual
                                      ? "bg-purple-600/30 text-purple-200 border-purple-500/40"
                                      : "bg-white/5 text-slate-400 border-white/10 hover:text-white"
                                  }`}
                                >
                                  {soloSeccionActual ? `✓ Solo ${seccionActivaElemento}` : "Todas las secciones"}
                                </button>
                              )}
                            </div>

                            <div className="relative">
                              <span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-[16px] pointer-events-none">
                                search
                              </span>
                              <input
                                type="text"
                                value={busquedaProductoGondola}
                                onChange={(e) => setBusquedaProductoGondola(e.target.value)}
                                placeholder={`Buscar en ${soloSeccionActual && seccionActivaElemento ? seccionActivaElemento : 'catálogo'} (ej: confort, arroz)...`}
                                className={`w-full py-2 pl-8 pr-3 rounded-xl ${t.bgInput} border ${t.border} text-xs font-semibold ${t.text} focus:outline-none focus:border-purple-500 transition-colors`}
                              />
                              {busquedaProductoGondola && (
                                <button
                                  type="button"
                                  onClick={() => setBusquedaProductoGondola("")}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs cursor-pointer"
                                >
                                  ✕
                                </button>
                              )}
                            </div>

                            {/* Lista de Resultados Candidatos */}
                            <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                              {productosCandidatosGondola.map(prod => {
                                const yaEnEsta = productosEnGondolaActual.some(p => p.id === prod.id);
                                const tieneOtraUbicacion = prod.ubicacion && !yaEnEsta;

                                return (
                                  <div
                                    key={prod.id}
                                    className={`p-2 rounded-xl border transition-all flex items-center justify-between gap-2 text-xs ${
                                      yaEnEsta
                                        ? "bg-emerald-500/10 border-emerald-500/30 opacity-70"
                                        : "bg-slate-900/60 border-white/5 hover:border-purple-500/40 hover:bg-slate-900"
                                    }`}
                                  >
                                    <div className="min-w-0 flex items-center gap-2">
                                      {prod.imagen ? (
                                        <img src={prod.imagen} alt="" className="w-7 h-7 rounded-lg object-cover shrink-0 border border-white/10" />
                                      ) : (
                                        <div className="w-7 h-7 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0 text-slate-400">
                                          <span className="material-symbols-outlined text-[14px]">shopping_bag</span>
                                        </div>
                                      )}
                                      <div className="min-w-0">
                                        <div className="font-bold text-white truncate text-[11px] leading-tight">
                                          {prod.nombre}
                                        </div>
                                        <div className="text-[10px] text-slate-400 truncate flex items-center gap-1.5">
                                          <span>{prod.sku || prod.ean || "Sin código"}</span>
                                          {tieneOtraUbicacion && (
                                            <span className="text-amber-400 truncate font-semibold">
                                              (En {prod.ubicacion})
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="shrink-0">
                                      {yaEnEsta ? (
                                        <span className="text-[10px] font-black text-emerald-400 px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30">
                                          ✓ En góndola
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => handleAsignarProductoAGondola(prod)}
                                          className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[10px] font-bold flex items-center gap-1 transition-all shadow-sm active:scale-95 cursor-pointer"
                                        >
                                          <span className="material-symbols-outlined text-[13px]">add</span>
                                          <span>{tieneOtraUbicacion ? "Mover aquí" : "Asignar"}</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}

                              {productosCandidatosGondola.length === 0 && (
                                <div className="p-3 text-center text-xs text-slate-500 italic">
                                  No se encontraron productos con ese filtro.
                                </div>
                              )}
                            </div>

                            {/* 3. Botón para Crear Nuevo Producto Aquí */}
                            <button
                              type="button"
                              onClick={() => {
                                if (onCrearProductoConUbicacion) {
                                  onCrearProductoConUbicacion(ubicacionElementoSeleccionado, seccionActivaElemento);
                                } else {
                                  toast("Abre el formulario de productos para crearlo en esta ubicación");
                                }
                              }}
                              className="w-full py-2 px-3 rounded-xl border border-dashed border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer mt-2"
                            >
                              <span className="material-symbols-outlined text-[16px]">add_circle</span>
                              <span>+ Crear Nuevo Producto en esta góndola</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ) : (
                    /* EXPLORADOR DE PRODUCTOS (CUANDO NO HAY GÓNDOLA SELECCIONADA) */
                    <div className="space-y-3 animate-fadeIn">
                      <div className="p-3.5 rounded-2xl border border-purple-500/30 bg-purple-500/10 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-purple-300 flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-[16px]">inventory_2</span>
                            <span>Inventario del Supermercado</span>
                          </span>
                          <span className="text-[10px] text-slate-400 font-semibold">{productos.length} productos</span>
                        </div>
                        <p className="text-xs text-slate-300">
                          Busca cualquier producto para ver su ubicación en el plano, o elige una góndola para asignarle productos:
                        </p>

                        <div>
                          <label className="text-[10px] font-bold text-slate-400 block mb-1">
                            Góndola activa para asignar:
                          </label>
                          <div className="relative group">
                            <span className="material-symbols-outlined text-[17px] text-purple-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors group-hover:text-purple-300">
                              shelves
                            </span>
                            <select
                              value=""
                              onChange={(e) => {
                                const id = e.target.value;
                                if (id) {
                                  setSeleccionIds([id]);
                                  const el = elementos.find(item => item.id === id);
                                  if (el) {
                                    const contW = containerRef.current?.clientWidth || 900;
                                    const contH = containerRef.current?.clientHeight || 650;
                                    setPan({
                                      x: contW / 2 - (el.x + el.w / 2) * zoom,
                                      y: contH / 2 - (el.y + el.h / 2) * zoom
                                    });
                                  }
                                }
                              }}
                              className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800/90 border border-purple-500/30 hover:border-purple-400/60 focus:border-purple-400 focus:ring-2 focus:ring-purple-500/20 text-xs font-bold text-purple-100 appearance-none transition-all shadow-inner cursor-pointer"
                            >
                              <option value="" className="bg-slate-900 text-slate-400">Toca una góndola en el plano o elígela aquí...</option>
                              {elementos.filter(e => e.tipo !== "linea").map(el => (
                                <option key={el.id} value={el.id} className="bg-slate-900 text-slate-100 py-1.5">
                                  {el.nombre || el.codigo || el.gondola || (el.pasillo ? `Pasillo ${el.pasillo} ${el.lado || ""}` : "Góndola")} ({el.seccion || "General"})
                                </option>
                              ))}
                            </select>
                            <span className="material-symbols-outlined text-[18px] text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none transition-transform group-hover:text-white">
                              unfold_more
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Buscador de productos */}
                      <div className="space-y-2">
                        <div className="relative">
                          <span className="material-symbols-outlined absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-[16px] pointer-events-none">
                            search
                          </span>
                          <input
                            type="text"
                            value={busquedaProductoGondola}
                            onChange={(e) => setBusquedaProductoGondola(e.target.value)}
                            placeholder="Buscar producto (ej: arroz, vino, confort, 779...)..."
                            className={`w-full py-2 pl-8 pr-3 rounded-xl ${t.bgInput} border ${t.border} text-xs font-semibold ${t.text} focus:outline-none focus:border-purple-500 transition-colors`}
                          />
                          {busquedaProductoGondola && (
                            <button
                              type="button"
                              onClick={() => setBusquedaProductoGondola("")}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs cursor-pointer"
                            >
                              ✕
                            </button>
                          )}
                        </div>

                        {/* Resultados de Productos */}
                        <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1 divide-y divide-white/5">
                          {productosCandidatosGondola.map(prod => (
                            <div
                              key={prod.id}
                              className="p-2 rounded-xl bg-slate-900/60 border border-white/5 flex items-center justify-between gap-2 text-xs hover:border-purple-500/40 transition-colors"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                {prod.imagen ? (
                                  <img src={prod.imagen} alt="" className="w-8 h-8 rounded-lg object-cover shrink-0 border border-white/10" />
                                ) : (
                                  <div className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0 text-slate-400">
                                    <span className="material-symbols-outlined text-[16px]">shopping_bag</span>
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="font-bold text-white truncate text-[11px] leading-tight">
                                    {prod.nombre}
                                  </div>
                                  <div className="text-[10px] text-slate-400 truncate">
                                    {prod.categoria || "General"} &bull; {prod.ubicacion ? (
                                      <span className="text-emerald-400 font-bold">{prod.ubicacion}</span>
                                    ) : (
                                      <span className="text-amber-400">Sin ubicación</span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                {prod.ubicacion && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const target = buscarGondolaPorUbicacion(prod.ubicacion, prod.categoria);
                                      if (target) {
                                        setSeleccionIds([target.id]);
                                        const contW = containerRef.current?.clientWidth || 900;
                                        const contH = containerRef.current?.clientHeight || 650;
                                        setPan({
                                          x: contW / 2 - (target.x + target.w / 2) * zoom,
                                          y: contH / 2 - (target.y + target.h / 2) * zoom
                                        });
                                        toast.success(`Ubicado en ${target.nombre || target.codigo || target.pasillo}`);
                                      } else {
                                        toast(`Góndola para "${prod.ubicacion}" no encontrada en el plano`);
                                      }
                                    }}
                                    className="px-2 py-1 rounded-lg bg-purple-600/30 text-purple-200 hover:bg-purple-600 text-[10px] font-bold transition-colors cursor-pointer"
                                    title="Localizar en el plano"
                                  >
                                    Ver
                                  </button>
                                )}
                                {onVerProducto && (
                                  <button
                                    type="button"
                                    onClick={() => onVerProducto(prod)}
                                    className="p-1 rounded-lg text-blue-400 hover:bg-blue-400/10 transition-colors cursor-pointer"
                                    title="Editar producto"
                                  >
                                    <span className="material-symbols-outlined text-[15px]">edit</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                          {productosCandidatosGondola.length === 0 && (
                            <div className="p-3 text-center text-xs text-slate-500 italic">
                              No se encontraron productos.
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                )}
              </div>

              {/* Atajos de teclado en acordeón discreto */}
              <details className="pt-2.5 border-t border-white/5 text-[11px] text-slate-400 group">
                <summary className="cursor-pointer font-bold flex items-center justify-between text-slate-300 hover:text-white transition-colors select-none py-1">
                  <span className="flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[15px] text-amber-400">keyboard</span>
                    <span>💡 Atajos del teclado</span>
                  </span>
                  <span className="material-symbols-outlined text-[16px] group-open:rotate-180 transition-transform">expand_more</span>
                </summary>
                <div className="mt-1.5 space-y-1 text-slate-400 pl-1">
                  <p>• <code>Shift + Clic / Arrastre</code>: Selección múltiple</p>
                  <p>• <code>Ctrl + A</code>: Seleccionar todo el plano</p>
                  <p>• <code>Ctrl + C / Ctrl + V</code>: Copiar / Pegar</p>
                  <p>• <code>Ctrl + D</code>: Duplicar abajo (<code>+Shift</code>: arriba)</p>
                  <p>• <code>Alt + Flechas</code>: Duplicar en cualquier dirección</p>
                  <p>• <code>Supr / Backspace</code>: Eliminar seleccionados</p>
                  <p>• <code>Ctrl + Z / Ctrl + Y</code>: Deshacer / Rehacer</p>
                </div>
              </details>
            </div>
                    ) : (
            /* DETALLE DE PASILLO Y PRODUCTOS (MODO INTERACTIVO) */
            <div 
              className={`p-5 rounded-3xl border ${t.border} ${t.bgCard} shadow-lg h-full flex flex-col justify-between overflow-y-auto ${
                pantallaCompleta ? "max-h-full" : ""
              }`} 
              style={{ minHeight: pantallaCompleta ? "100%" : "680px" }}
            >
              <div className="space-y-4">
                <div className="flex items-center gap-2 pb-3 border-b border-white/5">
                  <span className="material-symbols-outlined text-purple-400" style={{ fontSize: 22 }}>shelves</span>
                  <h3 className={`font-black text-sm ${t.text}`}>Detalle de la Ubicación</h3>
                </div>

                {pasilloDetalle ? (
                  <div className="space-y-3 animate-fadeIn">
                    <div>
                      <span 
                        className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full border inline-block mb-1"
                        style={{ 
                          color: getSeccionColor(pasilloDetalle.seccion),
                          borderColor: `${getSeccionColor(pasilloDetalle.seccion)}40`,
                          background: `${getSeccionColor(pasilloDetalle.seccion)}15`
                        }}
                      >
                        {pasilloDetalle.seccion || "Supermercado"}
                      </span>
                      <h4 className={`text-lg font-black ${t.text}`}>{pasilloDetalle.nombre}</h4>
                      {pasilloDetalle.desc && (
                        <p className={`text-xs ${t.textSecondary} mt-0.5`}>{pasilloDetalle.desc}</p>
                      )}
                    </div>

                    {/* Lista de productos registrados en este pasillo */}
                    <div className="pt-2 border-t border-white/5">
                      <div className="flex items-center justify-between mb-2">
                        <span className={`text-[11px] font-black ${t.textSecondary} uppercase tracking-wider`}>
                          Productos aquí ({productosEnPasillo.length})
                        </span>
                      </div>

                      {productosEnPasillo.length > 0 ? (
                        <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                          {productosEnPasillo.map(prod => (
                            <div
                              key={prod.id}
                              className={`p-2.5 rounded-xl border ${t.border} ${t.bgInput} hover:border-purple-500/40 transition-all flex items-center justify-between gap-2`}
                            >
                              <div className="min-w-0">
                                <div className={`text-xs font-bold ${t.text} truncate`}>{prod.nombre}</div>
                                <div className={`text-[10px] ${t.textSecondary} flex items-center gap-2`}>
                                  <span>Stock: <strong>{prod.stock || 0}</strong></span>
                                  {prod.precio && <span>&bull; ${prod.precio}</span>}
                                </div>
                              </div>
                              {onVerProducto && (
                                <button
                                  onClick={() => onVerProducto(prod)}
                                  className="w-7 h-7 rounded-lg bg-purple-600/20 hover:bg-purple-600 text-purple-300 hover:text-white flex items-center justify-center shrink-0 transition-all"
                                  title="Ver detalles del producto"
                                >
                                  <span className="material-symbols-outlined" style={{ fontSize: 16 }}>arrow_forward</span>
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-white/5 rounded-2xl">
                          No hay productos registrados aún con esta ubicación.
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="py-20 text-center space-y-3">
                    <div className="w-14 h-14 mx-auto rounded-3xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
                      <span className="material-symbols-outlined" style={{ fontSize: 32 }}>touch_app</span>
                    </div>
                    <h4 className={`text-sm font-bold ${t.text}`}>Toca cualquier pasillo</h4>
                    <p className={`text-xs ${t.textSecondary} max-w-xs mx-auto`}>
                      Haz clic en un pasillo o busca un producto arriba para ver su ubicación en tiempo real.
                    </p>
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-white/5 text-[11px] text-slate-400 space-y-1">
                <p>💡 <strong>Total libertad:</strong></p>
                <p>Puedes cambiar al <strong>Modo Constructor</strong> en cualquier momento para agregar o mover pasillos.</p>
              </div>
            </div>
          )}
        </div>
      )}

      </div>
    </div>
  );
}
