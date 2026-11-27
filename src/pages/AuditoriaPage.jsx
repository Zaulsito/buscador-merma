import React, { useState, useEffect, useRef, useMemo } from "react";
import { useAuth } from "../context/AuthContext";
import DecorativeBackground from "../components/DecorativeBackground";
import { useTheme } from "../context/ThemeContext";
import { db, storage } from "../firebase/config";
import { collection, getDocs, addDoc, setDoc, updateDoc, deleteDoc, doc, serverTimestamp } from "firebase/firestore";
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import toast from "react-hot-toast";
import ManageCategoriasAuditoria from "../components/ManageCategoriasAuditoria";
import ManageSectoresAuditoria from "../components/ManageSectoresAuditoria";
import MapaSupermercadoLeaflet from "../components/MapaSupermercadoLeaflet";
import GeneradorEan13View from "../components/GeneradorEan13View";
import { getPrecioProducto, parsePrecioNumero, resolverPreciosIA } from "../utils/precioUtils";

const DEFAULT_SECTORES_BOTILLERIA = [
  {
    seccion: "Botillería",
    nombre: "Pasillo 13-D",
    tipo: "Pasillo",
    items: ["Rose", "Late harvest", "Mezcla tinto"],
    orden: 1
  },
  {
    seccion: "Botillería",
    nombre: "Pared 13-D",
    tipo: "Pared",
    items: ["Agua tonica", "Tequila", "Whisky"],
    orden: 2
  },
  {
    seccion: "Botillería",
    nombre: "Pasillo 14-D",
    tipo: "Pasillo",
    items: ["Espumantes", "Sidras", "Vinos"],
    orden: 3
  },
  {
    seccion: "Botillería",
    nombre: "Pared 14-D",
    tipo: "Pared",
    items: [
      "Biley",
      "Cachaza",
      "Licor ramazzoti",
      "Licor de crema",
      "Aperol",
      "Agua ardiente",
      "Vermonti",
      "Amareto",
      "Ron",
      "Vodka"
    ],
    orden: 4
  },
  {
    seccion: "Botillería",
    nombre: "Pasillo 15-D",
    tipo: "Pasillo",
    items: [
      "Piscos",
      "Cocktail",
      "Sour",
      "Piña colada/variedades",
      "Mistral ice",
      "Spirit",
      "Sour en polvo"
    ],
    orden: 5
  },
  {
    seccion: "Botillería",
    nombre: "Pasillo 16-D",
    tipo: "Pasillo",
    items: [
      "Cervezas artesanales",
      "Cervezas Sin alcohol",
      "Cervezas Variedades"
    ],
    orden: 6
  }
];

const DEFAULT_CATEGORIAS = [
  "Abarrotes", 
  "Aseo y Limpieza",
  "Botillería", 
  "Carnicería", 
  "Fiambrería", 
  "Lácteos", 
  "Mascotas",
  "Menaje y Hogar",
  "Mundo Bio",
  "Panadería", 
  "Pastelería",
  "Perfumería",
  "Pescadería", 
  "Textil",
  "Verdulería"
];

const sortCategorias = (list) => [...list].sort((a, b) => (a.nombre || "").localeCompare(b.nombre || "", "es", { sensitivity: "base" }));

const extraerCodigoPasillo = (texto) => {
  if (!texto) return null;
  const match = String(texto).match(/(\d+)[\s-_]*([A-Da-d])/);
  if (match) return (match[1] + match[2]).toUpperCase();
  const matchSingle = String(texto).match(/(\d+[A-Da-d])/);
  if (matchSingle) return matchSingle[1].toUpperCase();
  return null;
};

const formatearCodigoPasillo = (cod) => {
  if (!cod) return "";
  const clean = String(cod).trim();
  const match = clean.match(/^(\d+)[\s-_]*([A-Za-z])$/);
  if (match) return `${match[1]}-${match[2].toUpperCase()}`;
  return clean.toUpperCase();
};

const getCategoriaEstilo = (catNombre) => {
  const key = normalizeText(catNombre);
  switch (key) {
    case "pescaderia":
      return {
        bg: "bg-sky-400 text-sky-950 border-sky-300",
        badge: "bg-sky-950/20 text-sky-950",
        shadow: "shadow-sky-400/40"
      };
    case "panaderia":
      return {
        bg: "bg-orange-500 text-white border-orange-400",
        badge: "bg-black/25 text-white",
        shadow: "shadow-orange-500/40"
      };
    case "aseo y limpieza":
      return {
        bg: "bg-purple-600 text-white border-purple-400",
        badge: "bg-black/25 text-white",
        shadow: "shadow-purple-500/40"
      };
    case "carniceria":
      return {
        bg: "bg-red-600 text-white border-red-400",
        badge: "bg-black/25 text-white",
        shadow: "shadow-red-500/40"
      };
    case "lacteos":
      return {
        bg: "bg-white text-slate-900 border-slate-300",
        badge: "bg-slate-200 text-slate-900",
        shadow: "shadow-white/30"
      };
    case "verduleria":
      return {
        bg: "bg-emerald-900 text-emerald-100 border-emerald-700",
        badge: "bg-black/35 text-emerald-100",
        shadow: "shadow-emerald-950/50"
      };
    case "botilleria":
      return {
        bg: "bg-blue-600 text-white border-blue-400",
        badge: "bg-black/25 text-white",
        shadow: "shadow-blue-500/40"
      };
    case "textil":
      return {
        bg: "bg-[#6F4E37] text-[#FAF0E6] border-[#553b2a]",
        badge: "bg-black/30 text-[#FAF0E6]",
        shadow: "shadow-[#6F4E37]/40"
      };
    case "importado":
      return {
        bg: "bg-gradient-to-r from-red-600 to-orange-500 text-white border-orange-400",
        badge: "bg-black/25 text-white",
        shadow: "shadow-red-500/40"
      };
    case "fiambreria":
      return {
        bg: "bg-yellow-400 text-yellow-950 border-yellow-300",
        badge: "bg-yellow-950/20 text-yellow-950",
        shadow: "shadow-yellow-400/40"
      };
    case "menaje":
      return {
        bg: "bg-slate-500 text-white border-slate-400",
        badge: "bg-black/25 text-white",
        shadow: "shadow-slate-500/40"
      };
    case "perfumeria":
      return {
        bg: "bg-rose-600 text-white border-rose-400",
        badge: "bg-black/25 text-white",
        shadow: "shadow-rose-500/40"
      };
    case "mundo bio":
      return {
        bg: "bg-teal-400 text-teal-950 border-teal-300",
        badge: "bg-teal-950/20 text-teal-950",
        shadow: "shadow-teal-400/40"
      };
    case "pasteleria":
      return {
        bg: "bg-pink-300 text-pink-950 border-pink-200",
        badge: "bg-pink-950/20 text-pink-950",
        shadow: "shadow-pink-300/40"
      };
    case "abarrotes":
      return {
        bg: "bg-black text-white border-slate-700",
        badge: "bg-white/20 text-white",
        shadow: "shadow-black/60"
      };
    case "platos preparados":
      return {
        bg: "bg-lime-400 text-lime-950 border-lime-300",
        badge: "bg-lime-950/20 text-lime-950",
        shadow: "shadow-lime-400/40"
      };
    case "masivo":
      return {
        bg: "bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 text-amber-950 border-yellow-200",
        badge: "bg-amber-950/20 text-amber-950",
        shadow: "shadow-amber-400/40"
      };
    default:
      return {
        bg: "bg-slate-700 text-white border-slate-600",
        badge: "bg-black/25 text-white",
        shadow: "shadow-slate-700/40"
      };
  }
};

const normalizeText = (text) => 
  text ? text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() : "";

