import React, { useState, useMemo, useEffect, useRef } from "react";
import { db } from "../firebase/config";
import { collection, addDoc, updateDoc, deleteDoc, doc } from "firebase/firestore";
import { useTheme } from "../context/ThemeContext";
import toast from "react-hot-toast";

export default function ManageCategoriasAuditoria({ categorias = [], onClose, onUpdate }) {
  const { t } = useTheme();
  const [nuevaCat, setNuevaCat] = useState("");
  const [editando, setEditando] = useState(null);
  const [editNombre, setEditNombre] = useState("");
  const [depurando, setDepurando] = useState(false);
  const autoDepuradoRef = useRef(false);

  // Deduplicación visual estricta para evitar mostrar elementos repetidos
  const categoriasUnicas = useMemo(() => {
    const mapa = new Map();
    for (const cat of categorias) {
      const nombreTrim = (cat.nombre || "").trim();
      const nombreNorm = nombreTrim.toLowerCase();
      if (!nombreNorm) continue;
      if (!mapa.has(nombreNorm)) {
        mapa.set(nombreNorm, { ...cat, nombre: nombreTrim });
      }
    }
    return Array.from(mapa.values()).sort((a, b) => 
      a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" })
    );
  }, [categorias]);

  // Limpieza automática en segundo plano de documentos duplicados en Firestore
  useEffect(() => {
    if (autoDepuradoRef.current || depurando) return;

    const vistos = new Set();
    const duplicados = [];

    for (const cat of categorias) {
      const nombreNorm = (cat.nombre || "").trim().toLowerCase();
      if (!nombreNorm) continue;
      if (!vistos.has(nombreNorm)) {
        vistos.add(nombreNorm);
      } else {
        duplicados.push(cat.id);
      }
    }

    if (duplicados.length > 0) {
      autoDepuradoRef.current = true;
      setDepurando(true);
      console.warn(`[ManageCategorias] Purgando ${duplicados.length} documentos duplicados en Firestore...`);
      
      Promise.allSettled(duplicados.map(id => deleteDoc(doc(db, "auditoria_categorias", id))))
        .then(() => {
          toast.success(`Se depuraron ${duplicados.length} categoría(s) duplicada(s)`);
          if (onUpdate) onUpdate();
        })
        .catch(err => {
          console.error("Error al depurar duplicados:", err);
        })
        .finally(() => {
          setDepurando(false);
        });
    }
  }, [categorias, depurando, onUpdate]);

  const handleAdd = async (e) => {
    e.preventDefault();
    const nombre = nuevaCat.trim();
    if (!nombre) return;

    // Validación de duplicados
    const yaExiste = categoriasUnicas.some(
      c => c.nombre.toLowerCase() === nombre.toLowerCase()
    );
    if (yaExiste) {
      toast.error(`La categoría "${nombre}" ya existe.`);
      return;
    }

    try {
      await addDoc(collection(db, "auditoria_categorias"), { nombre });
      toast.success("Categoría agregada");
      setNuevaCat("");
      if (onUpdate) onUpdate();
    } catch (error) {
      console.error(error);
      toast.error("Error al agregar categoría");
    }
  };

  const handleDelete = async (id, nombre) => {
    if (window.confirm(`¿Seguro que deseas eliminar la categoría "${nombre}"? No se borrarán los productos asociados.`)) {
      try {
        // Eliminar este ID y cualquier duplicado residual en Firestore
        const docsMismoNombre = categorias.filter(
          c => (c.nombre || "").trim().toLowerCase() === (nombre || "").trim().toLowerCase()
        );
        const idsABorrar = docsMismoNombre.length > 0 ? docsMismoNombre.map(c => c.id) : [id];

        await Promise.allSettled(
          idsABorrar.map(docId => deleteDoc(doc(db, "auditoria_categorias", docId)))
        );

        toast.success("Categoría eliminada");
        if (onUpdate) onUpdate();
      } catch (error) {
        console.error(error);
        toast.error("Error al eliminar categoría");
      }
    }
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    const nombre = editNombre.trim();
    if (!nombre) return;

    // Validar que no choque con otra categoría existente
    const yaExiste = categoriasUnicas.some(
      c => c.id !== editando && c.nombre.toLowerCase() === nombre.toLowerCase()
    );
    if (yaExiste) {
      toast.error(`Ya existe otra categoría con el nombre "${nombre}".`);
      return;
    }

    try {
      await updateDoc(doc(db, "auditoria_categorias", editando), { nombre });
      toast.success("Categoría actualizada");
      setEditando(null);
      setEditNombre("");
      if (onUpdate) onUpdate();
    } catch (error) {
      console.error(error);
      toast.error("Error al actualizar");
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60] px-4 backdrop-blur-sm animate-fadeIn">
      <div className={`${t.bgCard} rounded-3xl p-6 w-full max-w-lg shadow-xl border ${t.border} flex flex-col max-h-[90vh]`}>
        <div className={`flex justify-between items-center mb-4 pb-4 border-b ${t.border}`}>
          <div className="flex items-center gap-2">
            <h2 className={`${t.text} text-xl font-bold`}>Gestionar Categorías</h2>
            <span className={`text-xs px-2.5 py-0.5 rounded-full font-semibold ${t.bgInput} ${t.textSecondary}`}>
              {categoriasUnicas.length}
            </span>
            {depurando && (
              <span className="text-xs bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full animate-pulse">
                Depurando...
              </span>
            )}
          </div>
          <button onClick={onClose} className={`w-8 h-8 flex items-center justify-center rounded-full ${t.bgInput} ${t.textSecondary} hover:text-white transition-colors`}>
            <span className="material-symbols-outlined" style={{ fontSize: 20 }}>close</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto pr-2 space-y-2 mb-4">
          {categoriasUnicas.map(cat => (
            <div key={cat.id} className={`flex items-center justify-between p-3 rounded-xl border ${t.border} ${t.bgInput} transition-all`}>
              {editando === cat.id ? (
                <form onSubmit={handleUpdate} className="flex-1 flex gap-2">
                  <input
                    type="text"
                    value={editNombre}
                    onChange={(e) => setEditNombre(e.target.value)}
                    className={`flex-1 px-3 py-1.5 rounded-lg ${t.bgCard} border ${t.border} ${t.text} focus:outline-none focus:border-blue-500`}
                    autoFocus
                  />
                  <button type="submit" className="px-3 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-sm font-bold transition-colors">
                    Guardar
                  </button>
                  <button type="button" onClick={() => setEditando(null)} className="px-3 bg-red-500/20 text-red-400 hover:bg-red-500/30 rounded-lg text-sm font-bold transition-colors">
                    Cancelar
                  </button>
                </form>
              ) : (
                <>
                  <span className={`${t.text} font-semibold text-sm`}>{cat.nombre}</span>
                  <div className="flex gap-1">
                    <button
                      onClick={() => { setEditando(cat.id); setEditNombre(cat.nombre); }}
                      className="w-8 h-8 flex items-center justify-center rounded-lg text-blue-400 hover:bg-blue-400/10 transition-colors"
                      title="Editar nombre"
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: 18 }}>edit</span>
                    </button>
                    <button
                      onClick={() => handleDelete(cat.id, cat.nombre)}
                      className="w-8 h-8 flex items-center justify-center rounded-lg text-red-400 hover:bg-red-400/10 transition-colors"
                      title="Eliminar categoría"
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: 18 }}>delete</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
          {categoriasUnicas.length === 0 && (
            <p className={`${t.textSecondary} text-center py-6 text-sm`}>No hay categorías creadas.</p>
          )}
        </div>

        <form onSubmit={handleAdd} className={`flex gap-2 pt-4 border-t ${t.border}`}>
          <input
            type="text"
            placeholder="Nueva categoría..."
            value={nuevaCat}
            onChange={(e) => setNuevaCat(e.target.value)}
            className={`flex-1 px-4 py-2.5 rounded-xl ${t.bgInput} border ${t.border} ${t.text} focus:outline-none focus:border-purple-500`}
          />
          <button
            type="submit"
            disabled={!nuevaCat.trim()}
            className="px-6 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white rounded-xl font-bold flex items-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <span className="material-symbols-outlined" style={{ fontSize: 20 }}>add</span>
            Agregar
          </button>
        </form>
      </div>
    </div>
  );
}