export default function AuditoriaPage({ onBackToSelector }) {
  const { user, logout, rol } = useAuth();
  const { t } = useTheme();

  const [productos, setProductos] = useState([]);
  const [categoriasList, setCategoriasList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fontsReady, setFontsReady] = useState(false);

  useEffect(() => {
    if ('fonts' in document) {
      document.fonts.load('24px "Material Symbols Outlined"').then(() => {
        setFontsReady(true);
      }).catch(() => {
        setFontsReady(true);
      });
      const t = setTimeout(() => setFontsReady(true), 1200);
      return () => clearTimeout(t);
    } else {
      setFontsReady(true);
    }
  }, []);
  
  // Filtros
  const [searchQuery, setSearchQuery] = useState("");
  const [categoriaFiltro, setCategoriaFiltro] = useState("Todas");

  // Navigation Tabs & Quick Filters
  const [activeTab, setActiveTab] = useState("productos"); // "productos" | "sectores" | "mapa" | "ean13"
  const [filtroUbicacion, setFiltroUbicacion] = useState("todos"); // "todos" | "ubicados" | "sin_ubicacion"
  const [filtroOferta, setFiltroOferta] = useState(false);
  const [productoEnfocadoMapa, setProductoEnfocadoMapa] = useState(null);
  const [productoSeleccionadoEan, setProductoSeleccionadoEan] = useState(null);

  const enfocarEnMapa = (producto) => {
    setProductoEnfocadoMapa(producto);
    setActiveTab("mapa");
  };

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [manageCatOpen, setManageCatOpen] = useState(false);
  const [manageSectoresOpen, setManageSectoresOpen] = useState(false);
  const [sectores, setSectores] = useState([]);
  const [elementosMapa, setElementosMapa] = useState([]);
  
  const [editando, setEditando] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form state
  const [nombre, setNombre] = useState("");
  const [ean, setEan] = useState("");
  const [sku, setSku] = useState("");
  const [precio, setPrecio] = useState("");
  const [enOferta, setEnOferta] = useState(false);
  const [precioOferta, setPrecioOferta] = useState("");
  const [marca, setMarca] = useState("");
  const [ubicacion, setUbicacion] = useState("");
  const [ubicacionInputFocused, setUbicacionInputFocused] = useState(false);
  const [categoria, setCategoria] = useState("");
  const [imagenUrl, setImagenUrl] = useState("");
  const [imageFile, setImageFile] = useState(null);
  
  const categoriesRef = useRef(null);

  const scrollCategories = (dir) => {
    if (categoriesRef.current) {
      const scrollAmount = categoriesRef.current.clientWidth * 0.7 || 250;
      categoriesRef.current.scrollBy({ left: dir === 'left' ? -scrollAmount : scrollAmount, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    cargarDatos();
  }, []);

  const mapProducts = (docs) => {
    return docs.map(d => {
      const data = d.data();
      let finalEan = data.ean || "";
      let finalSku = data.sku || "";
      // Migración on-the-fly: si no hay ean pero sí sku (formato antiguo)
      if (data.ean === undefined && data.sku) {
        finalEan = data.sku;
        finalSku = "";
      }
      return { id: d.id, ...data, ean: finalEan, sku: finalSku };
    });
  };

  // Limpieza y deduplicación de categorías en Firestore
  const limpiarDuplicadosCategorias = async (docs) => {
    const vistos = new Map();
    const duplicadosParaEliminar = [];
    const unicos = [];

    for (const d of docs) {
      const data = typeof d.data === "function" ? d.data() : d;
      const id = d.id;
      const nombreTrim = (data.nombre || "").trim();
      const nombreNorm = nombreTrim.toLowerCase();
      if (!nombreNorm) continue;

      if (!vistos.has(nombreNorm)) {
        vistos.set(nombreNorm, id);
        unicos.push({ id, ...data, nombre: nombreTrim });
      } else {
        duplicadosParaEliminar.push(id);
      }
    }

    if (duplicadosParaEliminar.length > 0) {
      console.warn(`[Auditoría] Eliminando ${duplicadosParaEliminar.length} categorías duplicadas de Firestore...`);
      try {
        await Promise.allSettled(
          duplicadosParaEliminar.map(id => deleteDoc(doc(db, "auditoria_categorias", id)))
        );
      } catch (err) {
        console.warn("Error al eliminar categorías duplicadas:", err);
      }
    }

    return unicos;
  };

  // Limpieza y deduplicación de sectores en Firestore
  const limpiarDuplicadosSectores = async (docs) => {
    const vistos = new Set();
    const duplicadosParaEliminar = [];
    const unicos = [];

    for (const d of docs) {
      if (d.id === "_diseno_mapa_") continue;
      const data = typeof d.data === "function" ? d.data() : d;
      const id = d.id;
      const nomTrim = (data.nombre || "").trim();
      const secTrim = (data.seccion || "").trim();
      if (!nomTrim) continue;

      const key = `${secTrim.toLowerCase()}_${nomTrim.toLowerCase()}`;
      if (!vistos.has(key)) {
        vistos.add(key);
        unicos.push({ id, ...data, nombre: nomTrim, seccion: secTrim });
      } else {
        duplicadosParaEliminar.push(id);
      }
    }

    if (duplicadosParaEliminar.length > 0) {
      console.warn(`[Auditoría] Eliminando ${duplicadosParaEliminar.length} sectores duplicados de Firestore...`);
      try {
        await Promise.allSettled(
          duplicadosParaEliminar.map(id => deleteDoc(doc(db, "auditoria_sectores", id)))
        );
      } catch (err) {
        console.warn("Error al eliminar sectores duplicados:", err);
      }
    }

    return unicos;
  };

  const cargarDatos = async () => {
    try {
      setLoading(true);
      // Cargar productos
      const pSnap = await getDocs(collection(db, "auditoria_productos"));
      setProductos(mapProducts(pSnap.docs));

      // Cargar categorias
      const cSnap = await getDocs(collection(db, "auditoria_categorias"));
      if (cSnap.empty) {
        // Inicializar usando setDoc con ID determinista para evitar duplicación por race condition
        for (const cat of DEFAULT_CATEGORIAS) {
          const docId = "cat_" + cat.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "_");
          await setDoc(doc(db, "auditoria_categorias", docId), { nombre: cat }, { merge: true });
        }
        const cSnapNew = await getDocs(collection(db, "auditoria_categorias"));
        const unicos = await limpiarDuplicadosCategorias(cSnapNew.docs);
        setCategoriasList(sortCategorias(unicos));
      } else {
        const unicos = await limpiarDuplicadosCategorias(cSnap.docs);
        // Asegurar que Textil exista en Firestore y en la lista
        const tieneTextil = unicos.some(c => (c.nombre || "").trim().toLowerCase() === "textil");
        if (!tieneTextil) {
          try {
            await setDoc(doc(db, "auditoria_categorias", "cat_textil"), { nombre: "Textil" }, { merge: true });
            unicos.push({ id: "cat_textil", nombre: "Textil" });
          } catch (e) {
            console.warn("No se pudo autoverificar Textil:", e);
          }
        }
        setCategoriasList(sortCategorias(unicos));
      }

      // Cargar sectores y diseño del mapa
      const sSnap = await getDocs(collection(db, "auditoria_sectores"));
      const mapaDoc = sSnap.docs.find(d => d.id === "_diseno_mapa_");
      if (mapaDoc && Array.isArray(mapaDoc.data()?.elementos)) {
        setElementosMapa(mapaDoc.data().elementos);
      }
      if (sSnap.empty) {
        for (const sec of DEFAULT_SECTORES_BOTILLERIA) {
          await addDoc(collection(db, "auditoria_sectores"), sec);
        }
        const sSnapNew = await getDocs(collection(db, "auditoria_sectores"));
        const unicosSec = await limpiarDuplicadosSectores(sSnapNew.docs);
        setSectores(unicosSec);
      } else {
        const unicosSec = await limpiarDuplicadosSectores(sSnap.docs);
        setSectores(unicosSec);
      }
    } catch (error) {
      console.error("Error al cargar datos:", error);
      toast.error("Error al cargar datos");
    } finally {
      setLoading(false);
    }
  };

  const recargarCategorias = async () => {
    try {
      const cSnap = await getDocs(collection(db, "auditoria_categorias"));
      const unicos = await limpiarDuplicadosCategorias(cSnap.docs);
      const tieneTextil = unicos.some(c => (c.nombre || "").trim().toLowerCase() === "textil");
      if (!tieneTextil) {
        try {
          await setDoc(doc(db, "auditoria_categorias", "cat_textil"), { nombre: "Textil" }, { merge: true });
          unicos.push({ id: "cat_textil", nombre: "Textil" });
        } catch (e) {
          console.warn(e);
        }
      }
      setCategoriasList(sortCategorias(unicos));
    } catch (err) {
      console.error("Error al recargar categorias:", err);
    }
  };

  const recargarSectores = async () => {
    try {
      const sSnap = await getDocs(collection(db, "auditoria_sectores"));
      const mapaDoc = sSnap.docs.find(d => d.id === "_diseno_mapa_");
      if (mapaDoc && Array.isArray(mapaDoc.data()?.elementos)) {
        setElementosMapa(mapaDoc.data().elementos);
      }
      const unicos = await limpiarDuplicadosSectores(sSnap.docs);
      setSectores(unicos);
    } catch (err) {
      console.error("Error al recargar sectores:", err);
    }
  };

  // Ubicaciones de góndolas y pasillos configurados en el mapa interactivo
  const ubicacionesGondolasMapa = useMemo(() => {
    if (!elementosMapa || !Array.isArray(elementosMapa)) return [];
    const mapaGondolas = new Map();
    elementosMapa.forEach(el => {
      if (el.tipo === "linea") return;
      const seccion = (el.seccion || "").trim();

      // Caso 1: Góndola asignada directa (ej: "Góndola Carnicería 1")
      if (el.tipoUbicacion === "gondola" || el.gondola) {
        const nomGondola = (el.gondola || el.codigo || el.nombre || "").trim();
        if (nomGondola) {
          const key = `${normalizeText(seccion)}_${normalizeText(nomGondola)}`;
          if (!mapaGondolas.has(key)) {
            mapaGondolas.set(key, {
              id: `map_${el.id}`,
              nombre: nomGondola,
              tipo: "Góndola",
              seccion: seccion,
              gondola: nomGondola,
              gondolaNombre: el.nombre || "",
              elemId: el.id
            });
          }
        }
        return;
      }

      // Caso 2: Pasillo con código y lado
      const rawPasillo = el.pasillo || extraerCodigoPasillo(el.nombre || el.codigo || "");
      const cod = rawPasillo ? formatearCodigoPasillo(rawPasillo) : null;
      const lado = el.lado || "Único";
      if (!cod && !el.nombre) return;

      // Formato canónico: ej. "Pasillo 9-D Derecho", "Pasillo 9-D Izquierdo", o "Pasillo 9-D"
      let label = cod 
        ? `Pasillo ${cod}${lado && lado !== "Único" ? ` ${lado}` : ""}` 
        : (el.nombre || "").trim();

      const key = `${normalizeText(seccion)}_${normalizeText(label)}`;
      if (!mapaGondolas.has(key)) {
        mapaGondolas.set(key, {
          id: `map_${el.id}`,
          nombre: label,
          tipo: "Pasillo",
          seccion: seccion,
          pasillo: cod,
          lado: lado,
          gondolaNombre: el.nombre || "",
          elemId: el.id
        });
      }
    });
    return Array.from(mapaGondolas.values());
  }, [elementosMapa]);

  const sectoresDeCategoria = useMemo(() => {
    if (!categoria) return [];
    const catNorm = normalizeText(categoria);

    // Góndolas y pasillos del mapa interactivo para esta sección
    const delMapa = ubicacionesGondolasMapa.filter(s => normalizeText(s.seccion) === catNorm);
    // Sectores creados en Firestore para esta sección
    const delSectores = sectores.filter(s => normalizeText(s.seccion) === catNorm);

    // Combinar evitando nombres duplicados
    const mapaNombres = new Map();
    delMapa.forEach(item => {
      mapaNombres.set(normalizeText(item.nombre), { ...item, origen: "mapa" });
    });
    delSectores.forEach(item => {
      const k = normalizeText(item.nombre);
      const isGondola = (item.tipo || "").toLowerCase().includes("gondola") || item.nombre.toLowerCase().includes("gondola");
      mapaNombres.set(k, {
        id: item.id,
        nombre: item.nombre,
        seccion: item.seccion,
        tipo: isGondola ? "Góndola" : (item.tipo || "Pasillo"),
        origen: "firestore",
        firestoreId: item.id
      });
    });

    return Array.from(mapaNombres.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true }));
  }, [sectores, categoria, ubicacionesGondolasMapa]);

  // Siguiente número correlativo de góndola para la categoría seleccionada (ej: "Góndola Carnicería 1", "2"...)
  const siguienteGondolaCategoria = useMemo(() => {
    if (!categoria) return 1;
    let maxNum = 0;
    sectoresDeCategoria.forEach(s => {
      if (s.tipo === "Góndola" || s.nombre.toLowerCase().includes("gondola")) {
        const match = s.nombre.match(/(\d+)/);
        if (match) {
          const n = parseInt(match[1], 10);
          if (n > maxNum) maxNum = n;
        }
      }
    });
    return maxNum + 1;
  }, [categoria, sectoresDeCategoria]);

  // Filtro de tipo en el modal de producto ("Todas" | "Pasillos" | "Góndolas")
  const [filtroTipoUbicacionModal, setFiltroTipoUbicacionModal] = useState("Todas");
  const [inputNuevaUbicacionModal, setInputNuevaUbicacionModal] = useState("");

  // Si el nombre del producto contiene palabras clave presentes en los productos de un pasillo
  const sectorSugeridoPorNombre = useMemo(() => {
    if (!nombre.trim() || !categoria) return null;
    const nNorm = normalizeText(nombre);
    for (const sec of sectoresDeCategoria) {
      const items = Array.isArray(sec.items) ? sec.items : (Array.isArray(sec.productos) ? sec.productos : []);
      for (const it of items) {
        const itNorm = normalizeText(it);
        if (itNorm && (nNorm.includes(itNorm) || itNorm.includes(nNorm))) {
          return { sector: sec, coincidencia: it };
        }
      }
    }
    return null;
  }, [nombre, categoria, sectoresDeCategoria]);

  // Sugerencias de pasillos y góndolas según tipo seleccionado
  const sugerenciasUbicacion = useMemo(() => {
    if (!categoria) return [];
    const term = normalizeText(ubicacion.trim());

    // Filtrar por pestaña de tipo (Todas / Pasillos / Góndolas)
    let base = sectoresDeCategoria;
    if (filtroTipoUbicacionModal === "Pasillos") {
      base = base.filter(s => s.tipo === "Pasillo" || (!s.tipo && !s.nombre.toLowerCase().includes("gondola")));
    } else if (filtroTipoUbicacionModal === "Góndolas") {
      base = base.filter(s => s.tipo === "Góndola" || s.nombre.toLowerCase().includes("gondola"));
    }

    if (!term) {
      const lista = [];
      if (sectorSugeridoPorNombre && (filtroTipoUbicacionModal === "Todas" || (filtroTipoUbicacionModal === "Pasillos" && sectorSugeridoPorNombre.sector.tipo === "Pasillo") || (filtroTipoUbicacionModal === "Góndolas" && sectorSugeridoPorNombre.sector.tipo === "Góndola"))) {
        lista.push(sectorSugeridoPorNombre.sector);
      }
      for (const s of base) {
        if (!lista.some(x => x.id === s.id)) {
          lista.push(s);
        }
      }
      return lista.slice(0, 15);
    }

    // Coincidencia con nombre del sector
    const coincidenNombre = base.filter(s => 
      normalizeText(s.nombre).includes(term)
    );

    // Coincidencia con productos registrados en el sector
    const coincidenItems = base.filter(s => {
      if (coincidenNombre.some(c => c.id === s.id)) return false;
      const items = Array.isArray(s.items) ? s.items : (Array.isArray(s.productos) ? s.productos : []);
      return items.some(it => normalizeText(it).includes(term));
    });

    return [...coincidenNombre, ...coincidenItems].slice(0, 15);
  }, [ubicacion, categoria, sectoresDeCategoria, sectorSugeridoPorNombre, filtroTipoUbicacionModal]);

  // Verifica si el texto actual coincide exactamente con algún pasillo o góndola existente
  const ubicacionExiste = useMemo(() => {
    const term = normalizeText(ubicacion.trim());
    if (!term) return true;
    return sectoresDeCategoria.some(s => normalizeText(s.nombre) === term);
  }, [ubicacion, sectoresDeCategoria]);

  // Agregar nueva góndola o pasillo directamente a Firestore
  const handleCrearUbicacionRapida = async (nombreUbi, tipo = "Góndola") => {
    const clean = (nombreUbi || inputNuevaUbicacionModal || ubicacion).trim();
    if (!clean) return;
    if (!categoria) {
      toast.error("Selecciona una categoría primero");
      return;
    }

    const normClean = normalizeText(clean);
    const secExistente = sectoresDeCategoria.find(s => normalizeText(s.nombre) === normClean);
    if (secExistente) {
      setUbicacion(clean);
      setInputNuevaUbicacionModal("");
      setUbicacionInputFocused(false);
      return;
    }

    try {
      const nuevo = {
        nombre: clean,
        seccion: categoria,
        tipo: tipo,
        items: nombre.trim() ? [nombre.trim()] : [],
        productos: nombre.trim() ? [nombre.trim()] : [],
        createdAt: serverTimestamp()
      };
      await addDoc(collection(db, "auditoria_sectores"), nuevo);
      setUbicacion(clean);
      setInputNuevaUbicacionModal("");
      setUbicacionInputFocused(false);
      toast.success(`${tipo} "${clean}" agregada a ${categoria}`);
      await recargarSectores();
    } catch (err) {
      console.error("Error al crear ubicación rápida:", err);
      toast.error("Error al agregar la ubicación");
    }
  };

  // Eliminar góndola o pasillo directamente desde el modal
  const handleEliminarSectorModal = async (sec) => {
    if (!sec) return;
    if (!window.confirm(`¿Seguro que deseas eliminar la ubicación "${sec.nombre}" de ${categoria}?`)) return;
    try {
      if (sec.firestoreId) {
        await deleteDoc(doc(db, "auditoria_sectores", sec.firestoreId));
      } else {
        const secNorm = normalizeText(categoria);
        const match = sectores.find(s => 
          normalizeText(s.nombre) === normalizeText(sec.nombre) && 
          normalizeText(s.seccion) === secNorm
        );
        if (match) {
          await deleteDoc(doc(db, "auditoria_sectores", match.id));
        }
      }
      if (ubicacion === sec.nombre) {
        setUbicacion("");
      }
      toast.success(`"${sec.nombre}" eliminada`);
      await recargarSectores();
    } catch (err) {
      console.error(err);
      toast.error("Error al eliminar la ubicación");
    }
  };

  // Métricas para Resumen a Detalle
  const metricas = useMemo(() => {
    const total = productos.length;
    const esUbicado = (p) => Boolean(p.ubicacion && p.ubicacion.trim() && p.ubicacion.trim().toLowerCase() !== "sin ubicación" && p.ubicacion.trim().toLowerCase() !== "sin ubicacion");

    const conUbicacion = productos.filter(esUbicado).length;
    const sinUbicacion = total - conUbicacion;
    const pctUbicados = total > 0 ? Math.round((conUbicacion / total) * 100) : 0;
    const totalSectores = sectores.length;

    // Métricas para la categoría seleccionada
    const productosDeCat = categoriaFiltro === "Todas" 
      ? productos 
      : productos.filter(p => normalizeText(p.categoria) === normalizeText(categoriaFiltro));
    const totalCat = productosDeCat.length;
    const conUbiCat = productosDeCat.filter(esUbicado).length;
    const sinUbiCat = totalCat - conUbiCat;
    const pctCat = totalCat > 0 ? Math.round((conUbiCat / totalCat) * 100) : 0;

    return {
      total,
      conUbicacion,
      sinUbicacion,
      pctUbicados,
      totalSectores,
      totalCat,
      conUbiCat,
      sinUbiCat,
      pctCat
    };
  }, [productos, sectores, categoriaFiltro]);

  const cargarProductos = async () => {
    try {
      const pSnap = await getDocs(collection(db, "auditoria_productos"));
      setProductos(mapProducts(pSnap.docs));
    } catch (error) {
      console.error("Error al cargar productos:", error);
    }
  };

  const resetForm = () => {
    setNombre("");
    setEan("");
    setSku("");
    setPrecio("");
    setEnOferta(false);
    setPrecioOferta("");
    setMarca("");
    setUbicacion("");
    setUbicacionInputFocused(false);
    setCategoria(categoriasList.length > 0 ? categoriasList[0].nombre : "");
    setImagenUrl("");
    setImageFile(null);
    setEditando(null);
  };

  const abrirNuevo = () => {
    resetForm();
    setScanFeedback(null);
    setModalOpen(true);
  };

  const abrirNuevoConUbicacion = (nuevaUbi = "", nuevaCat = "") => {
    resetForm();
    setScanFeedback(null);
    if (nuevaUbi) setUbicacion(nuevaUbi);
    if (nuevaCat) setCategoria(nuevaCat);
    setModalOpen(true);
  };

  const handleActualizarProductoUbicacion = async (prodId, nuevaUbi, nuevaCat) => {
    try {
      const updateData = {
        ubicacion: nuevaUbi || "",
        updatedAt: serverTimestamp()
      };
      if (nuevaCat) updateData.categoria = nuevaCat;
      await updateDoc(doc(db, "auditoria_productos", prodId), updateData);
      setProductos(prev => prev.map(p => p.id === prodId ? { ...p, ...updateData } : p));
      toast.success(nuevaUbi ? `Producto asignado a ${nuevaUbi}` : "Producto desvinculado de la góndola");
    } catch (e) {
      console.error("Error al actualizar ubicación:", e);
      toast.error("Error al actualizar ubicación");
    }
  };

  const abrirEditar = (prod) => {
    resetForm();
    setScanFeedback(null);
    setEditando(prod);
    setNombre(prod.nombre || "");
    setEan(prod.ean || "");
    setSku(prod.sku || "");
    setPrecio(prod.precio !== undefined && prod.precio !== null && prod.precio !== "" ? String(prod.precio) : "");
    setEnOferta(Boolean(prod.enOferta && parsePrecioNumero(prod.precioOferta) > 0));
    setPrecioOferta(
      prod.precioOferta !== undefined && prod.precioOferta !== null && prod.precioOferta !== ""
        ? String(prod.precioOferta)
        : ""
    );
    setMarca(prod.marca || "");
    setUbicacion(prod.ubicacion || "");
    setCategoria(prod.categoria || (categoriasList.length > 0 ? categoriasList[0].nombre : ""));
    setImagenUrl(prod.imagen || "");
    setModalOpen(true);
  };

  const handleImageChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setImageFile(e.target.files[0]);
      // Preview
      const reader = new FileReader();
      reader.onload = (ev) => setImagenUrl(ev.target.result);
      reader.readAsDataURL(e.target.files[0]);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const file = e.dataTransfer.files[0];
      if (file.type.startsWith("image/")) {
        setImageFile(file);
        const reader = new FileReader();
        reader.onload = (ev) => setImagenUrl(ev.target.result);
        reader.readAsDataURL(file);
      }
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
  };

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [scanFeedback, setScanFeedback] = useState(null);
  const aiFileInputRef = useRef(null);
  const ejecutarAnalisisIARef = useRef(null);

  useEffect(() => {
    const handlePaste = (e) => {
      if (!modalOpen) return;
      if (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "TEXTAREA") return;
      
      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (file) {
            const reader = new FileReader();
            reader.onload = (ev) => {
              const base64Data = ev.target.result.split(",")[1];
              ejecutarAnalisisIARef.current?.(base64Data, file.type);
            };
            reader.readAsDataURL(file);
          }
          break;
        }
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [modalOpen]);

  const resolverCategoriaDetectada = (nombreProd, catExtraida) => {
    const terminosPerfumeria = [
      "shampoo", "champu", "jabon", "balsamo", "acondicionador",
      "tintura", "toalla higienica", "toallas higienicas", "toallitas higienicas",
      "desodorante", "antitranspirante", "crema corporal", "crema facial",
      "pasta dental", "dentifrico", "cepillo dental", "enjuague bucal",
      "bloqueador", "protector solar", "tampon", "protectores diarios"
    ];

    const terminosMasivo = [
      "gato", "gatos", "felino", "gatito", "gatitos", "whiskas", "churu", "felix", "cat chow", "catchow",
      "perro", "perros", "dog chow", "dogchow", "pedigree", "mascota", "mascotas", "arena para gato", "arena sanitaria",
      "alimento gato", "comida gato", "snack gato", "snack perro",
      "juego de ninos", "juegos de ninos", "juego ninos", "juego infantil", "juegos infantiles",
      "juguete", "juguetes", "peluche", "peluches",
      "libro", "libros", "cuento", "cuentos", "novela", "novelas", "revista", "revistas",
      "juego de mesa", "juegos de mesa", "puzzle", "rompecabezas"
    ];

    const terminosBotilleria = [
      "cerveza", "vino", "pisco", "whisky", "whiskey", "ron", "vodka", "gin", "licor", "espumante", "tequila",
      "oregano", "ajo en polvo", "comino", "pimienta", "alino", "curry", "pimenton molido",
      "aji de color", "nuez moscada", "laurel", "clavo de olor", "canela en polvo", "canela entera",
      "papas fritas", "papa frita", "doritos", "ramitas", "cheetos", "nachos", "sufles", "sufle",
      "lays", "kryzpo", "cheezels", "tortillas queso", "mani salado"
    ];

    const nombreNorm = normalizeText(nombreProd);
    let catFinal = catExtraida;

    if (terminosPerfumeria.some(t => nombreNorm.includes(normalizeText(t)))) {
      catFinal = "Perfumería";
    } else if (terminosMasivo.some(t => {
      const tNorm = normalizeText(t);
      if (["gato", "gatos", "perro", "perros", "libro", "libros"].includes(tNorm)) {
        const regex = new RegExp(`(^|\\s)${tNorm}(\\s|$)`, 'i');
        return regex.test(nombreNorm);
      }
      return nombreNorm.includes(tNorm);
    })) {
      catFinal = "Masivo";
    } else if (
      !nombreNorm.includes("galleta") &&
      !nombreNorm.includes("galletas") &&
      terminosBotilleria.some(t => nombreNorm.includes(normalizeText(t)))
    ) {
      catFinal = "Botillería";
    }

    const catMatch = (catFinal && catFinal !== "Todas")
      ? categoriasList.find(c => c.nombre.toLowerCase() === catFinal.toLowerCase()) || null
      : null;

    return { catFinal, catMatch };
  };

  const ejecutarAnalisisIA = async (base64Data, mimeType) => {
    setIsAnalyzing(true);
    setScanFeedback(null);
    const toastId = toast.loading("Analizando etiqueta con IA...");
    
    try {
      const res = await fetch("/api/analizar-ficha", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: base64Data,
          mimeType,
          tipo: "auditoria_producto"
        })
      });
      
      const data = await res.json();
      
      if (!res.ok || data.error) {
        throw new Error(data.error || "Error al analizar");
      }
      
      let resultStr = data.text || data.descripcionProceso || "";
      const jsonMatch = resultStr.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        resultStr = jsonMatch[0];
      } else {
        resultStr = resultStr.replace(/```json/g, "").replace(/```/g, "").trim();
      }
      
      const parsed = JSON.parse(resultStr);
      console.log("IA respuesta procesada:", parsed);

      const nombreExtraido = (parsed.nombre || parsed.Nombre || parsed.NOMBRE || parsed.producto || "").trim();
      const eanExtraido = String(parsed.ean || parsed.EAN || parsed.codigo_ean || parsed.codigo_barra || parsed.codBarra || "").trim();
      const skuExtraido = String(parsed.sku || parsed.SKU || parsed.codigo_sku || parsed.codigo || "").trim();
      const categoriaExtraida = (parsed.categoria || parsed.Categoria || parsed.CATEGORIA || "").trim();

      // Extraer precio normal, precio oferta y marca desde la etiqueta
      const {
        numPrecioExtraido,
        numPrecioOfertaExtraido,
        tieneOfertaExtraida,
      } = resolverPreciosIA(parsed, resultStr);

      const marcaExtraida = (parsed.marca || parsed.Marca || parsed.MARCA || "").trim();

      if (!nombreExtraido && !eanExtraido && !skuExtraido && numPrecioExtraido === null && numPrecioOfertaExtraido === null) {
        toast.error("La IA no detectó datos en esta foto. Asegúrate de enfocar la etiqueta.", { id: toastId, duration: 6000 });
        return;
      }

      const { catFinal, catMatch } = resolverCategoriaDetectada(nombreExtraido, categoriaExtraida);
      
      // Validación: Verificar si EAN o SKU ya existen en el catálogo
      const pId = editando?.id;
      const eanExiste = eanExtraido ? productos.find(p => (p.ean || "").trim() === eanExtraido && p.id !== pId) : null;
      const skuExiste = skuExtraido ? productos.find(p => (p.sku || "").trim() === skuExtraido && p.id !== pId) : null;
      const productoExistente = eanExiste || skuExiste;
      
      if (productoExistente) {
        const infoActual = getPrecioProducto(productoExistente);
        const marcaActual = (productoExistente.marca || "").trim();
        const eanActual = (productoExistente.ean || "").trim();
        const skuActual = (productoExistente.sku || "").trim();
        const nombreActual = (productoExistente.nombre || "").trim();
        const categoriaActual = (productoExistente.categoria || "").trim();

        const cambios = {};
        const resumenCambios = [];

        if (numPrecioExtraido !== null && numPrecioExtraido > 0 && infoActual.precioNormal !== numPrecioExtraido) {
          cambios.precio = numPrecioExtraido;
          resumenCambios.push(`Normal: $${numPrecioExtraido.toLocaleString("es-CL")}`);
        }
        if (
          tieneOfertaExtraida &&
          (!infoActual.tieneOferta || infoActual.precioOferta !== numPrecioOfertaExtraido)
        ) {
          cambios.enOferta = true;
          cambios.precioOferta = numPrecioOfertaExtraido;
          resumenCambios.push(`Oferta: $${numPrecioOfertaExtraido.toLocaleString("es-CL")}`);
        }
        if (marcaExtraida && normalizeText(marcaActual) !== normalizeText(marcaExtraida)) {
          cambios.marca = marcaExtraida;
          resumenCambios.push(`Marca: ${marcaExtraida}`);
        }
        if (eanExtraido && !eanActual && !productos.some(p => (p.ean || "").trim() === eanExtraido && p.id !== productoExistente.id)) {
          cambios.ean = eanExtraido;
          resumenCambios.push(`EAN: ${eanExtraido}`);
        }
        if (skuExtraido && !skuActual && !productos.some(p => (p.sku || "").trim() === skuExtraido && p.id !== productoExistente.id)) {
          cambios.sku = skuExtraido;
          resumenCambios.push(`SKU: ${skuExtraido}`);
        }
        if (nombreExtraido && !nombreActual) {
          cambios.nombre = nombreExtraido;
          resumenCambios.push(`Nombre: ${nombreExtraido}`);
        }
        if (catMatch && (!categoriaActual || categoriaActual === "Todas")) {
          cambios.categoria = catMatch.nombre;
          resumenCambios.push(`Categoría: ${catMatch.nombre}`);
        }

        if (Object.keys(cambios).length > 0) {
          await updateDoc(doc(db, "auditoria_productos", productoExistente.id), {
            ...cambios,
            updatedAt: serverTimestamp()
          });
          setProductos(prev => prev.map(p => (
            p.id === productoExistente.id ? { ...p, ...cambios } : p
          )));
          if (!editando) resetForm();
          const detalle = resumenCambios.join(" · ");
          setScanFeedback({
            tipo: "actualizado",
            titulo: `"${productoExistente.nombre}" ya existía: datos rellenados y guardados`,
            detalle
          });
          toast.success(`⚡ Actualizado y guardado: ${productoExistente.nombre} (${detalle})`, { id: toastId, duration: 5000 });
          return;
        }

        // Todos los datos detectados ya existen en el producto
        if (!editando) resetForm();
        setScanFeedback({
          tipo: "completo",
          titulo: `"${productoExistente.nombre}" ya existe con todos sus datos`,
          detalle: "No faltaba ningún dato por guardar. Puedes seguir agregando productos."
        });
        toast(`"${productoExistente.nombre}" ya existe con todos sus datos. Sigue agregando productos.`, {
          id: toastId,
          icon: "⚠️",
          duration: 4500,
          style: {
            borderRadius: "12px",
            background: "#78350f",
            color: "#fef3c7",
            border: "1px solid #f59e0b"
          }
        });
        return;
      }
      
      if (nombreExtraido) setNombre(nombreExtraido);
      if (eanExtraido) setEan(eanExtraido);
      if (skuExtraido) setSku(skuExtraido);
      if (numPrecioExtraido !== null && numPrecioExtraido > 0) setPrecio(String(numPrecioExtraido));
      if (tieneOfertaExtraida) {
        setEnOferta(true);
        setPrecioOferta(String(numPrecioOfertaExtraido));
      } else if (!editando || parsed.enOferta === false) {
        setEnOferta(false);
        setPrecioOferta("");
      }
      if (marcaExtraida) setMarca(marcaExtraida);

      if (catMatch) {
        setCategoria(catMatch.nombre);
      } else if (catFinal && catFinal !== "Todas") {
        toast.success(`Sugerencia IA: "${catFinal}" (no existe)`, { duration: 4000 });
      }
      
      toast.success("¡Datos extraídos con éxito!", { id: toastId });
      
    } catch (error) {
      console.error(error);
      toast.error(error.message || "Error al analizar la imagen", { id: toastId });
    } finally {
      setIsAnalyzing(false);
      if (aiFileInputRef.current) aiFileInputRef.current.value = "";
    }
  };

  ejecutarAnalisisIARef.current = ejecutarAnalisisIA;

  const handleAiFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const reader = new FileReader();
      reader.onload = (ev) => {
        const base64Data = ev.target.result.split(",")[1];
        ejecutarAnalisisIA(base64Data, file.type);
      };
      reader.readAsDataURL(file);
    }
  };

  const guardarProducto = async (e, irAlMapa = false) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!nombre.trim() || !ean.trim() || !sku.trim()) {
      toast.error("El nombre, el EAN y el SKU son obligatorios");
      return;
    }

    // Verificar EAN y SKU duplicados
    const eanDuplicado = productos.find(p => p.ean === ean.trim() && p.id !== editando?.id);
    if (eanDuplicado) {
      toast.error("Ya existe un producto con este EAN");
      return;
    }
    const skuDuplicado = productos.find(p => p.sku === sku.trim() && p.id !== editando?.id);
    if (skuDuplicado) {
      toast.error("Ya existe un producto con este SKU");
      return;
    }

    const numPrecio = parsePrecioNumero(precio);
    const numPrecioOferta = parsePrecioNumero(precioOferta);
    if (enOferta && (!numPrecioOferta || numPrecioOferta <= 0)) {
      toast.error("Ingresa un Precio Oferta válido o desmarca la casilla de oferta");
      return;
    }
    const ofertaActiva = Boolean(enOferta && numPrecioOferta && numPrecioOferta > 0);

    setIsSubmitting(true);
    let finalImageUrl = imagenUrl;

    try {
      if (imageFile) {
        const fileRef = ref(storage, `auditoria/${Date.now()}_${imageFile.name}`);
        await uploadBytes(fileRef, imageFile);
        finalImageUrl = await getDownloadURL(fileRef);
      }

      const datos = {
        nombre: nombre.trim(),
        ean: ean.trim(),
        sku: sku.trim(),
        precio: numPrecio,
        enOferta: ofertaActiva,
        precioOferta: numPrecioOferta,
        marca: (marca || "").trim(),
        ubicacion: ubicacion.trim(),
        categoria,
        imagen: finalImageUrl,
        updatedAt: serverTimestamp()
      };

      let productoGuardadoId = null;

      if (editando) {
        await updateDoc(doc(db, "auditoria_productos", editando.id), datos);
        productoGuardadoId = editando.id;
        toast.success("Producto actualizado");
        setModalOpen(false);
        setScanFeedback(null);
      } else {
        datos.createdAt = serverTimestamp();
        const docRef = await addDoc(collection(db, "auditoria_productos"), datos);
        productoGuardadoId = docRef.id;
        toast.success("¡Producto agregado!");
        setScanFeedback(null);
        if (!irAlMapa) {
          resetForm();
        }
      }

      // Si el usuario eligió "Guardar y Ver en Mapa"
      if (irAlMapa && ubicacion.trim()) {
        const prodFoco = {
          id: productoGuardadoId,
          ...datos,
          seccion: categoria
        };
        setModalOpen(false);
        setActiveTab("mapa");
        setProductoEnfocadoMapa(prodFoco);
        resetForm();
      }

      // Asegurar que si la ubicación ingresada no existía en los sectores de esta sección, se cree automáticamente
      if (ubicacion.trim() && categoria) {
        const cleanUbi = ubicacion.trim();
        const normUbi = normalizeText(cleanUbi);
        const secExistente = sectores.find(s => 
          normalizeText(s.seccion) === normalizeText(categoria) && 
          normalizeText(s.nombre) === normUbi
        );

        if (!secExistente) {
          try {
            await addDoc(collection(db, "auditoria_sectores"), {
              nombre: cleanUbi,
              seccion: categoria,
              tipo: cleanUbi.toLowerCase().includes("pared") ? "Pared" : "Pasillo",
              items: nombre.trim() ? [nombre.trim()] : [],
              productos: nombre.trim() ? [nombre.trim()] : [],
              createdAt: serverTimestamp()
            });
            recargarSectores();
          } catch (secErr) {
            console.warn("No se pudo autoguardar el sector nuevo:", secErr);
          }
        } else if (nombre.trim()) {
          const itemsActuales = Array.isArray(secExistente.items) 
            ? secExistente.items 
            : (Array.isArray(secExistente.productos) ? secExistente.productos : []);
          const normNombre = normalizeText(nombre.trim());
          if (!itemsActuales.some(it => normalizeText(it) === normNombre)) {
            try {
              await updateDoc(doc(db, "auditoria_sectores", secExistente.id), {
                items: [...itemsActuales, nombre.trim()],
                productos: [...itemsActuales, nombre.trim()],
                updatedAt: serverTimestamp()
              });
              recargarSectores();
            } catch (secErr) {
              console.warn("No se pudo vincular producto al sector:", secErr);
            }
          }
        }
      }

      cargarProductos();
    } catch (error) {
      console.error("Error guardando:", error);
      toast.error("Hubo un error al guardar");
    } finally {
      setIsSubmitting(false);
    }
  };

  const eliminarProducto = async (id) => {
    if (window.confirm("¿Seguro que deseas eliminar este producto?")) {
      try {
        await deleteDoc(doc(db, "auditoria_productos", id));
        toast.success("Producto eliminado");
        cargarProductos();
      } catch (error) {
        console.error("Error al eliminar:", error);
        toast.error("No se pudo eliminar");
      }
    }
  };

  const toggleStock = async (prod) => {
    const nuevoEstado = prod.enStock === false ? true : false;
    const updateData = { enStock: nuevoEstado };
    
    if (!nuevoEstado) {
      updateData.fechaSinStock = serverTimestamp();
    }

    try {
      // Actualización optimista local
      setProductos(prev => prev.map(p => {
        if (p.id === prod.id) {
          return { ...p, enStock: nuevoEstado, fechaSinStock: !nuevoEstado ? new Date() : p.fechaSinStock };
        }
        return p;
      }));

      await updateDoc(doc(db, "auditoria_productos", prod.id), updateData);
      toast.success(nuevoEstado ? "Marcado con stock" : "Marcado sin stock");
    } catch (error) {
      toast.error("Error al actualizar stock");
      cargarProductos(); // revertir si falla
    }
  };

  // Paginación
  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 50;

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, categoriaFiltro, filtroUbicacion, filtroOferta]);

  const totalPorCategoria = useMemo(() => {
    const counts = {};
    for (const p of productos) {
      if (p.categoria) {
        const norm = normalizeText(p.categoria);
        counts[norm] = (counts[norm] || 0) + 1;
      }
    }
    return counts;
  }, [productos]);

  const totalConOferta = useMemo(
    () => productos.filter(p => getPrecioProducto(p).tieneOferta).length,
    [productos]
  );

  const productosFiltrados = productos.filter(p => {
    const nNombre = normalizeText(p.nombre);
    const nSku = normalizeText(p.sku);
    const nEan = normalizeText(p.ean);
    const nBusqueda = normalizeText(searchQuery);

    const matchSearch = nNombre.includes(nBusqueda) || nSku.includes(nBusqueda) || nEan.includes(nBusqueda);
    const matchCat = categoriaFiltro === "Todas" || p.categoria === categoriaFiltro;

    const tieneUbicacion = Boolean(p.ubicacion && p.ubicacion.trim() && p.ubicacion.trim().toLowerCase() !== "sin ubicación" && p.ubicacion.trim().toLowerCase() !== "sin ubicacion");
    
    let matchUbicacion = true;
    if (filtroUbicacion === "ubicados") {
      matchUbicacion = tieneUbicacion;
    } else if (filtroUbicacion === "sin_ubicacion") {
      matchUbicacion = !tieneUbicacion;
    }

    const matchOferta = !filtroOferta || getPrecioProducto(p).tieneOferta;

    return matchSearch && matchCat && matchUbicacion && matchOferta;
  });

  const totalPages = Math.ceil(productosFiltrados.length / ITEMS_PER_PAGE);
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const paginatedProductos = productosFiltrados.slice(startIndex, startIndex + ITEMS_PER_PAGE);

  // Calcular ventana de 5 páginas
  let startPage = Math.max(1, currentPage - 2);
  let endPage = Math.min(totalPages, startPage + 4);
  
  if (endPage - startPage < 4) {
    startPage = Math.max(1, endPage - 4);
  }

  const pageNumbers = [];
  for (let i = startPage; i <= endPage; i++) {
    pageNumbers.push(i);
  }

  const uniqueCategorias = useMemo(() => {
    const mapa = new Map();
    for (const c of categoriasList) {
      const nom = (c?.nombre || "").trim();
      const norm = nom.toLowerCase();
      if (!norm) continue;
      if (!mapa.has(norm)) {
        mapa.set(norm, { ...c, nombre: nom });
      }
    }
    return sortCategorias(Array.from(mapa.values()));
  }, [categoriasList]);

  if (loading || !fontsReady) {
    return (
      <div className={`min-h-screen ${t.bg} flex flex-col items-center justify-center relative overflow-hidden font-sans p-6`}>
        <DecorativeBackground color1="purple-600" color2="indigo-600" />
        
        <div className="relative z-10 flex flex-col items-center max-w-sm text-center space-y-5 animate-fadeIn">
          {/* Logo animado */}
          <div className="relative">
            <div className="w-20 h-20 rounded-3xl bg-gradient-to-br from-purple-600 to-indigo-600 flex items-center justify-center shadow-2xl shadow-purple-500/40">
              <span className="material-symbols-outlined text-white" style={{ fontSize: 38, fontVariationSettings: "'FILL' 1" }}>
                location_on
              </span>
            </div>
            <div className="absolute -inset-2 bg-gradient-to-r from-purple-500 to-indigo-500 rounded-3xl blur-xl opacity-30 animate-pulse pointer-events-none" />
          </div>

          <div className="space-y-1.5">
            <h2 className={`text-xl font-black ${t.text} tracking-tight`}>
              Ubicación de Productos
            </h2>
            <p className={`text-xs ${t.textSecondary} max-w-xs leading-relaxed`}>
              Cargando catálogo, pasillos y herramientas...
            </p>
          </div>

          {/* Barra de progreso */}
          <div className="w-48 h-1.5 bg-white/10 rounded-full overflow-hidden relative">
            <div className="h-full bg-gradient-to-r from-purple-500 via-indigo-400 to-purple-500 rounded-full w-2/3 animate-pulse" />
          </div>

          <p className="text-[11px] font-mono text-purple-400/80">
            Jumbo &bull; Cetelio
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen ${t.bg} flex flex-col relative overflow-x-clip font-sans`}>
      <DecorativeBackground color1="purple-600" color2="indigo-600" />
      
      {/* Header */}
      <header className={`relative z-10 px-6 py-4 flex items-center justify-between border-b ${t.border} ${t.bgNav}`}>
        <div className="flex items-center gap-3">
          <button 
            onClick={onBackToSelector}
            className={`w-10 h-10 flex items-center justify-center rounded-xl ${t.bgCard} border ${t.border} ${t.textSecondary} hover:text-blue-400 transition-colors shadow-sm mr-2`}
            title="Volver al Selector"
          >
            <span className="material-symbols-outlined">arrow_back</span>
          </button>
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-purple-500/20">
            <span className="material-symbols-outlined text-white" style={{ fontSize: 24, fontVariationSettings: "'FILL' 1" }}>
              location_on
            </span>
          </div>
          <div>
            <h1 className={`text-xl font-black ${t.text}`}>Ubicación de Productos</h1>
            <p className={`text-xs ${t.textSecondary}`}>Gestión de Pasillos y Catálogo</p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right hidden sm:block">
            <p className={`text-sm font-bold ${t.text}`}>{user?.nombre || user?.email}</p>
            <p className={`text-xs ${t.textSecondary} uppercase tracking-wider`}>{rol}</p>
          </div>
          <button 
            onClick={logout}
            className={`w-10 h-10 flex items-center justify-center rounded-xl ${t.bgCard} border ${t.border} ${t.textSecondary} hover:text-red-400 transition-colors shadow-sm`}
            title="Cerrar Sesión"
          >
            <span className="material-symbols-outlined">logout</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 flex flex-col p-3 sm:p-6">
        <div className="max-w-6xl w-full mx-auto space-y-4 sm:space-y-6">
          
          {/* Menú Superior: Productos, Sectores, Mapa y EAN-13 */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 border-b border-white/10 pb-3 sm:pb-4">
            <div className={`grid grid-cols-2 sm:flex flex-wrap sm:flex-nowrap items-center p-1 sm:p-1.5 rounded-xl sm:rounded-2xl ${t.bgCard} border ${t.border} shadow-sm w-full sm:w-auto gap-1`}>
              <button
                type="button"
                onClick={() => setActiveTab("productos")}
                className={`flex items-center justify-center gap-1.5 sm:gap-2.5 px-2 py-2 sm:px-4 sm:py-2.5 rounded-lg sm:rounded-xl font-black text-xs sm:text-sm transition-all ${
                  activeTab === "productos"
                    ? "bg-purple-600 text-white shadow-md sm:shadow-lg shadow-purple-500/30 scale-[1.01]"
                    : `${t.textSecondary} hover:text-white hover:bg-white/5`
                }`}
              >
                <span className="material-symbols-outlined text-[17px] sm:text-[20px]">inventory_2</span>
                <span className="truncate">Productos</span>
                <span className={`px-1.5 py-0.2 sm:px-2 sm:py-0.5 rounded-full text-[10px] sm:text-xs font-bold ${
                  activeTab === "productos" ? "bg-black/25 text-white" : "bg-white/10 text-slate-300"
                }`}>
                  {productos.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("sectores")}
                className={`flex items-center justify-center gap-1.5 sm:gap-2.5 px-2 py-2 sm:px-4 sm:py-2.5 rounded-lg sm:rounded-xl font-black text-xs sm:text-sm transition-all ${
                  activeTab === "sectores"
                    ? "bg-purple-600 text-white shadow-md sm:shadow-lg shadow-purple-500/30 scale-[1.01]"
                    : `${t.textSecondary} hover:text-white hover:bg-white/5`
                }`}
              >
                <span className="material-symbols-outlined text-[17px] sm:text-[20px]">shelves</span>
                <span className="truncate">Sectores</span>
                <span className={`px-1.5 py-0.2 sm:px-2 sm:py-0.5 rounded-full text-[10px] sm:text-xs font-bold ${
                  activeTab === "sectores" ? "bg-black/25 text-white" : "bg-white/10 text-slate-300"
                }`}>
                  {sectores.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setProductoEnfocadoMapa(null);
                  setActiveTab("mapa");
                }}
                className={`flex items-center justify-center gap-1.5 sm:gap-2 px-2 py-2 sm:px-4 sm:py-2.5 rounded-lg sm:rounded-xl font-black text-xs sm:text-sm transition-all ${
                  activeTab === "mapa"
                    ? "bg-purple-600 text-white shadow-md sm:shadow-lg shadow-purple-500/30 scale-[1.01]"
                    : `${t.textSecondary} hover:text-white hover:bg-white/5`
                }`}
              >
                <span className="material-symbols-outlined text-[17px] sm:text-[20px]">map</span>
                <span className="hidden sm:inline">Mapa Interactivo</span>
                <span className="sm:hidden">Mapa</span>
                <span className="hidden sm:inline px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-pink-500/20 text-pink-300 border border-pink-500/30">
                  En vivo
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("ean13")}
                className={`flex items-center justify-center gap-1.5 sm:gap-2 px-2 py-2 sm:px-4 sm:py-2.5 rounded-lg sm:rounded-xl font-black text-xs sm:text-sm transition-all ${
                  activeTab === "ean13"
                    ? "bg-purple-600 text-white shadow-md sm:shadow-lg shadow-purple-500/30 scale-[1.01]"
                    : `${t.textSecondary} hover:text-white hover:bg-white/5`
                }`}
              >
                <span className="material-symbols-outlined text-[17px] sm:text-[20px]">barcode_scanner</span>
                <span className="hidden sm:inline">EAN-13 Balanza</span>
                <span className="sm:hidden">EAN-13</span>
                <span className="hidden sm:inline px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  Balanza
                </span>
              </button>
            </div>

            {/* Botón rápido Agregar Producto si está en pestaña productos */}
            {activeTab === "productos" && (
              <button 
                onClick={abrirNuevo}
                className="px-4 py-2 sm:px-5 sm:py-2.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold rounded-xl shadow-lg shadow-purple-500/30 transition-all flex items-center justify-center gap-2 text-xs sm:text-sm self-stretch sm:self-auto"
              >
                <span className="material-symbols-outlined text-[18px] sm:text-[20px]">add_circle</span>
                <span>Agregar Producto</span>
              </button>
            )}
          </div>

          {activeTab === "productos" ? (
            <div className="space-y-6 animate-fadeIn">
              
              {/* Resumen a Detalle de Productos y Secciones (Clickeables para Filtrar) */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                
                {/* Total Productos */}
                <div 
                  onClick={() => setFiltroUbicacion("todos")}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between group ${
                    filtroUbicacion === "todos"
                      ? "border-blue-500 bg-blue-500/10 ring-2 ring-blue-500/30 shadow-lg scale-[1.02]"
                      : `${t.border} ${t.bgCard} opacity-85 hover:opacity-100 hover:border-blue-500/50`
                  }`}
                  title="Mostrar todos los productos"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className={`text-xs font-bold uppercase tracking-wider ${
                      filtroUbicacion === "todos" ? "text-blue-400 font-extrabold" : t.textSecondary
                    }`}>
                      Total Productos
                    </span>
                    <div className="flex items-center gap-1.5">
                      {filtroUbicacion === "todos" && (
                        <span className="text-[10px] font-extrabold text-blue-300 bg-blue-500/25 px-1.5 py-0.5 rounded-md">
                          Activo
                        </span>
                      )}
                      <div className="w-8 h-8 rounded-lg bg-blue-500/15 text-blue-400 flex items-center justify-center group-hover:scale-105 transition-transform">
                        <span className="material-symbols-outlined" style={{ fontSize: 18 }}>inventory_2</span>
                      </div>
                    </div>
                  </div>
                  <div>
                    <div className={`text-2xl sm:text-3xl font-black ${filtroUbicacion === "todos" ? "text-blue-400" : t.text}`}>
                      {categoriaFiltro === "Todas" ? metricas.total : metricas.totalCat}
                    </div>
                    <p className={`text-[11px] ${t.textSecondary} mt-0.5`}>
                      {categoriaFiltro === "Todas" ? `En ${uniqueCategorias.length} secciones` : `En ${categoriaFiltro}`} &bull; Clic para ver todos
                    </p>
                  </div>
                </div>

                {/* Con Ubicación */}
                <div 
                  onClick={() => setFiltroUbicacion(prev => prev === "ubicados" ? "todos" : "ubicados")}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between group ${
                    filtroUbicacion === "ubicados"
                      ? "border-emerald-500 bg-emerald-500/15 ring-2 ring-emerald-500/40 shadow-lg scale-[1.02]"
                      : `${t.border} ${t.bgCard} opacity-85 hover:opacity-100 hover:border-emerald-500/50`
                  }`}
                  title="Filtrar solo productos con ubicación asignada"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className={`text-xs font-bold uppercase tracking-wider ${
                      filtroUbicacion === "ubicados" ? "text-emerald-300 font-extrabold" : t.textSecondary
                    }`}>
                      Ubicados
                    </span>
                    <div className="flex items-center gap-1.5">
                      {filtroUbicacion === "ubicados" && (
                        <span className="text-[10px] font-extrabold text-emerald-300 bg-emerald-500/25 px-1.5 py-0.5 rounded-md">
                          Filtrando
                        </span>
                      )}
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center group-hover:scale-105 transition-transform">
                        <span className="material-symbols-outlined" style={{ fontSize: 18 }}>location_on</span>
                      </div>
                    </div>
                  </div>
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-2xl sm:text-3xl font-black text-emerald-400">
                        {categoriaFiltro === "Todas" ? metricas.conUbicacion : metricas.conUbiCat}
                      </span>
                      <span className="text-xs font-bold text-emerald-400/80">
                        ({categoriaFiltro === "Todas" ? metricas.pctUbicados : metricas.pctCat}%)
                      </span>
                    </div>
                    <p className={`text-[11px] ${t.textSecondary} mt-0.5`}>
                      Con pasillo &bull; Clic para filtrar
                    </p>
                  </div>
                </div>

                {/* Sin Ubicación (Pendientes) */}
                <div 
                  onClick={() => setFiltroUbicacion(prev => prev === "sin_ubicacion" ? "todos" : "sin_ubicacion")}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between group ${
                    filtroUbicacion === "sin_ubicacion"
                      ? "border-amber-500 bg-amber-500/15 ring-2 ring-amber-500/40 shadow-lg scale-[1.02]"
                      : `${t.border} ${t.bgCard} opacity-85 hover:opacity-100 hover:border-amber-500/50`
                  }`}
                  title="Filtrar productos sin pasillo asignado"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className={`text-xs font-bold uppercase tracking-wider ${
                      filtroUbicacion === "sin_ubicacion" ? "text-amber-300 font-extrabold" : t.textSecondary
                    }`}>
                      Sin Ubicación
                    </span>
                    <div className="flex items-center gap-1.5">
                      {filtroUbicacion === "sin_ubicacion" && (
                        <span className="text-[10px] font-extrabold text-amber-300 bg-amber-500/25 px-1.5 py-0.5 rounded-md animate-pulse">
                          Filtrando
                        </span>
                      )}
                      <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center group-hover:scale-105 transition-transform">
                        <span className="material-symbols-outlined" style={{ fontSize: 18 }}>wrong_location</span>
                      </div>
                    </div>
                  </div>
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-2xl sm:text-3xl font-black text-amber-400">
                        {categoriaFiltro === "Todas" ? metricas.sinUbicacion : metricas.sinUbiCat}
                      </span>
                      <span className="text-xs font-bold text-amber-400/80">
                        ({100 - (categoriaFiltro === "Todas" ? metricas.pctUbicados : metricas.pctCat)}%)
                      </span>
                    </div>
                    <p className={`text-[11px] ${t.textSecondary} mt-0.5`}>
                      Pendientes &bull; Clic para filtrar
                    </p>
                  </div>
                </div>

                {/* Pasillos Activos */}
                <div 
                  onClick={() => setActiveTab("sectores")}
                  className={`p-4 rounded-2xl border ${t.border} ${t.bgCard} shadow-sm flex flex-col justify-between cursor-pointer hover:border-purple-500/50 transition-all group`}
                  title="Ir a pestaña de Sectores"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className={`text-xs font-bold uppercase tracking-wider ${t.textSecondary} group-hover:text-purple-300 transition-colors`}>Pasillos Activos</span>
                    <div className="w-8 h-8 rounded-lg bg-purple-500/15 text-purple-400 flex items-center justify-center group-hover:scale-110 transition-transform">
                      <span className="material-symbols-outlined" style={{ fontSize: 18 }}>map</span>
                    </div>
                  </div>
                  <div>
                    <div className={`text-2xl sm:text-3xl font-black text-purple-400`}>{metricas.totalSectores}</div>
                    <p className={`text-[11px] text-purple-300/80 mt-0.5 flex items-center gap-1`}>
                      <span>Explorar sectores</span>
                      <span className="material-symbols-outlined" style={{ fontSize: 12 }}>arrow_forward</span>
                    </p>
                  </div>
                </div>

              </div>

              {/* Detalle de la Sección Activa */}
              {categoriaFiltro !== "Todas" && (
                <div className={`p-4 rounded-2xl ${t.bgCard} border ${t.border} flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-purple-500/5`}>
                  <div className="flex items-center gap-3">
                    <span className="material-symbols-outlined text-purple-400" style={{ fontSize: 24 }}>category</span>
                    <div>
                      <h3 className={`text-sm font-bold ${t.text}`}>
                        Sección: <span className="text-purple-400">{categoriaFiltro}</span>
                      </h3>
                      <p className={`text-xs ${t.textSecondary}`}>
                        {metricas.totalCat} productos &bull; <span className="text-emerald-400 font-semibold">{metricas.conUbiCat} ubicados</span> &bull; <span className="text-amber-400 font-semibold">{metricas.sinUbiCat} sin ubicación</span> ({metricas.pctCat}% cubierto)
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setActiveTab("sectores")}
                    className="text-xs font-bold text-purple-400 hover:text-purple-300 flex items-center gap-1 self-end sm:self-auto"
                  >
                    <span>Ver pasillos de {categoriaFiltro}</span>
                    <span className="material-symbols-outlined" style={{ fontSize: 16 }}>arrow_forward</span>
                  </button>
                </div>
              )}

              {/* Categorías (Filtros Rápidos) */}
          <div className="flex items-center gap-2">
            <button 
              onClick={() => scrollCategories('left')}
              className={`hidden sm:flex shrink-0 w-9 h-9 items-center justify-center rounded-xl ${t.bgCard} ${t.textSecondary} border ${t.border} hover:text-purple-400 transition-colors shadow-sm`}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 20 }}>chevron_left</span>
            </button>

            <div 
              ref={categoriesRef}
              className="flex-1 flex gap-2.5 overflow-x-auto pb-2 pt-2 px-8 items-center no-scrollbar scroll-smooth snap-x snap-mandatory" 
              style={{ 
                scrollbarWidth: 'none', 
                msOverflowStyle: 'none',
                maskImage: 'linear-gradient(to right, transparent 0%, black 36px, black calc(100% - 36px), transparent 100%)',
                WebkitMaskImage: 'linear-gradient(to right, transparent 0%, black 36px, black calc(100% - 36px), transparent 100%)'
              }}
            >
              <button
                onClick={() => setCategoriaFiltro("Todas")}
                className={`shrink-0 snap-start px-4 py-2 rounded-xl text-sm font-bold whitespace-nowrap transition-all border flex items-center gap-2 ${
                  categoriaFiltro === "Todas" 
                    ? "bg-purple-600 text-white border-purple-400 ring-2 ring-white ring-offset-2 ring-offset-slate-900 scale-105 shadow-lg shadow-purple-500/30 opacity-100 z-10"
                    : `${t.bgCard} ${t.textSecondary} ${t.border} hover:text-purple-400 opacity-80 hover:opacity-100 hover:scale-[1.02]`
                }`}
              >
                <span>Todas</span>
                <span className={`px-2 py-0.5 rounded-full text-xs font-black ${
                  categoriaFiltro === "Todas" ? "bg-black/25 text-white" : "bg-white/10 text-slate-300"
                }`}>
                  {productos.length}
                </span>
              </button>
              {uniqueCategorias.map(cat => {
                const estilo = getCategoriaEstilo(cat.nombre);
                const count = totalPorCategoria[normalizeText(cat.nombre)] || 0;
                const isSelected = categoriaFiltro === cat.nombre;
                return (
                  <button
                    key={cat.id}
                    onClick={() => setCategoriaFiltro(cat.nombre)}
                    className={`shrink-0 snap-start px-4 py-2 rounded-xl text-sm font-bold whitespace-nowrap transition-all border flex items-center gap-2 ${estilo.bg} ${
                      isSelected 
                        ? `ring-2 ring-white ring-offset-2 ring-offset-slate-900 scale-105 shadow-lg ${estilo.shadow} opacity-100 z-10`
                        : "opacity-80 hover:opacity-100 hover:scale-[1.02]"
                    }`}
                  >
                    <span>{cat.nombre}</span>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-black ${estilo.badge}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <button 
              onClick={() => scrollCategories('right')}
              className={`hidden sm:flex shrink-0 w-9 h-9 items-center justify-center rounded-xl ${t.bgCard} ${t.textSecondary} border ${t.border} hover:text-purple-400 transition-colors shadow-sm`}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 20 }}>chevron_right</span>
            </button>
          </div>

          {/* Toolbar */}
          <div className="flex flex-col sm:flex-row gap-4 items-center justify-between">
            <div className="flex items-center gap-2 w-full sm:max-w-md">
              <div className="relative flex-1">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-500 pointer-events-none">
                  <span className="material-symbols-outlined" style={{ fontSize: 20 }}>search</span>
                </span>
                <input 
                  type="text" 
                  placeholder="Buscar por nombre, EAN o SKU..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={`w-full pl-10 pr-4 py-2 rounded-xl ${t.bgInput} border ${t.border} ${t.text} focus:outline-none focus:border-purple-500 transition-colors`}
                />
              </div>
              <button
                onClick={() => setManageCatOpen(true)}
                className={`w-10 h-10 flex items-center justify-center rounded-xl border border-dashed border-purple-500/50 text-purple-400 hover:bg-purple-500/10 transition-colors shrink-0`}
                title="Editar Categorías"
              >
                <span className="material-symbols-outlined" style={{ fontSize: 20 }}>edit</span>
              </button>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap sm:flex-nowrap">
              <button
                type="button"
                onClick={() => setFiltroOferta(prev => !prev)}
                className={`px-3.5 py-2.5 rounded-xl border font-bold text-sm transition-all flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap ${
                  filtroOferta
                    ? "bg-amber-500/20 border-amber-400 text-amber-300 shadow-amber-500/20"
                    : `${t.border} ${t.bgCard} ${t.text} hover:border-amber-500/60 hover:text-amber-400`
                }`}
                title="Filtrar productos con precio oferta"
              >
                <span>🏷️</span>
                <span>Ofertas</span>
                <span className={`px-1.5 py-0.2 rounded-full text-xs font-black ${
                  filtroOferta ? "bg-amber-400/25 text-amber-200" : "bg-black/20 text-slate-400"
                }`}>
                  {totalConOferta}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("sectores")}
                className={`flex-1 sm:flex-initial px-4 py-2.5 rounded-xl border ${t.border} ${t.bgCard} ${t.text} hover:border-purple-500 hover:text-purple-400 font-bold transition-all flex items-center justify-center gap-2 shadow-sm`}
                title="Mapa y distribución de sectores y pasillos"
              >
                <span className="material-symbols-outlined text-purple-400" style={{ fontSize: 20 }}>map</span>
                <span>Sectores</span>
              </button>

              <button 
                onClick={abrirNuevo}
                className="w-full sm:w-auto px-6 py-2.5 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded-xl shadow-lg shadow-purple-500/30 transition-all flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <span className="material-symbols-outlined" style={{ fontSize: 20 }}>add</span>
                Agregar Producto
              </button>
            </div>
          </div>

          {/* Active Filter Indicator */}
          {(filtroUbicacion !== "todos" || filtroOferta) && (
            <div className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-purple-500/10 border border-purple-500/20 text-xs animate-fadeIn">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`w-2.5 h-2.5 rounded-full ${filtroOferta || filtroUbicacion === "sin_ubicacion" ? "bg-amber-400 animate-pulse" : "bg-emerald-400"}`} />
                <span className={`${t.text} font-bold`}>
                  Filtrando:{" "}
                  {[
                    filtroUbicacion === "sin_ubicacion"
                      ? "Solo productos Sin Ubicación"
                      : (filtroUbicacion === "ubicados" ? "Solo productos Ubicados" : null),
                    filtroOferta ? "Solo En Oferta" : null
                  ].filter(Boolean).join(" + ")}
                </span>
                <span className={`${t.textSecondary}`}>
                  ({productosFiltrados.length} {productosFiltrados.length === 1 ? "resultado" : "resultados"})
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFiltroUbicacion("todos");
                  setFiltroOferta(false);
                }}
                className="text-purple-400 hover:text-purple-300 font-bold flex items-center gap-1 transition-colors hover:underline shrink-0"
              >
                <span>Mostrar todos</span>
                <span className="material-symbols-outlined" style={{ fontSize: 16 }}>close</span>
              </button>
            </div>
          )}

          {/* Grid de Productos */}
          {loading ? (
            <div className="py-20 flex justify-center items-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-purple-500"></div>
            </div>
          ) : productosFiltrados.length === 0 ? (
            <div className={`py-20 flex flex-col justify-center items-center ${t.bgCard} rounded-2xl border ${t.border}`}>
              <span className="material-symbols-outlined text-slate-500 mb-4" style={{ fontSize: 48 }}>inventory_2</span>
              <p className={`${t.textSecondary} text-center`}>No hay productos registrados o no coinciden con la búsqueda.</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                {paginatedProductos.map(prod => (
                <div 
                  key={prod.id} 
                  onClick={() => abrirEditar(prod)}
                  className={`${t.bgCard} rounded-2xl border ${t.border} overflow-hidden flex flex-col hover:shadow-xl transition-shadow group cursor-pointer`}
                >
                  <div className="relative aspect-square bg-black/10 flex items-center justify-center overflow-hidden">
                    {prod.imagen ? (
                      <img src={prod.imagen} alt={prod.nombre} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                    ) : (
                      <span className="material-symbols-outlined text-slate-400" style={{ fontSize: 48 }}>image</span>
                    )}
                    {/* Badge Categoría */}
                    {(() => {
                      const catEstilo = getCategoriaEstilo(prod.categoria);
                      return (
                        <div className={`absolute top-2 right-2 backdrop-blur-md text-[10px] font-extrabold px-2 py-1 rounded border uppercase tracking-wider shadow-sm ${catEstilo.bg}`}>
                          {prod.categoria}
                        </div>
                      );
                    })()}
                  </div>
                  
                  <div className="p-4 flex-1 flex flex-col">
                    <div className="flex justify-between items-start gap-2 mb-1">
                      <h3 className={`font-bold ${t.text} line-clamp-2 leading-tight`}>{prod.nombre}</h3>
                    </div>

                    {prod.marca && (
                      <p className="text-[11px] font-bold text-purple-400 uppercase tracking-wider mb-1 truncate">
                        {prod.marca}
                      </p>
                    )}
                    
                    <div className="flex flex-wrap items-center gap-1.5 mb-3 self-start">
                      <p className={`text-[11px] ${t.textSecondary} font-mono bg-black/10 px-2 py-0.5 rounded border ${t.border}`}>EAN: {prod.ean}</p>
                      <p className={`text-[11px] ${t.textSecondary} font-mono bg-black/10 px-2 py-0.5 rounded border ${t.border}`}>SKU: {prod.sku}</p>
                      {(() => {
                        const pInfo = getPrecioProducto(prod);
                        if (pInfo.tieneOferta) {
                          return (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-mono font-black text-emerald-400 bg-emerald-500/15 px-2 py-0.5 rounded border border-emerald-500/30 shadow-sm flex items-center gap-1">
                                <span>🏷️</span>
                                <span>${pInfo.precioOferta.toLocaleString("es-CL")}</span>
                                {pInfo.precioNormal !== null && pInfo.precioNormal > pInfo.precioOferta && (
                                  <span className="line-through text-[10px] opacity-65 font-normal">
                                    ${pInfo.precioNormal.toLocaleString("es-CL")}
                                  </span>
                                )}
                              </span>
                              {pInfo.descuentoPct > 0 && (
                                <span className="text-[10px] font-black text-amber-300 bg-amber-500/20 px-1.5 py-0.5 rounded border border-amber-500/35">
                                  -{pInfo.descuentoPct}%
                                </span>
                              )}
                            </div>
                          );
                        }
                        if (pInfo.precioNormal !== null) {
                          return (
                            <p className="text-[11px] font-mono font-black text-emerald-400 bg-emerald-500/15 px-2 py-0.5 rounded border border-emerald-500/30 shadow-sm">
                              ${pInfo.precioNormal.toLocaleString("es-CL")}
                            </p>
                          );
                        }
                        return null;
                      })()}
                    </div>
                    
                    <div className="mt-auto flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2 text-sm text-purple-400">
                        <div className="flex items-center gap-1.5 truncate">
                          <span className="material-symbols-outlined" style={{ fontSize: 16 }}>location_on</span>
                          <span className="truncate text-xs font-semibold">{prod.ubicacion || "Sin ubicación"}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {prod.ubicacion && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                enfocarEnMapa(prod);
                              }}
                              className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-purple-600/20 text-purple-300 border border-purple-500/30 hover:bg-purple-600 hover:text-white transition-all flex items-center gap-1 shadow-sm"
                              title="Ver en mapa interactivo"
                            >
                              <span>📍</span>
                              <span className="hidden sm:inline">Mapa</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setProductoSeleccionadoEan(prod);
                              setActiveTab("ean13");
                            }}
                            className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600 hover:text-white transition-all flex items-center gap-1 shadow-sm"
                            title="Generar código de balanza EAN-13"
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: 13 }}>barcode_scanner</span>
                            <span>EAN</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              </div>
              
              {/* Pagination Controls */}
              {totalPages > 1 && (
                <div className="flex justify-center items-center gap-2 mt-8">
                  <button 
                    disabled={currentPage === 1}
                    onClick={() => setCurrentPage(prev => prev - 1)}
                    className={`w-10 h-10 flex items-center justify-center rounded-xl border ${t.border} ${t.bgCard} ${currentPage === 1 ? 'opacity-50 cursor-not-allowed' : 'hover:text-purple-400'}`}
                  >
                    <span className="material-symbols-outlined">chevron_left</span>
                  </button>
                  
                  {pageNumbers.map(num => (
                    <button
                      key={num}
                      onClick={() => setCurrentPage(num)}
                      className={`w-10 h-10 flex items-center justify-center rounded-xl font-bold transition-all ${
                        currentPage === num 
                          ? "bg-purple-600 text-white shadow-lg shadow-purple-500/30" 
                          : `${t.bgCard} border ${t.border} ${t.textSecondary} hover:text-purple-400`
                      }`}
                    >
                      {num}
                    </button>
                  ))}

                  <button 
                    disabled={currentPage === totalPages}
                    onClick={() => setCurrentPage(prev => prev + 1)}
                    className={`w-10 h-10 flex items-center justify-center rounded-xl border ${t.border} ${t.bgCard} ${currentPage === totalPages ? 'opacity-50 cursor-not-allowed' : 'hover:text-purple-400'}`}
                  >
                    <span className="material-symbols-outlined">chevron_right</span>
                  </button>
                </div>
              )}
            </>
          )}

        </div>
      ) : activeTab === "sectores" ? (
        <div className="space-y-6 animate-fadeIn">
          <ManageSectoresAuditoria
            embedded={true}
            sectores={sectores}
            categorias={uniqueCategorias}
            productos={productos}
            seccionInicial={categoriaFiltro === "Todas" ? "Todas" : categoriaFiltro}
            onUpdate={recargarSectores}
          />
        </div>
      ) : activeTab === "mapa" ? (
        <div className="space-y-6 animate-fadeIn">
          <MapaSupermercadoLeaflet
            productos={productos}
            sectores={sectores}
            categorias={uniqueCategorias}
            productoEnfocado={productoEnfocadoMapa}
            onVerProducto={(prod) => {
              abrirEditar(prod);
            }}
            onDisenoGuardado={setElementosMapa}
            onRecargarSectores={recargarSectores}
            onActualizarProductoUbicacion={handleActualizarProductoUbicacion}
            onCrearProductoConUbicacion={abrirNuevoConUbicacion}
          />
        </div>
      ) : (
        <div className="space-y-6 animate-fadeIn">
          <GeneradorEan13View
            productos={productos}
            productoInicial={productoSeleccionadoEan}
            onLimpiarProductoInicial={() => setProductoSeleccionadoEan(null)}
            onProductoCreado={(nuevoProd) => setProductos(prev => [nuevoProd, ...prev])}
          />
        </div>
      )}

        </div>
      </main>

      {/* Modal Agregar/Editar */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className={`${t.bgCard} w-full max-w-lg rounded-3xl shadow-2xl border ${t.border} overflow-hidden flex flex-col max-h-[90vh]`}>
            <div className={`px-6 py-4 border-b ${t.border} flex justify-between items-center`}>
              <h2 className={`text-xl font-bold ${t.text}`}>
                {editando ? "Editar Producto" : "Nuevo Producto"}
              </h2>
              <button 
                onClick={() => { setModalOpen(false); setScanFeedback(null); }}
                className={`w-8 h-8 flex items-center justify-center rounded-full ${t.bgInput} ${t.textSecondary} hover:text-white transition-colors`}
              >
                <span className="material-symbols-outlined" style={{ fontSize: 20 }}>close</span>
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1">
              <form id="prodForm" onSubmit={guardarProducto} className="space-y-4">
                
                {/* Imagen */}
                <div className="flex flex-col items-center gap-3">
                  <div 
                    onDrop={handleDrop}
                    onDragOver={handleDragOver}
                    className="relative w-32 h-32 rounded-2xl bg-black/20 border-2 border-dashed border-slate-600 flex items-center justify-center overflow-hidden group"
                  >
                    {imagenUrl ? (
                      <img src={imagenUrl} alt="Preview" className="w-full h-full object-cover" />
                    ) : (
                      <span className="material-symbols-outlined text-slate-500" style={{ fontSize: 32 }}>add_a_photo</span>
                    )}
                    
                    <label className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer text-center p-2">
                      <span className="text-white text-xs font-bold uppercase tracking-widest leading-tight">Subir Portada</span>
                      <input 
                        type="file" 
                        accept="image/*" 
                        onChange={handleImageChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                  
                  <input 
                    type="file" 
                    accept="image/*" 
                    onChange={handleAiFileChange}
                    className="hidden"
                    ref={aiFileInputRef}
                  />
                  <button
                    type="button"
                    onClick={() => aiFileInputRef.current?.click()}
                    disabled={isAnalyzing}
                    className="mt-2 text-xs font-bold px-4 py-2 bg-gradient-to-r from-blue-600 to-purple-600 text-white rounded-full hover:shadow-lg hover:shadow-purple-500/30 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: 16 }}>
                      {isAnalyzing ? "hourglass_empty" : "auto_awesome"}
                    </span>
                    {isAnalyzing ? "Analizando..." : "Extraer Datos con IA (Ctrl+V)"}
                  </button>

                  {scanFeedback && (
                    <div
                      className={`w-full rounded-xl px-3.5 py-2.5 border text-left flex items-start justify-between gap-2 animate-fadeIn ${
                        scanFeedback.tipo === "actualizado"
                          ? "bg-emerald-500/15 border-emerald-500/40"
                          : "bg-amber-500/15 border-amber-500/40"
                      }`}
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <span
                          className={`material-symbols-outlined shrink-0 mt-0.5 ${
                            scanFeedback.tipo === "actualizado" ? "text-emerald-500" : "text-amber-500"
                          }`}
                          style={{ fontSize: 18 }}
                        >
                          {scanFeedback.tipo === "actualizado" ? "bolt" : "info"}
                        </span>
                        <div className="min-w-0">
                          <p className={`text-xs font-bold leading-snug ${
                            scanFeedback.tipo === "actualizado" ? "text-emerald-400" : "text-amber-400"
                          }`}>
                            {scanFeedback.titulo}
                          </p>
                          <p className={`text-[11px] ${t.textSecondary} mt-0.5 leading-snug`}>{scanFeedback.detalle}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setScanFeedback(null)}
                        className={`${t.textSecondary} hover:opacity-100 opacity-75 shrink-0`}
                        aria-label="Cerrar aviso"
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: 16 }}>close</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Campos */}
                <div>
                  <label className={`block text-xs font-bold uppercase tracking-wider ${t.textSecondary} mb-1`}>Nombre del Producto *</label>
                  <input 
                    type="text"
                    required
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    className={`w-full px-4 py-2.5 rounded-xl ${t.bgInput} border ${t.border} ${t.text} focus:outline-none focus:border-purple-500 transition-colors`}
                    placeholder="Ej: Galletas Tritón"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={`block text-xs font-bold uppercase tracking-wider ${t.textSecondary} mb-1`}>EAN *</label>
                    <input 
                      type="text"
                      required
                      value={ean}
                      onChange={(e) => setEan(e.target.value)}
                      className={`w-full px-4 py-2.5 rounded-xl ${t.bgInput} border ${
                        ean.trim() 
                          ? (productos.find(p => p.ean === ean.trim() && p.id !== editando?.id) 
                              ? 'border-red-500 focus:border-red-500 bg-red-500/5' 
                              : 'border-green-500 focus:border-green-500 bg-green-500/5')
                          : `${t.border} focus:border-purple-500`
                      } ${t.text} focus:outline-none transition-colors`}
                      placeholder="Ej: 7791234..."
                    />
                    {ean.trim() && productos.find(p => p.ean === ean.trim() && p.id !== editando?.id) && (
                      <p className="text-red-500 text-xs mt-1.5 font-bold animate-pulse">
                        ⚠️ Ya existe: {productos.find(p => p.ean === ean.trim() && p.id !== editando?.id).nombre}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={`block text-xs font-bold uppercase tracking-wider ${t.textSecondary} mb-1`}>SKU *</label>
                    <input 
                      type="text"
                      required
                      value={sku}
                      onChange={(e) => setSku(e.target.value)}
                      className={`w-full px-4 py-2.5 rounded-xl ${t.bgInput} border ${
                        sku.trim() 
                          ? (productos.find(p => p.sku === sku.trim() && p.id !== editando?.id) 
                              ? 'border-red-500 focus:border-red-500 bg-red-500/5' 
                              : 'border-green-500 focus:border-green-500 bg-green-500/5')
                          : `${t.border} focus:border-purple-500`
                      } ${t.text} focus:outline-none transition-colors`}
                      placeholder="Ej: 102938"
                    />
                    {sku.trim() && productos.find(p => p.sku === sku.trim() && p.id !== editando?.id) && (
                      <p className="text-red-500 text-xs mt-1.5 font-bold animate-pulse">
                        ⚠️ Ya existe: {productos.find(p => p.sku === sku.trim() && p.id !== editando?.id).nombre}
                      </p>
                    )}
                  </div>
                </div>

                {/* Categoría y Ubicación (Antes del precio y oferta según solicitud) */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={`block text-xs font-bold uppercase tracking-wider ${t.textSecondary} mb-1`}>Categoría</label>
                    <div className="relative group">
                      <span className="material-symbols-outlined text-[17px] text-purple-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors group-hover:text-purple-300">
                        category
                      </span>
                      <select 
                        value={categoria}
                        onChange={(e) => setCategoria(e.target.value)}
                        className={`w-full pl-9 pr-9 py-2.5 rounded-xl ${t.bgInput} border ${t.border} ${t.text} focus:outline-none focus:border-purple-500 hover:border-purple-500/50 transition-all appearance-none cursor-pointer shadow-inner`}
                      >
                        <option value="" className="bg-slate-900 text-slate-400">Selecciona categoría...</option>
                        {uniqueCategorias.map(cat => (
                          <option key={cat.id} value={cat.nombre} className="bg-slate-900 text-slate-100 py-1.5">{cat.nombre}</option>
                        ))}
                      </select>
                      <span className="material-symbols-outlined text-[18px] text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none transition-transform group-hover:text-white">
                        unfold_more
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className={`block text-xs font-bold uppercase tracking-wider ${t.textSecondary}`}>
                        Ubicación
                      </label>
                      <div className="flex items-center gap-1.5">
                        {ubicacion.trim() && (
                          <button
                            type="button"
                            onClick={() => {
                              setProductoEnfocadoMapa({
                                id: editando?.id || "temp",
                                nombre: nombre.trim() || "Producto",
                                categoria: categoria,
                                seccion: categoria,
                                ubicacion: ubicacion.trim()
                              });
                              setActiveTab("mapa");
                              setModalOpen(false);
                            }}
                            className="px-2 py-0.5 rounded-lg bg-purple-500/20 text-purple-300 hover:bg-purple-500/30 border border-purple-500/30 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                            title="Ver esta ubicación en el mapa interactivo ahora"
                          >
                            <span className="material-symbols-outlined text-[13px]">map</span>
                            Ver en Mapa
                          </button>
                        )}
                        {categoria && (
                          <span className="text-[10px] text-purple-400 font-semibold">
                            {sugerenciasUbicacion.length > 0 ? `Sugeridos para ${categoria} (máx 5)` : `Sin pasillos en ${categoria}`}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="relative">
                      <input 
                        type="text"
                        value={ubicacion}
                        onFocus={() => setUbicacionInputFocused(true)}
                        onBlur={() => setTimeout(() => setUbicacionInputFocused(false), 250)}
                        onChange={(e) => setUbicacion(e.target.value)}
                        className={`w-full px-4 py-2.5 rounded-xl ${t.bgInput} border ${t.border} ${t.text} focus:outline-none focus:border-purple-500 transition-colors`}
                        placeholder="Ej: Pasillo 13-D, Pared..."
                      />

                      {/* Dropdown flotante con autocompletado si está enfocado */}
                      {ubicacionInputFocused && (sugerenciasUbicacion.length > 0 || (!ubicacionExiste && ubicacion.trim())) && (
                        <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-slate-900 border border-purple-500/50 rounded-xl shadow-2xl overflow-hidden backdrop-blur-md animate-fadeIn">
                          {sugerenciasUbicacion.length > 0 && (
                            <div className="divide-y divide-white/5 max-h-48 overflow-y-auto">
                              {sugerenciasUbicacion.map(sec => {
                                const isSelected = normalizeText(ubicacion) === normalizeText(sec.nombre);
                                return (
                                  <button
                                    key={sec.id}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      setUbicacion(sec.nombre);
                                      setUbicacionInputFocused(false);
                                    }}
                                    className={`w-full px-3 py-2 text-left hover:bg-purple-600/25 transition-colors flex items-center justify-between gap-2 text-xs group ${
                                      isSelected ? "bg-purple-600/30 text-purple-300 font-bold" : "text-slate-200"
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 truncate">
                                      <span className="material-symbols-outlined text-purple-400" style={{ fontSize: 16 }}>
                                        meeting_room
                                      </span>
                                      <span className="truncate">{sec.nombre}</span>
                                    </div>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-400 group-hover:text-purple-300">
                                      {sec.tipo || "Pasillo"}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {!ubicacionExiste && ubicacion.trim() && (
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleCrearUbicacionRapida(ubicacion.trim(), "Pasillo");
                              }}
                              className="w-full px-3 py-2.5 text-left bg-purple-600/20 hover:bg-purple-600/35 border-t border-purple-500/30 transition-colors flex items-center gap-2 text-xs font-bold text-purple-300"
                            >
                              <span className="material-symbols-outlined text-purple-400" style={{ fontSize: 18 }}>
                                add_circle
                              </span>
                              <span>Agregar <strong>"{ubicacion.trim()}"</strong> a pasillos de {categoria}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Banner si el nombre del producto sugiere un pasillo específico */}
                    {sectorSugeridoPorNombre && ubicacion !== sectorSugeridoPorNombre.sector.nombre && (
                      <div className="mt-2 p-2 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-between text-xs">
                        <span className="text-purple-300 flex items-center gap-1.5 truncate mr-2">
                          <span className="material-symbols-outlined text-purple-400 flex-shrink-0" style={{ fontSize: 16 }}>lightbulb</span>
                          <span className="truncate">Sugerido por nombre: <strong>{sectorSugeridoPorNombre.sector.nombre}</strong> ({sectorSugeridoPorNombre.coincidencia})</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setUbicacion(sectorSugeridoPorNombre.sector.nombre)}
                          className="px-2 py-0.5 bg-purple-600 hover:bg-purple-500 text-white rounded text-[11px] font-bold flex-shrink-0"
                        >
                          Usar
                        </button>
                      </div>
                    )}

                    {/* Selector de filtro de Tipo: Todas, Pasillos, Góndolas */}
                    <div className="flex items-center justify-between gap-1.5 mt-2.5 pb-1 border-b border-white/5">
                      <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Filtrar ubicaciones:</span>
                      <div className="flex bg-slate-900/90 p-0.5 rounded-lg border border-white/10 text-[10px]">
                        {["Todas", "Pasillos", "Góndolas"].map(tipoTab => (
                          <button
                            key={tipoTab}
                            type="button"
                            onClick={() => setFiltroTipoUbicacionModal(tipoTab)}
                            className={`px-2 py-0.5 rounded-md font-bold transition-all ${
                              filtroTipoUbicacionModal === tipoTab
                                ? "bg-purple-600 text-white shadow-sm font-black"
                                : "text-slate-400 hover:text-white"
                            }`}
                          >
                            {tipoTab === "Pasillos" ? "🚪 Pasillos" : (tipoTab === "Góndolas" ? "🛒 Góndolas" : "Todas")}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Botón rápido para crear la siguiente góndola correlativa */}
                    {categoria && (
                      <div className="flex flex-wrap items-center gap-1.5 mt-2">
                        <button
                          type="button"
                          onClick={() => handleCrearUbicacionRapida(`Góndola ${categoria} ${siguienteGondolaCategoria}`, "Góndola")}
                          className="px-2.5 py-1 rounded-lg text-xs font-bold border border-dashed border-emerald-500/60 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition-all flex items-center gap-1 shadow-sm active:scale-95 cursor-pointer"
                          title={`Crear y asignar "Góndola ${categoria} ${siguienteGondolaCategoria}"`}
                        >
                          <span className="material-symbols-outlined text-[15px]">add_circle</span>
                          <span>+ Góndola {categoria} {siguienteGondolaCategoria}</span>
                        </button>
                      </div>
                    )}

                    {/* Input rápido para agregar cualquier pasillo o góndola con nombre personalizado */}
                    <div className="flex items-center gap-1.5 mt-2">
                      <input
                        type="text"
                        value={inputNuevaUbicacionModal}
                        onChange={(e) => setInputNuevaUbicacionModal(e.target.value)}
                        placeholder={`Crear góndola o pasillo en ${categoria || 'sección'}...`}
                        className={`flex-1 px-3 py-1.5 rounded-lg ${t.bgInput} border ${t.border} text-xs ${t.text} focus:outline-none focus:border-purple-500`}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (inputNuevaUbicacionModal.trim()) {
                              const esGondola = inputNuevaUbicacionModal.toLowerCase().includes("gondola") || filtroTipoUbicacionModal === "Góndolas";
                              handleCrearUbicacionRapida(inputNuevaUbicacionModal.trim(), esGondola ? "Góndola" : "Pasillo");
                            }
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={!inputNuevaUbicacionModal.trim()}
                        onClick={() => {
                          const esGondola = inputNuevaUbicacionModal.toLowerCase().includes("gondola") || filtroTipoUbicacionModal === "Góndolas";
                          handleCrearUbicacionRapida(inputNuevaUbicacionModal.trim(), esGondola ? "Góndola" : "Pasillo");
                        }}
                        className="px-3 py-1.5 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white rounded-lg text-xs font-bold shrink-0 transition-colors cursor-pointer"
                      >
                        + Agregar
                      </button>
                    </div>

                    {/* Pastillas de ubicaciones (Góndolas y Pasillos) con botón para quitar/eliminar */}
                    <div className="flex flex-wrap items-center gap-1.5 mt-2 max-h-36 overflow-y-auto pr-1">
                      {sugerenciasUbicacion.map(sec => {
                        const activo = normalizeText(ubicacion) === normalizeText(sec.nombre);
                        return (
                          <div
                            key={sec.id || sec.nombre}
                            className={`inline-flex items-center rounded-lg text-xs font-semibold border transition-all ${
                              activo
                                ? "bg-purple-600 text-white border-purple-400 shadow-sm"
                                : `${t.bgCard} ${t.border} ${t.textSecondary} hover:text-purple-300 hover:border-purple-500/40`
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setUbicacion(sec.nombre)}
                              className="px-2.5 py-1 text-left cursor-pointer"
                            >
                              {sec.nombre}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleEliminarSectorModal(sec);
                              }}
                              className={`px-1.5 py-1 text-[11px] rounded-r-lg transition-colors hover:bg-red-500/20 hover:text-red-400 ${
                                activo ? "text-white/80" : "text-slate-500"
                              }`}
                              title={`Eliminar "${sec.nombre}"`}
                            >
                              ✕
                            </button>
                          </div>
                        );
                      })}

                      {sugerenciasUbicacion.length === 0 && categoria && (
                        <p className="text-[11px] text-slate-500 py-1 italic">
                          No hay ubicaciones registradas con ese filtro. ¡Crea una arriba!
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Precio Normal, Marca y Precio Oferta */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={`block text-xs font-bold uppercase tracking-wider ${t.textSecondary} mb-1 flex items-center justify-between`}>
                      <span>Precio Normal ($)</span>
                      <span className="text-[10px] text-slate-400 font-normal">Opcional</span>
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold">$</span>
                      <input 
                        type="number"
                        min="0"
                        step="1"
                        value={precio}
                        onChange={(e) => setPrecio(e.target.value)}
                        className={`w-full pl-8 pr-4 py-2.5 rounded-xl ${t.bgInput} border ${t.border} ${t.text} focus:outline-none focus:border-purple-500 transition-colors font-mono`}
                        placeholder="Ej: 14260"
                      />
                    </div>
                    {precio && !isNaN(Number(precio)) && Number(precio) > 0 && (
                      <p className={`text-[11px] font-bold mt-1 ${enOferta ? "line-through opacity-60 text-slate-400" : "text-emerald-400"}`}>
                        Normal: ${Number(precio).toLocaleString("es-CL")}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={`block text-xs font-bold uppercase tracking-wider ${t.textSecondary} mb-1 flex items-center justify-between`}>
                      <span>Marca</span>
                      <span className="text-[10px] text-slate-400 font-normal">Opcional</span>
                    </label>
                    <input 
                      type="text"
                      value={marca}
                      onChange={(e) => setMarca(e.target.value)}
                      className={`w-full px-4 py-2.5 rounded-xl ${t.bgInput} border ${t.border} ${t.text} focus:outline-none focus:border-purple-500 transition-colors`}
                      placeholder="Ej: ZenOrganics, Colun..."
                    />
                  </div>
                </div>

                {/* Toggle Check de Oferta / Descuento */}
                {(() => {
                  const numNormal = parsePrecioNumero(precio);
                  const numOferta = parsePrecioNumero(precioOferta);
                  const ahorro = numNormal && numOferta && numNormal > numOferta ? numNormal - numOferta : 0;
                  const pctDesc = ahorro > 0 ? Math.round((ahorro / numNormal) * 100) : 0;
                  return (
                    <div className={`rounded-2xl border p-3 transition-colors ${enOferta ? "bg-amber-500/10 border-amber-500/40" : `${t.bgInput} ${t.border}`}`}>
                      <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
                        <span className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={enOferta}
                            onChange={(e) => setEnOferta(e.target.checked)}
                            className="w-4 h-4 rounded accent-amber-500 cursor-pointer"
                          />
                          <span className={`text-xs font-bold uppercase tracking-wider ${t.text}`}>
                            🏷️ Tiene precio con descuento / oferta
                          </span>
                        </span>
                        {enOferta && pctDesc > 0 && (
                          <span className="text-[11px] font-black text-amber-300 bg-amber-500/20 px-2 py-0.5 rounded-full border border-amber-500/40">
                            -{pctDesc}%
                          </span>
                        )}
                      </label>

                      {enOferta && (
                        <div className="mt-3 pt-3 border-t border-amber-500/20 space-y-2 animate-fadeIn">
                          <div className="flex items-center justify-between gap-2">
                            <label className={`text-xs font-bold uppercase tracking-wider ${t.textSecondary}`}>
                              Precio Oferta ($) *
                            </label>
                            {ahorro > 0 && (
                              <span className="text-[11px] font-bold text-emerald-400">
                                Ahorro: ${ahorro.toLocaleString("es-CL")}
                              </span>
                            )}
                          </div>
                          <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-amber-400 font-bold">$</span>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={precioOferta}
                              onChange={(e) => setPrecioOferta(e.target.value)}
                              className={`w-full pl-8 pr-4 py-2.5 rounded-xl ${t.bgInput} border border-amber-500/40 ${t.text} focus:outline-none focus:border-amber-400 transition-colors font-mono font-bold`}
                              placeholder="Ej: 10360"
                            />
                          </div>
                          {numOferta !== null && numOferta > 0 && (
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-emerald-400 font-bold">
                                Oferta: ${numOferta.toLocaleString("es-CL")}
                              </span>
                              {numNormal !== null && numOferta >= numNormal && (
                                <span className="text-amber-400 font-semibold">
                                  ⚠️ La oferta es mayor o igual al precio normal
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

              </form>
            </div>

            <div className={`px-6 py-4 border-t ${t.border} flex justify-between items-center gap-3`}>
              {editando ? (
                <button 
                  type="button"
                  onClick={() => {
                    eliminarProducto(editando.id);
                    setModalOpen(false);
                  }}
                  className={`px-4 py-2.5 rounded-xl text-red-500 hover:bg-red-500/10 transition-colors font-bold flex items-center gap-2`}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 20 }}>delete</span>
                  <span className="hidden sm:inline">Eliminar</span>
                </button>
              ) : (
                <div />
              )}
              
              <div className="flex flex-wrap items-center gap-2">
                <button 
                  type="button"
                  onClick={() => { setModalOpen(false); setScanFeedback(null); }}
                  className={`px-4 py-2.5 rounded-xl font-semibold ${t.textSecondary} hover:text-white transition-colors text-sm`}
                >
                  Cancelar
                </button>
                {ubicacion.trim() && (
                  <button 
                    type="button"
                    disabled={isSubmitting}
                    onClick={(e) => guardarProducto(e, true)}
                    className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl shadow-lg shadow-emerald-600/30 transition-all disabled:opacity-50 flex items-center gap-1.5 text-sm cursor-pointer"
                    title="Guardar y localizar inmediatamente en el mapa"
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: 18 }}>explore</span>
                    <span>Guardar y Ver en Mapa</span>
                  </button>
                )}
                <button 
                  form="prodForm"
                  type="submit"
                  disabled={isSubmitting}
                  className="px-6 py-2.5 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded-xl shadow-lg shadow-purple-500/30 transition-all disabled:opacity-50 flex items-center gap-2 text-sm cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <span className="material-symbols-outlined animate-spin" style={{ fontSize: 18 }}>refresh</span>
                      Guardando...
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined" style={{ fontSize: 18 }}>save</span>
                      Guardar Producto
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {manageCatOpen && (
        <ManageCategoriasAuditoria
          categorias={uniqueCategorias}
          onClose={() => setManageCatOpen(false)}
          onUpdate={recargarCategorias}
        />
      )}
      {manageSectoresOpen && (
        <ManageSectoresAuditoria
          sectores={sectores}
          categorias={uniqueCategorias}
          productos={productos}
          seccionInicial={categoriaFiltro === "Todas" ? (uniqueCategorias[0]?.nombre || "Botillería") : categoriaFiltro}
          onClose={() => setManageSectoresOpen(false)}
          onUpdate={recargarSectores}
        />
      )}
    </div>
  );
}
